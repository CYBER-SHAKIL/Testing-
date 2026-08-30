import { Router } from "express";
import { db } from "@workspace/db";
import { bots, deployments, deploymentLogs } from "@workspace/db/schema";
import { eq, and } from "drizzle-orm";
import { emitBotStatus } from "../lib/socket.js";
import { z } from "zod";

const router = Router();

// Get own bots (session-scoped — users ONLY see their own bots)
router.get("/bots", async (req, res) => {
  const sessionId = req.headers["x-session-id"] as string;
  if (!sessionId) return res.status(400).json({ error: "Session ID required" });
  const result = await db.select().from(bots).where(eq(bots.sessionId, sessionId));
  res.json(result);
});

router.post("/bots", async (req, res) => {
  const sessionId = req.headers["x-session-id"] as string;
  if (!sessionId) return res.status(400).json({ error: "Session ID required" });

  const schema = z.object({
    botType: z.string().default("facebook"),
    botName: z.string().min(1),
    prefix: z.string().default("!"),
    ownerName: z.string().optional(),
    adminUid: z.string().optional(),
    appstate: z.string().optional(),
    telegramToken: z.string().optional(),
    language: z.string().default("en"),
    forkedRepoUrl: z.string().optional(),
    renderDeployUrl: z.string().optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid data" });

  const [bot] = await db.insert(bots).values({
    sessionId,
    ...parsed.data,
    status: "offline",
  }).returning();

  res.json(bot);
});

// Delete own bot permanently (no recovery)
router.delete("/bots/:id", async (req, res) => {
  const sessionId = req.headers["x-session-id"] as string;
  const botId = parseInt(req.params.id);
  if (!sessionId) return res.status(400).json({ error: "Session ID required" });

  const [bot] = await db.select().from(bots).where(and(eq(bots.id, botId), eq(bots.sessionId, sessionId)));
  if (!bot) return res.status(404).json({ error: "Bot not found or not yours" });

  // Delete related records first (FK constraints)
  const deploys = await db.select().from(deployments).where(eq(deployments.botId, botId));
  for (const d of deploys) {
    await db.delete(deploymentLogs).where(eq(deploymentLogs.deploymentId, d.id));
  }
  await db.delete(deployments).where(eq(deployments.botId, botId));
  await db.delete(bots).where(and(eq(bots.id, botId), eq(bots.sessionId, sessionId)));

  res.json({ success: true, permanent: true });
});

// Control own bot
router.post("/bots/:id/action", async (req, res) => {
  const sessionId = req.headers["x-session-id"] as string;
  const botId = parseInt(req.params.id);
  const { action } = req.body as { action: "start" | "stop" | "restart" };
  if (!sessionId) return res.status(400).json({ error: "Session ID required" });

  const [bot] = await db.select().from(bots).where(and(eq(bots.id, botId), eq(bots.sessionId, sessionId)));
  if (!bot) return res.status(404).json({ error: "Bot not found or not yours" });

  if (action === "stop") {
    await db.update(bots).set({ status: "offline" }).where(eq(bots.id, botId));
    emitBotStatus(sessionId, botId, "offline");
    return res.json({ success: true, status: "offline" });
  }

  if (action === "start" || action === "restart") {
    await db.update(bots).set({ status: "restarting" }).where(eq(bots.id, botId));
    emitBotStatus(sessionId, botId, "restarting");
    setTimeout(async () => {
      await db.update(bots).set({ status: "online", lastActive: new Date() }).where(eq(bots.id, botId));
      emitBotStatus(sessionId, botId, "online");
    }, 2000 + Math.random() * 1000);
    return res.json({ success: true, status: "restarting" });
  }

  res.status(400).json({ error: "Unknown action" });
});

export default router;
