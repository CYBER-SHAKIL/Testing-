import { db } from "@workspace/db";
import { bots, deploymentLogs, deployments } from "@workspace/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { emitBotLog, emitBotStatus, emitDeployLog } from "./socket.js";

const RAILWAY_API = "https://backboard.railway.com/graphql/v2";
const DEFAULT_REPO = "https://github.com/CYBER-SHAKIL/Latest_update_V3_model.git";

type RailwayLogLevel = "info" | "msg" | "warn" | "err" | "success";
type RailwayDeployment = {
  id: string;
  status: string;
  createdAt?: string;
  url?: string | null;
  staticUrl?: string | null;
};

type RailwayServiceInstance = {
  id: string;
  latestDeployment?: RailwayDeployment | null;
};

function railwayToken() {
  const token = process.env["RAILWAY_API_TOKEN"];
  if (!token) throw new Error("Railway API is not configured. Add RAILWAY_API_TOKEN to Replit Secrets.");
  return token;
}

function repoSlug(repoUrl: string) {
  const match = repoUrl.trim().match(/^https?:\/\/github\.com\/([^/]+)\/([^/#?]+?)(?:\.git)?(?:[#?].*)?$/i);
  if (!match) throw new Error("Default repository must be a valid public GitHub URL.");
  return `${match[1]}/${match[2]}`;
}

async function railwayRequest<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const response = await fetch(RAILWAY_API, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${railwayToken()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = await response.json() as { data?: T; errors?: Array<{ message?: string }> };
  if (!response.ok || body.errors?.length || !body.data) {
    const message = body.errors?.map((error) => error.message).filter(Boolean).join("; ") || `Railway API returned ${response.status}`;
    throw new Error(message);
  }
  return body.data;
}

async function getEnvironmentId(projectId: string) {
  const data = await railwayRequest<{ environments: { edges: Array<{ node: { id: string; name: string } }> } }>(
    `query environments($projectId: String!) {
      environments(projectId: $projectId) { edges { node { id name } } }
    }`,
    { projectId },
  );
  const first = data.environments.edges[0]?.node;
  if (!first) throw new Error("Railway project has no environment.");
  return first.id;
}

async function getLatestDeployment(bot: typeof bots.$inferSelect) {
  if (!bot.railwayServiceId || !bot.railwayEnvironmentId) return null;
  const data = await railwayRequest<{ serviceInstance: RailwayServiceInstance | null }>(
    `query serviceInstance($serviceId: String!, $environmentId: String!) {
      serviceInstance(serviceId: $serviceId, environmentId: $environmentId) {
        id
        latestDeployment { id status createdAt url staticUrl }
      }
    }`,
    { serviceId: bot.railwayServiceId, environmentId: bot.railwayEnvironmentId },
  );
  return data.serviceInstance?.latestDeployment ?? null;
}

async function writeRailwayLog(bot: typeof bots.$inferSelect, deploymentId: number, level: RailwayLogLevel, message: string) {
  await db.insert(deploymentLogs).values({ deploymentId, level, message });
  emitDeployLog(bot.sessionId, deploymentId, level, message);
  emitBotLog(bot.sessionId, bot.id, level, message);
}

export function defaultRailwayRepo() {
  return DEFAULT_REPO;
}

export async function createRailwayBot(input: {
  bot: typeof bots.$inferSelect;
  deploymentId: number;
  repoUrl: string;
  prefix: string;
  ownerName: string;
  adminUid: string;
  cookie: string;
  telegramToken?: string;
}) {
  const { bot, deploymentId, repoUrl, prefix, ownerName, adminUid, cookie, telegramToken } = input;
  const name = `shakil-${bot.id}-${bot.botName}`.replace(/[^a-zA-Z0-9-]/g, "-").slice(0, 48);
  const project = await railwayRequest<{ projectCreate: { id: string } }>(
    `mutation projectCreate($input: ProjectCreateInput!) {
      projectCreate(input: $input) { id }
    }`,
    { input: { name } },
  );
  const projectId = project.projectCreate.id;
  const environmentId = await getEnvironmentId(projectId);
  const service = await railwayRequest<{ serviceCreate: { id: string; name: string } }>(
    `mutation serviceCreate($input: ServiceCreateInput!) {
      serviceCreate(input: $input) { id name }
    }`,
    { input: { projectId, name: `${bot.botName}-${bot.id}`, source: { repo: repoSlug(repoUrl) } } },
  );
  const serviceId = service.serviceCreate.id;

  await railwayRequest(
    `mutation variableCollectionUpsert($input: VariableCollectionUpsertInput!) {
      variableCollectionUpsert(input: $input)
    }`,
    {
      input: {
        projectId,
        environmentId,
        serviceId,
        variables: {
          BOT_NAME: bot.botName,
          PREFIX: prefix || "!",
          OWNER_NAME: ownerName || "",
          ADMIN_UID: adminUid,
          APPSTATE: cookie,
          COOKIE: cookie,
          TELEGRAM_TOKEN: telegramToken || "",
          BOT_TYPE: bot.botType,
          NODE_ENV: "production",
        },
      },
    },
  );

  await writeRailwayLog(bot, deploymentId, "info", `[RAILWAY] Project and service created: ${serviceId}`);
  await writeRailwayLog(bot, deploymentId, "info", "[RAILWAY] Secure bot variables uploaded.");
  const deploy = await railwayRequest<{ serviceInstanceDeployV2: string }>(
    `mutation serviceInstanceDeployV2($serviceId: String!, $environmentId: String!) {
      serviceInstanceDeployV2(serviceId: $serviceId, environmentId: $environmentId)
    }`,
    { serviceId, environmentId },
  );
  const railwayDeploymentId = deploy.serviceInstanceDeployV2;
  await db.update(bots).set({
    railwayProjectId: projectId,
    railwayServiceId: serviceId,
    railwayEnvironmentId: environmentId,
    railwayDeploymentId,
    forkedRepoUrl: repoUrl,
  }).where(eq(bots.id, bot.id));
  await db.update(deployments).set({ railwayDeploymentId }).where(eq(deployments.id, deploymentId));
  await writeRailwayLog(bot, deploymentId, "success", `[RAILWAY] Deployment created: ${railwayDeploymentId}`);
  return { projectId, serviceId, environmentId, railwayDeploymentId };
}

export async function railwayAction(bot: typeof bots.$inferSelect, action: "start" | "stop" | "restart") {
  if (!bot.railwayServiceId || !bot.railwayEnvironmentId) throw new Error("This bot has no Railway service.");
  const current = await getLatestDeployment(bot);
  if (!current?.id) throw new Error("Railway has no deployment for this bot.");
  if (action === "stop") {
    await railwayRequest(`mutation deploymentStop($id: String!) { deploymentStop(id: $id) }`, { id: current.id });
    return { status: "offline", deploymentId: current.id };
  }
  if (action === "restart") {
    await railwayRequest(`mutation deploymentRestart($id: String!) { deploymentRestart(id: $id) }`, { id: current.id });
  } else {
    const redeploy = await railwayRequest<{ serviceInstanceDeployV2: string }>(
      `mutation serviceInstanceDeployV2($serviceId: String!, $environmentId: String!) {
        serviceInstanceDeployV2(serviceId: $serviceId, environmentId: $environmentId)
      }`,
      { serviceId: bot.railwayServiceId, environmentId: bot.railwayEnvironmentId },
    );
    return { status: "restarting", deploymentId: redeploy.serviceInstanceDeployV2 || current.id };
  }
  return { status: "restarting", deploymentId: current.id };
}

export async function deleteRailwayService(bot: typeof bots.$inferSelect) {
  if (!bot.railwayServiceId) return;
  await railwayRequest(`mutation serviceDelete($id: String!) { serviceDelete(id: $id) }`, { id: bot.railwayServiceId });
}

async function syncRailwayBot(bot: typeof bots.$inferSelect) {
  const latest = await getLatestDeployment(bot);
  if (!latest) return;
  const state = latest.status.toUpperCase();
  const status = state === "SUCCESS" ? "online" : ["BUILDING", "DEPLOYING", "QUEUED", "WAITING"].includes(state) ? "restarting" : "offline";
  if (bot.status !== status) {
    await db.update(bots).set({
      status,
      lastActive: status === "online" ? new Date() : bot.lastActive,
      railwayDeploymentId: latest.id,
      railwayUrl: latest.url || latest.staticUrl || bot.railwayUrl,
    }).where(eq(bots.id, bot.id));
    emitBotStatus(bot.sessionId, bot.id, status);
  }
  const [deployment] = await db.select().from(deployments)
    .where(and(eq(deployments.botId, bot.id), eq(deployments.railwayDeploymentId, latest.id)))
    .orderBy(desc(deployments.startedAt)).limit(1);
  if (!deployment) return;
  if (status === "online" && deployment.status !== "success") {
    await db.update(deployments).set({ status: "success", completedAt: new Date() }).where(eq(deployments.id, deployment.id));
    await writeRailwayLog(bot, deployment.id, "success", "[RAILWAY] Deployment is online.");
    const url = latest.url || latest.staticUrl;
    if (url) emitDeployLog(bot.sessionId, deployment.id, "success", `__DEPLOY_URL__:${url}`);
    emitDeployLog(bot.sessionId, deployment.id, "success", "__DEPLOY_DONE__");
  } else if (status === "offline" && !["failed", "success"].includes(deployment.status || "")) {
    await db.update(deployments).set({ status: "failed", completedAt: new Date() }).where(eq(deployments.id, deployment.id));
    await writeRailwayLog(bot, deployment.id, "err", `[RAILWAY] Deployment status: ${latest.status}`);
    emitDeployLog(bot.sessionId, deployment.id, "err", `__DEPLOY_FAILED__:Railway deployment ${latest.status.toLowerCase()}`);
  }
  const [buildLogs, runtimeLogs] = await Promise.all([
    railwayRequest<Array<{ timestamp?: string; message?: string; severity?: string }>>(
      `query buildLogs($deploymentId: String!, $limit: Int) {
        buildLogs(deploymentId: $deploymentId, limit: $limit) { timestamp message severity }
      }`,
      { deploymentId: latest.id, limit: 200 },
    ),
    railwayRequest<Array<{ timestamp?: string; message?: string; severity?: string }>>(
      `query deploymentLogs($deploymentId: String!, $limit: Int) {
        deploymentLogs(deploymentId: $deploymentId, limit: $limit) { timestamp message severity }
      }`,
      { deploymentId: latest.id, limit: 200 },
    ),
  ]);
  for (const item of [...buildLogs, ...runtimeLogs]) {
    const message = item.message?.trim();
    if (!message) continue;
    const level: RailwayLogLevel = item.severity?.toLowerCase() === "error" ? "err" : item.severity?.toLowerCase() === "warn" ? "warn" : "msg";
    const exists = await db.select({ id: deploymentLogs.id }).from(deploymentLogs)
      .where(and(eq(deploymentLogs.deploymentId, deployment.id), eq(deploymentLogs.message, message)))
      .limit(1);
    if (!exists.length) await writeRailwayLog(bot, deployment.id, level, message);
  }
}

export async function syncAllRailwayBots() {
  if (!process.env["RAILWAY_API_TOKEN"]) return;
  const all = await db.select().from(bots);
  for (const bot of all) {
    if (bot.railwayServiceId) {
      try {
        await syncRailwayBot(bot);
      } catch {
        // A transient Railway API error must not fabricate an offline state.
      }
    }
  }
}

export async function startRailwayMonitor() {
  await syncAllRailwayBots();
  setInterval(() => { void syncAllRailwayBots(); }, 5000).unref();
}