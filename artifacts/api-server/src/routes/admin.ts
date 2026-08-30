import { Router } from "express";
import { db } from "@workspace/db";
import { bots, deployments } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import { emitBotStatus } from "../lib/socket.js";

const router = Router();

const OWNER_SECRET = process.env["OWNER_SECRET"] ?? "shakil-owner-2024";

// Middleware: verify admin token
function requireAdmin(req: Parameters<Parameters<typeof router.use>[0]>[0], res: Parameters<Parameters<typeof router.use>[0]>[1], next: Parameters<Parameters<typeof router.use>[0]>[2]) {
  const token = req.headers["x-admin-token"] as string | undefined;
  if (!token || token !== OWNER_SECRET) {
    return res.status(403).json({ error: "Unauthorized. Invalid owner token." });
  }
  next();
}

// Verify owner secret and get token
router.post("/admin/verify", (req, res) => {
  const { secret } = req.body as { secret?: string };
  if (!secret || secret !== OWNER_SECRET) {
    return res.status(401).json({ error: "Invalid secret key." });
  }
  res.json({ token: OWNER_SECRET, success: true });
});

// Get ALL bots (admin only)
router.get("/admin/bots", requireAdmin, async (_req, res) => {
  const result = await db.select().from(bots).orderBy(bots.createdAt);
  res.json(result);
});

// Admin action on ANY bot
router.post("/admin/bots/:id/action", requireAdmin, async (req, res) => {
  const botId = parseInt(req.params.id);
  const { action } = req.body as { action: "start" | "stop" | "restart" };

  const [bot] = await db.select().from(bots).where(eq(bots.id, botId));
  if (!bot) return res.status(404).json({ error: "Bot not found" });

  if (action === "stop") {
    await db.update(bots).set({ status: "offline" }).where(eq(bots.id, botId));
    emitBotStatus(bot.sessionId, botId, "offline");
    return res.json({ success: true, status: "offline" });
  }

  if (action === "start" || action === "restart") {
    await db.update(bots).set({ status: "restarting" }).where(eq(bots.id, botId));
    emitBotStatus(bot.sessionId, botId, "restarting");
    setTimeout(async () => {
      await db.update(bots).set({ status: "online", lastActive: new Date() }).where(eq(bots.id, botId));
      emitBotStatus(bot.sessionId, botId, "online");
    }, 2000 + Math.random() * 1000);
    return res.json({ success: true, status: "restarting" });
  }

  res.status(400).json({ error: "Unknown action" });
});

// Admin delete ANY bot (permanent — no recovery)
router.delete("/admin/bots/:id", requireAdmin, async (req, res) => {
  const botId = parseInt(req.params.id);
  const [bot] = await db.select().from(bots).where(eq(bots.id, botId));
  if (!bot) return res.status(404).json({ error: "Bot not found" });

  // Delete deployments first (FK constraint)
  await db.delete(deployments).where(eq(deployments.botId, botId));
  await db.delete(bots).where(eq(bots.id, botId));
  emitBotStatus(bot.sessionId, botId, "deleted");
  res.json({ success: true, permanent: true });
});

// Admin stats
router.get("/admin/stats", requireAdmin, async (_req, res) => {
  const allBots = await db.select().from(bots);
  const online = allBots.filter(b => b.status === "online").length;
  const offline = allBots.filter(b => b.status !== "online").length;
  const sessions = new Set(allBots.map(b => b.sessionId)).size;
  res.json({ total: allBots.length, online, offline, uniqueUsers: sessions });
});

export default router;
