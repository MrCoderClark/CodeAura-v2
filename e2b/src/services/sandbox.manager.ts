import { v4 as uuidv4 } from "uuid";
import { DockerService } from "./docker.service.js";
import { config } from "../config.js";
import type {
  SandboxRecord,
  SandboxLanguage,
  CreateSandboxRequest,
  createSandboxResponse,
  ExtendTimeoutResponse,
} from "../types/sandbox.types.js";

export class SandboxManager {
  private registry = new Map<string, SandboxRecord>();
  private docker: DockerService;

  constructor(docker: DockerService) {
    this.docker = docker;
  }

  async create(req: CreateSandboxRequest): Promise<createSandboxResponse> {
    const language: SandboxLanguage = req.language ?? "node";
    const templateId = req.templateId;
    const timeoutMs = Math.min(
      req.timeoutMs ?? config.sandbox.defaultTimeoutMs,
      config.sandbox.maxTimeoutMs,
    );

    if (this.registry.size >= config.sandbox.maxConcurrent) {
      throw new SandboxLimitError(
        `Max concurrent sandboxes (${config.sandbox.maxConcurrent}) reached`,
      );
    }

    const sandboxId = uuidv4();
    const createdAt = new Date();
    const timeoutAt = new Date(createdAt.getTime() + timeoutMs);

    const { containerId, exposedPort, hostPort } = await this.docker.spawnContainer(
      language,
      sandboxId,
      templateId,
    );

    // Web app containers (with exposedPort) stay alive until explicitly killed
    // Only set auto-kill timer for non-web containers
    let timeoutTimer: NodeJS.Timeout | undefined;
    if (!exposedPort) {
      timeoutTimer = setTimeout(async () => {
        console.log(
          `[SandboxManager] Auto-killing sandbox: ${sandboxId} (timeout)`,
        );
        await this.kill(sandboxId).catch((err) => {
          console.error(
            `[SandboxManager] Auto-kill failed for ${sandboxId}:`,
            err,
          );
        });
      }, timeoutMs);
      timeoutTimer.unref();
    } else {
      console.log(`[SandboxManager] Web app sandbox ${sandboxId} - no auto-kill`);
    }

    const record: SandboxRecord = {
      id: sandboxId,
      containerId,
      language,
      status: "running",
      createdAt,
      timeoutAt,
    };
    if (timeoutTimer) record.timeoutTimer = timeoutTimer;
    if (templateId !== undefined) record.templateId = templateId;
    if (exposedPort !== undefined) record.exposedPort = exposedPort;
    if (hostPort !== undefined) record.hostPort = hostPort;
    
    this.registry.set(sandboxId, record);

    console.log(`[SandboxManager] Created sandbox: ${sandboxId} (${language}${templateId ? `, template: ${templateId}` : ''}${hostPort ? `, port: ${hostPort}` : ''})`);

    return this.toResponse(record);
  }

  /**
   * Kill a sandbox by it public ID.
   * Clears the timeout so it doesnt fire after manual kill.
   */
  async kill(sandboxId: string): Promise<void> {
    const record = this.registry.get(sandboxId);
    if (!record) throw new SandboxNotFoundError(sandboxId);
    if (record.status === "killing" || record.status === "dead") return; // idempotent

    record.status = "killing";
    clearTimeout(record.timeoutTimer); // prevent double-kill

    await this.docker.killContainer(record.containerId);
    this.registry.delete(sandboxId);
    console.log(`[SandboxManager] Killed sandbox: ${sandboxId}`);
  }

  /**
   * Get a sandbox record. Used by the exec engine in Phase 3.
   */
  get(sandboxId: string): SandboxRecord {
    const record = this.registry.get(sandboxId);
    if (!record) throw new SandboxNotFoundError(sandboxId);
    if (record.status === "dead") throw new SandboxNotFoundError(sandboxId);
    return record;
  }

  /**
   * Extend the timeout for a sandbox. Resets the auto-kill timer.
   * Used by heartbeat system to keep sandbox alive while user is active.
   */
  extendTimeout(sandboxId: string, additionalMs?: number): ExtendTimeoutResponse {
    const record = this.registry.get(sandboxId);
    if (!record) throw new SandboxNotFoundError(sandboxId);
    if (record.status !== "running") {
      throw new SandboxNotFoundError(sandboxId);
    }

    // Web app containers don't have auto-kill, just return current state
    if (record.exposedPort && !record.timeoutTimer) {
      console.log(`[SandboxManager] Web app sandbox ${sandboxId} - no timeout to extend`);
      return {
        sandboxId: record.id,
        timeoutAt: record.timeoutAt.toISOString(),
        extensionMs: 0,
      };
    }

    const extensionMs = Math.min(
      additionalMs ?? config.sandbox.defaultTimeoutMs,
      config.sandbox.maxTimeoutMs,
    );

    if (record.timeoutTimer) {
      clearTimeout(record.timeoutTimer);
      console.log(`[SandboxManager] Cleared old timer for ${sandboxId}`);
    }

    const newTimeoutAt = new Date(Date.now() + extensionMs);
    record.timeoutAt = newTimeoutAt;

    const newTimer = setTimeout(async () => {
      console.log(
        `[SandboxManager] Auto-killing sandbox: ${sandboxId} (timeout)`,
      );
      await this.kill(sandboxId).catch((err) => {
        console.error(
          `[SandboxManager] Auto-kill failed for ${sandboxId}:`,
          err,
        );
      });
    }, extensionMs);

    newTimer.unref();
    record.timeoutTimer = newTimer;

    console.log(
      `[SandboxManager] Extended timeout for ${sandboxId} by ${extensionMs}ms`,
    );

    return {
      sandboxId: record.id,
      timeoutAt: newTimeoutAt.toISOString(),
      extensionMs,
    };
  }

  /**
   * On server startup, kill any orphaned containers from a previous crash.
   */
  async cleanupOrphans(): Promise<void> {
    const orphans = await this.docker.listOrphanContainers();
    if (orphans.length === 0) return;

    console.log(
      `[SandboxManager] cleaning up ${orphans.length} orphaned containers`,
    );
    await Promise.allSettled(
      orphans.map((id) => this.docker.killContainer(id)),
    );
  }

  private toResponse(record: SandboxRecord): createSandboxResponse {
    const response: createSandboxResponse = {
      sandboxId: record.id,
      language: record.language,
      status: record.status,
      createdAt: record.createdAt.toISOString(),
      timeoutAt: record.timeoutAt.toISOString(),
    };

    // Add URL if port is exposed
    if (record.hostPort) {
      response.hostPort = record.hostPort;
      response.url = `http://localhost:${record.hostPort}`;
    }

    return response;
  }
}

// --- Custom Errors ---
// Types errors let route handlers return the right HTTP status
// without mixing business logic into HTTP handling.

export class SandboxNotFoundError extends Error {
  constructor(sandboxId: string) {
    super(`Sandbox not found: ${sandboxId}`);
    this.name = "SandboxNotFoundError";
  }
}

export class SandboxLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SandboxLimitError";
  }
}
