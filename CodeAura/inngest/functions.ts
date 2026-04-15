// src/inngest/functions.ts
import { inngest } from "./client"
import {
  createSandbox,
  execCode,
} from "@/lib/e2b-client"
import { PROMPT } from "./prompt"
import { createHash } from "crypto"
import { db } from "@/lib/db."

// Tool definitions for OpenAI function calling format
const TOOLS = [
  {
    type: "function" as const,
    function: {
      name: "terminal",
      description: "Run a shell command in the sandbox. Use this to install packages (npm install), run scripts, or execute any terminal command.",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "The shell command to execute" },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "createOrUpdateFiles",
      description: "Create or update files in the sandbox. Use this to write code files.",
      parameters: {
        type: "object",
        properties: {
          files: {
            type: "array",
            items: {
              type: "object",
              properties: {
                path: { type: "string", description: "File path relative to /sandbox" },
                content: { type: "string", description: "File content" },
              },
              required: ["path", "content"],
            },
          },
        },
        required: ["files"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "startDevServer",
      description: "Start the Next.js dev server and return the URL. Call this after creating all files.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "scaffoldNextApp",
      description: "Scaffold a full Next.js app with create-next-app. Use this for complex apps that need routing, API routes, middleware, auth, etc.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  },
]

// Ollama native /api/chat tool call format
type OllamaToolCall = {
  function: {
    name: string
    arguments: Record<string, unknown> | string
  }
}

// Execute a tool and return the result
async function executeTool(
  toolName: string,
  args: Record<string, unknown>,
  sandboxId: string,
  sandboxUrl: string | null
): Promise<string> {
  console.log(`[Tool] Executing ${toolName} with args:`, JSON.stringify(args).substring(0, 100))

  try {
    switch (toolName) {
      case "terminal": {
        const command = args.command as string
        if (!command) {
          return "Error: No command provided"
        }
        console.log(`[Tool] Running command: ${command.substring(0, 50)}...`)
        const result = await execCode(sandboxId, command)
        if (result.exitCode !== 0) {
          return `Command failed (exit ${result.exitCode}):\n${result.stderr}`
        }
        return result.stdout || "(no output)"
      }

      case "createOrUpdateFiles": {
        // LLM may return files as a JSON string or as an array — handle both
        let files = args.files as Array<{ path: string; content: string }> | string
        if (typeof files === "string") {
          try { files = JSON.parse(files) } catch { return "Error: Invalid files JSON" }
        }
        if (!Array.isArray(files)) return `Error: files must be an array, got ${typeof files}: ${JSON.stringify(files).substring(0, 100)}`
        const results: string[] = []
        for (const file of files) {
          if (!file || typeof file !== "object" || !file.path || !file.content) {
            console.log(`[Tool] Skipping invalid file entry:`, JSON.stringify(file).substring(0, 100))
            continue
          }
          const cmd = `mkdir -p "$(dirname /sandbox/${file.path})" && cat > /sandbox/${file.path} << 'EOFCONTENT'
${file.content}
EOFCONTENT`
          const result = await execCode(sandboxId, cmd)
          results.push(result.exitCode === 0 ? `Created: ${file.path}` : `Failed: ${file.path}: ${result.stderr}`)
        }
        const hasAppFile = files.some((file) => file.path.startsWith("app/"))
        const hasLayoutFile = files.some((file) => /^app\/layout\.(tsx|jsx|js)$/.test(file.path))
        if (hasAppFile && !hasLayoutFile) {
          const layoutCmd = `if [ ! -f /sandbox/app/layout.tsx ] && [ ! -f /sandbox/app/layout.jsx ] && [ ! -f /sandbox/app/layout.js ]; then \
  mkdir -p /sandbox/app && cat > /sandbox/app/layout.tsx << 'EOFCONTENT'\nexport default function RootLayout({ children }) {\n  return (\n    <html lang=\"en\">\n      <body>{children}</body>\n    </html>\n  )\n}\nEOFCONTENT\nfi`
          const layoutResult = await execCode(sandboxId, layoutCmd)
          results.push(
            layoutResult.exitCode === 0
              ? "Ensured: app/layout.tsx"
              : `Failed: app/layout.tsx: ${layoutResult.stderr}`,
          )
        }
        return results.join("\n")
      }

      case "scaffoldNextApp": {
        const cmd = [
          "rm -rf /sandbox/node_modules /sandbox/package.json /sandbox/package-lock.json /sandbox/app /sandbox/pages /sandbox/src /sandbox/public /sandbox/tsconfig.json /sandbox/next.config.*",
          "npx create-next-app@latest /sandbox --yes --ts --eslint --app --import-alias \"@/*\"",
        ].join(" && ")
        const result = await execCode(sandboxId, cmd)
        if (result.exitCode !== 0) {
          return `Scaffold failed (exit ${result.exitCode}):\n${result.stderr}`
        }
        return result.stdout || "Scaffolded Next.js app"
      }

      case "startDevServer": {
        if (!sandboxUrl) return "Error: No URL available"
        // Bind to 0.0.0.0 so it's accessible from outside the container
        await execCode(
          sandboxId,
          "cd /sandbox && nohup npm run dev -- -H 0.0.0.0 > /tmp/server.log 2>&1 & echo $! > /tmp/server.pid",
        )
        await new Promise(r => setTimeout(r, 8000)) // Give Next.js more time to compile
        // Check if server started
        const logResult = await execCode(sandboxId, "cat /tmp/server.log | tail -20")
        console.log(`[startDevServer] Server log:\n${logResult.stdout}`)
        if (logResult.stdout.includes("Ready") || logResult.stdout.includes("started")) {
          return `Dev server started! Access at: ${sandboxUrl}`
        }
        return `Dev server starting... Log:\n${logResult.stdout}\n\nAccess at: ${sandboxUrl}`
      }

      default:
        return `Unknown tool: ${toolName}`
    }
  } catch (error) {
    return `Tool error: ${error}`
  }
}

export const codeAgentFunction = inngest.createFunction(
  {
    id: "code-agent",
    triggers: [{ event: "code-agent/codeAgent.run" }],
    timeouts: { finish: "10m" },
    concurrency: { limit: 1 },
  },
  async ({ event, step }) => {
    const templateId = (event.data.templateId as string) || "nextjs"
    const message = event.data.message as string

    // Routing: only use tools for coding/webdev-related requests
    const forceCoding = event.data.forceCoding === true
    const forceChat = event.data.forceChat === true
    const forceScaffold = event.data.forceScaffold === true
    const codePatterns: RegExp[] = [
      /```/, // code fences
      /\.(tsx|ts|jsx|js|css|html|md|json|yml|yaml)\b/i, // file extensions
      /\b(app|website|landing|component|page|layout|react|next|tailwind|css|html|typescript|javascript|node|express|api|endpoint|database|sql|prisma|npm|pnpm|yarn|docker|container|bug|error|stack trace|compile|build)\b/i,
      /\b(create|make|generate|write|code|implement|develop|deploy|scaffold|design|style)\b/i, // intent verbs
      /hello.?world/i, // classic coding test
      /\b(frontend|backend|fullstack|project|template|form|login|signup|dashboard|navbar|sidebar|header|footer|section|todo|counter|calculator|portfolio|blog)\b/i, // common app types
    ]
    const scaffoldPatterns: RegExp[] = [
      /\b(api|route|routes|middleware|auth|oauth|session|database|prisma|sql|schema|server actions|server|edge|next\.config)\b/i,
    ]
    const needsCoding = forceCoding || (!forceChat && codePatterns.some((pattern) => pattern.test(message)))
    const needsScaffold = forceScaffold || scaffoldPatterns.some((pattern) => pattern.test(message))

    if (!needsCoding) {
      // Simple chat - direct Ollama native API
      console.log(`[CodeAgent] Using Chat Agent`)
      const chatResult = await step.run("chat-response", async () => {
        const res = await fetch("http://100.105.154.6:11434/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: "gemma4:e2b",
            messages: [
              { role: "system", content: "You are a friendly, helpful assistant. Keep responses concise." },
              { role: "user", content: message },
            ],
            stream: false,
            options: { temperature: 0, num_predict: 1024, num_ctx: 4096 },
          }),
        })
        const data = await res.json()
        return data?.message?.content as string | null
      })

      await step.run("save-chat-to-db", async () => {
        await db.message.create({
          data: {
            content: chatResult || "Sorry, I could not generate a response.",
            role: "ASSISTANT",
            type: chatResult ? "RESULT" : "ERROR",
            projectId: event.data.projectId as string,
          },
        })
      })

      return { sandboxId: null, sandboxUrl: null, response: chatResult }
    }

    // Coding task - create sandbox first (persisted by step.run)
    console.log(`[CodeAgent] Using Coding Agent - creating sandbox...`)

    const sandbox = await step.run("create-sandbox", async () => {
      const sb = await createSandbox("node", 600000, templateId)
      return { sandboxId: sb.sandboxId, url: sb.url || null }
    })

    console.log(`[CodeAgent] Sandbox ready: ${sandbox.sandboxId}, URL: ${sandbox.url}`)

    // Agent loop - keep calling LLM until no more tool calls
    const messages: Array<{ role: string; content?: string; tool_calls?: unknown[]; tool_call_id?: string; name?: string }> = [
      { role: "system", content: PROMPT },
      { role: "user", content: message },
    ]

    let iteration = 0
    const maxIterations = 10
    let hasInstalledDeps = false
    let hasCreatedFiles = false
    let hasStartedServer = false
    let hasScaffolded = false

    const OLLAMA_BASE = "http://100.105.154.6:11434"
    // const OLLAMA_MODEL = "llama3.1:8b"
    // const OLLAMA_MODEL = "qwen2.5-coder:7b"
    const OLLAMA_MODEL = "gemma4:e2b"

    while (iteration < maxIterations) {
      iteration++
      console.log(`[CodeAgent] Iteration ${iteration} starting with ${messages.length} messages`)

      const inferStart = Date.now()
      const messagesHash = createHash("sha1")
        .update(JSON.stringify(messages))
        .digest("hex")
        .slice(0, 8)

      // Call Ollama native /api/chat — no Inngest AI layer, no OpenAI compat issues
      const ollamaResult = await step.run(`ollama-${iteration}-${messagesHash}`, async () => {
        const res = await fetch(`${OLLAMA_BASE}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: OLLAMA_MODEL,
            messages: messages,
            tools: TOOLS,
            stream: false,
            options: {
              temperature: 0,
              num_predict: 4096,
              num_ctx: 8192,
            },
          }),
        })
        if (!res.ok) {
          const errText = await res.text()
          console.error(`[Ollama] HTTP ${res.status}: ${errText.substring(0, 200)}`)
          return null
        }
        const data = await res.json()
        return data as { message: { role: string; content: string; tool_calls?: OllamaToolCall[] } }
      })
      console.log(`[CodeAgent] LLM inference took ${Date.now() - inferStart}ms`)

      const assistantMessage = ollamaResult?.message
      if (!assistantMessage) {
        console.log(`[CodeAgent] No response from model`)
        break
      }

      console.log(`[CodeAgent] Response:`, JSON.stringify(assistantMessage).substring(0, 300))
      let toolCalls = (assistantMessage.tool_calls ?? []) as OllamaToolCall[]

      // Fallback: if model wrote tool call as text in content (e.g. qwen2.5-coder), parse it
      if (toolCalls.length === 0 && assistantMessage.content) {
        const content = assistantMessage.content.trim()
        const knownTools = ["terminal", "createOrUpdateFiles", "startDevServer", "scaffoldNextApp"]
        const nameMatch = content.match(/"name"\s*:\s*"(\w+)"/)
        if (nameMatch && knownTools.includes(nameMatch[1])) {
          const toolName = nameMatch[1]
          console.log(`[CodeAgent] No native tool_calls, attempting to parse ${toolName} from content`)

          if (toolName === "createOrUpdateFiles") {
            // Extract files array — model may use JS backticks instead of JSON strings
            const filesArr: Array<{ path: string; content: string }> = []
            // Match each file object: { "path": "...", "content": `...` } or { "path": "...", "content": "..." }
            const filePattern = /"path"\s*:\s*"([^"]+)"\s*,\s*"content"\s*:\s*(?:`([\s\S]*?)`|"((?:[^"\\]|\\.)*)")/g
            let m
            while ((m = filePattern.exec(content)) !== null) {
              filesArr.push({ path: m[1], content: m[2] ?? m[3] ?? "" })
            }
            if (filesArr.length > 0) {
              toolCalls = [{ function: { name: toolName, arguments: { files: filesArr } } }]
              console.log(`[CodeAgent] Parsed ${filesArr.length} files from content for ${toolName}`)
            } else {
              console.log(`[CodeAgent] Could not extract files from content`)
            }
          } else if (toolName === "terminal") {
            const cmdMatch = content.match(/"command"\s*:\s*"((?:[^"\\]|\\.)*)"/)
            if (cmdMatch) {
              toolCalls = [{ function: { name: toolName, arguments: { command: cmdMatch[1] } } }]
              console.log(`[CodeAgent] Parsed terminal command from content`)
            }
          } else {
            // startDevServer / scaffoldNextApp — no args needed
            toolCalls = [{ function: { name: toolName, arguments: {} } }]
            console.log(`[CodeAgent] Parsed ${toolName} from content (no args)`)
          }
        }
      }

      console.log(`[CodeAgent] Tool calls present:`, toolCalls.length > 0, toolCalls.length)

      // Add assistant message to history
      const assistantMsg: Record<string, unknown> = {
        role: "assistant",
        content: assistantMessage.content ?? "",
      }
      if (toolCalls.length > 0) {
        assistantMsg.tool_calls = toolCalls
      }
      messages.push(assistantMsg as any)

      // Check if there are tool calls
      if (toolCalls.length === 0) {
        console.log(`[CodeAgent] No tool calls, agent finished`)
        break
      }

      // Execute each tool call
      for (let ti = 0; ti < toolCalls.length; ti++) {
        const toolCall = toolCalls[ti]
        const toolName = toolCall.function.name
        // Ollama native returns arguments as object; OpenAI compat returns string
        const toolArgs = typeof toolCall.function.arguments === "string"
          ? JSON.parse(toolCall.function.arguments || "{}")
          : (toolCall.function.arguments ?? {})

        const callId = `${iteration}-${ti}-${toolName}`
        console.log(`[CodeAgent] Executing tool: ${toolName}`)
        const toolStart = Date.now()
        const toolResult = await step.run(`tool-${callId}`, async () => {
          return executeTool(toolName, toolArgs, sandbox.sandboxId, sandbox.url)
        })

        if (toolName === "terminal" && typeof toolArgs.command === "string" && toolArgs.command.includes("npm install")) {
          hasInstalledDeps = true
        }
        if (toolName === "scaffoldNextApp") {
          hasScaffolded = true
          hasInstalledDeps = true
        }
        if (toolName === "createOrUpdateFiles") {
          hasCreatedFiles = true
        }
        if (toolName === "startDevServer") {
          hasStartedServer = true
        }

        console.log(`[CodeAgent] Tool ${toolName} took ${Date.now() - toolStart}ms, result:`, toolResult.substring(0, 100))

        // Add tool result to messages (trim to reduce context size)
        messages.push({
          role: "tool",
          content: toolResult.length > 500 ? toolResult.substring(0, 500) + "\n...(truncated)" : toolResult,
        })
      }
    }

    // Get final response
    const lastAssistantMessage = messages.filter(m => m.role === "assistant").pop()
    const responseText = lastAssistantMessage?.content || "Task completed"

    await step.run("save-to-db", async () => {
      const hasError = !hasCreatedFiles && !hasStartedServer

      if (hasError) {
        const msg = await db.message.create({
          data: {
            content: "Something went wrong, please try again.",
            role: "ASSISTANT",
            type: "ERROR",
            projectId: event.data.projectId as string,
          },
        })
        return { status: "error", messageId: msg.id }
      }

      // Save the assistant message with a code fragment linking to the sandbox
      const msg = await db.message.create({
        data: {
          content: responseText,
          role: "ASSISTANT",
          type: "RESULT",
          projectId: event.data.projectId as string,
          codeFragments: {
            create: {
              sandboxId: sandbox.sandboxId,
              sandboxUrl: sandbox.url || "",
              title: message.substring(0, 80),
              files: {},
            },
          },
        },
      })

      // Update the project with the sandbox ID
      await db.project.update({
        where: { id: event.data.projectId as string },
        data: { sandboxId: sandbox.sandboxId },
      })

      return { status: "saved", messageId: msg.id, sandboxId: sandbox.sandboxId }
    })

    return {
      sandboxId: sandbox.sandboxId,
      sandboxUrl: sandbox.url,
      response: responseText,
      iterations: iteration,
    }
  }
)
