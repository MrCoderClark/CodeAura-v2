/**
 * Sandbox Templates
 * 
 * Templates define pre-configured sandbox environments with specific
 * Docker images, startup commands, and pre-installed packages.
 */

export interface SandboxTemplate {
  id: string;
  name: string;
  description: string;
  image: string;
  command: string[];
  // Optional setup commands to run after container starts
  setupCommands?: string[];
  // Environment variables
  env?: Record<string, string>;
  // Working directory
  workDir?: string;
  // Port to expose (for web apps)
  exposedPort?: number;
  // Enable network access (required for npm install, web servers)
  networkEnabled?: boolean;
}

// Base templates
export const templates: Record<string, SandboxTemplate> = {
  // Node.js templates
  "node": {
    id: "node",
    name: "Node.js 20",
    description: "Node.js 20 with npm",
    image: "node:20-alpine",
    command: ["sleep", "infinity"],
    workDir: "/sandbox",
  },
  "node-typescript": {
    id: "node-typescript",
    name: "Node.js + TypeScript",
    description: "Node.js 20 with TypeScript and ts-node",
    image: "node:20-alpine",
    command: ["sleep", "infinity"],
    setupCommands: [
      "npm init -y",
      "npm install -g typescript ts-node @types/node",
    ],
    workDir: "/sandbox",
  },
  "nextjs": {
    id: "nextjs",
    name: "Next.js",
    description: "Next.js development environment with dev server",
    image: "node:20-alpine",
    command: ["sleep", "infinity"],
    setupCommands: [
      // Create package.json with Next.js scripts
      `cat > /sandbox/package.json << 'EOF'
{
  "name": "sandbox",
  "version": "1.0.0",
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start"
  }
}
EOF`,
      // Pre-install Next.js and TypeScript to avoid auto-install crashes
      "npm install next react react-dom typescript @types/react @types/node",
    ],
    workDir: "/sandbox",
    exposedPort: 3000,
    networkEnabled: true,
  },

  // Python templates
  "python": {
    id: "python",
    name: "Python 3.12",
    description: "Python 3.12 with pip",
    image: "python:3.12-alpine",
    command: ["sleep", "infinity"],
    workDir: "/sandbox",
  },
  "python-data": {
    id: "python-data",
    name: "Python Data Science",
    description: "Python with pandas, numpy, matplotlib",
    image: "python:3.12-slim",
    command: ["sleep", "infinity"],
    setupCommands: [
      "pip install pandas numpy matplotlib jupyter",
    ],
    workDir: "/sandbox",
  },
  "python-web": {
    id: "python-web",
    name: "Python Web (FastAPI)",
    description: "Python with FastAPI and uvicorn",
    image: "python:3.12-alpine",
    command: ["sleep", "infinity"],
    setupCommands: [
      "pip install fastapi uvicorn",
    ],
    workDir: "/sandbox",
  },

  // Bash/Shell templates
  "bash": {
    id: "bash",
    name: "Bash Shell",
    description: "Alpine Linux with bash",
    image: "alpine:3.19",
    command: ["sleep", "infinity"],
    setupCommands: [
      "apk add --no-cache bash curl jq",
    ],
    workDir: "/sandbox",
  },

  // Full development environment
  "full-stack": {
    id: "full-stack",
    name: "Full Stack Dev",
    description: "Node.js + Python + common tools",
    image: "node:20-bookworm",
    command: ["sleep", "infinity"],
    setupCommands: [
      "apt-get update && apt-get install -y python3 python3-pip git curl",
      "npm install -g typescript ts-node",
    ],
    workDir: "/sandbox",
  },
};

export function getTemplate(templateId: string): SandboxTemplate | undefined {
  return templates[templateId];
}

export function listTemplates(): SandboxTemplate[] {
  return Object.values(templates);
}

// Map legacy language types to template IDs
export function languageToTemplateId(language: string): string {
  const mapping: Record<string, string> = {
    node: "node",
    python: "python",
    bash: "bash",
  };
  return mapping[language] || "node";
}
