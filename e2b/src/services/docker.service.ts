import Docker from "dockerode";
import { config } from "../config.js";
import type { SandboxLanguage } from "../types/sandbox.types.js";
import { getTemplate, languageToTemplateId, type SandboxTemplate } from "../templates/index.js";

// Legacy mappings (kept for backward compatibility)
const LANGUAGES_IMAGES: Record<SandboxLanguage, string> = {
  node: "node:20-alpine",
  python: "python:3.12-alpine",
  bash: "alpine:3.19",
};

const LANGUAGES_COMMANDS: Record<SandboxLanguage, string[]> = {
  node: ["sleep", "infinity"],
  python: ["sleep", "infinity"],
  bash: ["sleep", "infinity"],
};

const MIN_NEXTJS_MEMORY_BYTES = 1024 * 1024 * 1024; // 1GB

export interface SpawnedContainer {
  containerId: string;
  exposedPort?: number;
  hostPort?: number;
}

export class DockerService {
  private docker: Docker;

  constructor() {
    this.docker = new Docker({ socketPath: config.docker.socketPath });
  }

  async ensureImage(language: SandboxLanguage): Promise<void> {
    const image = LANGUAGES_IMAGES[language];

    try {
      await this.docker.getImage(image).inspect();
    } catch {
      console.log(`[DockerService] Pulling image: ${image}`);
      await new Promise<void>((resolve, reject) => {
        this.docker.pull(
          image,
          (err: Error | null, stream: NodeJS.ReadableStream) => {
            if (err) return reject(err);
            this.docker.modem.followProgress(stream, (err) => {
              if (err) return reject(err);
              resolve();
            });
          },
        );
      });
      console.log(`[DockerService] Image read: ${image}`);
    }
  }

  async spawnContainer(
    language: SandboxLanguage,
    sandboxId: string,
    templateId?: string,
  ): Promise<SpawnedContainer> {
    // Get template or use legacy language mapping
    const template = templateId 
      ? getTemplate(templateId) 
      : getTemplate(languageToTemplateId(language));
    
    const image = template?.image || LANGUAGES_IMAGES[language];
    const cmd = template?.command || LANGUAGES_COMMANDS[language];
    const exposedPort = template?.exposedPort;
    const networkEnabled = template?.networkEnabled || false;

    await this.ensureImageByName(image);

    // Build port bindings if needed - let Docker assign the host port automatically
    const portBindings: Record<string, { HostIp: string; HostPort: string }[]> = {};
    const exposedPorts: Record<string, object> = {};
    
    if (exposedPort) {
      const portKey = `${exposedPort}/tcp`;
      exposedPorts[portKey] = {};
      // Empty HostPort lets Docker assign an available port automatically
      portBindings[portKey] = [{ HostIp: "127.0.0.1", HostPort: "" }];
    }

    const configuredMemoryLimit = config.sandbox.memoryLimitBytes;
    const memoryLimitBytes =
      template?.id === "nextjs" && configuredMemoryLimit < MIN_NEXTJS_MEMORY_BYTES
        ? MIN_NEXTJS_MEMORY_BYTES
        : configuredMemoryLimit;
    console.log(
      `[DockerService] memoryLimitBytes=${memoryLimitBytes} configured=${configuredMemoryLimit} env=${process.env.SANDBOX_MEMORY_LIMIT_BYTES ?? "<unset>"}`,
    );
    const container = await this.docker.createContainer({
      Image: image,
      Cmd: cmd,
      Env: template?.env ? Object.entries(template.env).map(([k, v]) => `${k}=${v}`) : undefined,
      WorkingDir: template?.workDir || "/sandbox",
      ExposedPorts: Object.keys(exposedPorts).length > 0 ? exposedPorts : undefined,

      Labels: {
        "e2b.sandbox": "true",
        "e2b.sandbox.id": sandboxId,
        "e2b.sandbox.language": language,
        "e2b.sandbox.template": templateId || languageToTemplateId(language),
      },
      HostConfig: {
        // --- ISOLATION ---
        NetworkMode: networkEnabled ? "bridge" : "none",
        ReadonlyRootfs: false, // Need writable for npm install, etc.
        AutoRemove: true,

        // --- PORT BINDINGS ---
        PortBindings: Object.keys(portBindings).length > 0 ? portBindings : undefined,

        // --- RESOURCE LIMITS ---
        Memory: memoryLimitBytes,
        MemorySwap: memoryLimitBytes,
        CpuPeriod: config.sandbox.cpuPeriod,
        CpuQuota: config.sandbox.cpuQuota,

        // ---SECURITY ---
        SecurityOpt: ["no-new-privileges"],
        CapDrop: ["ALL"],
        CapAdd: networkEnabled ? ["NET_BIND_SERVICE"] : undefined,

        // Writable temp dir so code can write intermediate files.
        // TmpFs is in memory only - never touches the host disk.
        Tmpfs: {
          "/tmp": "rw,noexec,nosuid,size=64m",
        },
      },
    });

    await container.start();

    // Get the actual assigned host port after container starts
    let hostPort: number | undefined;
    if (exposedPort) {
      const containerInfo = await container.inspect();
      const portKey = `${exposedPort}/tcp`;
      const portBinding = containerInfo.NetworkSettings?.Ports?.[portKey]?.[0];
      if (portBinding?.HostPort) {
        hostPort = parseInt(portBinding.HostPort, 10);
      }
    }

    // Run setup commands if template has them
    if (template?.setupCommands && template.setupCommands.length > 0) {
      console.log(`[DockerService] Running ${template.setupCommands.length} setup commands for template: ${template.id}`);
      for (let i = 0; i < template.setupCommands.length; i++) {
        const cmd = template.setupCommands[i]!;
        console.log(`[DockerService]   [${i + 1}/${template.setupCommands.length}] ${cmd.substring(0, 50)}...`);
        await this.execInContainer(container.id, cmd);
      }
      console.log(`[DockerService] Setup complete for template: ${template.id}`);
    }

    console.log(`[DockerService] Container started: ${container.id.substring(0, 12)}, hostPort: ${hostPort || 'none'}`);

    const result: SpawnedContainer = { containerId: container.id };
    if (exposedPort !== undefined) result.exposedPort = exposedPort;
    if (hostPort !== undefined) result.hostPort = hostPort;
    
    return result;
  }

  private async ensureImageByName(image: string): Promise<void> {
    try {
      await this.docker.getImage(image).inspect();
    } catch {
      console.log(`[DockerService] Pulling image: ${image}`);
      await new Promise<void>((resolve, reject) => {
        this.docker.pull(
          image,
          (err: Error | null, stream: NodeJS.ReadableStream) => {
            if (err) return reject(err);
            this.docker.modem.followProgress(stream, (err) => {
              if (err) return reject(err);
              resolve();
            });
          },
        );
      });
      console.log(`[DockerService] Image ready: ${image}`);
    }
  }

  private async execInContainer(containerId: string, command: string): Promise<void> {
    const container = this.docker.getContainer(containerId);
    const exec = await container.exec({
      Cmd: ["sh", "-c", command],
      AttachStdout: true,
      AttachStderr: true,
    });
    
    await new Promise<void>((resolve, reject) => {
      exec.start({ hijack: true, stdin: false }, (err, stream) => {
        if (err) return reject(err);
        if (!stream) return resolve();
        
        stream.on("end", resolve);
        stream.on("error", reject);
        // Consume the stream
        stream.resume();
      });
    });
  }

  async killContainer(containerId: string, graceful = true): Promise<void> {
    try {
      const container = this.docker.getContainer(containerId);

      if (graceful) {
        try {
          await container.kill({ signal: "SIGTERM" });
          await this.waitForStop(container, 5000);
        } catch {
          await container.kill({ signal: "SIGKILL" });
        }
      } else {
        await container.kill({ signal: "SIGKILL" });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (
        !message.includes("No such container") &&
        !message.includes("is not running")
      ) {
        throw err;
      }
    }
  }

  private async waitForStop(
    container: Docker.Container,
    timeoutMs: number,
  ): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const info = await container.inspect();
        if (!info.State.Running) return;
      } catch {
        return;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("Container did not stop in time");
  }

  async listOrphanContainers(): Promise<string[]> {
    const containers = await this.docker.listContainers({
      filters: { label: ["e2b.sandbox=true"] },
    });

    return containers.map((c) => c.Id);
  }
}
