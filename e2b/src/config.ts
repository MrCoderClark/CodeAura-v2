import dotenv from "dotenv";

dotenv.config();

function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing environment variable: ${key}`);
  }
  return value;
}

function opptionalEnv(key: string, fallback: string): string {
  return process.env[key] ?? fallback;
}

export const config = {
  port: parseInt(opptionalEnv("PORT", "3000")),
  apiKey: requireEnv("SANDBOX_API_KEY"),

  docker: {
    socketPath: opptionalEnv(
      "DOCKER_SOCKET_PATH",
      process.platform === "win32"
        ? "//./pipe/docker_engine"
        : "/var/run/docker.sock",
    ),
  },

  sandbox: {
    // Coding apps need longer timeouts - 30 min max, 10 min default
    maxTimeoutMs: parseInt(opptionalEnv("SANDBOX_MAX_TIMEOUT_MS", "1800000"), 10),
    defaultTimeoutMs: parseInt(
      opptionalEnv("SANDBOX_DEFAULT_TIMEOUT_MS", "600000"),
      10,
    ),

    memoryLimitBytes: parseInt(
      opptionalEnv("SANDBOX_MEMORY_LIMIT_BYTES", String(1024 * 1024 * 1024)), // 1GB for Next.js
      10,
    ),
    cpuPeriod: 100000,
    cpuQuota: 50000,
    maxConcurrent: parseInt(opptionalEnv("SANDBOX_MAX_CONCURRENT", "10"), 10),
  },
} as const;
