import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, readFile, access } from "node:fs/promises";
import path from "node:path";
import { db } from "@workspace/db";
import { bots, deploymentLogs, deployments } from "@workspace/db/schema";
import type { Bot } from "@workspace/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { emitBotLog, emitBotStatus } from "./socket.js";

type LogLevel = "info" | "msg" | "warn" | "err" | "success";
type LogWriter = (level: LogLevel, message: string) => Promise<void> | void;

const runnerProcesses = new Map<number, ChildProcess>();
const starting = new Map<number, Promise<void>>();
const runnerRoot = process.env["BOT_RUNNER_ROOT"] || "/tmp/shakil-bot-runners";

function safeName(value: string) {
  return value.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 48) || "bot";
}

async function emitRunnerLog(bot: Bot, level: LogLevel, message: string, writer?: LogWriter) {
  emitBotLog(bot.sessionId, bot.id, level, message);
  if (writer) {
    await writer(level, message);
    return;
  }
  const [latest] = await db
    .select({ id: deployments.id })
    .from(deployments)
    .where(and(eq(deployments.botId, bot.id), eq(deployments.sessionId, bot.sessionId)))
    .orderBy(desc(deployments.startedAt))
    .limit(1);
  if (latest) await db.insert(deploymentLogs).values({ deploymentId: latest.id, level, message });
}

function isAlive(child: ChildProcess | undefined) {
  return Boolean(child && child.exitCode === null && child.signalCode === null);
}

async function command(
  executable: string,
  args: string[],
  cwd: string,
  bot: Bot,
  writer?: LogWriter,
) {
  await emitRunnerLog(bot, "info", `$ ${executable} ${args.join(" ")}`, writer);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd,
      env: { ...process.env, CI: "1", npm_config_update_notifier: "false" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const onData = (chunk: Buffer, level: LogLevel) => {
      for (const line of chunk.toString().split(/\r?\n/).map((item) => item.trim()).filter(Boolean)) {
        void emitRunnerLog(bot, level, line.slice(0, 2000), writer);
      }
    };
    child.stdout?.on("data", (chunk: Buffer) => onData(chunk, "msg"));
    child.stderr?.on("data", (chunk: Buffer) => onData(chunk, "warn"));
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${executable} exited with ${code ?? signal ?? "unknown error"}`));
    });
  });
}

async function ensureRepository(bot: Bot, workDir: string, writer?: LogWriter) {
  await mkdir(runnerRoot, { recursive: true });
  try {
    await access(path.join(workDir, ".git"));
    await emitRunnerLog(bot, "msg", "[INFO] Existing bot instance found; using current checkout.", writer);
    return;
  } catch {
    // The instance has not been materialized yet.
  }

  if (!bot.forkedRepoUrl) {
    throw new Error("This bot has no GitHub repository to run.");
  }

  await emitRunnerLog(bot, "info", `[INFO] Creating bot instance from ${bot.forkedRepoUrl}`, writer);
  await command("git", ["clone", "--depth", "1", bot.forkedRepoUrl, workDir], runnerRoot, bot, writer);
}

async function installDependencies(bot: Bot, workDir: string, writer?: LogWriter) {
  try {
    await access(path.join(workDir, "package.json"));
  } catch {
    throw new Error("Bot repository does not contain package.json.");
  }

  const packageManager = await (async () => {
    try {
      await access(path.join(workDir, "pnpm-lock.yaml"));
      return { executable: "pnpm", args: ["install", "--prod", "--frozen-lockfile"] };
    } catch {
      try {
        await access(path.join(workDir, "package-lock.json"));
        return { executable: "npm", args: ["ci", "--omit=dev", "--no-audit", "--no-fund"] };
      } catch {
        return { executable: "npm", args: ["install", "--omit=dev", "--no-audit", "--no-fund"] };
      }
    }
  })();
  await emitRunnerLog(bot, "info", "[INFO] Installing bot dependencies...", writer);
  await command(packageManager.executable, packageManager.args, workDir, bot, writer);
}

async function getStartCommand(workDir: string): Promise<{ executable: string; args: string[] }> {
  const packageJson = JSON.parse(await readFile(path.join(workDir, "package.json"), "utf8")) as {
    scripts?: { start?: string };
    main?: string;
  };
  if (packageJson.scripts?.start) return { executable: "npm", args: ["run", "start"] };

  for (const candidate of [packageJson.main, "index.js", "server.js", "app.js"]) {
    if (!candidate) continue;
    try {
      await access(path.join(workDir, candidate));
      return { executable: process.execPath, args: [candidate] };
    } catch {
      // Try the next conventional entrypoint.
    }
  }
  throw new Error("No start script or Node entrypoint found in package.json.");
}

function killProcessTree(child: ChildProcess) {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    child.kill("SIGTERM");
  }
  setTimeout(() => {
    if (!isAlive(child)) return;
    try {
      process.kill(-child.pid!, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }, 5000).unref();
}

async function startTelegramProcess(bot: Bot, writer?: LogWriter) {
  const telegramScript = `
const https = require("node:https");
const token = process.env.TELEGRAM_TOKEN;
let offset = 0;
function request(method, body) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: "api.telegram.org",
      path: "/bot" + token + "/" + method,
      method: "POST",
      headers: { "content-type": "application/json" }
    }, (res) => {
      let raw = "";
      res.on("data", (chunk) => raw += chunk);
      res.on("end", () => {
        try {
          const value = JSON.parse(raw);
          if (!value.ok) reject(new Error(value.description || "Telegram API error"));
          else resolve(value.result);
        } catch (error) { reject(error); }
      });
    });
    req.on("error", reject);
    req.setTimeout(50000, () => req.destroy(new Error("Telegram API timeout")));
    req.end(JSON.stringify(body || {}));
  });
}
async function sendMessage(chat_id, text) {
  await request("sendMessage", { chat_id, text });
}
async function loop() {
  const me = await request("getMe");
  console.log("[INFO] Connected to Telegram as @" + (me.username || me.first_name));
  console.log("[INFO] Bot is running");
  while (true) {
    const updates = await request("getUpdates", { offset, timeout: 40, allowed_updates: ["message"] });
    for (const update of updates || []) {
      offset = update.update_id + 1;
      const message = update.message;
      if (!message || !message.chat) continue;
      const text = String(message.text || "");
      if (text === "/start") await sendMessage(message.chat.id, "Shakil bot is online.");
      else if (text === "/ping") await sendMessage(message.chat.id, "pong");
    }
  }
}
loop().catch((error) => { console.error("[ERR] " + error.message); process.exitCode = 1; });
process.on("SIGTERM", () => process.exit(0));
process.on("SIGINT", () => process.exit(0));
`;
  const child = spawn(process.execPath, ["-e", telegramScript], {
    cwd: runnerRoot,
    detached: true,
    env: {
      ...process.env,
      TELEGRAM_TOKEN: bot.telegramToken || "",
      BOT_NAME: bot.botName,
      NODE_ENV: "production",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return attachProcess(bot, child, writer);
}

function attachProcess(bot: Bot, child: ChildProcess, writer?: LogWriter) {
  runnerProcesses.set(bot.id, child);
  const onData = (chunk: Buffer, level: LogLevel) => {
    for (const line of chunk.toString().split(/\r?\n/).map((item) => item.trim()).filter(Boolean)) {
      void emitRunnerLog(bot, level, line.slice(0, 2000), writer);
    }
  };
  child.stdout?.on("data", (chunk: Buffer) => onData(chunk, "msg"));
  child.stderr?.on("data", (chunk: Buffer) => onData(chunk, "err"));
  child.once("error", (error) => {
    void emitRunnerLog(bot, "err", `[ERR] Runner process error: ${error.message}`, writer);
  });
  child.once("exit", (code, signal) => {
    runnerProcesses.delete(bot.id);
    void db.update(bots).set({ status: "offline" }).where(eq(bots.id, bot.id));
    emitBotStatus(bot.sessionId, bot.id, "offline");
    void emitRunnerLog(
      bot,
      code === 0 ? "info" : "err",
      `[INFO] Bot process stopped${code === 0 ? "" : ` (exit=${code ?? signal ?? "unknown"})`}.`,
      writer,
    );
  });
  return child;
}

export async function startBot(bot: Bot, writer?: LogWriter) {
  const existing = runnerProcesses.get(bot.id);
  if (isAlive(existing)) return;

  const pending = starting.get(bot.id);
  if (pending) return pending;

  const job = (async () => {
    await emitRunnerLog(bot, "info", "[INFO] Bot starting...", writer);
    await mkdir(runnerRoot, { recursive: true });
    await db.update(bots).set({ status: "restarting" }).where(eq(bots.id, bot.id));
    emitBotStatus(bot.sessionId, bot.id, "restarting");

    if (bot.botType === "telegram") {
      const child = await startTelegramProcess(bot, writer);
      if (!isAlive(child)) throw new Error("Telegram runner exited before starting.");
    } else {
      const workDir = path.join(runnerRoot, `${bot.id}-${safeName(bot.botName)}`);
      await ensureRepository(bot, workDir, writer);
      await installDependencies(bot, workDir, writer);
      const start = await getStartCommand(workDir);
      await emitRunnerLog(bot, "info", `[INFO] Starting bot instance with ${start.executable} ${start.args.join(" ")}`, writer);
      const child = attachProcess(bot, spawn(start.executable, start.args, {
        cwd: workDir,
        detached: true,
        env: {
          ...process.env,
          NODE_ENV: "production",
          PORT: "0",
          HOST: "127.0.0.1",
          BOT_NAME: bot.botName,
          PREFIX: bot.prefix || "!",
          OWNER_NAME: bot.ownerName || "",
          ADMIN_UID: bot.adminUid || "",
          APPSTATE: bot.appstate || "",
          TELEGRAM_TOKEN: bot.telegramToken || "",
        },
        stdio: ["ignore", "pipe", "pipe"],
      }), writer);
      if (!isAlive(child)) throw new Error("Bot process exited before starting.");
    }

    await db.update(bots).set({ status: "online", lastActive: new Date() }).where(eq(bots.id, bot.id));
    emitBotStatus(bot.sessionId, bot.id, "online");
    await emitRunnerLog(bot, "success", "[INFO] Bot is running", writer);
  })().catch(async (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    await db.update(bots).set({ status: "offline" }).where(eq(bots.id, bot.id));
    emitBotStatus(bot.sessionId, bot.id, "offline");
    await emitRunnerLog(bot, "err", `[ERR] ${message}`, writer);
    throw error;
  }).finally(() => starting.delete(bot.id));

  starting.set(bot.id, job);
  return job;
}

export async function stopBot(bot: Bot, writer?: LogWriter) {
  const child = runnerProcesses.get(bot.id);
  if (child && isAlive(child)) {
    await emitRunnerLog(bot, "info", "[INFO] Stopping bot process...", writer);
    killProcessTree(child);
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, 6000);
      child.once("exit", () => {
        clearTimeout(timeout);
        resolve();
      });
    });
  }
  await db.update(bots).set({ status: "offline" }).where(eq(bots.id, bot.id));
  emitBotStatus(bot.sessionId, bot.id, "offline");
  await emitRunnerLog(bot, "info", "[INFO] Bot is stopped", writer);
}

export async function restartBot(bot: Bot, writer?: LogWriter) {
  await stopBot(bot, writer);
  await startBot(bot, writer);
}

export async function removeBotInstance(bot: Bot) {
  const child = runnerProcesses.get(bot.id);
  if (child && isAlive(child)) killProcessTree(child);
  runnerProcesses.delete(bot.id);
}

export function runnerStatus(botId: number) {
  return isAlive(runnerProcesses.get(botId));
}

export async function recoverBots() {
  const persistedBots = await db.select().from(bots);
  for (const bot of persistedBots) {
    if (bot.status !== "online" && bot.status !== "deploying" && bot.status !== "restarting") continue;
    void startBot(bot).catch(() => undefined);
  }
}