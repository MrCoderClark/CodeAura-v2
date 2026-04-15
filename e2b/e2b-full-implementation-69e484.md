# E2B-Style Sandbox System: Full Implementation Plan

Complete bug fixes, architecture improvements, and Next.js frontend for the containerized code execution platform.

---

## Phase 1: Critical Bug Fixes ✅ COMPLETE

### 1.1 Container Death Bug (Root Cause) ✅
**File:** `@d:\Code\e2b\src\services\docker.service.ts:11-15`

The container command uses `"sleepy"` instead of `"sleep"`:
```typescript
const LANGUAGES_COMMANDS: Record<SandboxLanguage, string[]> = {
  node: ["sleepy", "infinity"],    // ❌ "sleepy" doesn't exist
  python: ["sleepy", "infinity"],
  bash: ["sleepy", "infinity"],
};
```
**Fix:** Change to `["sleep", "infinity"]` for all languages. **FIXED**

### 1.2 Stream Parsing Bug ✅
**File:** `@d:\Code\e2b\src\services\stream.exec.service.ts:59-85`

The `while` loop parsing Docker's multiplexed stream runs **outside** the `data` event handler, so it only runs once at initialization (when buffer is empty). The parsing logic should be inside the `data` callback. **FIXED**

### 1.3 ReadonlyRootfs + Tmpfs Conflict ✅
**File:** `@d:\Code\e2b\src\services\docker.service.ts:69`

`ReadonlyRootfs: true` combined with limited tmpfs may cause issues for some runtimes. Will add `/sandbox` as a writable tmpfs mount. **FIXED** - Added `/sandbox` with 128MB tmpfs.

---

## Phase 2: Backend Architecture Improvements ⚠️ PARTIAL

### 2.1 Add Heartbeat/Keep-Alive System ✅
- ✅ Implement `extendTimeout` API endpoint to refresh sandbox TTL
- ✅ Add WebSocket heartbeat to detect stale connections
- ✅ Auto-extend timeout while WebSocket is active (subscribe/unsubscribe messages)

### 2.2 Improve Container Lifecycle ⚠️
- ❌ Add `pause`/`resume` sandbox endpoints (skipped)
- ✅ Implement graceful shutdown (SIGTERM before SIGKILL)
- ❌ Add container health checks (skipped)

### 2.3 Security Hardening ⚠️
- ✅ Remove `CapAdd: ["ALL"]` (changed to `CapDrop: ["ALL"]`)
- ❌ Add seccomp profile (skipped)
- ❌ Implement per-user resource quotas (skipped)
- ❌ Add request validation with Zod (skipped)

### 2.4 Observability ❌ SKIPPED
- ❌ Add structured logging (pino)
- ❌ Add metrics endpoint (Prometheus-compatible)
- ❌ Track sandbox lifecycle events

---

## Phase 3: Next.js Frontend 🔄 IN PROGRESS

### 3.1 Project Setup ✅
- ✅ Create `/frontend` with Next.js 14+ (App Router)
- ✅ TailwindCSS + shadcn/ui for styling
- ✅ Monaco Editor for code editing

### 3.2 Core UI Components ⚠️
| Component | Description | Status |
|-----------|-------------|--------|
| `SandboxList` | Dashboard showing active sandboxes with status | ❌ Skipped |
| `CodeEditor` | Monaco-based editor with syntax highlighting | ✅ Done |
| `Terminal` | Real-time stdout/stderr display via WebSocket | ✅ Done |
| `FileExplorer` | Browse/upload/download files in sandbox | ❌ Skipped |
| `LanguageSelector` | Choose Node/Python/Bash | ✅ Done |
| `SandboxWorkspace` | Main workspace combining all components | ✅ Done |

### 3.3 User Flow
1. User lands on dashboard → sees active sandboxes
2. Click "New Sandbox" → select language → sandbox created
3. Code editor opens → write code → click "Run"
4. Terminal shows real-time output via WebSocket
5. File explorer allows uploading/downloading files
6. Sandbox auto-terminates or user clicks "Stop"

### 3.4 WebSocket Integration ✅
- ✅ Connect to `ws://localhost:3000?apiKey=...`
- ✅ Handle `exec`, `stdout`, `stderr`, `exit`, `error` messages
- ✅ Subscribe/unsubscribe for auto-extend
- ❌ Reconnection logic with exponential backoff (skipped)

---

## Phase 3.5: Templates System ✅ NEW

### Template Support Added
- ✅ Created `src/templates/index.ts` with pre-defined templates
- ✅ Added `/templates` API endpoint to list/get templates
- ✅ Updated `DockerService` to support template-based container creation
- ✅ Templates run setup commands after container starts

### Available Templates
| Template ID | Description |
|-------------|-------------|
| `node` | Node.js 20 Alpine |
| `node-typescript` | Node.js + TypeScript + ts-node |
| `nextjs` | Next.js development environment |
| `python` | Python 3.12 Alpine |
| `python-data` | Python + pandas, numpy, matplotlib |
| `python-web` | Python + FastAPI + uvicorn |
| `bash` | Alpine Linux with bash, curl, jq |
| `full-stack` | Node.js + Python + common tools |

---

## Phase 4: Production Readiness

### 4.1 Missing Components for E2B-Parity
| Component | Status | Action |
|-----------|--------|--------|
| Persistent storage | ❌ Missing | Add volume mounts for session persistence |
| Multi-language templates | ⚠️ Basic | Add pre-built images with common packages |
| Network isolation | ✅ Done | `NetworkMode: "none"` already set |
| Resource limits | ✅ Done | Memory/CPU limits configured |
| API authentication | ✅ Done | API key middleware exists |

### 4.2 Scalability Improvements
- Add Redis for distributed sandbox registry (multi-instance support)
- Implement container pooling (pre-warm containers)
- Add queue for sandbox creation under load

---

## Implementation Order

1. **Bug fixes** (Phase 1) - ~30 min ✅ DONE
2. **Backend improvements** (Phase 2) - ~2 hours ⚠️ PARTIAL
3. **Next.js frontend** (Phase 3) - ~3 hours 🔄 IN PROGRESS
4. **Production hardening** (Phase 4) - ~1 hour ⏳ PENDING

---

## Files to Create/Modify

### Modify
- `src/services/docker.service.ts` - Fix sleep command, security
- `src/services/stream.exec.service.ts` - Fix stream parsing
- `src/services/sandbox.manager.ts` - Add extend timeout
- `src/routes/sandbox.route.ts` - Add new endpoints

### Create
- `frontend/` - Next.js app with all UI components
- `src/middleware/validation.middleware.ts` - Zod schemas
- `src/services/metrics.service.ts` - Prometheus metrics
