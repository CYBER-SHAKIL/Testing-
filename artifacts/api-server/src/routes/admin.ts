import { Router, type RequestHandler } from "express";
import { db } from "@workspace/db";
import { bots, deployments, deploymentLogs } from "@workspace/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { emitBotStatus } from "../lib/socket.js";
import { restartBot, removeBotInstance, startBot, stopBot } from "../lib/runner.js";

const router = Router();

const OWNER_SECRET = process.env["OWNER_SECRET"] ?? "shakil-owner-2024";

// Middleware: verify admin token
const requireAdmin: RequestHandler = (req, res, next) => {
  const token = req.headers["x-admin-token"] as string | undefined;
  if (!token || token !== OWNER_SECRET) {
    res.status(403).json({ error: "Unauthorized. Invalid owner token." });
    return;
  }
  next();
};

// Verify owner secret and get token
router.post("/admin/verify", (req, res): void => {
  const { secret } = req.body as { secret?: string };
  if (!secret || secret !== OWNER_SECRET) {
    res.status(401).json({ error: "Invalid secret key." });
    return;
  }
  res.json({ token: OWNER_SECRET, success: true });
});

// Get ALL bots (admin only)
router.get("/admin/bots", requireAdmin, async (_req, res) => {
  const result = await db.select().from(bots).orderBy(bots.createdAt);
  res.json(result);
});

// Admin action on ANY bot
router.post("/admin/bots/:id/action", requireAdmin, async (req, res): Promise<void> => {
  const botId = parseInt(String(req.params.id), 10);
  const { action } = req.body as { action: "start" | "stop" | "restart" };

  const [bot] = await db.select().from(bots).where(eq(bots.id, botId));
  if (!bot) {
    res.status(404).json({ error: "Bot not found" });
    return;
  }

  if (!["start", "stop", "restart"].includes(action)) {
    res.status(400).json({ error: "Unknown action" });
    return;
  }
  const writer = async (level: "info" | "msg" | "warn" | "err" | "success", message: string) => {
    const [latest] = await db
      .select({ id: deployments.id })
      .from(deployments)
      .where(and(eq(deployments.botId, botId), eq(deployments.sessionId, bot.sessionId)))
      .orderBy(desc(deployments.startedAt))
      .limit(1);
    if (latest) await db.insert(deploymentLogs).values({ deploymentId: latest.id, level, message });
  };
  if (action === "stop") {
    await stopBot(bot, writer);
    res.json({ success: true, status: "offline" });
    return;
  }
  await db.update(bots).set({ status: "restarting" }).where(eq(bots.id, botId));
  emitBotStatus(bot.sessionId, botId, "restarting");
  const operation = action === "restart" ? restartBot(bot, writer) : startBot(bot, writer);
  void operation.catch(() => undefined);
  res.json({ success: true, status: "restarting" });
});

// Admin delete ANY bot (permanent — no recovery)
router.delete("/admin/bots/:id", requireAdmin, async (req, res): Promise<void> => {
  const botId = parseInt(String(req.params.id), 10);
  const [bot] = await db.select().from(bots).where(eq(bots.id, botId));
  if (!bot) {
    res.status(404).json({ error: "Bot not found" });
    return;
  }

  await removeBotInstance(bot);
  // Delete deployments first (FK constraint)
  const botDeployments = await db.select({ id: deployments.id }).from(deployments).where(eq(deployments.botId, botId));
  for (const deployment of botDeployments) {
    await db.delete(deploymentLogs).where(eq(deploymentLogs.deploymentId, deployment.id));
  }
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
