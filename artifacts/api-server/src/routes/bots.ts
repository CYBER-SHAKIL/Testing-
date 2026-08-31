import { Router } from "express";
import { db } from "@workspace/db";
import { bots, deployments, deploymentLogs } from "@workspace/db/schema";
import { eq, and, desc } from "drizzle-orm";
import { emitBotStatus } from "../lib/socket.js";
import { restartBot, removeBotInstance, startBot, stopBot } from "../lib/runner.js";
import { z } from "zod";

const router = Router();

// Get own bots (session-scoped — users ONLY see their own bots)
router.get("/bots", async (req, res): Promise<void> => {
  const sessionId = req.headers["x-session-id"] as string;
  if (!sessionId) {
    res.status(400).json({ error: "Session ID required" });
    return;
  }
  const result = await db.select().from(bots).where(eq(bots.sessionId, sessionId));
  res.json(result);
});

// Runtime logs written by the real bot runner.
router.get("/bots/logs", async (req, res) => {
  const sessionId = req.headers["x-session-id"] as string;
  if (!sessionId) {
    res.status(400).json({ error: "Session ID required" });
    return;
  }
  const result = await db
    .select({
      id: deploymentLogs.id,
      botId: deployments.botId,
      level: deploymentLogs.level,
      text: deploymentLogs.message,
      createdAt: deploymentLogs.createdAt,
    })
    .from(deploymentLogs)
    .innerJoin(deployments, eq(deploymentLogs.deploymentId, deployments.id))
    .where(eq(deployments.sessionId, sessionId))
    .orderBy(desc(deploymentLogs.createdAt))
    .limit(200);
  res.json(result.reverse());
});

router.post("/bots", async (req, res): Promise<void> => {
  const sessionId = req.headers["x-session-id"] as string;
  if (!sessionId) {
    res.status(400).json({ error: "Session ID required" });
    return;
  }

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
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid data" });
    return;
  }

  const [bot] = await db.insert(bots).values({
    sessionId,
    ...parsed.data,
    status: "offline",
  }).returning();
  await db.insert(deployments).values({
    botId: bot.id,
    sessionId,
    platform: "local",
    status: "created",
  });

  res.json(bot);
});

// Delete own bot permanently (no recovery)
router.delete("/bots/:id", async (req, res): Promise<void> => {
  const sessionId = req.headers["x-session-id"] as string;
  const botId = parseInt(req.params.id);
  if (!sessionId) {
    res.status(400).json({ error: "Session ID required" });
    return;
  }

  const [bot] = await db.select().from(bots).where(and(eq(bots.id, botId), eq(bots.sessionId, sessionId)));
  if (!bot) {
    res.status(404).json({ error: "Bot not found or not yours" });
    return;
  }

  await removeBotInstance(bot);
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
router.post("/bots/:id/action", async (req, res): Promise<void> => {
  const sessionId = req.headers["x-session-id"] as string;
  const botId = parseInt(req.params.id);
  const { action } = req.body as { action: "start" | "stop" | "restart" };
  if (!sessionId) {
    res.status(400).json({ error: "Session ID required" });
    return;
  }

  const [bot] = await db.select().from(bots).where(and(eq(bots.id, botId), eq(bots.sessionId, sessionId)));
  if (!bot) {
    res.status(404).json({ error: "Bot not found or not yours" });
    return;
  }

  const parsed = z.enum(["start", "stop", "restart"]).safeParse(action);
  if (!parsed.success) {
    res.status(400).json({ error: "Unknown action" });
    return;
  }

  const writer = async (level: "info" | "msg" | "warn" | "err" | "success", message: string) => {
    const [latest] = await db
      .select({ id: deployments.id })
      .from(deployments)
      .where(and(eq(deployments.botId, botId), eq(deployments.sessionId, sessionId)))
      .orderBy(desc(deployments.startedAt))
      .limit(1);
    if (latest) {
      await db.insert(deploymentLogs).values({ deploymentId: latest.id, level, message });
    }
  };

  if (parsed.data === "stop") {
    await stopBot(bot, writer);
    res.json({ success: true, status: "offline" });
    return;
  }

  await db.update(bots).set({ status: "restarting" }).where(eq(bots.id, botId));
  emitBotStatus(sessionId, botId, "restarting");
  const operation = parsed.data === "restart" ? restartBot(bot, writer) : startBot(bot, writer);
  void operation.catch(() => undefined);
  res.json({ success: true, status: "restarting" });
});

export default router;
