import { Server as SocketIOServer } from "socket.io";
import type { Server as HttpServer } from "http";

let io: SocketIOServer | null = null;

export function initSocket(httpServer: HttpServer): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    path: "/api/socket.io",
    cors: {
      origin: "*",
      methods: ["GET", "POST"],
    },
    transports: ["polling", "websocket"],
  });

  io.on("connection", (socket) => {
    const sessionId = socket.handshake.query.sessionId as string;
    if (sessionId) {
      socket.join(`session:${sessionId}`);
    }
  });

  return io;
}

export function getIO(): SocketIOServer {
  if (!io) throw new Error("Socket.io not initialized");
  return io;
}

export function emitDeployLog(
  sessionId: string,
  deploymentId: number,
  level: "info" | "msg" | "warn" | "err" | "success",
  message: string
) {
  if (!io) return;
  io.to(`session:${sessionId}`).emit("deploy:log", {
    deploymentId,
    level,
    message,
    ts: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
  });
}

export function emitBotStatus(sessionId: string, botId: number, status: string) {
  if (!io) return;
  io.to(`session:${sessionId}`).emit("bot:status", { botId, status });
}

export function emitBotLog(
  sessionId: string,
  botId: number,
  level: "info" | "msg" | "warn" | "err" | "success",
  message: string,
) {
  if (!io) return;
  io.to(`session:${sessionId}`).emit("bot:log", {
    botId,
    level,
    text: message,
    ts: new Date().toISOString(),
  });
}
