# Open Gravity

**The open-source Antigravity alternative — stop burning $20/mo in AI IDE credits. Inspect, enrich, build, and safely deploy apps for pennies.**

> **One workflow:** Paste a live URL or idea → **REA MCP** inspects with evidence → **Auto-Router** picks the cheapest capable OpenRouter model → **Live side-by-side Preview** updates in real time → **Turn Budget Guard** caps spend (default `$0.25`/turn) → **1-click isolated deploy** to GitHub, Firebase multi-site Hosting, or Vercel.

![Open Gravity UI](docs/screenshot.png)

[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/aiappsy/open-gravity/actions/workflows/ci.yml/badge.svg)](https://github.com/aiappsy/open-gravity/actions/workflows/ci.yml)

**Open Gravity** is an open-source, self-owned AI workbench (Electron + React + Express) inspired by **Google Antigravity** and built for developers who want a fast, visual agentic workspace — **with full model freedom (BYOK OpenRouter), radical cost control, two-way Antigravity Sync, and zero vendor lock-in.**

> *Note: Open Gravity is an independent, MIT-licensed open-source alternative and companion to Google Antigravity — not affiliated with or endorsed by Google.*

---

### Core Features

1. **Cost-First Auto Model Routing (OpenRouter)**
   - Import and search **400+ AI models**, test live latency, and deploy defaults anytime.
   - **`Auto` Model Router** picks the cheapest capable model for every single turn:
     - Scanning & REA exports → `google/gemini-2.5-flash-lite` (`$0.10 / $0.40` per 1M, 1M context)
     - Building, editing & deploys → `deepseek/deepseek-chat-v3-0324` (`$0.25 / $1.00` per 1M)
     - Deep debugging & architecture → `deepseek/deepseek-r1-0528` (`$0.50 / $2.18` per 1M)
     - Quick questions & tweaks → `openai/gpt-4o-mini` (`$0.15 / $0.60` per 1M)
   - **Turn Cost Budget Guard** (default `$0.25`/turn): pauses with an inline **`BUDGET`** Approval Card before spending more.
   - **USD / EUR / NOK** live cost display + **Stop** button to abort any running turn immediately.

2. **Parallel Multi-Model Subagents (`spawn_subagents`)**
   - Fans out up to **4 specialized worker agents in parallel** (`Promise.all`) — each auto-routed to the cheapest OpenRouter model for its subtask — and returns one combined report.

3. **Targeted IDE Tools**
   - **`edit_file`:** Surgical search-and-replace editing with compact `- / +` diff summaries (no full-file rewrites).
   - **`grep_search`:** Fast recursive workspace search (skips `node_modules`, `.git`, `dist`).
   - **Open MCP Plugin Registry** (`GET/POST/DELETE /api/mcp/servers`): Connect any standard MCP server (ships with `Filesystem` (scoped to `workspace/`), `Persistent Memory`, and `Sequential Thinking` presets).

4. **Evidence-First Reverse Engineering ([REA](https://github.com/aiappsy/rea) MCP)**
   - Auto-detects target type (**Web**, **Electron/JS**, **Android APK**, **Native binary**) and auto-launches a Chrome/Edge debug browser (`127.0.0.1:9222`) for live URLs.
   - Auto-reconnects on server boot, trims 288 MCP schemas down to the active category (**~94% fewer tokens**), saves **100% untruncated JSON evidence** + real **`.png` screenshots** to `workspace/rea-evidence/`, and auto-extracts runnable prototypes.

5. **Pay-Per-Call Live Data & Media ([Treg](https://treg.to))**
   - Plugs in **4,500+ external APIs and AI media generators** (SEO, backlinks, leads, local businesses, scraping, image/video/voice) via 5 compact tools — with inline **`Ask`** Approval Cards before paid calls.
   - Works with both **`https://treg.to`** and self-hosted Treg instances.

6. **Side-by-Side Preview & Isolated Safe Deploys**
   - **Resizable right-side live Preview Pane** + **Workspace Files Explorer** (with Windows Explorer open button).
   - **App Architect & Guiding Agent:** Recommends `AI Model Direct` vs `REA` vs `Treg Tools` vs `Hybrid` and renders one-click **`Next Step`** cards.
   - **1-click & chat deploys** to **GitHub** (`gh` CLI), **isolated Firebase multi-site Hosting** (lists existing sites and blocks overwriting default/live apps), and **Vercel** (`vercel --prod`).
   - Optional **OpenHands (Docker)** engine support and **Antigravity Sync**.

---

## Open Gravity vs. Google Antigravity

Open Gravity gives you a familiar **Antigravity-style workflow** (chat + sidebar + side-by-side live Preview Pane + parallel subagents + MCP tools) while solving the biggest limits developers hit:

- **Bring Your Own Key (OpenRouter):** Use 400+ models instead of being tied to one vendor's credit pool.
- **Cost-First Auto-Routing + Hard Cap:** Automatically uses the cheapest capable model per turn and pauses with a `BUDGET` approval card at `$0.25`/turn (configurable).
- **Built-in REA Reverse Engineering & Treg Tools:** Inspect live websites/apps with concrete evidence and call 4,500+ pay-per-call APIs right from chat.
- **Two-Way Antigravity Sync:** Syncs global rules from `~/.gemini/GEMINI.md` and exports Open Gravity conversations as Markdown so Google Antigravity and Open Gravity share knowledge seamlessly.
- **Self-Owned & MIT Licensed:** Runs locally as a web or Electron desktop app with isolated multi-site Firebase, GitHub, and Vercel deploys.

---

## Quick Start

### Prerequisites
- **Node.js** `>= 22.23.4` (or `24.x` / `26.x LTS`) — required for REA MCP.
- An **OpenRouter API key** (`sk-or-v1-...`).
- *Optional:* `treg.to` token, `gh` CLI (GitHub deploy), `firebase` CLI (Firebase Hosting), `vercel` CLI (Vercel deploy), Docker Desktop (OpenHands).

### Web App
```bash
git clone https://github.com/aiappsy/open-gravity.git
cd open-gravity
npm run setup
npm run dev
```
Open **http://localhost:5173/**, click **Settings**, paste your **OpenRouter API key**, and click **Import models**.

### Desktop App (Electron)
```bash
npm run desktop
```

### Build Windows Installer / Portable
```bash
npm run dist:win
```

### Production Single-Port Build & Tests
```bash
npm test
npm run build
npm start
```

---

## Environment Variables (Optional)

Copy `.env.example` to `.env` if you prefer environment-based configuration:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` | `3456` | Local Express bridge port (binds strictly to `127.0.0.1`) |
| `OPENROUTER_API_KEY` | — | OpenRouter API key (or configure in **Settings**) |
| `TREG_BASE_URL` | `https://treg.to` | Hosted Treg or self-hosted URL |
| `TREG_TOKEN` | — | Treg team token (or configure in **Treg Tools**) |
| `OPENHANDS_URL` | `http://localhost:3000` | Optional OpenHands Docker backend |

---

## Security Defaults
- Server binds **strictly to `127.0.0.1`** and validates `Host` / `Origin` headers to block DNS rebinding and cross-site requests.
- **`Ask` mode** is default on new installs — shell commands, GitHub pushes, Firebase deploys, paid `treg__call` requests, and turn budget cap overages pause with an inline **Approval Card**.
- Firebase deploys enforce **isolated multi-site mode** so existing live sites are never silently overwritten.
- Secrets (`data/store.json`, `.env`), `workspace/`, `shared-knowledge/`, and `release/` are gitignored.

---

## License

Released under the [MIT License](LICENSE) © 2026 Open Gravity Contributors.
