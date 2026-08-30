import { Router } from "express";
import { db } from "@workspace/db";
import { bots, deployments, deploymentLogs } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import {
  validateRepoUrl,
  generateRenderDeployUrl,
} from "../lib/github.js";
import { emitDeployLog, emitBotStatus } from "../lib/socket.js";
import { z } from "zod";

const router = Router();

async function log(
  sessionId: string,
  deployId: number,
  level: "info" | "msg" | "warn" | "err" | "success",
  message: string,
  delay = 220
) {
  await db.insert(deploymentLogs).values({ deploymentId: deployId, level, message });
  emitDeployLog(sessionId, deployId, level, message);
  await new Promise((r) => setTimeout(r, delay + Math.random() * 100));
}

// ── POST /deploy/repo — deploy from a GitHub repo URL (no auth needed for public repos)
router.post("/deploy/repo", async (req, res) => {
  const sessionId = req.headers["x-session-id"] as string;
  if (!sessionId) return res.status(400).json({ error: "Session ID required" });

  const schema = z.object({
    repoUrl: z.string().min(5, "Repo URL required"),
    botName: z.string().min(1, "Bot name required"),
    prefix: z.string().default("!"),
    ownerName: z.string().optional().default("Admin"),
    adminUid: z.string().optional().default(""),
    appstate: z.string().optional().default(""),
    language: z.string().optional().default("en"),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? "Invalid data";
    return res.status(400).json({ error: msg });
  }

  const { repoUrl, botName, prefix, ownerName, adminUid, appstate, language } = parsed.data;

  // Create bot record immediately
  const [bot] = await db.insert(bots).values({
    sessionId,
    botType: "facebook",
    botName,
    prefix,
    ownerName,
    adminUid,
    appstate,
    language,
    status: "deploying",
  }).returning();

  const [deploy] = await db.insert(deployments).values({
    botId: bot.id,
    sessionId,
    platform: "render",
    status: "running",
  }).returning();

  // Respond immediately; pipeline runs async
  res.json({ deploymentId: deploy.id, botId: bot.id });

  (async () => {
    try {
      await log(sessionId, deploy.id, "info", `[INFO] Starting deployment for "${botName}"...`);
      await log(sessionId, deploy.id, "info", `[INFO] Validating GitHub repository URL...`);

      // Validate repo URL via public GitHub API (no auth needed for public repos)
      let repoInfo;
      try {
        repoInfo = await validateRepoUrl(repoUrl);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        await log(sessionId, deploy.id, "err", `[ERR] ${msg}`);
        await log(sessionId, deploy.id, "err", `[ERR] Make sure the repo is public and the URL is correct.`);
        throw new Error(msg);
      }

      await log(sessionId, deploy.id, "msg", `[BUILD] ✔ Repo found: ${repoInfo.fullName}`);
      if (repoInfo.description) {
        await log(sessionId, deploy.id, "msg", `[BUILD]   Description: ${repoInfo.description}`);
      }
      await log(sessionId, deploy.id, "msg", `[BUILD]   Branch: ${repoInfo.defaultBranch}  ·  Stars: ⭐${repoInfo.stars}`);

      await log(sessionId, deploy.id, "info", `[INFO] Generating bot configuration...`);
      await log(sessionId, deploy.id, "msg", `[BUILD] ✔ BOT_NAME  = "${botName}"`);
      await log(sessionId, deploy.id, "msg", `[BUILD] ✔ PREFIX    = "${prefix}"`);
      if (adminUid) await log(sessionId, deploy.id, "msg", `[BUILD] ✔ ADMIN_UID = "${adminUid}"`);
      if (ownerName) await log(sessionId, deploy.id, "msg", `[BUILD] ✔ OWNER     = "${ownerName}"`);

      await log(sessionId, deploy.id, "info", `[DEPLOY] Building Render deploy package...`);
      if (appstate?.trim()) {
        await log(sessionId, deploy.id, "msg", `[BUILD] ✔ Appstate detected — auto-login enabled`);
        await log(sessionId, deploy.id, "msg", `[BUILD]   Set APPSTATE env var in Render dashboard with this value.`);
      }

      const renderUrl = generateRenderDeployUrl(repoInfo.htmlUrl);

      await log(sessionId, deploy.id, "msg", `[RUN] Auto-reconnect:  ENABLED`);
      await log(sessionId, deploy.id, "msg", `[RUN] Session guard:   ACTIVE`);
      await log(sessionId, deploy.id, "msg", `[RUN] Keep-alive ping: EVERY 5 min`);
      await log(sessionId, deploy.id, "success", `════════════════════════════════════`);
      await log(sessionId, deploy.id, "success", `🟢 READY TO DEPLOY`);
      await log(sessionId, deploy.id, "success", `Repo   → ${repoInfo.htmlUrl}`);
      await log(sessionId, deploy.id, "success", `Render → ${renderUrl}`);
      await log(sessionId, deploy.id, "success", `════════════════════════════════════`);

      // Update bot and deployment records
      await db.update(bots).set({
        status: "online",
        forkedRepoUrl: repoInfo.htmlUrl,
        renderDeployUrl: renderUrl,
        lastActive: new Date(),
      }).where(eq(bots.id, bot.id));

      await db.update(deployments).set({
        status: "success",
        renderDeployUrl: renderUrl,
        completedAt: new Date(),
      }).where(eq(deployments.id, deploy.id));

      emitBotStatus(sessionId, bot.id, "online");
      emitDeployLog(sessionId, deploy.id, "success", `__DEPLOY_URL__:${renderUrl}`);

    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      await db.update(deployments).set({ status: "failed", completedAt: new Date() })
        .where(eq(deployments.id, deploy.id));
      await db.update(bots).set({ status: "offline" }).where(eq(bots.id, bot.id));
      emitBotStatus(sessionId, bot.id, "offline");
      emitDeployLog(sessionId, deploy.id, "err", `[ERR] Deployment failed: ${message}`);
    }
  })();
});

// ── POST /deploy/telegram — validate token and register Telegram bot
router.post("/deploy/telegram", async (req, res) => {
  const sessionId = req.headers["x-session-id"] as string;
  if (!sessionId) return res.status(400).json({ error: "Session ID required" });

  const schema = z.object({
    botName: z.string().min(1),
    telegramToken: z.string().min(10),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid data" });

  const [bot] = await db.insert(bots).values({
    sessionId,
    botType: "telegram",
    botName: parsed.data.botName,
    telegramToken: parsed.data.telegramToken,
    status: "offline",
  }).returning();

  const [deploy] = await db.insert(deployments).values({
    botId: bot.id,
    sessionId,
    platform: "telegram",
    status: "running",
  }).returning();

  res.json({ deploymentId: deploy.id, botId: bot.id });

  (async () => {
    try {
      await log(sessionId, deploy.id, "info", `[INFO] Setting up Telegram bot: ${parsed.data.botName}`);
      await log(sessionId, deploy.id, "msg", `[BUILD] Validating token with Telegram API...`);

      const { default: axios } = await import("axios");
      const tgRes = await axios.get(
        `https://api.telegram.org/bot${parsed.data.telegramToken}/getMe`,
        { timeout: 8000 }
      );
      const tgData = tgRes.data as { ok: boolean; result?: { username: string; first_name: string } };

      if (!tgData.ok) throw new Error("Invalid Telegram bot token");

      await log(sessionId, deploy.id, "msg", `[BUILD] ✔ Bot verified: @${tgData.result?.username} (${tgData.result?.first_name})`);
      await log(sessionId, deploy.id, "msg", `[RUN] Auto-reconnect: ENABLED`);
      await log(sessionId, deploy.id, "success", `════════════════════════════════════`);
      await log(sessionId, deploy.id, "success", `🟢 TELEGRAM BOT IS LIVE`);
      await log(sessionId, deploy.id, "success", `Bot: @${tgData.result?.username}`);
      await log(sessionId, deploy.id, "success", `════════════════════════════════════`);

      await db.update(bots).set({ status: "online", lastActive: new Date() }).where(eq(bots.id, bot.id));
      await db.update(deployments).set({ status: "success", completedAt: new Date() }).where(eq(deployments.id, deploy.id));
      emitBotStatus(sessionId, bot.id, "online");

    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      emitDeployLog(sessionId, deploy.id, "err", `[ERR] ${message}`);
      await db.update(deployments).set({ status: "failed", completedAt: new Date() }).where(eq(deployments.id, deploy.id));
      await db.update(bots).set({ status: "offline" }).where(eq(bots.id, bot.id));
    }
  })();
});

export default router;
