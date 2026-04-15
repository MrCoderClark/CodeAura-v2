import Docker from "dockerode";
import { config } from "../config.js";

const MAX_OUTPUT_BYTES = 1 * 1024 * 1024; // 1 MB
const DEFAULT_EXEC_TIMEOUT_MS = 30_000; // 30 seconds

const EXEC_COMMANDS: Record<string, (code: string) => string[]> = {
  node: (code) => ["node", "-e", code],
  python: (code) => ["python3", "-c", code],
  bash: (code) => ["sh", "-c", code],
};

export interface StreamExecCallbacks {
  onStdout: (chunk: string) => void;
  onStderr: (chunk: string) => void;
  onExit: (exitCode: number, durationMs: number) => void;
  onError: (error: string) => void;
}

export class StreamExecService {
  private docker: Docker;

  constructor() {
    this.docker = new Docker({ socketPath: config.docker.socketPath });
  }

  async exec(
    containerId: string,
    language: string,
    code: string,
    callbacks: StreamExecCallbacks,
    timeoutMs = DEFAULT_EXEC_TIMEOUT_MS,
  ): Promise<void> {
    const buildCommand = EXEC_COMMANDS[language];
    if (!buildCommand) {
      callbacks.onError(`Unsupported language: ${language}`);
      return;
    }
    const startedAt = Date.now();
    let totalBytes = 0;
    let timeOut = false;

    const container = this.docker.getContainer(containerId);

    const exec = await container.exec({
      Cmd: buildCommand(code),
      AttachStdout: true,
      AttachStderr: true,
    });

    const stream = await exec.start({ hijack: true, stdin: false });

    const timer = setTimeout(() => {
      timeOut = true;
      stream.destroy();
      callbacks.onStderr("\n[execution timed out]\n");
    }, timeoutMs);

    let buffer = Buffer.alloc(0);

    stream.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);

      while (buffer.length >= 8) {
        const streamType = buffer[0];
        const payloadLength = buffer.readUInt32BE(4);

        if (buffer.length < 8 + payloadLength) break;
        const payload = buffer.slice(8, 8 + payloadLength);
        buffer = buffer.slice(8 + payloadLength);

        totalBytes += payloadLength;

        if (totalBytes > MAX_OUTPUT_BYTES) {
          stream.destroy();
          callbacks.onStderr("\n[output limit exceeded]\n");
          return;
        }

        const text = payload.toString("utf8");

        if (streamType === 1) callbacks.onStdout(text);
        if (streamType === 2) callbacks.onStderr(text);
      }
    });

    stream.on("end", async () => {
      clearTimeout(timer);
      if (timeOut) return;

      try {
        const result = await exec.inspect();
        callbacks.onExit(result.ExitCode ?? -1, Date.now() - startedAt);
      } catch (err) {
        callbacks.onExit(-1, Date.now() - startedAt);
      }
    });

    stream.on("error", (err: Error) => {
      clearTimeout(timer);
      callbacks.onError(err.message);
    });
  }
}
