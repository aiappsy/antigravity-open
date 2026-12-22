# Antigravity Open

**Reverse-engineer, enrich, build, preview & safely deploy apps for pennies — in one guided AI workbench.**

![Antigravity Open UI](docs/screenshot.png)

Antigravity Open is an open-source, self-owned desktop & web workbench (Electron + React + Express) that combines **four things developers usually have to duct-tape together**:

1. **Cost-First Auto Model Routing (OpenRouter):** Import and search 400+ AI models. The **`Auto`** router picks the cheapest model suited to each step:
   - Scanning & REA exports → `google/gemini-2.5-flash-lite` (`$0.10 / $0.40` per 1M tokens, 1M context)
   - Building, editing & deploys → `deepseek/deepseek-chat-v3-0324` (`$0.25 / $1.00` per 1M tokens)
   - Hard debugging & architecture → `deepseek/deepseek-r1-0528` (`$0.50 / $2.18` per 1M tokens)
   - Quick questions & tweaks → `openai/gpt-4o-mini` (`$0.15 / $0.60` per 1M tokens)
2. **Evidence-First Reverse Engineering ([REA](https://github.com/aiappsy/rea) MCP):** Paste any URL, `.apk`, `.asar`, or binary. Antigravity Open **auto-detects the target type**, launches a local Chrome/Edge debug browser (`127.0.0.1:9222`) for live websites, trims 288 MCP tools down to the active category (**~94% fewer tokens**), saves **100% untruncated evidence** + real `.png` screenshots to `workspace/rea-evidence/`, and auto-extracts runnable prototypes.
3. **Pay-Per-Call Live Data & Media ([Treg](https://treg.to)):** Access 4,500+ external data APIs and AI media generators (SEO, backlinks, leads, local businesses, scraping, image/video/voice) via 5 compact tools — with **inline `Ask`-mode Approval Cards** before spending credits.
4. **Side-by-Side Preview & Isolated Safe Deploys:** Built-in **resizable right-side Preview Pane**, **Workspace Files Explorer**, **GitHub push** (`gh` CLI), and **isolated Firebase multi-site Hosting** (`hosting:sites:create` + `deploy --only hosting:<site-id>`) that refuses to overwrite existing production apps.

---

## Quick Start (3 Commands)

### Prerequisites
- **Node.js** `>= 22.23.4` (or `24.x` / `26.x LTS`) — required for REA MCP.
- An **OpenRouter API key** (`sk-or-v1-...`).
- *Optional:* `gh` CLI (GitHub deploy), `firebase` CLI (Firebase Hosting deploy), Docker Desktop (OpenHands engine).

### Run as Web App
```bash
git clone https://github.com/aiappsy/antigravity-open.git
cd antigravity-open
npm run setup
npm run dev
```
Open **http://localhost:5173/**, click **Settings**, paste your **OpenRouter API key**, and click **Import Models**.

### Run as Desktop App (Electron)
```bash
npm run desktop
```

### Run Production Build (Single Port)
```bash
npm run build
npm start
```
Serves both the API and compiled UI on **http://127.0.0.1:3456**.

---

## Environment Variables (Optional)

Copy `.env.example` to `.env` if you prefer environment-based config:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` | `3456` | Local Express bridge port (binds strictly to `127.0.0.1`) |
| `OPENROUTER_API_KEY` | — | OpenRouter API key (or configure in **Settings**) |
| `TREG_BASE_URL` | `https://treg.to` | Hosted Treg or self-hosted URL |
| `TREG_TOKEN` | — | Treg team token (or configure in **Treg Tools**) |
| `OPENHANDS_URL` | `http://localhost:3000` | Optional OpenHands Docker backend |

---

## Security Defaults
- Server binds **strictly to `127.0.0.1`** and validates `Host` / `Origin` headers to prevent DNS rebinding and cross-site requests.
- **`Ask` mode** is the default for new installs — shell commands, GitHub pushes, Firebase deploys, and paid `treg__call` requests pause with an inline **Approval Card** before executing.
- Firebase Hosting deploys enforce **isolated multi-site mode** so a project's default/existing live sites are never overwritten silently.
- Local secrets (`data/store.json`, `.env`), `workspace/`, and `shared-knowledge/` are gitignored.

---

## License
MIT © 2026 Antigravity Open Contributors
