import { IncomingMessage, type Server } from "http";
import type { SandboxManager } from "../services/sandbox.manager.js";
import type { StreamExecService } from "../services/stream.exec.service.js";
import { WebSocketServer, WebSocket } from "ws";
import { config } from "../config.js";
import type { WsExecPayload, WsMessage } from "../types/sandbox.types.js";

const HEARTBEAT_INTERVAL_MS = Math.floor(config.sandbox.defaultTimeoutMs / 2);

export function setupWebSocketServer(
  httpServer: Server,
  manager: SandboxManager,
  execService: StreamExecService,
): WebSocketServer {
  const wss = new WebSocketServer({
    server: httpServer,
    verifyClient: ({ req }: { req: IncomingMessage }) => {
      const url = new URL(req.url ?? "", "http://localhost");
      const apiKey = url.searchParams.get("apiKey");
      return apiKey === config.apiKey;
    },
  });
  wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
    const clientIp = req.socket.remoteAddress ?? "unknown";
    console.log(`[WebSocket] New connection from ${clientIp}`);
    let isExecRunning = false;

    const subscribedSandboxes = new Set<string>();
    let heartbeatInterval: NodeJS.Timeout | null = null;

    const send = (msg: WsMessage) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
      }
    };

    const startHeartbeat = () => {
      if (heartbeatInterval) return;
      heartbeatInterval = setInterval(() => {
        for (const sandboxId of subscribedSandboxes) {
          try {
            const result = manager.extendTimeout(sandboxId);
            send({
              type: "extended",
              payload: {
                sandboxId,
                timeoutAt: result.timeoutAt,
                extensionMs: result.extensionMs,
              },
            });
          } catch {
            subscribedSandboxes.delete(sandboxId);
            send({
              type: "error",
              payload: {
                message: `Sandbox ${sandboxId} no longer exists`,
                code: "SANDBOX_GONE",
              },
            });
          }
        }
        if (subscribedSandboxes.size === 0 && heartbeatInterval) {
          clearInterval(heartbeatInterval);
          heartbeatInterval = null;
        }
      }, HEARTBEAT_INTERVAL_MS);
      heartbeatInterval.unref();
    };

    const stopHeartbeat = () => {
      if (heartbeatInterval) {
        clearInterval(heartbeatInterval);
        heartbeatInterval = null;
      }
    };

    ws.on("message", async (raw: Buffer) => {
      let msg: WsMessage;
      try {
        msg = JSON.parse(raw.toString()) as WsMessage;
      } catch {
        send({
          type: "error",
          payload: { message: "Inavlid JSON", code: "PARSE_ERROR" },
        });
        return;
      }

      if (msg.type === "ping") {
        send({ type: "pong", payload: {} });
        return;
      }

      if (msg.type === "subscribe") {
        const payload = msg.payload as { sandboxId?: string };
        if (!payload.sandboxId) {
          send({
            type: "error",
            payload: { message: "Missing sandboxId", code: "VALIDATION_ERROR" },
          });
          return;
        }
        try {
          const result = manager.extendTimeout(payload.sandboxId);
          subscribedSandboxes.add(payload.sandboxId);
          startHeartbeat();
          send({
            type: "subscribed",
            payload: {
              sandboxId: payload.sandboxId,
              timeoutAt: result.timeoutAt,
            },
          });
          console.log(`[WebSocket] Client subscribed to sandbox: ${payload.sandboxId}`);
        } catch {
          send({
            type: "error",
            payload: {
              message: `Sandbox not found: ${payload.sandboxId}`,
              code: "SANDBOX_NOT_FOUND",
            },
          });
        }
        return;
      }

      if (msg.type === "unsubscribe") {
        const payload = msg.payload as { sandboxId?: string };
        if (payload.sandboxId) {
          subscribedSandboxes.delete(payload.sandboxId);
          console.log(`[WebSocket] Client unsubscribed from sandbox: ${payload.sandboxId}`);
        }
        return;
      }

      if (msg.type === "exec") {
        if (isExecRunning) {
          send({
            type: "error",
            payload: { message: "Exec already running", code: "EXEC_BUSY" },
          });
          return;
        }

        const payload = msg.payload as WsExecPayload;

        if (!payload.sandboxId || !payload.code) {
          send({
            type: "error",
            payload: {
              message: "Missing sandboxId or code",
              code: "VALIDATION_ERROR",
            },
          });
          return;
        }

        let record;

        try {
          record = manager.get(payload.sandboxId);
        } catch {
          send({
            type: "error",
            payload: {
              message: `Sandbox not found: ${payload.sandboxId}`,
              code: "SANDBOX_NOT_FOUND",
            },
          });
          return;
        }

        isExecRunning = true;

        await execService.exec(record.containerId, record.language, payload.code, {
          onStdout: (chunk: string) => send({ type: "stdout", payload: { chunk } }),
          onStderr: (chunk: string) => send({ type: "stderr", payload: { chunk } }),
          onExit: (exitCode: number, durationMs: number) => {
            isExecRunning = false;
            send({ type: "exit", payload: { exitCode, durationMs } });
          },
          onError: (message: string) => {
            isExecRunning = false;
            send({ type: "error", payload: { message, code: "EXEC_ERROR" } });
          },
        });

        return;
      }

      send({
        type: "error",
        payload: { message: "Unknown message type", code: "UNKNOWN_TYPE" },
      });
    });

    ws.on("close", () => {
      stopHeartbeat();
      subscribedSandboxes.clear();
      console.log(`[WebSocket] Connection closed from ${clientIp}`);
    });

    ws.on("error", (err: any) => {
      console.error(`[WebSocket] Error from ${clientIp}: ${err.message}`);
    });
  });

  console.log(`[WebSocket] WebSocket server ready`);
  return wss;
}
