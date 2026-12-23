# Contributing to Open Gravity

Contributions, bug reports, and security disclosures are welcome.

## Prerequisites

- **Node.js `>= 20`** (`>= 22.23.4` or `24 LTS` if testing the optional REA MCP integration)
- **Git** (used for workspace checkpoints and tests)

## Local Setup

```bash
git clone https://github.com/aiappsy/open-gravity.git
cd open-gravity
npm run setup
npm run dev
```

This starts the Express bridge on `http://127.0.0.1:3456` and the Vite client on `http://localhost:5173`.

## Required Checks Before Opening a PR

Run all three locally — CI enforces them on Ubuntu, macOS, and Windows:

```bash
npm run lint
npm test
npm run build
```

You can format modified files with:

```bash
npm run format
```

## Pull Request Guidelines

- Keep PRs small, focused, and easy to review.
- Add or update unit/HTTP tests in `tests/` for any bug fix or new route.
- Never commit secrets (`data/store.json`, `.env`, API keys, or tokens).
- Keep CLI calls OS-independent (no PowerShell-only `2>$null` or bash-only `2>/dev/null`; prefer `execFile`).
- Update `CHANGELOG.md` under `[Unreleased]` for user-visible changes.

## High-Value Areas to Help

- Splitting `server/index.js` into domain route modules (`server/routes/`)
- Extracting state hooks/slices out of `client/src/App.jsx`
- Expanding HTTP behavior tests (`tests/api.test.js`) and UI smoke tests
- Accessibility (`aria-label`, modal focus traps, keyboard navigation) and i18n
