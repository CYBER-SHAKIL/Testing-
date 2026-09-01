import http from "http";
import app from "./app.js";
import { logger } from "./lib/logger.js";
import { initSocket } from "./lib/socket.js";
import { recoverBots } from "./lib/runner.js";
import { startRailwayMonitor } from "./lib/railway.js";

const rawPort = process.env["PORT"];
if (!rawPort) throw new Error("PORT environment variable is required but was not provided.");

const port = Number(rawPort);
if (Number.isNaN(port) || port <= 0) throw new Error(`Invalid PORT value: "${rawPort}"`);

const httpServer = http.createServer(app);
initSocket(httpServer);

httpServer.listen(port, () => {
  logger.info({ port }, "Server listening with Socket.io");
  void recoverBots().catch((error: unknown) => {
    logger.error({ error }, "Failed to recover persisted bot processes");
  });
  void startRailwayMonitor().catch((error: unknown) => {
    logger.error({ error }, "Failed to start Railway monitor");
  });
});
