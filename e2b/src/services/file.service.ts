import Docker from "dockerode";
import { Readable } from "stream";
import * as tar from "tar-stream";
import { config } from "../config.js";

export class FileService {
  private docker: Docker;

  constructor() {
    this.docker = new Docker({ socketPath: config.docker.socketPath });
  }

  async writeFile(
    containerId: string,
    destPath: string,
    content: Buffer,
  ): Promise<void> {
    const container = this.docker.getContainer(containerId);

    const lastSlash = destPath.lastIndexOf("/");
    const dir = lastSlash >= 0 ? destPath.slice(0, lastSlash) || "/" : "/tmp";
    const file = lastSlash >= 0 ? destPath.slice(lastSlash + 1) : destPath;

    await this.execInContainer(containerId, ["mkdir", "-p", dir]);
    const tarBuffer = await packetIntoTar(file, content);
    await container.putArchive(tarBuffer, { path: dir });
  }

  async readFile(containerId: string, srcPath: string): Promise<Buffer> {
    const container = this.docker.getContainer(containerId);

    // getArchive() returns a tar stream containing trhe requested path
    const archiveStream = await container.getArchive({ path: srcPath });

    // Extract the first file from the tar stream and return its content.
    return extractFirstFileFromTar(archiveStream);
  }

  async deleteFile(containerId: string, targetPath: string): Promise<void> {
    await this.execInContainer(containerId, ["rm", "-rf", targetPath]);
  }

  async listFiles(containerId: string, dirPath: string): Promise<string[]> {
    const result = await this.execInContainer(containerId, [
      "ls",
      "-la",
      dirPath,
    ]);
    return result
      .split("\n")
      .map((f) => f.trim())
      .filter((f) => f && f !== "." && f !== "..");
  }

  private async execInContainer(
    containerId: string,
    cmd: string[],
  ): Promise<string> {
    const container = this.docker.getContainer(containerId);
    const exec = await container.exec({
      Cmd: cmd,
      AttachStdout: true,
      AttachStderr: true,
    });

    const stream = await exec.start({ hijack: true, stdin: false });

    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let buffer = Buffer.alloc(0);

      stream.on("data", (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);

        // Parse Docker's multiplexed stream (same 8-byte header protocol)
        while (buffer.length >= 8) {
          const payloadLength = buffer.readUInt32BE(4);
          if (buffer.length < 8 + payloadLength) break;
          const payload = buffer.slice(8, 8 + payloadLength);
          buffer = buffer.slice(8 + payloadLength);
          chunks.push(payload);
        }
      });

      stream.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
      stream.on("error", reject);
    });
  }
}

function packetIntoTar(filename: string, content: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pack = tar.pack();
    const chunks: Buffer[] = [];

    pack.entry({ name: filename, size: content.length }, content, (err) => {
      if (err) return reject(err);
      pack.finalize();
    });

    pack.on("data", (chunk: Buffer) => chunks.push(chunk));
    pack.on("end", () => resolve(Buffer.concat(chunks)));
    pack.on("error", reject);
  });
}

function extractFirstFileFromTar(
  stream: NodeJS.ReadableStream,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const extract = tar.extract();
    let resolved = false;

    extract.on("entry", (header, entryStream, next) => {
      // Only care about the first regular
      if (header.type === "file" && !resolved) {
        const chunks: Buffer[] = [];
        entryStream.on("data", (chunk: Buffer) => chunks.push(chunk));
        entryStream.on("end", () => {
          resolved = true;
          resolve(Buffer.concat(chunks));
          next();
        });
        entryStream.on("error", reject);
      } else {
        // Skip non-file entries (directories, symlinks, etc.)
        entryStream.resume();
        next();
      }
    });

    extract.on("finish", () => {
      if (!resolved) reject(new Error("No file found in archive"));
    });

    extract.on("error", reject);

    // Pipe the Docker archive stream into the tar extractor
    if (stream instanceof Readable) {
      stream.pipe(extract);
    } else {
      // Docker returns a raw stream - wrap it
      const readable = new Readable().wrap(stream as NodeJS.ReadableStream);
    }
  });
}

export class FileNotFoundError extends Error {
  constructor(path: string) {
    super(`File not found in container: ${path}`);
    this.name = "FileNotFoundError";
  }
}
