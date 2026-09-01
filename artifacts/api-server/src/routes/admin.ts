import { Router, type RequestHandler } from "express";
import { db } from "@workspace/db";
import { bots, deployments, deploymentLogs, promoCodes, promoRedemptions } from "@workspace/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { emitBotStatus } from "../lib/socket.js";
import { restartBot, removeBotInstance, startBot, stopBot } from "../lib/runner.js";
import { deleteRailwayService, railwayAction } from "../lib/railway.js";
import { getDefaultRepo, setDefaultRepo } from "../lib/settings.js";
import { ensurePromoCodes } from "./promos.js";
import crypto from "node:crypto";
import { z } from "zod";

const router = Router();

const ADMIN_PASSWORD = process.env["ADMIN_PASSWORD"];
const SESSION_SECRET = process.env["SESSION_SECRET"];

function createAdminToken() {
  if (!SESSION_SECRET) throw new Error("SESSION_SECRET is not configured.");
  const payload = `${Date.now()}.${crypto.randomBytes(24).toString("hex")}`;
  const signature = crypto.createHmac("sha256", SESSION_SECRET).update(`admin:${payload}`).digest("hex");
  return `${payload}.${signature}`;
}

function isAdminToken(token: string) {
  if (!SESSION_SECRET) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || !Number.isFinite(Number(parts[0])) || Date.now() - Number(parts[0]) > 12 * 60 * 60 * 1000) return false;
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(`admin:${parts[0]}.${parts[1]}`).digest("hex");
  const actual = Buffer.from(parts[2] || "");
  return actual.length === expected.length && crypto.timingSafeEqual(Buffer.from(expected), actual);
}

const requireAdmin: RequestHandler = (req, res, next) => {
  const token = req.headers["x-admin-token"] as string | undefined;
  if (!token || !isAdminToken(token)) {
    res.status(403).json({ error: "Unauthorized. Admin session expired or invalid." });
    return;
  }
  next();
};

function safeBot(bot: typeof bots.$inferSelect) {
  const { appstate: _appstate, telegramToken: _telegramToken, adminUid: _adminUid, ...safe } = bot;
  return { ...safe, hasCookie: Boolean(bot.appstate), hasTelegramToken: Boolean(bot.telegramToken) };
}

router.post("/admin/verify", (req, res): void => {
  const { secret } = req.body as { secret?: string };
  if (!ADMIN_PASSWORD || !secret) {
    res.status(401).json({ error: "Invalid secret key." });
    return;
  }
  const actual = Buffer.from(secret);
  const expected = Buffer.from(ADMIN_PASSWORD);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    res.status(401).json({ error: "Invalid secret key." });
    return;
  }
  res.json({ token: createAdminToken(), success: true });
});

// Get ALL bots (admin only)
router.get("/admin/bots", requireAdmin, async (_req, res) => {
  const result = await db.select().from(bots).orderBy(bots.createdAt);
  res.json(result.map(safeBot));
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
  if (bot.railwayServiceId) {
    try {
      const result = await railwayAction(bot, action);
      const [latest] = await db.select().from(deployments)
        .where(and(eq(deployments.botId, botId), eq(deployments.sessionId, bot.sessionId)))
        .orderBy(desc(deployments.startedAt)).limit(1);
      if (latest) {
        await db.update(deployments).set({
          status: action === "stop" ? "stopped" : "running",
          railwayDeploymentId: result.deploymentId,
          completedAt: action === "stop" ? new Date() : null,
        }).where(eq(deployments.id, latest.id));
        await db.insert(deploymentLogs).values({ deploymentId: latest.id, level: "info", message: `[RAILWAY] ${action} requested.` });
      }
      const status = action === "stop" ? "offline" : "restarting";
      await db.update(bots).set({ status, railwayDeploymentId: result.deploymentId }).where(eq(bots.id, botId));
      emitBotStatus(bot.sessionId, botId, status);
      res.json({ success: true, status });
    } catch (error: unknown) {
      res.status(502).json({ error: error instanceof Error ? error.message : "Railway action failed." });
    }
    return;
  }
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

  if (bot.railwayServiceId) await deleteRailwayService(bot);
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

router.get("/admin/logs", requireAdmin, async (req, res) => {
  const botId = req.query.botId ? Number(req.query.botId) : undefined;
  const logs = await db.select({
    id: deploymentLogs.id,
    botId: deployments.botId,
    level: deploymentLogs.level,
    text: deploymentLogs.message,
    createdAt: deploymentLogs.createdAt,
  }).from(deploymentLogs)
    .innerJoin(deployments, eq(deploymentLogs.deploymentId, deployments.id))
    .where(botId && Number.isInteger(botId) ? eq(deployments.botId, botId) : undefined)
    .orderBy(desc(deploymentLogs.createdAt))
    .limit(500);
  res.json(logs.reverse());
});

router.get("/admin/settings", requireAdmin, async (_req, res) => {
  res.json({ defaultRepoUrl: await getDefaultRepo() });
});

router.patch("/admin/settings", requireAdmin, async (req, res): Promise<void> => {
  const parsed = z.object({ defaultRepoUrl: z.string().url().regex(/^https:\/\/github\.com\//i) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "A valid GitHub repository URL is required." });
    return;
  }
  const setting = await setDefaultRepo(parsed.data.defaultRepoUrl);
  res.json({ defaultRepoUrl: setting.value });
});

router.get("/admin/promos", requireAdmin, async (_req, res) => {
  await ensurePromoCodes();
  const codes = await db.select().from(promoCodes).orderBy(promoCodes.createdAt);
  res.json(codes);
});

router.post("/admin/promos", requireAdmin, async (req, res): Promise<void> => {
  const parsed = z.object({
    code: z.string().trim().min(2).max(64),
    maxUses: z.number().int().min(1),
    maxUsesPerUser: z.number().int().min(1),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Code and positive usage limits are required." });
    return;
  }
  try {
    const [promo] = await db.insert(promoCodes).values({
      code: parsed.data.code.toUpperCase(),
      maxUses: parsed.data.maxUses,
      maxUsesPerUser: parsed.data.maxUsesPerUser,
    }).returning();
    res.json(promo);
  } catch {
    res.status(409).json({ error: "Promo code already exists." });
  }
});

router.patch("/admin/promos/:id", requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid promo code." });
    return;
  }
  const parsed = z.object({
    disabled: z.boolean().optional(),
    maxUses: z.number().int().min(1).optional(),
    maxUsesPerUser: z.number().int().min(1).optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid promo settings." });
    return;
  }
  const [updated] = await db.update(promoCodes).set(parsed.data).where(eq(promoCodes.id, id)).returning();
  if (!updated) {
    res.status(404).json({ error: "Promo code not found." });
    return;
  }
  res.json(updated);
});

router.delete("/admin/promos/:id", requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  await db.delete(promoRedemptions).where(eq(promoRedemptions.promoCodeId, id));
  await db.delete(promoCodes).where(eq(promoCodes.id, id));
  res.json({ success: true });
});

export default router;
