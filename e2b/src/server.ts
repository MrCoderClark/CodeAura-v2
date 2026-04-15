import http from "http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { DockerService } from "./services/docker.service.js";
import { SandboxManager } from "./services/sandbox.manager.js";
import { ExecService } from "./services/exec.service.js";
import { StreamExecService } from "./services/stream.exec.service.js";
import { authMiddleware } from "./middleware/auth.middleware.js";
import { createSandboxRouter } from "./routes/sandbox.route.js";
import { setupWebSocketServer } from "./ws/ws.handler.js";
import { config } from "./config.js";
import { createFileRouter } from "./routes/file.routes.js";
import { FileService } from "./services/file.service.js";
import { createTemplatesRouter } from "./routes/templates.route.js";

async function bootstrap(): Promise<void> {
  const app = express();

  app.use(helmet());
  app.use(cors({
    origin: ["http://localhost:4000", "http://127.0.0.1:4000"],
    credentials: true,
  }));
  app.use(express.json({ limit: "1mb" }));
  app.use(
    rateLimit({
      windowMs: 60 * 1000,
      max: 60,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        error: "Too many requests",
        code: "RATE_LIMITED",
        statusCode: 429,
      },
    }),
  );

  const docker = new DockerService();
  const manager = new SandboxManager(docker);
  const execService = new ExecService();
  const streamExec = new StreamExecService();
  const fileService = new FileService();

  await manager.cleanupOrphans();

  app.use(
    "/sandbox",
    authMiddleware,
    createSandboxRouter(manager, execService),
  );

  app.use(
    "/sandbox/:id/files",
    authMiddleware,
    createFileRouter(manager, fileService),
  );

  // Templates endpoint (no auth required for listing)
  app.use("/templates", createTemplatesRouter());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  app.use((_req, res) => {
    res
      .status(404)
      .json({ error: "Not found", code: "NOT_FOUND", statusCode: 404 });
  });

  // Create the server manually so we can attach WebSocket to it.
  const httpServer = http.createServer(app);

  setupWebSocketServer(httpServer, manager, streamExec);

  httpServer.listen(config.port, () => {
    console.log(`[Server] Mini E2B running on port ${config.port}`);
    console.log(`[Server] WebSocket ready at ws://localhost:${config.port}`);
    console.log(
      `[Server] Max concurrent sandboxes: ${config.sandbox.maxConcurrent}`,
    );
  });
}

bootstrap().catch((err) => {
  console.error("[Server] Fatal startup error:", err);
  process.exit(1);
});
