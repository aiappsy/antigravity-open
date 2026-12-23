# Security Policy

## Reporting a Vulnerability

Open Gravity runs a local Express server that can read/write files inside your workspace and execute shell or deploy commands (gated by `Ask` approval mode). Because of this, we take security issues seriously.

**Please do not report security vulnerabilities in public GitHub Issues.**

Instead, please report them privately using GitHub's built-in **Security Advisories** feature (`Security → Advisories → Report a vulnerability` on this repository) or email `paljuritzen@gmail.com` with:

- A clear description of the vulnerability and reproduction steps
- Affected file(s) and commit SHA
- Potential impact

We aim to acknowledge reports within 48 hours and publish a fix promptly.

## Security Model Summary

- The local server binds strictly to `127.0.0.1` and validates `Host` and `Origin` headers.
- File tools enforce `safeResolve` so paths stay inside the active workspace.
- `Ask` mode is enabled by default for shell commands, GitHub pushes, Firebase/Vercel deploys, paid Treg calls, and turn budget overages.
- In desktop (Electron) mode, API keys are encrypted at rest using OS-backed `safeStorage`. In plain web mode, keys are stored locally in `data/store.json` (gitignored) with a visible warning in Settings.
