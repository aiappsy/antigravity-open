# Open Gravity Architecture

Open Gravity is a local-first AI workbench built on **Express** (local bridge & agent loop), **React 19 + Vite + Tailwind 4** (browser UI), and **Electron** (optional desktop wrapper).

## Component Overview

```mermaid
flowchart LR
  UI["React Client (Vite / Electron)"] -- "SSE + X-Local-Auth" --> API["Express Server (127.0.0.1:3456)"]
  API --> Store["Atomic JSON Store (data/store.json)"]
  API --> Secrets["Secrets Codec (Electron safeStorage / plaintext)"]
  API --> Checkpoints["Workspace Git Checkpoints (server/lib/checkpoints.js)"]
  API --> OpenRouter["OpenRouter API (BYOK Models & Live Pricing)"]
  API -. "Optional stdio MCP" .-> REA["REA MCP (Reverse Engineering)"]
  API -. "Optional REST/MCP" .-> Treg["Treg (Pay-per-call APIs & Media)"]
  API -. "Optional stdio MCP" .-> MCP["Custom MCP Servers (server/mcpRegistry.js)"]
  API -. "Optional CLIs" .-> Deploy["GitHub / Isolated Firebase / Vercel CLIs"]
  UI --> Preview["Sandboxed PreviewPane (/preview/*, no allow-same-origin)"]
```

## Chat Turn Data Flow

1. Client sends `POST /api/chat` with `X-Local-Auth` header; Express validates the payload with **Zod** (`server/lib/schemas.js`).
2. `createCheckpoint()` (`server/lib/checkpoints.js`) commits any dirty workspace state to a local `.git` snapshot so every turn is reversible.
3. If `autoModel` is enabled, `selectModelForTask()` picks the lowest-cost capable model from the imported OpenRouter catalog.
4. The agent loop streams SSE events (`status`, `tool_call`, `tool_result`, `approval_request`, `delta`, `done`) back to the UI for up to 12 tool steps, followed by a guaranteed streaming summary turn.
5. In `Ask` mode (default), high-impact actions (`run_command`, `github_push`, `firebase_deploy_isolated`, paid `treg__call`, and `maxTurnCostUsd` budget overages) pause via `requestApproval()`. Approvals fail **closed** on timeout (120s) or client disconnect.

## Security Model

- **Loopback only:** Server binds strictly to `127.0.0.1`.
- **Host & Origin validation:** Rejects non-loopback `Host` headers (DNS rebinding) and non-loopback `Origin` headers (including `Origin: null` from sandboxed iframes).
- **Per-session local auth (`X-Local-Auth`):** Random 32-byte token issued at `GET /api/session` (`no-store`) and verified with `crypto.timingSafeEqual` on every `POST`/`PUT`/`PATCH`/`DELETE` under `/api/*`.
- **Request validation:** Zod schemas validate high-risk POST bodies and return `400` on malformed input.
- **Workspace confinement:** Every file tool routes through `safeResolve()` using `path.relative()` to block traversal and sibling-prefix escapes.
- **Preview isolation:** `PreviewPane` uses `sandbox="allow-scripts allow-forms allow-popups allow-modals"` (no `allow-same-origin`) plus a strict `Content-Security-Policy` (`connect-src https: wss:`) on `/preview/*`.
- **Secrets at rest:** In Electron desktop mode, `server/lib/secrets.js` encrypts `openRouterApiKey` and `tregToken` via OS-backed `safeStorage`. In plain web mode, `data/store.json` is written atomically (`tmp` + rename, mode `0600`) and gitignored.
- **Isolated Firebase deploys:** Enforces multi-site Hosting (`hosting:sites:list` + `hosting:sites:create`) so existing live sites are never overwritten by accident.
