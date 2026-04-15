/**
 * E2B Sandbox Client
 * Connects to the local e2b sandbox service
 */

const E2B_API_URL = process.env.E2B_API_URL || "http://localhost:3000";
const E2B_API_KEY = process.env.E2B_API_KEY || "";

export type SandboxLanguage = "node" | "python" | "bash";

export interface Sandbox {
  sandboxId: string;
  language: SandboxLanguage;
  status: "creating" | "running" | "killing" | "dead";
  createdAt: string;
  timeoutAt: string;
  // For web apps with exposed ports
  url?: string;
  hostPort?: number;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
}

async function e2bFetch<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const res = await fetch(`${E2B_API_URL}${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": E2B_API_KEY,
      ...options.headers,
    },
  });

  if (!res.ok) {
    const error = await res.json().catch(() => ({ error: "Unknown error" }));
    throw new Error(error.error || `E2B API error: ${res.status}`);
  }

  return res.json();
}

export interface SandboxTemplate {
  id: string;
  name: string;
  description: string;
  image: string;
}

/**
 * List available templates
 */
export async function listTemplates(): Promise<{ templates: SandboxTemplate[] }> {
  return e2bFetch<{ templates: SandboxTemplate[] }>("/templates");
}

/**
 * Create a new sandbox container
 */
export async function createSandbox(
  language: SandboxLanguage = "node",
  timeoutMs?: number,
  templateId?: string
): Promise<Sandbox> {
  return e2bFetch<Sandbox>("/sandbox", {
    method: "POST",
    body: JSON.stringify({ language, timeoutMs, templateId }),
  });
}

/**
 * Get sandbox info
 */
export async function getSandbox(sandboxId: string): Promise<Sandbox> {
  return e2bFetch<Sandbox>(`/sandbox/${sandboxId}`);
}

/**
 * Kill a sandbox
 */
export async function killSandbox(sandboxId: string): Promise<void> {
  await e2bFetch(`/sandbox/${sandboxId}`, { method: "DELETE" });
}

/**
 * Extend sandbox timeout (keep-alive)
 */
export async function extendSandbox(
  sandboxId: string,
  timeoutMs?: number
): Promise<{ sandboxId: string; timeoutAt: string; extensionMs: number }> {
  return e2bFetch(`/sandbox/${sandboxId}/extend`, {
    method: "POST",
    body: JSON.stringify({ timeoutMs }),
  });
}

/**
 * Execute code in a sandbox (blocking, waits for result)
 */
export async function execCode(
  sandboxId: string,
  code: string,
  timeoutMs?: number
): Promise<ExecResult> {
  return e2bFetch<ExecResult>(`/sandbox/${sandboxId}/exec`, {
    method: "POST",
    body: JSON.stringify({ code, timeoutMs }),
  });
}

/**
 * Check if sandbox exists and is running
 */
export async function isSandboxAlive(sandboxId: string): Promise<boolean> {
  try {
    const sandbox = await getSandbox(sandboxId);
    return sandbox.status === "running";
  } catch {
    return false;
  }
}

/**
 * Get or create a sandbox, reusing existing if still alive
 */
export async function getOrCreateSandbox(
  existingSandboxId: string | null,
  language: SandboxLanguage = "node",
  timeoutMs = 300000, // 5 minutes default
  templateId?: string
): Promise<Sandbox> {
  // Try to reuse existing sandbox
  if (existingSandboxId) {
    try {
      const sandbox = await getSandbox(existingSandboxId);
      if (sandbox.status === "running") {
        // Extend timeout to keep it alive
        await extendSandbox(existingSandboxId, timeoutMs);
        return sandbox;
      }
    } catch {
      // Sandbox doesn't exist or is dead, create new one
    }
  }

  // Create new sandbox
  return createSandbox(language, timeoutMs, templateId);
}
