import Docker from "dockerode";
import { config } from "../config.js";
import type { ExecRequest, ExecResponse } from "../types/sandbox.types.js";

const EXEC_COMMANDS: Record<string, (code: string) => string[]> = {
  // All languages use sh -c because the tools send shell commands, not language-specific code
  node: (code) => ["sh", "-c", code],
  python: (code) => ["sh", "-c", code],
  bash: (code) => ["sh", "-c", code],
};

const MAX_OUTPUT_BYTES = 1 * 1024 * 1024; // 1 MB
const DEFAULT_EXEC_TIMEOUT_MS = 120_000; // 120 seconds (npm install can be slow)

export class ExecService {
  private docker: Docker;

  constructor() {
    this.docker = new Docker({ socketPath: config.docker.socketPath });
  }

  async exec(
    containerId: string,
    language: string,
    req: ExecRequest,
  ): Promise<ExecResponse> {
    const timeoutMs = req.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS;

    const buildCommand = EXEC_COMMANDS[language];

    if (!buildCommand) {
      throw new Error(`Unsupported language: ${language}`);
    }

    const command = buildCommand(req.code);
    const startedAt = Date.now();
    const container = this.docker.getContainer(containerId);

    const exec = await container.exec({
      Cmd: command,
      AttachStdout: true,
      AttachStderr: true,
    });

    const stream = await exec.start({ hijack: true, stdin: false });

    const { stdout, stderr } = await collectOutput(stream, timeoutMs);

    const inspectResult = await exec.inspect();
    const exitCode = inspectResult.ExitCode ?? -1;

    return {
      stdout: stdout.toString("utf8").slice(0, MAX_OUTPUT_BYTES),
      stderr: stderr.toString("utf8").slice(0, MAX_OUTPUT_BYTES),
      exitCode,
      durationMs: Date.now() - startedAt,
    };
  }
}

function collectOutput(
  stream: NodeJS.ReadableStream & { destroy?: () => void },
  timeoutMs: number,
): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let totalBytes = 0;
    let buffer = Buffer.alloc(0);

    const timer = setTimeout(() => {
      stream.destroy?.();

      resolve({
        stdout: Buffer.concat(stdoutChunks),
        stderr: Buffer.concat([
          ...stderrChunks,
          Buffer.from("\n[exec timed out]"),
        ]),
      });
    }, timeoutMs);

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
          stream.destroy?.();
          break;
        }

        if (streamType === 1) stdoutChunks.push(payload);
        if (streamType === 2) stderrChunks.push(payload);
      }
    });

    stream.on("end", () => {
      clearTimeout(timer);
      resolve({
        stdout: Buffer.concat(stdoutChunks),
        stderr: Buffer.concat(stderrChunks),
      });
    });

    stream.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

export class ExecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExecError";
  }
}
