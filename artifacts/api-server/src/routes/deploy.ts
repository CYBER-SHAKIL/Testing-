import { Router } from "express";
import axios from "axios";
import { db } from "@workspace/db";
import { bots, deployments, deploymentLogs } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import { validateRepoUrl } from "../lib/github.js";
import { emitBotStatus, emitDeployLog } from "../lib/socket.js";
import { createRailwayBot } from "../lib/railway.js";
import { getDefaultRepo } from "../lib/settings.js";
import { consumePromo } from "./promos.js";
import { z } from "zod";

const router = Router();

type LogLevel = "info" | "msg" | "warn" | "err" | "success";

async function log(sessionId: string, deployId: number, level: LogLevel, message: string) {
  await db.insert(deploymentLogs).values({ deploymentId: deployId, level, message });
  emitDeployLog(sessionId, deployId, level, message);
}

function sessionFrom(req: { headers: Record<string, string | string[] | undefined> }) {
  const value = req.headers["x-session-id"];
  return typeof value === "string" ? value.trim() : "";
}

async function createDeployment(input: {
  sessionId: string;
  botType: "facebook" | "telegram";
  botName: string;
  prefix?: string;
  ownerName?: string;
  adminUid?: string;
  cookie?: string;
  telegramToken?: string;
  language?: string;
  promoCode: string;
}) {
  const { sessionId, promoCode, ...config } = input;
  await consumePromo(promoCode, sessionId);
  const repoUrl = await getDefaultRepo();
  const [bot] = await db.insert(bots).values({
    sessionId,
    botType: config.botType,
    botName: config.botName,
    prefix: config.prefix || "!",
    ownerName: config.ownerName || "Admin",
    adminUid: config.adminUid || null,
    appstate: null,
    telegramToken: null,
    language: config.language || "en",
    status: "deploying",
    forkedRepoUrl: repoUrl,
  }).returning();
  const [deployment] = await db.insert(deployments).values({
    botId: bot.id,
    sessionId,
    platform: "railway",
    status: "running",
  }).returning();
  return { bot, deployment, repoUrl, config };
}

async function runRailwayDeployment(input: Awaited<ReturnType<typeof createDeployment>>) {
  const { bot, deployment, repoUrl, config } = input;
  const sessionId = bot.sessionId;
  try {
    await log(sessionId, deployment.id, "info", `[INFO] Creating an isolated Railway service for "${bot.botName}"...`);
    const repoInfo = await validateRepoUrl(repoUrl);
    await log(sessionId, deployment.id, "msg", `[BUILD] ✔ Default template: ${repoInfo.fullName}`);
    await log(sessionId, deployment.id, "msg", `[BUILD] ✔ Bot configuration prepared securely.`);
    await createRailwayBot({
      bot,
      deploymentId: deployment.id,
      repoUrl,
      prefix: config.prefix || "!",
      ownerName: config.ownerName || "Admin",
      adminUid: config.adminUid || "",
      cookie: config.cookie || "",
      telegramToken: config.telegramToken,
    });
    await log(sessionId, deployment.id, "success", "[RAILWAY] Deployment request accepted. Waiting for live Railway status...");
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    await db.update(deployments).set({ status: "failed", completedAt: new Date() }).where(eq(deployments.id, deployment.id));
    await db.update(bots).set({ status: "offline" }).where(eq(bots.id, bot.id));
    emitBotStatus(sessionId, bot.id, "offline");
    await log(sessionId, deployment.id, "err", `[ERR] Deployment failed: ${message}`);
    emitDeployLog(sessionId, deployment.id, "err", `__DEPLOY_FAILED__:${message}`);
  }
}

router.post("/deploy/repo", async (req, res): Promise<void> => {
  const sessionId = sessionFrom(req);
  if (!sessionId) {
    res.status(400).json({ error: "Session ID required" });
    return;
  }
  const schema = z.object({
    botName: z.string().trim().min(1, "Bot name required").max(80),
    prefix: z.string().max(12).default("!"),
    ownerName: z.string().max(80).optional().default("Admin"),
    adminUid: z.string().trim().min(1, "Admin UID required").max(120),
    appstate: z.string().trim().optional(),
    cookie: z.string().trim().optional(),
    promoCode: z.string().trim().min(1, "Promo code required"),
    language: z.string().max(16).optional().default("en"),
  }).refine((data) => Boolean(data.appstate || data.cookie), { message: "Cookie/appstate required" });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid data" });
    return;
  }
  try {
    const created = await createDeployment({
      sessionId,
      botType: "facebook",
      botName: parsed.data.botName,
      prefix: parsed.data.prefix,
      ownerName: parsed.data.ownerName,
      adminUid: parsed.data.adminUid,
      cookie: parsed.data.cookie || parsed.data.appstate || "",
      language: parsed.data.language,
      promoCode: parsed.data.promoCode,
    });
    res.json({ deploymentId: created.deployment.id, botId: created.bot.id, repoUrl: created.repoUrl });
    void runRailwayDeployment(created);
  } catch (error: unknown) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Deployment could not be created." });
  }
});

router.post("/deploy/telegram", async (req, res): Promise<void> => {
  const sessionId = sessionFrom(req);
  if (!sessionId) {
    res.status(400).json({ error: "Session ID required" });
    return;
  }
  const parsed = z.object({
    botName: z.string().trim().min(1).max(80),
    telegramToken: z.string().trim().min(10),
    promoCode: z.string().trim().min(1, "Promo code required"),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid data" });
    return;
  }
  try {
    const telegram = await axios.get(`https://api.telegram.org/bot${parsed.data.telegramToken}/getMe`, { timeout: 8000 });
    if (!(telegram.data as { ok?: boolean }).ok) throw new Error("Invalid Telegram bot token.");
    const created = await createDeployment({
      sessionId,
      botType: "telegram",
      botName: parsed.data.botName,
      telegramToken: parsed.data.telegramToken,
      promoCode: parsed.data.promoCode,
    });
    res.json({ deploymentId: created.deployment.id, botId: created.bot.id, repoUrl: created.repoUrl });
    void runRailwayDeployment(created);
  } catch (error: unknown) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Deployment could not be created." });
  }
});

export default router;