# Open Gravity

**The open-source Antigravity alternative — bring your own OpenRouter key to inspect, enrich, build, and safely deploy apps with strict per-turn cost control.**

> **One workflow:** Paste a live URL or idea → optional **REA MCP** inspects with evidence → **Auto-Router** picks the lowest-cost capable OpenRouter model → **Live side-by-side Preview** updates in real time → **Turn Budget Guard** caps per-turn spend → **1-click isolated deploy** to GitHub, Firebase multi-site Hosting, or Vercel.

![Open Gravity UI](docs/screenshot.png)

[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/aiappsy/open-gravity/actions/workflows/ci.yml/badge.svg)](https://github.com/aiappsy/open-gravity/actions/workflows/ci.yml)

**Open Gravity** is an open-source, self-owned AI workbench (Electron + React + Express) inspired by **Google Antigravity** and built for developers who want a fast, visual agentic workspace — **with full model freedom (BYOK OpenRouter), live per-turn cost tracking, two-way Antigravity Sync, and zero forced subscriptions.**

> *Note: Open Gravity is an independent, MIT-licensed open-source alternative and companion to Google Antigravity — not affiliated with or endorsed by Google. The core chat, editing, preview, and deploy loop runs with only an OpenRouter API key; REA MCP and Treg are optional integrations.*

---

### Core Features

1. **Cost-First Auto Model Routing (OpenRouter BYOK)**
   - Imports the live OpenRouter model catalog and per-token pricing directly into your local store (`CURATED_MODELS` in `server/index.js` is used only as an offline fallback).
   - **`Auto` Model Router** selects a stage-appropriate model for every turn:
     - Scanning & large-context exports → fast low-cost tier (e.g. `google/gemini-2.5-flash-lite`)
     - Building, editing & deploys → balanced coding tier (e.g. `deepseek/deepseek-chat-v3-0324`)
     - Deep debugging & architecture → reasoning tier (e.g. `deepseek/deepseek-r1-0528`)
     - Quick questions & tweaks → lightweight fast tier (e.g. `openai/gpt-4o-mini`)
   - **Turn Cost Budget Guard** (configurable cap in Settings): pauses with an inline **`BUDGET`** Approval Card before exceeding your per-turn limit.
   - **USD / EUR / NOK** live cost display + **Stop** button to abort any running turn immediately.

2. **Parallel Multi-Model Subagents (`spawn_subagents`)**
   - Fans out up to **4 specialized worker agents in parallel** (`Promise.all`) — each auto-routed to a cost-appropriate OpenRouter model for its subtask — and returns one combined report.

3. **Targeted IDE Tools**
   - **`edit_file`:** Surgical search-and-replace editing with compact `- / +` diff summaries (no full-file rewrites).
   - **`grep_search`:** Fast recursive workspace search (skips `node_modules`, `.git`, `dist`).
   - **Open MCP Plugin Registry** (`GET/POST/DELETE /api/mcp/servers`): Connect any standard MCP server (ships with `Filesystem` scoped to `workspace/`, `Persistent Memory`, and `Sequential Thinking` presets).

4. **Optional Evidence-First Reverse Engineering ([REA](https://github.com/aiappsy/rea) MCP)**
   - Optional local stdio MCP integration. Auto-detects target type (**Web**, **Electron/JS**, **Android APK**, **Native binary**) and launches a local Chrome/Edge debug browser (`127.0.0.1:9222`) for live URLs.
   - Filters active MCP schemas by category to reduce prompt bloat, saves untruncated JSON evidence + `.png` screenshots to `workspace/rea-evidence/`, and auto-extracts runnable prototypes.

5. **Optional Pay-Per-Call Live Data & Media ([Treg](https://treg.to))**
   - Optional integration for external data APIs and AI media tools (SEO, backlinks, leads, scraping, image/video/voice) via 5 compact tools — with inline **`Ask`** Approval Cards before paid calls.
   - Works with hosted `https://treg.to` or your own self-hosted Treg server.

6. **Side-by-Side Preview & Isolated Safe Deploys**
   - **Resizable right-side live Preview Pane** + **Workspace Files Explorer**.
   - **App Architect & Guiding Agent:** Recommends `AI Model Direct` vs `REA` vs `Treg Tools` vs `Hybrid` and renders one-click **`Next Step`** cards.
   - **1-click & chat deploys** to **GitHub** (`gh` CLI), **isolated Firebase multi-site Hosting** (lists existing sites and blocks overwriting default/live apps), and **Vercel** (`vercel --prod`).
   - Optional **OpenHands (Docker)** engine support and **Antigravity Sync**.

---

## Open Gravity vs. Google Antigravity

Open Gravity gives you a familiar **Antigravity-style workflow** (chat + sidebar + side-by-side live Preview Pane + parallel subagents + MCP tools) while giving you full local control:

- **Bring Your Own Key (OpenRouter):** Import live models and pricing from OpenRouter instead of being tied to one vendor's credit pool.
- **Cost-First Auto-Routing + Hard Cap:** Automatically uses a stage-appropriate model per turn and pauses with a `BUDGET` approval card if a turn exceeds your cap.
- **Optional REA & Treg Extensions:** Add local evidence-first reverse engineering or pay-per-call external APIs whenever you need them — or run the core workbench with zero extra services.
- **Two-Way Antigravity Sync:** Syncs global rules from `~/.gemini/GEMINI.md` and exports Open Gravity conversations as Markdown so Google Antigravity and Open Gravity share knowledge seamlessly.
- **Self-Owned & MIT Licensed:** Runs locally as a web or Electron desktop app with isolated multi-site Firebase, GitHub, and Vercel deploys.

---

## Quick Start

### Prerequisites
- **Node.js** `>= 20` for the core workbench (**Node.js `>= 22.23.4` or `24 LTS`** if using the optional REA MCP integration).
- An **OpenRouter API key** (`sk-or-v1-...`).
- *Optional:* `treg.to` token (or self-hosted Treg), `gh` CLI (GitHub deploy), `firebase` CLI (Firebase Hosting), `vercel` CLI (Vercel deploy), Docker Desktop (OpenHands).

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
