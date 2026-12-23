# Changelog

All notable changes to **Open Gravity** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html) (`0.x` while interfaces evolve).

## [Unreleased]

### Architecture, Validation & Accessibility
- Extracted `server/lib/store.js`, `server/routes/models.js`, and `server/routes/openhands.js` out of `server/index.js` (reducing `server/index.js` from 2,782 to ~1,465 lines).
- Extracted `AntigravitySyncModal`, `AdvisorModal`, `CustomizationsModal`, and `AddProjectModal` out of `client/src/App.jsx` (reducing `App.jsx` from 2,281 to ~1,866 lines).
- Expanded Zod request-body validation (`server/lib/schemas.js`) across all remaining mutating POST routes.
- Replaced 24 silent empty `catch {}` blocks across `server/` with structured warnings.
- Renamed remaining `antigravity-open` MCP client & CDP profile identifiers to `open-gravity`.
- Added `role="dialog"`, `aria-modal="true"`, and `aria-label` across all application modals.

## [0.2.0] - 2026-12-23

### Security & Safety
- Hardened `PreviewPane` iframe sandbox by removing `allow-same-origin` and adding a strict `Content-Security-Policy` header on `/preview/*` so previewed apps cannot access `/api/*`.
- Added automatic workspace git checkpoints (`server/lib/checkpoints.js`) before every `/api/chat` turn, with `GET /api/workspace/checkpoints`, `POST /api/workspace/checkpoints/restore`, and a one-click **Restore** bar inside `FilesModal`.
- Added per-session `X-Local-Auth` token enforcement (`server/lib/localAuth.js`, `GET /api/session`, transparent client interceptor) on all mutating `/api/*` routes.
- Added Zod request body validation (`server/lib/schemas.js`) on chat, settings, approvals, checkpoints, MCP, and deploy POST routes.
- Added live HTTP behavior tests (`tests/api.test.js`) covering Origin blocking, local auth, Zod validation, and fail-closed approval gates.
- Added live daily USD/EUR/NOK FX rate fetching (`server/lib/fxRates.js`, `GET /api/fx`) with 24h cache and offline fallback.
- Added global Express error middleware (`server/index.js`), `docs/architecture.md`, `CONTRIBUTING.md`, `.github/dependabot.yml`, and a CI `security` (`npm audit --omit=dev --audit-level=high`) job.
- Extracted modular route groups out of `server/index.js` (`server/routes/workspace.js`, `server/routes/integrations.js`, `server/routes/antigravity.js`, `server/routes/deploy.js`) and enabled `npm run test:coverage` in CI.

## [0.1.0] - 2026-12-23

### Added
- Initial public open-source release of **Open Gravity** (Electron + React + Express workbench).
- OpenRouter BYOK integration with live model & pricing import, Auto Model Routing, Turn Cost Budget Guard, and USD/EUR/NOK display.
- Parallel multi-model subagents (`spawn_subagents`), surgical `edit_file` diffs, `grep_search`, and Open MCP Plugin Registry.
- Optional **REA MCP** integration (auto-detected targets, category-filtered tool schemas, untruncated evidence & PNG screenshot capture).
- Optional **Treg** integration for pay-per-call external APIs and media tools.
- Side-by-side resizable Preview Pane, Workspace Files Explorer, and 1-click deploys to GitHub, isolated Firebase multi-site Hosting, and Vercel.
- Strict localhost security defaults (`127.0.0.1` binding, Host/Origin checks, `Ask` approval cards, `safeResolve` path guarding, Electron `safeStorage` API key encryption when running in desktop mode).
- Cross-platform GitHub Actions CI (`ubuntu-latest`, `macos-latest`, `windows-latest`) with linting, unit tests, and production client build.
