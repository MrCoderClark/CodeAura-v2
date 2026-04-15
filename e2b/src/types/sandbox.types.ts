export type SandboxStatus = "creating" | "running" | "killing" | "dead";

export type SandboxLanguage = "node" | "python" | "bash";

export interface SandboxRecord {
  id: string;
  containerId: string;
  language: SandboxLanguage;
  templateId?: string;
  status: SandboxStatus;
  createdAt: Date;
  timeoutAt: Date;
  timeoutTimer?: NodeJS.Timeout; // Optional - web app containers don't have auto-kill
  // Port info for web apps
  exposedPort?: number;
  hostPort?: number;
}

export interface CreateSandboxRequest {
  language?: SandboxLanguage;
  templateId?: string;
  timeoutMs?: number;
}

export interface createSandboxResponse {
  sandboxId: string;
  language: SandboxLanguage;
  status: SandboxStatus;
  createdAt: string;
  timeoutAt: string;
  // URL for web apps (if port is exposed)
  url?: string;
  hostPort?: number;
}

export interface ExtendTimeoutRequest {
  timeoutMs?: number;
}

export interface ExtendTimeoutResponse {
  sandboxId: string;
  timeoutAt: string;
  extensionMs: number;
}

export interface ApiError {
  error: string;
  code: string;
  statusCode: number;
}

export interface ExecRequest {
  code: string;
  timeoutMs?: number;
}

export interface ExecResponse {
  stdout: string;
  stderr?: string;
  exitCode: number;
  durationMs: number;
}

export type WsMessageType =
  | "exec" // client -> server: run this code
  | "stdout" // server -> client: a chunk of stdout
  | "stderr" // server -> client: a chunk of stderr
  | "exit" // server -> client: texecution finished with exit code
  | "error" // server -> client: execution failed
  | "ping" // client -> server: send a ping message (keep-alive)
  | "pong" // server -> client: send a pong message (keep-alive response)
  | "subscribe" // client -> server: subscribe to sandbox (enables auto-extend)
  | "unsubscribe" // client -> server: unsubscribe from sandbox
  | "subscribed" // server -> client: subscription confirmed
  | "extended"; // server -> client: timeout was auto-extended

export interface WsMessage {
  type: WsMessageType;
  payload: unknown;
}

export interface WsExecPayload {
  sandboxId: string;
  code: string;
  language?: string;
}

export interface WsStdoutPayload {
  chunk: string;
}
export interface WsStderrPayload {
  chunk: string;
}
export interface WsExitPayload {
  exitCode: number;
  durationMs: number;
}
export interface WsErrorPayload {
  message: string;
  code: string;
}
