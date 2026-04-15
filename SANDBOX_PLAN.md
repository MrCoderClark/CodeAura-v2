# Next.js Sandbox Reliability Plan

## Goal
Make the coding agent (like lovable.dev) reliably create and serve Next.js apps from user prompts. The LLM must do ALL code generation — zero hardcoded pages.

---

## Bugs Found & Fixes

### BUG 1 — `forcedToolChoice` never set on iteration 1 (HIGH)
**Problem:** On simple requests like "create a landing page", none of the state flags (`hasInstalledDeps`, `hasScaffolded`, `hasCreatedFiles`) are true, so `forcedToolChoice` is `undefined`. The LLM is free to return an empty response with no tool calls.
**Fix:** Always set `tool_choice: "required"` until the dev server has been started. After that, set `"auto"`.

### BUG 2 — `scaffoldNextApp` missing from TOOLS array (HIGH)
**Problem:** The `executeTool` function handles `scaffoldNextApp`, but the tool definition is NOT in the `TOOLS` array sent to the LLM. The model can never call it.
**Fix:** Add the tool definition to `TOOLS`.

### BUG 3 — `think: false` is non-standard (HIGH)
**Problem:** `think: false` is a Qwen-specific chain-of-thought param, not part of the OpenAI API spec. Ollama's `/v1/chat/completions` may silently reject or return empty responses.
**Fix:** Remove `think: false` from the body. If disabling CoT is needed, use Ollama's `/api/chat` with `"think": false` in `options`, or append `/no_think` to the prompt.

### BUG 4 — `tool_calls: undefined` poisons message history (HIGH)
**Problem:** When the model returns no tool calls, we push `{ role: "assistant", tool_calls: undefined }` into messages. On the next API call, Ollama/Inngest sees `nil` and errors: `invalid message content type: <nil>`.
**Fix:** Only include `tool_calls` in the message if the array is non-empty.

### BUG 5 — Retry nudge doesn't force `tool_choice` (MEDIUM)
**Problem:** The retry path (lines 276-290) adds a system message but `forcedToolChoice` is re-evaluated at the top of the loop with the same state flags — still `undefined`. The nudge message alone isn't enough for a weak model.
**Fix:** Solved by BUG 1 fix — `tool_choice: "required"` is always set until server starts.

### BUG 6 — "LLM inference took 1ms" = cached empty response (MEDIUM)
**Problem:** Inngest memoizes `step.ai.infer` by step ID. If a previous failed run had the same step ID, Inngest returns the cached empty response instantly.
**Fix:** The message-hash in step ID should prevent this, but bugs 3 and 4 cause early failures that get cached. Fixing those fixes this.

---

## Architecture Notes

- **Template:** `e2b/src/templates/index.ts` — nextjs template pre-installs `next react react-dom typescript @types/react @types/node`
- **Prompt:** `CodeAura/inngest/prompt.ts` — tells model deps are pre-installed, must call tools
- **Agent loop:** `CodeAura/inngest/functions.ts` — manual loop with `step.ai.infer` + `step.run` for tools
- **Sandbox API:** `CodeAura/lib/e2b-client.ts` — REST client to e2b sandbox service
- **Docker:** `e2b/src/services/docker.service.ts` — 1GB memory enforced for nextjs containers
- **Sandbox manager:** `e2b/src/services/sandbox.manager.ts` — no auto-kill for web app containers

## Performance Optimizations (16GB RAM / slow CPU)

| Optimization | Where | Impact |
|---|---|---|
| `/no_think` in system prompt | `prompt.ts` line 1 | Disables Qwen3 chain-of-thought — massive speed boost, less RAM |
| `temperature: 0` | `functions.ts` body | Deterministic sampling, no overhead |
| `max_tokens: 4096` | `functions.ts` body | Caps output length, prevents rambling |
| Tool result trimmed to 500 chars | `functions.ts` tool result push | Smaller context per iteration = faster prefill |
| `num_ctx` on Ollama server | Ollama modelfile or CLI | Set to 8192 via `OLLAMA_NUM_CTX=8192` env var on the Ollama server to cut RAM usage in half vs default 32k |

### Optional — set on Ollama server side
```bash
# On the machine running Ollama:
OLLAMA_NUM_CTX=8192 ollama serve
```
This limits the context window to 8k tokens, halving VRAM/RAM usage vs the 32k default. Safe for tool-call workflows since messages stay small.

## Checklist
- [x] Fix tool_choice to "required" until server started
- [x] Add scaffoldNextApp to TOOLS array
- [x] Disable thinking via `/no_think` in prompt (correct Qwen3 method)
- [x] Only push tool_calls when present
- [x] temperature: 0, max_tokens: 4096
- [x] Trim tool results to 500 chars
- [x] **MAJOR: Switched from step.ai.infer to direct Ollama native /api/chat**
  - Fixes Inngest caching returning stale empty responses (0ms inference)
  - Native `think: false` support (not via OpenAI compat hack)
  - Native `options.num_ctx`, `options.num_predict` for performance
  - Ollama native tool_calls format (arguments as object, no ID)
  - Both chat and coding paths now use direct fetch
- [ ] Verify end-to-end with "create a landing page"
