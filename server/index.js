const express = require('express');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { ReaManager } = require('./reaManager');
const { getSecretStorageMode } = require('./lib/secrets');
const {
  DEFAULT_WORKSPACE,
  CURATED_MODELS,
  readStore,
  writeStore,
} = require('./lib/store');
const {
  createCheckpoint,
  listCheckpoints,
  restoreCheckpoint,
} = require('./lib/checkpoints');
const { getSessionToken, requireLocalAuth } = require('./lib/localAuth');
const {
  isPasswordRequired,
  verifyPassword,
  isAuthenticated,
  setAuthCookie,
  clearAuthCookie,
  requireCloudAuth,
} = require('./lib/cloudAuth');
const { getCachedFxRates, getFxRates, refreshFxRates } = require('./lib/fxRates');
const { readLocalFileWithPdfSupport } = require('./lib/localFileReader');
const { registerWorkspaceRoutes } = require('./routes/workspace');
const { registerIntegrationRoutes } = require('./routes/integrations');
const { registerAntigravityRoutes } = require('./routes/antigravity');
const { registerDeployRoutes, resolveDeployTarget } = require('./routes/deploy');
const firebaseDeploy = require('./lib/firebaseDeploy');
const githubTools = require('./lib/githubTools');
const { registerCoreAndModelRoutes } = require('./routes/models');
const { registerOpenHandsRoutes } = require('./routes/openhands');
const {
  validateBody,
  chatSchema,
  approvalSchema,
  deployGithubSchema,
  deployFirebaseSchema,
  deployVercelSchema,
} = require('./lib/schemas');
const { TregManager } = require('./tregManager');
const { McpRegistry } = require('./mcpRegistry');

const reaManager = new ReaManager();
const tregManager = new TregManager();
const mcpRegistry = new McpRegistry();

const app = express();
const PORT = process.env.PORT || 3456;
let activePort = PORT;

// SECURITY: this server can read/write files and run shell commands on the host,
// so it must only ever be reachable from this machine, by our own UI.
//  - It binds to 127.0.0.1 only (see startServer).
//  - Requests whose Origin is not localhost/127.0.0.1 are rejected outright.
//    Merely omitting CORS headers is not enough: the browser would still SEND a
//    cross-site "simple" POST, and the server would act on it.
//  - Requests whose Host header is not a loopback name are rejected, which
//    defeats DNS-rebinding attacks (evil.example resolving to 127.0.0.1).
const LOCAL_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

const IS_CLOUD = Boolean(process.env.K_SERVICE || process.env.OPEN_GRAVITY_CLOUD === '1');

app.use((req, res, next) => {
  const host = req.headers.host;
  if (!IS_CLOUD && host && !LOCAL_HOST_RE.test(host)) {
    return res.status(403).json({ error: 'Forbidden: invalid Host header.' });
  }
  const origin = req.headers.origin;
  if (origin) {
    let allowed = LOCAL_ORIGIN_RE.test(origin);
    if (!allowed && IS_CLOUD && host) {
      try {
        allowed = new URL(origin).host.toLowerCase() === host.toLowerCase();
      } catch {
        allowed = false;
      }
    }
    if (!allowed) {
      return res.status(403).json({ error: 'Forbidden: unknown Origin.' });
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Local-Auth');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '10mb' }));

// Health & optional Cloud Run personal password gate
app.get('/api/health', (req, res) => {
  res.json({ ok: true, mode: IS_CLOUD ? 'cloudrun' : 'local' });
});

app.get('/api/auth/status', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    required: isPasswordRequired(),
    authenticated: isAuthenticated(req),
    mode: IS_CLOUD ? 'cloudrun' : 'local',
  });
});

app.post('/api/auth/login', (req, res) => {
  if (!isPasswordRequired()) {
    return res.json({ ok: true, authenticated: true });
  }
  const password = String(req.body?.password || '');
  if (!verifyPassword(password)) {
    return res.status(401).json({ ok: false, error: 'Incorrect password.' });
  }
  setAuthCookie(req, res);
  return res.json({ ok: true, authenticated: true });
});

app.post('/api/auth/logout', (req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

app.use('/api', requireCloudAuth);

// R18: Issue per-session local auth token (protected by Host/Origin + optional Cloud Auth)
// and require X-Local-Auth on all mutating /api/* routes.
app.get('/api/session', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ token: getSessionToken() });
});
app.use('/api', requireLocalAuth);

// ---------- Core Store, Settings, Models & OpenHands Routes ----------
const SHARED_KB_DIR = path.join(__dirname, '..', 'shared-knowledge');
if (!fs.existsSync(SHARED_KB_DIR)) fs.mkdirSync(SHARED_KB_DIR, { recursive: true });

registerCoreAndModelRoutes(app, {
  readStore,
  writeStore,
  CURATED_MODELS,
  getFxRates,
  getCachedFxRates,
  getSecretStorageMode,
  estimateCostUsd,
});

registerOpenHandsRoutes(app, {
  readStore,
  writeStore,
  SHARED_KB_DIR,
});

// ---------- Local Workspace Tools (for Direct OpenRouter Agent Mode) ----------
const AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List files and folders inside the active workspace directory',
      parameters: {
        type: 'object',
        properties: {
          subpath: { type: 'string', description: 'Optional relative subfolder path' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read text (or extract text from PDF) of a file inside the active workspace',
      parameters: {
        type: 'object',
        properties: {
          relativePath: { type: 'string', description: 'Relative path from workspace root' },
        },
        required: ['relativePath'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_local_file',
      description:
        'Read a file anywhere on the user local machine by absolute path (supports text, code, markdown, JSON, and PDF text extraction). Requires user approval in Ask mode.',
      parameters: {
        type: 'object',
        properties: {
          filePath: {
            type: 'string',
            description: 'Absolute path on the local machine, e.g. C:\\Users\\name\\Downloads\\doc.pdf',
          },
        },
        required: ['filePath'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create or overwrite a file inside the workspace',
      parameters: {
        type: 'object',
        properties: {
          relativePath: { type: 'string', description: 'Relative path from workspace root' },
          content: { type: 'string', description: 'Full text content to write' },
        },
        required: ['relativePath', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: 'Run a shell/PowerShell command (timeout up to 3 minutes; supports optional cwd inside any registered project).',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Command to execute' },
          cwd: { type: 'string', description: 'Optional working directory (subfolder or registered project path)' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_list_repos',
      description: 'List the user GitHub repositories using the authenticated local gh CLI.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Max repos to return (default 25)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_clone_repo',
      description: 'Clone a GitHub repository locally into the workspace and register it as a project in Open Gravity.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'owner/repo or https://github.com/owner/repo' },
          folderName: { type: 'string', description: 'Optional local folder name' },
        },
        required: ['repo'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_status_and_pull',
      description: 'Inspect git branch, remote URL, working tree status, and optionally pull --rebase latest commits from GitHub.',
      parameters: {
        type: 'object',
        properties: {
          folder: { type: 'string', description: 'Subfolder, "." for active project root, or absolute local path' },
          pull: { type: 'boolean', description: 'Set true to run git pull --rebase origin <branch>' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_push',
      description: 'Initialize git if needed, commit all changes, rebase if behind remote, and create/push a project folder to GitHub using the authenticated gh CLI.',
      parameters: {
        type: 'object',
        properties: {
          folder: { type: 'string', description: 'Subfolder inside the active project (e.g. muse-clone-app), "." for the project root, or an ABSOLUTE local path (e.g. C:\\Users\\me\\code\\chatwave)' },
          repoName: { type: 'string', description: 'GitHub repository name to create or push to' },
          visibility: { type: 'string', enum: ['private', 'public'], description: 'Repo visibility for new repos (default private)' },
          commitMessage: { type: 'string', description: 'Optional commit message' },
        },
        required: ['folder', 'repoName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_issues_and_prs',
      description: 'List or create GitHub issues and pull requests in a local repository using the authenticated gh CLI.',
      parameters: {
        type: 'object',
        properties: {
          folder: { type: 'string', description: 'Subfolder, "." for active project root, or absolute local path' },
          action: { type: 'string', enum: ['list_issues', 'list_prs', 'create_issue', 'create_pr'] },
          title: { type: 'string', description: 'Title when creating an issue or PR' },
          body: { type: 'string', description: 'Body when creating an issue or PR' },
          base: { type: 'string', description: 'Optional base branch for create_pr' },
          limit: { type: 'number', description: 'Max items to list (default 15)' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'firebase_list_projects',
      description: 'List Firebase projects accessible via the authenticated local firebase CLI so you can use a real project ID instead of guessing.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'firebase_list_sites',
      description: 'List existing Firebase Hosting sites in a project so you never overwrite another live app.',
      parameters: {
        type: 'object',
        properties: {
          firebaseProjectId: { type: 'string', description: 'Firebase project ID (e.g. my-firebase-project)' },
        },
        required: ['firebaseProjectId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'project_sync_status',
      description:
        'Read-only end-to-end sync check for the active project (or folder): fetches remote GitHub commits, compares local HEAD vs origin/<branch>, lists uncommitted local changes, inspects live Firebase Hosting site release timestamp & HTTP status, and checks GitHub Actions auto-deploy workflow & secrets. ALWAYS call this when asked "is it updated?", "is the live site up to date?", or "check deployment status".',
      parameters: {
        type: 'object',
        properties: {
          folder: { type: 'string', description: 'Subfolder, "." for active project root, or absolute local path' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'firebase_sync_and_deploy',
      description:
        'Antigravity-style one-step Update & Deploy: auto-reads .firebaserc and firebase.json (no need to guess IDs), optionally pulls latest from GitHub or commits & pushes local changes, builds the app, updates its existing dedicated Firebase Hosting site (or creates a new one if specified), and verifies the live URL responds HTTP 200.',
      parameters: {
        type: 'object',
        properties: {
          folder: { type: 'string', description: 'Subfolder, "." for active project root, or absolute local path' },
          firebaseProjectId: { type: 'string', description: 'Optional Firebase project ID override (defaults to .firebaserc)' },
          hostingSiteId: { type: 'string', description: 'Optional Hosting site ID override (defaults to firebase.json hosting.site)' },
          pullFirst: { type: 'boolean', description: 'Pull latest commits from GitHub before building (default true)' },
          commitAndPush: { type: 'boolean', description: 'Commit & push uncommitted local changes to GitHub before deploying (default false)' },
          commitMessage: { type: 'string', description: 'Optional commit message when commitAndPush is true' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'firebase_setup_github_autodeploy',
      description:
        'Automatically configure GitHub Actions CI/CD so every push to main builds and deploys the app to its dedicated Firebase Hosting site. Writes a valid .github/workflows/firebase-hosting-merge.yml, checks GitHub repo secrets via gh CLI, commits & pushes the workflow to GitHub, and reports whether the Firebase service account secret is already configured or needs one-time setup.',
      parameters: {
        type: 'object',
        properties: {
          folder: { type: 'string', description: 'Subfolder, "." for active project root, or absolute local path' },
          firebaseProjectId: { type: 'string', description: 'Optional Firebase project ID (auto-read from .firebaserc if omitted)' },
          hostingSiteId: { type: 'string', description: 'Optional Hosting site ID (auto-read from firebase.json if omitted)' },
          branch: { type: 'string', description: 'Branch to deploy on push (default current git branch or main)' },
          push: { type: 'boolean', description: 'Commit and push the workflow file to GitHub immediately (default true)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'firebase_deploy_isolated',
      description: 'Build and deploy a web app to its OWN dedicated Firebase Hosting site (creates a new site OR safely updates this project own site already recorded in firebase.json). Auto-detects Next.js (static export) / Vite / CRA / Astro / plain HTML and pnpm/yarn/npm monorepos, installs deps, injects Firebase web config, builds, and deploys ONLY that site (never overwrites other/default sites). Can take several minutes.',
      parameters: {
        type: 'object',
        properties: {
          folder: { type: 'string', description: 'Subfolder inside the active project, "." for the project root, or an ABSOLUTE local path to the repo root' },
          firebaseProjectId: { type: 'string', description: 'Firebase project ID (from .firebaserc, firebase_list_projects, or firebase_create_project)' },
          hostingSiteId: { type: 'string', description: 'Dedicated Hosting site ID (this app own site from firebase.json to update, or a new unique ID for a new app)' },
          publicDir: { type: 'string', description: 'Optional manual build output dir. Leave empty for auto-detect.' },
        },
        required: ['folder', 'firebaseProjectId', 'hostingSiteId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'firebase_deploy_backend',
      description: 'Deploy Firestore rules + indexes, Cloud Storage rules, and Realtime Database rules declared in the folder firebase.json. These are PROJECT-WIDE: refused on projects hosting other apps unless confirmSharedProject is true (prefer a dedicated project). Always requires user approval.',
      parameters: {
        type: 'object',
        properties: {
          folder: { type: 'string', description: 'Folder containing firebase.json (subfolder, ".", or absolute path)' },
          firebaseProjectId: { type: 'string', description: 'Firebase project ID' },
          only: { type: 'array', items: { type: 'string', enum: ['firestore', 'storage', 'database'] }, description: 'Optional subset; default = everything declared' },
          confirmSharedProject: { type: 'boolean', description: 'Only true if the user explicitly accepted affecting other apps in this project' },
        },
        required: ['folder', 'firebaseProjectId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'firebase_create_project',
      description: 'Create a brand-new dedicated Firebase project (best isolation: rules/auth never affect other apps) and its default Firestore database. Always requires user approval.',
      parameters: {
        type: 'object',
        properties: {
          projectId: { type: 'string', description: 'Globally unique ID, 6-30 chars, lowercase/digits/hyphens (e.g. chatwave-prod-7k2)' },
          displayName: { type: 'string', description: 'Human-readable name' },
          location: { type: 'string', description: 'Firestore location (default eur3)' },
        },
        required: ['projectId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'vercel_deploy',
      description: 'Deploy a folder to Vercel production with the authenticated local vercel CLI (use for Next.js apps with server features).',
      parameters: {
        type: 'object',
        properties: {
          folder: { type: 'string', description: 'Subfolder, ".", or absolute path' },
        },
        required: ['folder'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'Apply a targeted search-and-replace edit to an existing file inside the workspace (much cheaper and safer than rewriting the whole file) and return a compact diff summary.',
      parameters: {
        type: 'object',
        properties: {
          relativePath: { type: 'string', description: 'Relative path from workspace root' },
          target: { type: 'string', description: 'Exact existing text to replace' },
          replacement: { type: 'string', description: 'Replacement text' },
        },
        required: ['relativePath', 'target', 'replacement'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'grep_search',
      description: 'Search text or regex across files inside the active workspace (skips node_modules and .git).',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Text substring to search for (case-insensitive)' },
          subpath: { type: 'string', description: 'Optional subfolder inside workspace' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'spawn_subagents',
      description: 'Run 2 to 4 specialized subagent tasks in PARALLEL via OpenRouter — each automatically routed to the cheapest model suited for its subtask (e.g., research/audit/review/drafting).',
      parameters: {
        type: 'object',
        properties: {
          tasks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                role: { type: 'string', description: 'Short role title, e.g. "Security Auditor" or "UX Copywriter"' },
                prompt: { type: 'string', description: 'Clear self-contained task description' },
                model: { type: 'string', description: 'Optional OpenRouter model ID override; leave empty for lowest-cost auto-routing' },
              },
              required: ['role', 'prompt'],
            },
            minItems: 1,
            maxItems: 4,
          },
        },
        required: ['tasks'],
      },
    },
  },
];

// path.relative() is boundary-aware (so /work does not admit /work-evil) and is
// case-insensitive on Windows, unlike the old resolved.startsWith(root) check.
function safeResolve(workspaceRoot, relativePath = '') {
  const root = path.resolve(workspaceRoot);
  const resolved = path.resolve(root, relativePath);
  const rel = path.relative(root, resolved);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error('Access denied: file is outside the active workspace.');
  }
  return resolved;
}

// Resolves a tool path against the active workspace first, and falls back to any
// registered project in store.projects (or DEFAULT_WORKSPACE) so cloning or inspecting
// another registered project in the same conversation works seamlessly while still
// blocking access outside registered workspaces (e.g. data/store.json or OS dirs).
function resolveToolPath(workspaceRoot, rawPath = '') {
  try {
    return safeResolve(workspaceRoot, rawPath);
  } catch (primaryErr) {
    const input = String(rawPath || '').trim();
    if (!input) throw primaryErr;
    const store = readStore();
    const allowedRoots = [
      DEFAULT_WORKSPACE,
      ...(Array.isArray(store.projects) ? store.projects.map((p) => p.path).filter(Boolean) : []),
    ];
    if (path.isAbsolute(input)) {
      const candidate = path.resolve(input);
      for (const r of allowedRoots) {
        const root = path.resolve(r);
        const rel = path.relative(root, candidate);
        if (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)) {
          return candidate;
        }
      }
    } else {
      const firstSeg = input.split(/[\\/]/)[0].toLowerCase();
      const matchedProj = (store.projects || []).find((p) => (p.name || '').toLowerCase() === firstSeg);
      if (matchedProj?.path) {
        const rest = input.slice(firstSeg.length).replace(/^[\\/]+/, '');
        return safeResolve(matchedProj.path, rest);
      }
      // Also allow workspace/<folder>/... relative to DEFAULT_WORKSPACE
      const cleaned = input.replace(/^workspace[\\/]/i, '');
      try {
        const cand = safeResolve(DEFAULT_WORKSPACE, cleaned);
        if (fs.existsSync(cand) || fs.existsSync(path.dirname(cand))) return cand;
      } catch {
        /* ignore */
      }
    }
    throw primaryErr;
  }
}

const DEPLOY_TOOL_NAMES = [
  'project_sync_status',
  'firebase_sync_and_deploy',
  'firebase_setup_github_autodeploy',
  'github_list_repos',
  'github_clone_repo',
  'github_status_and_pull',
  'github_push',
  'github_issues_and_prs',
  'firebase_list_projects',
  'firebase_list_sites',
  'firebase_deploy_isolated',
  'firebase_deploy_backend',
  'firebase_create_project',
  'vercel_deploy',
];

async function executeDeployTool(fnName, args, workspaceRoot, projectId) {
  const base = `http://127.0.0.1:${activePort}`;
  const resolveTarget = () =>
    resolveDeployTarget({ readStore, DEFAULT_WORKSPACE, safeResolve }, { folder: args.folder || '.', projectId });

  try {
    if (fnName === 'github_list_repos') {
      const repos = await githubTools.listRepos(runCli, DEFAULT_WORKSPACE, args.limit);
      if (!repos.length) return 'No GitHub repositories found on this account.';
      return `GitHub repositories (${repos.length}):\n${repos
        .map((r) => `- ${r.nameWithOwner} (${r.isPrivate ? 'private' : 'public'}) — ${r.url}${r.description ? ` — ${r.description}` : ''}`)
        .join('\n')}`;
    }
    if (fnName === 'github_clone_repo') {
      const cloned = await githubTools.cloneRepo(runCli, {
        repo: args.repo,
        destParent: DEFAULT_WORKSPACE,
        folderName: args.folderName,
      });
      const store = readStore();
      const norm = path.resolve(cloned.path).toLowerCase();
      let projRecord = store.projects.find((p) => path.resolve(p.path || '').toLowerCase() === norm);
      if (!projRecord) {
        projRecord = {
          id: `proj_${Date.now()}`,
          name: cloned.name,
          path: cloned.path,
          createdAt: Date.now(),
        };
        store.projects.unshift(projRecord);
      }
      store.ui = { ...(store.ui || {}), activeProjectId: projRecord.id };
      writeStore(store);
      return cloned.alreadyExists
        ? `Repository already exists locally at ${cloned.path} (active project: "${projRecord.name}").`
        : `CLONED SUCCEEDED: ${args.repo} -> ${cloned.path} (active project switched to "${projRecord.name}").`;
    }
    if (fnName === 'project_sync_status') {
      const targetDir = resolveTarget();
      const [gitSt, fbSt, wfSt] = await Promise.all([
        githubTools.getRepoStatusAndPull(runCli, targetDir, { pull: false, fetchRemote: true }),
        firebaseDeploy.getDeploymentStatus({ runCli, targetDir }),
        githubTools.getWorkflowStatus(runCli, targetDir),
      ]);
      const lines = [];
      if (gitSt.isGitRepo) {
        lines.push(`GIT (${gitSt.branch} -> ${gitSt.remoteUrl}):`);
        lines.push(`- Local HEAD: ${gitSt.localCommit ? `${gitSt.localCommit.hash} (${gitSt.localCommit.date}) — ${gitSt.localCommit.subject}` : 'unknown'}`);
        lines.push(`- Remote HEAD: ${gitSt.remoteCommit ? `${gitSt.remoteCommit.hash} (${gitSt.remoteCommit.date}) — ${gitSt.remoteCommit.subject}` : 'unknown'}`);
        lines.push(`- Sync vs origin/${gitSt.branch}: ahead ${gitSt.ahead}, behind ${gitSt.behind}`);
        lines.push(`- Uncommitted local changes: ${gitSt.isDirty ? `${gitSt.dirtyFiles.length} file(s): ${gitSt.dirtyFiles.slice(0, 12).join(', ')}${gitSt.dirtyFiles.length > 12 ? '…' : ''}` : 'none (working tree clean)'}`);
      } else {
        lines.push(`GIT: ${gitSt.summary}`);
      }
      lines.push('');
      lines.push('FIREBASE HOSTING:');
      if (fbSt.configured) {
        lines.push(`- Project: ${fbSt.firebaseProjectId} | Site: ${fbSt.hostingSiteId} | Live URL: ${fbSt.hostingUrl}`);
        lines.push(`- Live HTTP check: ${fbSt.liveReachable ? `OK (HTTP ${fbSt.liveHttpStatus})` : `Unreachable (${fbSt.liveHttpStatus || 'no response'})`}`);
        lines.push(`- Latest Firebase live release: ${fbSt.lastReleaseTime || 'unknown'}`);
        if (fbSt.lastLocalDeployTime) lines.push(`- Last local deploy cache: ${fbSt.lastLocalDeployTime}`);
      } else {
        lines.push('- Not yet configured in .firebaserc / firebase.json.');
      }
      lines.push('');
      lines.push('GITHUB ACTIONS AUTO-DEPLOY:');
      lines.push(`- Workflows: ${wfSt.workflowFiles.length ? wfSt.workflowFiles.join(', ') : '(none)'}`);
      lines.push(`- Firebase auto-deploy workflow present: ${wfSt.hasFirebaseAutoDeploy ? 'YES' : 'NO'}`);
      lines.push(`- Firebase GitHub secrets configured: ${wfSt.firebaseSecrets.length ? wfSt.firebaseSecrets.join(', ') : '(none found)'}`);
      if (wfSt.recentRuns.length) {
        const top = wfSt.recentRuns[0];
        lines.push(`- Latest Actions run: ${top.workflowName} — ${top.status}/${top.conclusion || 'in_progress'} (${top.createdAt}) ${top.url || ''}`);
      }
      return lines.join('\n');
    }
    if (fnName === 'firebase_sync_and_deploy') {
      const d = await firebaseDeploy.syncAndDeploy({
        runCli,
        targetDir: resolveTarget(),
        githubTools,
        firebaseProjectId: args.firebaseProjectId,
        hostingSiteId: args.hostingSiteId,
        pullFirst: args.pullFirst !== false,
        commitAndPush: args.commitAndPush === true,
        commitMessage: args.commitMessage,
        allowOverwriteExisting: true,
      });
      return `UPDATE & DEPLOY SUCCEEDED. Live URL: ${d.hostingUrl} (HTTP ${d.liveCheck?.status || 'checked'})\nProject: ${d.firebaseProjectId} | Site: ${d.hostingSiteId} | Framework: ${d.framework} | Output: ${d.publicDir}\nSteps:\n- ${d.steps.join('\n- ')}`;
    }
    if (fnName === 'firebase_setup_github_autodeploy') {
      const d = await firebaseDeploy.setupGithubAutoDeploy({
        runCli,
        targetDir: resolveTarget(),
        githubTools,
        firebaseProjectId: args.firebaseProjectId,
        hostingSiteId: args.hostingSiteId,
        branch: args.branch,
        push: args.push !== false,
      });
      const lines = [
        `AUTO-DEPLOY WORKFLOW CREATED: ${d.workflowPath}`,
        `Target: https://${d.hostingSiteId}.web.app (project: ${d.firebaseProjectId}, branch: ${d.branch})`,
        `GitHub Secret (${d.secretName}): ${d.secretConfigured ? 'ALREADY CONFIGURED — auto-deploy is active!' : 'NOT YET SET'}`,
        `Pushed to GitHub: ${d.pushed ? `YES (${d.pushResult?.repoUrl || ''} @ ${d.pushResult?.commit || 'HEAD'})` : `NO${d.pushError ? ` (${d.pushError})` : ''}`}`,
      ];
      if (d.nextActions?.length) {
        lines.push('Remaining one-time action(s):');
        for (const a of d.nextActions) lines.push(`- ${a}`);
      }
      return lines.join('\n');
    }
    if (fnName === 'github_status_and_pull') {
      const st = await githubTools.getRepoStatusAndPull(runCli, resolveTarget(), { pull: args.pull === true, fetchRemote: true });
      if (!st.isGitRepo) return st.summary;
      return [
        `Branch: ${st.branch}`,
        `Remote: ${st.remoteUrl}`,
        st.localCommit ? `Local HEAD: ${st.localCommit.hash} (${st.localCommit.date}) — ${st.localCommit.subject}` : null,
        st.remoteCommit ? `Remote HEAD: ${st.remoteCommit.hash} (${st.remoteCommit.date}) — ${st.remoteCommit.subject}` : null,
        `Ahead: ${st.ahead} | Behind: ${st.behind} | Uncommitted files: ${st.dirtyFiles?.length || 0}`,
        `Status:\n${st.status}`,
        st.fetchNote || null,
        st.pullOutput || null,
      ].filter(Boolean).join('\n');
    }
    if (fnName === 'github_push') {
      const d = await githubTools.pushFolderToGitHub(runCli, resolveTarget(), {
        repoName: args.repoName,
        visibility: args.visibility || 'private',
        commitMessage: args.commitMessage,
      });
      return `GITHUB PUSH SUCCEEDED: ${d.repoUrl} (branch: ${d.branch}, commit: ${d.commit || 'HEAD'}, ${d.visibility})`;
    }
    if (fnName === 'github_issues_and_prs') {
      const out = await githubTools.issuesAndPrs(runCli, resolveTarget(), args);
      return out;
    }
  } catch (err) {
    return `${fnName} FAILED: ${err.message}`;
  }
  if (fnName === 'firebase_list_projects') {
    const r = await fetch(`${base}/api/deploy/status`);
    const d = await r.json();
    if (!d.firebase?.connected) {
      return 'Firebase CLI is not connected/authenticated. Ask the user to run `firebase login` or check Deploy Center.';
    }
    const projects = d.firebase.projects || [];
    if (!projects.length) return 'No Firebase projects found on this account.';
    const withSites = await Promise.all(
      projects.map(async (p) => {
        const sites = await firebaseDeploy.listSites(runCli, p.projectId, DEFAULT_WORKSPACE).catch(() => []);
        const others = sites.filter((s) => s.siteId !== p.projectId.toLowerCase());
        return `- ${p.projectId} (${p.displayName}) — ${sites.length} Hosting site(s)${others.length ? `, ${others.length} extra app site(s): ${others.slice(0, 4).map((s) => s.siteId).join(', ')}${others.length > 4 ? '…' : ''}` : ''}`;
      })
    );
    return `Accessible Firebase projects (rules/Auth/Firestore are project-wide; prefer a project with no other apps for apps that need their own backend):\n${withSites.join('\n')}`;
  }
  if (fnName === 'firebase_list_sites') {
    const id = String(args.firebaseProjectId || '').trim();
    if (!/^[a-z0-9-]+$/i.test(id)) return 'Invalid Firebase Project ID.';
    const sites = await firebaseDeploy.listSites(runCli, id, DEFAULT_WORKSPACE);
    return `Existing sites in ${id}:\n${sites.map((s) => `- ${s.siteId} (${s.type})`).join('\n') || '(none)'}`;
  }
  try {
    if (fnName === 'firebase_deploy_isolated') {
      const d = await firebaseDeploy.deployHosting({
        runCli,
        targetDir: resolveTarget(),
        firebaseProjectId: String(args.firebaseProjectId || '').trim(),
        hostingSiteId: args.hostingSiteId,
        publicDir: args.publicDir || '',
        allowOverwriteExisting: false,
      });
      return `DEPLOY SUCCEEDED. Live URL: ${d.hostingUrl}\nProject: ${d.firebaseProjectId} | Site: ${d.hostingSiteId} | Framework: ${d.framework} | Output: ${d.publicDir}\nSteps:\n- ${d.steps.join('\n- ')}`;
    }
    if (fnName === 'firebase_deploy_backend') {
      const d = await firebaseDeploy.deployBackend({
        runCli,
        targetDir: resolveTarget(),
        firebaseProjectId: String(args.firebaseProjectId || '').trim(),
        only: Array.isArray(args.only) ? args.only : null,
        confirmSharedProject: args.confirmSharedProject === true,
      });
      return `BACKEND DEPLOY SUCCEEDED for ${d.firebaseProjectId}: ${d.deployed.join(', ')}`;
    }
    if (fnName === 'firebase_create_project') {
      const d = await firebaseDeploy.createProject({
        runCli,
        cwd: DEFAULT_WORKSPACE,
        projectId: args.projectId,
        displayName: args.displayName,
        location: args.location,
      });
      return `PROJECT CREATED: ${d.projectId}\n${d.steps.join('\n')}\nConsole: ${d.consoleUrl}\nNote: ${d.note}`;
    }
    if (fnName === 'vercel_deploy') {
      const dir = resolveTarget();
      const r = await runCli('vercel --prod --yes', dir, 600_000);
      if (!r.ok) return `Vercel deploy FAILED: ${r.output.slice(-1500)}`;
      const url = r.output.match(/https:\/\/[a-z0-9.-]+\.vercel\.app[^\s]*/i);
      return `VERCEL DEPLOY SUCCEEDED${url ? `: ${url[0]}` : ''}`;
    }
  } catch (err) {
    return `${fnName} FAILED (nothing was deployed): ${err.message}`;
  }
  return `Unknown deploy tool: ${fnName}`;
}

function buildCompactDiff(relativePath, target, replacement) {
  const removed = target.split('\n').slice(0, 12).map((l) => `- ${l}`);
  const added = replacement.split('\n').slice(0, 12).map((l) => `+ ${l}`);
  return `Edited ${relativePath} (-${target.split('\n').length} / +${replacement.split('\n').length} lines)\n${removed.join('\n')}\n${added.join('\n')}`;
}

async function runParallelSubagents(tasks = [], store) {
  if (!store.settings.openRouterApiKey) {
    return 'Cannot run subagents: OpenRouter API key is not configured.';
  }
  const safeTasks = (Array.isArray(tasks) ? tasks : []).slice(0, 4);
  if (safeTasks.length === 0) return 'No subagent tasks provided.';

  const settled = await Promise.all(
    safeTasks.map(async (t) => {
      const chosen = t.model || selectModelForTask(t.prompt || '', store).model;
      try {
        const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${store.settings.openRouterApiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'http://localhost:5173',
            'X-Title': 'Open Gravity Subagent',
          },
          body: JSON.stringify({
            model: chosen,
            max_tokens: 700,
            messages: [
              { role: 'system', content: `You are a focused specialist subagent: ${t.role || 'Specialist'}. Be concise, concrete, and actionable.` },
              { role: 'user', content: t.prompt || '' },
            ],
          }),
          signal: AbortSignal.timeout(60_000),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) return { role: t.role, model: chosen, ok: false, output: data.error?.message || `HTTP ${r.status}` };
        const text = data.choices?.[0]?.message?.content?.trim() || '(empty response)';
        const usage = data.usage || {};
        return {
          role: t.role,
          model: chosen,
          ok: true,
          tokens: (usage.prompt_tokens || 0) + (usage.completion_tokens || 0),
          output: text,
        };
      } catch (err) {
        return { role: t.role, model: chosen, ok: false, output: err.message };
      }
    })
  );

  return settled
    .map((s, i) => `### Subagent ${i + 1}: ${s.role} (${s.model}${s.tokens ? ` · ${s.tokens} tok` : ''})\n${s.output}`)
    .join('\n\n');
}

async function executeLocalTool(name, args, workspaceRoot) {
  try {
    if (name === 'edit_file') {
      const targetPath = resolveToolPath(workspaceRoot, args.relativePath);
      if (!fs.existsSync(targetPath)) return `File not found: ${args.relativePath}`;
      const current = fs.readFileSync(targetPath, 'utf8');
      if (!current.includes(args.target)) {
        return `Target text not found in ${args.relativePath}. Read the file first and match exact text.`;
      }
      const updated = current.replace(args.target, args.replacement);
      fs.writeFileSync(targetPath, updated, 'utf8');
      return buildCompactDiff(args.relativePath, args.target, args.replacement);
    }
    if (name === 'grep_search') {
      const startDir = resolveToolPath(workspaceRoot, args.subpath || '');
      if (!fs.existsSync(startDir)) return `Folder not found: ${args.subpath || '.'}`;
      const needle = String(args.query || '').toLowerCase();
      const hits = [];
      const walk = (dir, depth = 0) => {
        if (depth > 8 || hits.length >= 60) return;
        let entries = [];
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const e of entries) {
          if (hits.length >= 60) return;
          if (e.name === 'node_modules' || e.name === '.git' || e.name === 'dist') continue;
          const full = path.join(dir, e.name);
          if (e.isDirectory()) {
            walk(full, depth + 1);
          } else {
            try {
              const stat = fs.statSync(full);
              if (stat.size > 400_000) continue;
              const lines = fs.readFileSync(full, 'utf8').split('\n');
              for (let i = 0; i < lines.length; i++) {
                if (lines[i].toLowerCase().includes(needle)) {
                  const rel = path.relative(startDir, full).replace(/\\/g, '/');
                  hits.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 140)}`);
                  if (hits.length >= 60) return;
                }
              }
            } catch (err) { console.warn('[server/index.js]', err?.message || err); }
          }
        }
      };
      walk(startDir, 0);
      return hits.length ? hits.join('\n') : `No matches for "${args.query}".`;
    }
    if (name === 'list_files') {
      const dir = resolveToolPath(workspaceRoot, args.subpath || '');
      if (!fs.existsSync(dir)) return `Directory not found: ${args.subpath || '.'}`;
      const entries = fs.readdirSync(dir, { withFileTypes: true }).slice(0, 100);
      return entries.map((e) => `${e.isDirectory() ? '[DIR] ' : '[FILE] '}${e.name}`).join('\n') || '(Empty folder)';
    }
    if (name === 'read_file') {
      const target = resolveToolPath(workspaceRoot, args.relativePath);
      if (!fs.existsSync(target)) return `File not found: ${args.relativePath}`;
      return readLocalFileWithPdfSupport(target, 20_000);
    }
    if (name === 'read_local_file') {
      return readLocalFileWithPdfSupport(args.filePath, 24_000);
    }
    if (name === 'write_file') {
      const target = resolveToolPath(workspaceRoot, args.relativePath);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, args.content, 'utf8');
      return `Wrote ${args.content.length} chars to ${args.relativePath}`;
    }
    if (name === 'run_command') {
      const cmdCwd = args.cwd ? resolveToolPath(workspaceRoot, args.cwd) : workspaceRoot;
      const env = { ...process.env };
      if (process.platform === 'win32' && fs.existsSync('C:\\Program Files\\nodejs')) {
        const curPath = env.Path || env.PATH || '';
        if (!curPath.toLowerCase().includes('c:\\program files\\nodejs')) {
          env.Path = `C:\\Program Files\\nodejs;${curPath}`;
        }
      }
      return new Promise((resolve) => {
        exec(
          args.command,
          {
            cwd: cmdCwd,
            env,
            shell: process.platform === 'win32' ? 'powershell.exe' : '/bin/bash',
            timeout: 180_000,
            maxBuffer: 8 * 1024 * 1024,
          },
          (err, stdout, stderr) => {
            const out = `${stdout || ''}${stderr ? `\nSTDERR:\n${stderr}` : ''}`.trim();
            if (err) {
              const reason = err.killed ? 'Command timed out after 180s' : `Exit code ${err.code ?? 1}`;
              return resolve(`${reason}:\n${out || err.message}`);
            }
            resolve(`EXIT 0:\n${out || '(Completed with no output)'}`);
          }
        );
      });
    }
    return `Unknown tool: ${name}`;
  } catch (err) {
    return `Tool error (${name}): ${err.message}`;
  }
}

function estimateCostUsd(modelId, promptTokens, completionTokens) {
  const store = readStore();
  const m =
    (store.importedModels || []).find((x) => x.id === modelId) ||
    CURATED_MODELS.find((x) => x.id === modelId);
  if (!m) return ((promptTokens * 1.0 + completionTokens * 3.0) / 1_000_000);
  return (promptTokens * m.promptPer1M + completionTokens * m.completionPer1M) / 1_000_000;
}

// ---------- Direct OpenRouter Agent Chat (SSE Streaming) ----------
// ---------- Approval gate for run_command ("Ask" mode) ----------
// In "ask" mode the tool loop pauses until the UI answers via POST /api/approvals/:id.
// Fails closed: unknown id -> 404, no answer within the timeout -> denied, and
// a dropped client connection -> denied.
const APPROVAL_TIMEOUT_MS = 120_000;
const pendingApprovals = new Map(); // id -> { resolve, timer }

function requestApproval(sendEvent, toolName, args, onRegister, timeoutMs = APPROVAL_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const id = `appr_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const settle = (approved) => {
      const entry = pendingApprovals.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pendingApprovals.delete(id);
      resolve(approved);
    };
    const timer = setTimeout(() => settle(false), timeoutMs);
    pendingApprovals.set(id, { resolve: settle, timer });
    if (onRegister) onRegister(id);
    sendEvent('approval_request', { id, name: toolName, args });
  });
}

app.post('/api/approvals/:id', validateBody(approvalSchema), (req, res) => {
  const entry = pendingApprovals.get(req.params.id);
  if (!entry) {
    return res.status(404).json({ error: 'Unknown or expired approval request.' });
  }
  entry.resolve(req.body?.approved === true);
  res.json({ ok: true });
});

function pickAvailableModel(store, candidates, fallback) {
  const catalog = Array.isArray(store.importedModels) ? store.importedModels : [];
  for (const id of candidates) {
    const found = catalog.find((m) => m.id === id || m.id.startsWith(id));
    if (found) return found.id;
  }
  return fallback;
}

const APP_ARCHITECT_PLAYBOOK = `
--- Execution-First Playbook (Antigravity Mode) ---
ACT FIRST, EXPLAIN BRIEFLY AFTER: When the user asks you to check status, update an app, deploy, fix a bug, or set up automatic GitHub deploys, DO IT immediately using your tools — NEVER reply with a manual how-to tutorial or ask "Would you like me to do this or would you prefer to do it manually?".
Tool selection:
1. **Direct Code, Git & Deploy Tools** (default): Use \`read_file\`, \`edit_file\`, \`write_file\`, \`run_command\`, \`project_sync_status\`, \`firebase_sync_and_deploy\`, \`firebase_setup_github_autodeploy\`, \`github_push\`, and \`firebase_deploy_isolated\` directly.
2. **REA** (only for reverse-engineering existing live websites, .asar, .apk, or binaries): Use REA only when inspecting an external reference app/site.
3. **Treg Tools** (only for live external data/media APIs): Search Treg catalog and check pricing before calling.
`;

function selectStrategyForTask(message = '', reaConnected = false, tregEnabled = false) {
  const t = String(message).toLowerCase();
  const hasUrl = /https?:\/\/[^\s"'<>]+/i.test(message);
  const wantsRea =
    hasUrl ||
    /(rea__|reverse.?engineer|clone|copy feature|like muse|how does .+ work|inspect|\.apk\b|\.asar\b|\.exe\b|\.dll\b|electron|binary)/.test(t);
  const wantsTreg =
    /(treg|backlink|seo|keyword|ranking|traffic|lead|work email|phone number|local business|plumber|restaurant|linkedin|instagram|tiktok|youtube|reddit|meta ads|scrape|generate image|generate video|voiceover|tts|music|ugc)/.test(t);

  const missing = [];
  if (wantsRea && !reaConnected) missing.push('REA MCP is not connected (click REA -> Connect REA)');
  if (wantsTreg && !tregEnabled) missing.push('Treg Tools token is not active (click Treg Tools -> Save token)');

  if (wantsRea && wantsTreg) {
    return {
      primary: 'hybrid',
      label: 'REA + Treg + AI',
      reason: 'Uses REA to recover the reference structure/UX, Treg for live external data or media, and an AI model to build & deploy.',
      steps: [
        'Inspect the reference target with REA (auto-saves full evidence to workspace/rea-evidence/).',
        'Search Treg catalog for the live data/media APIs you need and check per-call pricing.',
        'Build the clean app with DeepSeek V3, preview in the right pane, then push to GitHub & deploy isolated to Firebase.',
      ],
      missing,
    };
  }
  if (wantsRea) {
    return {
      primary: 'rea',
      label: 'REA + AI Build',
      reason: 'References an existing app/site/binary — inspect real evidence with REA first instead of guessing, then rebuild cleanly.',
      steps: [
        'Auto-detect target type (Web / Electron JS / Android / Native) and run REA inspection.',
        'Review saved files & evidence in workspace/ (use Gemini 2.5 Flash Lite for large scans).',
        'Build the clean version with DeepSeek V3, preview beside chat, and deploy isolated to Firebase.',
      ],
      missing,
    };
  }
  if (wantsTreg) {
    return {
      primary: 'treg',
      label: 'Treg Tools + AI',
      reason: 'Needs live structured data or real AI media generation — Treg replaces expensive monthly subscriptions with pay-per-call APIs.',
      steps: [
        'Search Treg catalog (treg__catalog_search) to find the right endpoint and read its price.',
        'Approve and invoke treg__call (results auto-save to workspace/treg-results/).',
        'Use DeepSeek V3 to turn those real records or media into a working app or dashboard.',
      ],
      missing,
    };
  }
  return {
    primary: 'ai',
    label: 'AI Model Direct',
    reason: 'Greenfield code, UI, logic, debugging, or deployment — fastest and cheapest to build directly with an AI model.',
    steps: [
      'Plan the minimal clean architecture and core views.',
      'Build & iterate with DeepSeek V3 while previewing live in the right-side pane.',
      'Push to GitHub and deploy to an isolated Firebase Hosting site when ready.',
    ],
    missing,
  };
}

function selectModelForTask(message = '', store) {
  const t = String(message).toLowerCase();

  // Stage 1: Heavy scanning, REA inspections, summarizing large exports -> cheapest 1M context model
  if (
    /(rea__|inspect|reverse.?engineer|export_web|analyze_web|muse-export|summarize|scan|list_files|large|chunk|bundle|log)/.test(t)
  ) {
    return {
      model: pickAvailableModel(
        store,
        ['google/gemini-2.5-flash-lite', 'google/gemini-2.5-flash', 'deepseek/deepseek-chat-v3-0324'],
        'deepseek/deepseek-chat-v3-0324'
      ),
      stage: 'inspect',
      reason: 'Auto-picked for cheap large-context scanning / REA inspection',
    };
  }

  // Stage 4: Deep debugging, architecture, hard reasoning -> DeepSeek R1
  if (/(debug|why does|root cause|architect|security|audit|fix this bug|error|crash|complex|compare)/.test(t)) {
    return {
      model: pickAvailableModel(
        store,
        ['deepseek/deepseek-r1-0528', 'deepseek/deepseek-r1', 'deepseek/deepseek-chat-v3-0324'],
        'deepseek/deepseek-chat-v3-0324'
      ),
      stage: 'reason',
      reason: 'Auto-picked for deep reasoning / debugging',
    };
  }

  // Stage 2: Building, coding, creating files, deploying -> DeepSeek V3
  if (/(build|create|write|edit|refactor|clone|react|vite|html|css|app|deploy|github|firebase|push|install|run )/.test(t)) {
    return {
      model: pickAvailableModel(
        store,
        ['deepseek/deepseek-chat-v3-0324', 'deepseek/deepseek-chat', 'openai/gpt-4o-mini'],
        'deepseek/deepseek-chat-v3-0324'
      ),
      stage: 'build',
      reason: 'Auto-picked best quality-per-krone for building & deploying',
    };
  }

  // Stage 3: Default for workspace questions, checks, and everyday edits -> DeepSeek V3 (reliable tool use, pennies per turn)
  return {
    model: pickAvailableModel(
      store,
      ['deepseek/deepseek-chat-v3-0324', 'deepseek/deepseek-chat', 'google/gemini-2.5-flash'],
      'deepseek/deepseek-chat-v3-0324'
    ),
    stage: 'default',
    reason: 'Auto-picked reliable low-cost coding/agent model',
  };
}

function suggestNextSteps(_message = '', finalReply = '', toolSteps = [], savedProject = null) {
  const toolNames = toolSteps.map((t) => t.name || '');
  const usedRea = toolNames.some((n) => n.startsWith('rea__'));
  const usedTreg = toolNames.some((n) => n.startsWith('treg__'));
  const wroteFiles = toolNames.includes('write_file') || toolNames.includes('edit_file');
  const pushedGithub = toolNames.includes('github_push');
  const deployedFirebase =
    toolNames.includes('firebase_deploy_isolated') || toolNames.includes('firebase_sync_and_deploy');
  const setupAutoDeploy = toolNames.includes('firebase_setup_github_autodeploy');
  const checkedSync = toolNames.includes('project_sync_status');
  const listedFirebase = toolNames.includes('firebase_list_sites');

  // Detect folder name mentioned in tool calls or reply
  let folder = savedProject?.folder || '';
  if (!folder) {
    for (const t of toolSteps) {
      if (t.args?.folder) {
        folder = String(t.args.folder);
        break;
      }
      if (t.args?.relativePath && String(t.args.relativePath).includes('/')) {
        folder = String(t.args.relativePath).split('/')[0];
        break;
      }
    }
  }
  if (!folder && /muse-clone-app/i.test(finalReply)) folder = 'muse-clone-app';
  else if (!folder && /muse-clone/i.test(finalReply)) folder = 'muse-clone';

  if (setupAutoDeploy) {
    return {
      stage: 'Auto-Deploy Ready',
      question: 'GitHub Actions auto-deploy workflow is in place! What would you like to do next?',
      folder,
      actions: [
        { type: 'prompt', label: 'Sync & Redeploy Now', primary: true, prompt: 'Sync with GitHub and deploy the latest changes to Firebase Hosting now.' },
        { type: 'prompt', label: 'Check Sync Status', prompt: 'Check project_sync_status to verify GitHub, Actions, and the live site.' },
      ],
    };
  }

  if (deployedFirebase) {
    let liveUrl = '';
    for (const t of toolSteps) {
      if (['firebase_sync_and_deploy', 'firebase_deploy_isolated', 'vercel_deploy'].includes(t.name || '')) {
        const m = String(t.result || '').match(/https:\/\/[^\s)"']+\.(?:web\.app|firebaseapp\.com|vercel\.app|run\.app)[^\s)"']*/i);
        if (m) {
          liveUrl = m[0].replace(/[.,;]+$/, '');
          break;
        }
      }
    }
    return {
      stage: 'Live',
      question: liveUrl
        ? `Your app is live at ${liveUrl} — opened in the right pane!`
        : 'Your app is live on Firebase Hosting! What would you like to do next?',
      folder,
      liveUrl: liveUrl || undefined,
      actions: [
        { type: 'preview_live', label: 'Preview Live Site', url: liveUrl || undefined, primary: true },
        { type: 'prompt', label: 'Enable GitHub Auto-Deploy', prompt: 'Set up automatic GitHub Actions deployment so every push to main updates the live Firebase site.' },
        { type: 'prompt', label: 'Keep Improving', prompt: `Let's improve ${folder || 'the app'} — add polish and mobile layout checks.` },
      ],
    };
  }

  if (checkedSync) {
    return {
      stage: 'Status Checked',
      question: 'Want to deploy the latest changes live or enable automatic deploys on GitHub push?',
      folder,
      actions: [
        { type: 'prompt', label: 'Update & Deploy Now', primary: true, prompt: 'Sync with GitHub and deploy the latest changes to the live Firebase Hosting site now.' },
        { type: 'prompt', label: 'Enable Auto-Deploy', prompt: 'Set up automatic Firebase Hosting deployment whenever the GitHub repo is updated.' },
        { type: 'deploy', label: 'Open Deploy Center', folder: folder || '.' },
      ],
    };
  }

  if (pushedGithub) {
    return {
      stage: 'On GitHub',
      question: 'Your code is pushed to GitHub! Ready to deploy it to its own isolated Firebase Hosting site?',
      folder,
      actions: [
        { type: 'prompt', label: 'Check Firebase Sites', prompt: 'List all existing Firebase Hosting sites in my Firebase project so we pick a safe new site ID.' },
        { type: 'deploy', label: 'Open Deploy Center', folder: folder || 'muse-clone-app' },
      ],
    };
  }

  if (usedTreg && !usedRea && !wroteFiles) {
    return {
      stage: 'Treg Data Ready',
      question: 'Live data fetched via Treg! Would you like to save it or build a UI/dashboard around it?',
      folder: folder || 'treg-app',
      actions: [
        { type: 'files', label: 'View Files' },
        { type: 'prompt', label: 'Build Dashboard', primary: true, prompt: 'Build a clean interactive web app in workspace/treg-app using the Treg data we just fetched (do NOT re-call paid Treg tools).' },
      ],
    };
  }

  if (usedRea) {
    return {
      stage: 'REA Complete',
      question: 'Evidence is saved locally! Ready to build a clean working app from these findings?',
      folder: folder || 'muse-clone',
      actions: [
        { type: 'files', label: 'View Files' },
        ...(folder || savedProject?.hasIndexHtml ? [{ type: 'preview', label: 'Preview', folder: folder || 'muse-clone' }] : []),
        {
          type: 'prompt',
          label: 'Build Full App',
          primary: true,
          prompt: `Build the full app in workspace/${folder ? `${folder.replace(/-app$/, '')}-app` : 'rea-app'} using the concrete REA findings already saved in workspace/${folder || 'rea-evidence'} (do NOT re-inspect the live browser).`,
        },
      ],
    };
  }

  if (wroteFiles) {
    const targetFolder = folder || 'muse-clone-app';
    return {
      stage: 'Built',
      question: `Files saved in workspace/${targetFolder}! Want to preview it live or ship it to GitHub & Firebase?`,
      folder: targetFolder,
      actions: [
        { type: 'preview', label: 'Preview', folder: targetFolder },
        { type: 'prompt', label: 'Push to GitHub', prompt: `Push ${targetFolder} to GitHub as a new private repo named ${targetFolder}.` },
        { type: 'deploy', label: 'Deploy to Firebase', folder: targetFolder, primary: true },
      ],
    };
  }

  if (listedFirebase) {
    const targetFolder = folder || 'muse-clone-app';
    return {
      stage: 'Ready to Deploy',
      question: 'Now that you see the existing sites, ready to deploy to a brand-new isolated Hosting site?',
      folder: targetFolder,
      actions: [
        { type: 'deploy', label: 'Open Deploy Center', folder: targetFolder, primary: true },
      ],
    };
  }

  return {
    stage: 'Next Step',
    question: 'What would you like to do next?',
    folder,
    actions: [
      { type: 'rea', label: 'Inspect with REA' },
      { type: 'prompt', label: 'Build an App', prompt: 'Help me plan and build a clean web app in workspace/my-app.' },
      { type: 'deploy', label: 'Deploy Center', folder: folder || 'muse-clone-app' },
    ],
  };
}

app.post('/api/chat', validateBody(chatSchema), async (req, res) => {
  const store = readStore();
  const { conversationId, projectId, message, model, autoModel } = req.body || {};

  if (!store.settings.openRouterApiKey) {
    return res.status(400).json({ error: 'Add your OpenRouter API key in Settings first.' });
  }

  const project = store.projects.find((p) => p.id === projectId) || store.projects[0];
  let workspaceRoot = project?.path || store.settings.workspacePath || DEFAULT_WORKSPACE;

  // R20: Auto-checkpoint the workspace before each agent turn so any bad edit can be undone
  await createCheckpoint(workspaceRoot, message || 'agent turn');

  let conv = store.conversations.find((c) => c.id === conversationId);

  const isContinuation =
    Boolean(conv?.model && conv.messages.length >= 2) &&
    (/^\s*(continue|proceed|go ahead|keep going|do it|yes|ok|okay|next|fix it|finish|carry on|pls|please|fortsett|kjør på|gjør det)[\s!.,?a-z]*$/i.test(
      String(message || '').trim()
    ) ||
      String(message || '').trim().length <= 32);

  const useAutoModel = autoModel !== undefined ? Boolean(autoModel) : store.settings.autoModel !== false;
  const prevIsWeakModel = /(gpt-4o-mini|flash-lite|mini|haiku-3)/i.test(String(conv?.model || ''));
  let routing = null;
  let activeModel;
  if (useAutoModel && isContinuation && !prevIsWeakModel) {
    activeModel = conv.model;
    routing = {
      model: conv.model,
      stage: 'continue',
      reason: 'Keeping active model to preserve task continuity',
    };
  } else {
    routing = useAutoModel ? selectModelForTask(message, store) : null;
    activeModel = routing ? routing.model : model || conv?.model || store.settings.defaultModel;
  }

  if (!conv) {
    conv = {
      id: conversationId || `conv_${Date.now()}`,
      projectId: project?.id || 'default-workspace',
      title: (message || 'New conversation').slice(0, 48),
      model: activeModel,
      engine: 'openrouter',
      messages: [],
      costUsd: 0,
      updatedAt: Date.now(),
    };
    store.conversations.unshift(conv);
  }

  conv.messages.push({
    id: `msg_${Date.now()}`,
    role: 'user',
    content: message,
    timestamp: Date.now(),
  });
  conv.model = activeModel;
  conv.updatedAt = Date.now();
  store.ui = {
    ...(store.ui || {}),
    activeProjectId: conv.projectId || store.ui?.activeProjectId || 'default-workspace',
    activeConversationId: conv.id,
  };
  writeStore(store);

  // Set up SSE with 10s keepalive heartbeats so Cloud Run / proxies never drop long tool turns
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const sendEvent = (type, payload) => {
    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify({ type, ...payload })}\n\n`);
    }
  };
  const sseHeartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(': keepalive\n\n');
  }, 10_000);

  // If the client disconnects mid-request, deny anything still awaiting approval
  // so no command runs for a user who is no longer there.
  const myApprovals = new Set();
  res.on('close', () => {
    for (const id of myApprovals) pendingApprovals.get(id)?.resolve(false);
  });

  const tregStatusNow = tregManager.getStatus(store.settings);
  const strategy = selectStrategyForTask(message, reaManager.connected, tregStatusNow.enabled);

  sendEvent('conversation', {
    conversationId: conv.id,
    title: conv.title,
    routedModel: activeModel,
    routeReason: routing?.reason || null,
    routeStage: routing?.stage || null,
    strategy,
  });

function autoDetectReaTarget(text = '') {
  const s = String(text);
  const urlMatch = s.match(/https?:\/\/[^\s"'<>]+/i);
  if (urlMatch) {
    const u = urlMatch[0];
    // Never treat Git repos or cloud consoles as REA web reverse-engineering targets
    if (!/(github\.com|gitlab\.com|bitbucket\.org|console\.firebase\.google\.com|console\.cloud\.google\.com|\.git\b)/i.test(u)) {
      return { category: 'web', targetUrl: u, reason: 'detected URL' };
    }
  }
  if (/\.apk\b|\bandroid\b|\bapks?\b/i.test(s)) {
    return { category: 'android', targetUrl: null, reason: 'detected Android/APK target' };
  }
  if (/\.asar\b|\belectron\b|\bnode_modules\b|\b\.js\b/i.test(s)) {
    return { category: 'js', targetUrl: null, reason: 'detected Electron/JS target' };
  }
  if (/\.(exe|dll|so|dylib|bin|elf)\b|\bbinary\b|\bnative\b/i.test(s)) {
    return { category: 'native', targetUrl: null, reason: 'detected native binary target' };
  }
  return null;
}

  let reaCategory = store.settings.reaCategory || 'web';
  let reaActive = reaManager.connected && store.settings.reaEnabled !== false;
  const detected = autoDetectReaTarget(message);
  let cdpInfo = { running: false };

  if (reaActive && detected) {
    // Automatically pick the right REA tool category so the user never has to switch manually
    reaCategory = detected.category;
    if (detected.targetUrl && /rea|inspect|reverse|clone|capture|analyz/i.test(message || '')) {
      cdpInfo = await reaManager.checkDebugBrowser();
      if (!cdpInfo.running) {
        sendEvent('tool_start', {
          id: `auto_cdp_${Date.now()}`,
          name: 'auto_launch_debug_browser',
          args: { url: detected.targetUrl, reason: detected.reason },
        });
        cdpInfo = await reaManager.launchDebugBrowser(detected.targetUrl).catch(() => ({ running: false }));
        sendEvent('tool_done', {
          id: `auto_cdp_${Date.now()}`,
          name: 'auto_launch_debug_browser',
          args: { url: detected.targetUrl },
          result: cdpInfo.running
            ? `Chrome/Edge debug browser ready at ${cdpInfo.url} (${cdpInfo.tabs?.length || 0} tab(s))`
            : 'Could not auto-launch debug browser.',
        });
      }
    } else if (reaCategory === 'web') {
      cdpInfo = await reaManager.checkDebugBrowser();
    }
  } else if (reaActive) {
    cdpInfo = await reaManager.checkDebugBrowser();
  }

  const reaSkillSuffix =
    reaActive && store.settings.reaSkillEnabled !== false
      ? reaManager.getSkillPrompt(store.settings.reaPath, reaCategory, cdpInfo.running)
      : '';
  const tregActive = tregManager.getStatus(store.settings).enabled;
  const tregSkillSuffix =
    tregActive && store.settings.tregSkillEnabled !== false
      ? await tregManager.getSkillPrompt(store.settings)
      : '';
  const activeTools = [
    ...AGENT_TOOLS,
    ...(reaActive ? reaManager.getOpenAiToolDefinitions(reaCategory) : []),
    ...(tregActive ? tregManager.getToolDefinitions() : []),
    ...mcpRegistry.getOpenAiToolDefinitions(),
  ];

  // Build compact workspace snapshot (files + git + Firebase config) so the model immediately knows
  // which repo and Hosting site the user is working in without guessing or listing unrelated projects.
  let topLevelListing = '';
  const projectFacts = [];
  try {
    if (fs.existsSync(workspaceRoot)) {
      topLevelListing = fs
        .readdirSync(workspaceRoot, { withFileTypes: true })
        .filter((e) => e.name !== 'node_modules' && e.name !== '.git')
        .slice(0, 30)
        .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
        .join(', ');
      const fbRcPath = path.join(workspaceRoot, '.firebaserc');
      if (fs.existsSync(fbRcPath)) {
        const rc = JSON.parse(fs.readFileSync(fbRcPath, 'utf8'));
        if (rc?.projects?.default) projectFacts.push(`Firebase Project: ${rc.projects.default}`);
      }
      const fbJsonPath = path.join(workspaceRoot, 'firebase.json');
      if (fs.existsSync(fbJsonPath)) {
        const fb = JSON.parse(fs.readFileSync(fbJsonPath, 'utf8'));
        if (fb?.hosting?.site) {
          projectFacts.push(`Firebase Hosting Site: ${fb.hosting.site} (https://${fb.hosting.site}.web.app)`);
        }
        if (fb?.firestore?.database) {
          projectFacts.push(`Firestore DB: ${fb.firestore.database}`);
        }
      }
      const gitCfgPath = path.join(workspaceRoot, '.git', 'config');
      if (fs.existsSync(gitCfgPath)) {
        const gitCfg = fs.readFileSync(gitCfgPath, 'utf8');
        const m = gitCfg.match(/url\s*=\s*(.+)/i);
        if (m) projectFacts.push(`Git Remote: ${m[1].trim()}`);
      }
      const gitHeadPath = path.join(workspaceRoot, '.git', 'HEAD');
      if (fs.existsSync(gitHeadPath)) {
        const head = fs.readFileSync(gitHeadPath, 'utf8').trim();
        const bm = head.match(/ref:\s*refs\/heads\/(.+)/);
        if (bm) projectFacts.push(`Git Branch: ${bm[1]}`);
      }
    }
  } catch {
    /* ignore snapshot read errors */
  }
  const factsSuffix = projectFacts.length ? `\nProject config: ${projectFacts.join(' | ')}.` : '';

  // Preserve compact tool-execution memory across turns & cap history window to avoid context overflow
  const recentMessages = conv.messages.slice(-24);
  const formatHistoryMessage = (m) => {
    let text = String(m.content || '');
    if (m.role === 'assistant' && Array.isArray(m.tools) && m.tools.length > 0) {
      const summary = m.tools
        .slice(-12)
        .map((t) => {
          const argHint =
            t.args?.relativePath ||
            t.args?.filePath ||
            t.args?.command ||
            t.args?.repo ||
            t.args?.subpath ||
            t.args?.query ||
            '';
          const resSnippet = String(t.result || '')
            .replace(/\s+/g, ' ')
            .slice(0, 180);
          return `- ${t.name}(${String(argHint).slice(0, 80)}): ${resSnippet}`;
        })
        .join('\n');
      text = `${text}\n\n[Completed tool calls in this turn — already executed on disk:\n${summary}]`;
    }
    return { role: m.role, content: text };
  };

  const llmMessages = [
    {
      role: 'system',
      content: `${store.customizations.globalRules || ''}${APP_ARCHITECT_PLAYBOOK}${reaSkillSuffix}${tregSkillSuffix}\n\nACTIVE WORKSPACE: Project "${project?.name || 'workspace'}" at \`${workspaceRoot}\`${topLevelListing ? ` (top-level: ${topLevelListing})` : ''}.${factsSuffix}\n\nANTIGRAVITY EXECUTION RULES (CRITICAL):\n1. **ACT FIRST, DO NOT LECTURE**: When the user asks to update, fix, deploy, or enable automatic deployment, EXECUTE the changes directly using your tools instead of printing manual instructions or asking "Would you like me to do this or prefer manually?". Only ask the user for something you genuinely cannot do (like adding a secret in GitHub if it isn't set yet, or interactive OAuth).\n2. **REAL SYNC CHECKS**: When asked "is it updated?", "does live have the newest changes?", or "check deployment status", ALWAYS call \`project_sync_status\` first — it fetches remote GitHub commits, checks uncommitted local files, inspects the live Firebase Hosting release timestamp & HTTP status, and checks GitHub Actions workflows/secrets. Never guess from stale \`git status\` or \`firebase_list_sites\`.\n3. **ONE-STEP UPDATE & DEPLOY**: When asked to update/redeploy the live app with the newest changes, call \`firebase_sync_and_deploy\` directly (it auto-reads \`.firebaserc\` and \`firebase.json\`, syncs git, builds, updates this app's existing dedicated Hosting site, and verifies HTTP 200).\n4. **AUTOMATIC GITHUB -> FIREBASE DEPLOY**: When asked to make the app auto-update whenever the GitHub repo is updated, call \`firebase_setup_github_autodeploy\` immediately! It writes a valid \`.github/workflows/firebase-hosting-merge.yml\`, checks existing GitHub Actions secrets, and pushes it. NEVER suggest \`firebase apps:sdkconfig\` as a service account key (that command only outputs client web SDK config; service account setup uses \`firebase init hosting:github\` or IAM service account JSON).\n5. **FOCUS ON THIS PROJECT**: Always operate on the active project ("${project?.name || 'workspace'}") unless the user names another.\n\nLOCAL ACCESS & TOOLS: You run locally inside Open Gravity on the user's computer with direct filesystem and CLI tools: \`read_file\`, \`read_local_file\` (any absolute path, incl. PDFs), \`write_file\`, \`edit_file\`, \`grep_search\`, \`run_command\`, \`project_sync_status\`, \`firebase_sync_and_deploy\`, \`firebase_setup_github_autodeploy\`, \`github_list_repos\`, \`github_clone_repo\`, \`github_status_and_pull\`, \`github_push\`, \`github_issues_and_prs\`, \`firebase_list_projects\`, \`firebase_list_sites\`, \`firebase_create_project\`, \`firebase_deploy_isolated\`, \`firebase_deploy_backend\`, and \`vercel_deploy\`. Current strategy: **${strategy.label}** (${strategy.reason}).${strategy.missing?.length ? ` Missing connections: ${strategy.missing.join('; ')}.` : ''}\n\nSTRICT TOOL HONESTY (NEVER VIOLATE): NEVER claim you ran a command, pushed to GitHub, deployed rules/Hosting, edited a file, or that an app/URL is live unless a tool actually ran and returned success in THIS turn. NEVER fabricate logs or placeholder URLs. If a tool FAILED, report the exact error clearly. Keep replies concise and action-oriented.`,
    },
    ...recentMessages.map(formatHistoryMessage),
  ];

  let totalPrompt = 0;
  let totalCompletion = 0;
  const toolSteps = [];
  let finalReply = '';

  try {
    // Up to 25 agentic tool loops (still protected by maxTurnCostUsd budget guard)
    const MAX_AGENT_STEPS = 25;
    for (let step = 0; step < MAX_AGENT_STEPS; step++) {
      const stepCost = estimateCostUsd(activeModel, totalPrompt, totalCompletion);
      const maxCost = Number(store.settings.maxTurnCostUsd);
      if (step > 0 && Number.isFinite(maxCost) && maxCost > 0 && stepCost >= maxCost) {
        const keepGoing = await requestApproval(
          sendEvent,
          'cost_budget_guard',
          {
            currentCostUsd: Number(stepCost.toFixed(5)),
            budgetCapUsd: maxCost,
            step,
            note: `Turn spent $${stepCost.toFixed(4)} (cap: $${maxCost.toFixed(2)}). Continue running tools?`,
          },
          (id) => myApprovals.add(id)
        );
        if (!keepGoing) break;
      }

      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${store.settings.openRouterApiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'http://localhost:5173',
          'X-Title': 'Open Gravity',
        },
        body: JSON.stringify({
          model: activeModel,
          messages: llmMessages,
          tools: activeTools,
          tool_choice: 'auto',
        }),
        signal: AbortSignal.timeout(120_000),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error?.message || `OpenRouter responded with HTTP ${response.status}`);
      }

      if (data.usage) {
        totalPrompt += data.usage.prompt_tokens || 0;
        totalCompletion += data.usage.completion_tokens || 0;
      }

      const choice = data.choices?.[0]?.message;
      if (!choice) throw new Error('Empty response from model');

      if (choice.tool_calls && choice.tool_calls.length > 0) {
        llmMessages.push(choice);
        for (const tc of choice.tool_calls) {
          const fnName = tc.function.name;
          let parsedArgs = {};
          try {
            parsedArgs = JSON.parse(tc.function.arguments || '{}');
          } catch {
            parsedArgs = {};
          }
          sendEvent('tool_start', { id: tc.id, name: fnName, args: parsedArgs });
          let result;
          if (tregManager.isTregTool(fnName)) {
            // In Ask mode, pause paid treg__call invocations for confirmation
            if (fnName === 'treg__call' && store.settings.approvalMode === 'ask') {
              const approved = await requestApproval(sendEvent, fnName, parsedArgs, (id) => myApprovals.add(id));
              result = approved
                ? await tregManager.callTool(fnName, parsedArgs, store.settings, workspaceRoot).catch((e) => `Treg error: ${e.message}`)
                : 'Treg tool call was not approved by the user.';
            } else {
              result = await tregManager.callTool(fnName, parsedArgs, store.settings, workspaceRoot).catch((e) => `Treg error: ${e.message}`);
            }
          } else if (reaManager.isReaTool(fnName)) {
            if (store.settings.approvalMode === 'ask') {
              const approved = await requestApproval(sendEvent, fnName, parsedArgs, (id) => myApprovals.add(id));
              result = approved
                ? await reaManager.callTool(fnName, parsedArgs, workspaceRoot).catch((e) => `REA error: ${e.message}`)
                : 'REA-verktøykall ble ikke godkjent av brukeren.';
            } else {
              result = await reaManager.callTool(fnName, parsedArgs, workspaceRoot).catch((e) => `REA error: ${e.message}`);
            }
          } else if (fnName === 'spawn_subagents') {
            result = await runParallelSubagents(parsedArgs.tasks, store);
          } else if (mcpRegistry.findTool(fnName)) {
            result = await mcpRegistry.callTool(fnName, parsedArgs).catch((e) => `MCP error: ${e.message}`);
          } else if (DEPLOY_TOOL_NAMES.includes(fnName)) {
            const alwaysAsk = ['firebase_deploy_backend', 'firebase_create_project'].includes(fnName);
            const readOnly =
              ['project_sync_status', 'firebase_list_projects', 'firebase_list_sites', 'github_list_repos'].includes(fnName) ||
              (fnName === 'github_status_and_pull' && parsedArgs.pull !== true) ||
              (fnName === 'github_issues_and_prs' && /^list_/.test(String(parsedArgs.action || '')));
            if (!readOnly && (alwaysAsk || store.settings.approvalMode === 'ask')) {
              const approved = await requestApproval(sendEvent, fnName, parsedArgs, (id) => myApprovals.add(id));
              result = approved
                ? await executeDeployTool(fnName, parsedArgs, workspaceRoot, project?.id)
                : 'Deployment action was not approved by the user.';
            } else {
              result = await executeDeployTool(fnName, parsedArgs, workspaceRoot, project?.id);
            }
            // If github_clone_repo succeeded, switch workspaceRoot immediately for the rest of this turn
            if (fnName === 'github_clone_repo' && typeof result === 'string' && !result.includes('FAILED')) {
              const refreshed = readStore();
              const activeP = refreshed.projects.find((p) => p.id === refreshed.ui?.activeProjectId);
              if (activeP?.path && fs.existsSync(activeP.path)) {
                workspaceRoot = activeP.path;
              }
            }
          } else if ((fnName === 'run_command' || fnName === 'read_local_file') && store.settings.approvalMode === 'ask') {
            const approved = await requestApproval(sendEvent, fnName, parsedArgs, (id) => myApprovals.add(id));
            result = approved
              ? await executeLocalTool(fnName, parsedArgs, workspaceRoot)
              : 'Action was not approved by the user (denied or timed out). Do not retry without asking.';
          } else {
            result = await executeLocalTool(fnName, parsedArgs, workspaceRoot);
          }
          const stepRecord = { id: tc.id, name: fnName, args: parsedArgs, result };
          toolSteps.push(stepRecord);
          sendEvent('tool_done', stepRecord);

          const rawResult = String(result ?? '');
          llmMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content:
              rawResult.length > 12000
                ? `${rawResult.slice(0, 12000)}\n...[truncated ${rawResult.length - 12000} chars to save tokens]`
                : rawResult,
          });
        }
        continue;
      }

      finalReply = choice.content || '';
      sendEvent('delta', { text: finalReply });
      break;
    }

    // Guarantee a written response even if the agent used all tool steps (with live token streaming)
    if (!finalReply) {
      llmMessages.push({
        role: 'user',
        content:
          'You have reached the tool-call limit for this turn. Stop calling tools and write a clear, complete answer based on the concrete evidence you already collected above.',
      });
      const finalRes = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${store.settings.openRouterApiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'http://localhost:5173',
          'X-Title': 'Open Gravity',
        },
        body: JSON.stringify({
          model: activeModel,
          messages: llmMessages,
          stream: true,
        }),
        signal: AbortSignal.timeout(120_000),
      });
      if (finalRes.ok && finalRes.body) {
        const reader = finalRes.body.getReader();
        const decoder = new TextDecoder();
        let sseBuf = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuf += decoder.decode(value, { stream: true });
          const lines = sseBuf.split('\n');
          sseBuf = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (payload === '[DONE]') continue;
            try {
              const json = JSON.parse(payload);
              const piece = json.choices?.[0]?.delta?.content || '';
              if (piece) {
                finalReply += piece;
                sendEvent('delta', { text: piece });
              }
              if (json.usage) {
                totalPrompt += json.usage.prompt_tokens || 0;
                totalCompletion += json.usage.completion_tokens || 0;
              }
            } catch (err) { console.warn('[server/index.js]', err?.message || err); }
          }
        }
      }
      if (!finalReply) {
        finalReply =
          'Tool calls completed above, but no summary text was returned. Ask to summarize the saved findings to see the full report.';
        sendEvent('delta', { text: finalReply });
      }
    }

    const costUsd = estimateCostUsd(activeModel, totalPrompt, totalCompletion);
    const savedProject = saveReaArtifactsFromReply(workspaceRoot, conv.title, finalReply, toolSteps);
    const nextStep = suggestNextSteps(message, finalReply, toolSteps, savedProject);

    const latestStore = readStore();
    const targetConv = latestStore.conversations.find((c) => c.id === conv.id);
    if (targetConv) {
      targetConv.messages.push({
        id: `msg_${Date.now()}_a`,
        role: 'assistant',
        content: finalReply,
        tools: toolSteps,
        savedProject: savedProject || undefined,
        nextStep,
        strategy,
        routeReason: routing?.reason || undefined,
        model: activeModel,
        tokens: { prompt: totalPrompt, completion: totalCompletion },
        costUsd,
        timestamp: Date.now(),
      });
      targetConv.costUsd = (targetConv.costUsd || 0) + costUsd;
      targetConv.updatedAt = Date.now();
    }

    latestStore.usage.totalPromptTokens += totalPrompt;
    latestStore.usage.totalCompletionTokens += totalCompletion;
    latestStore.usage.totalCostUsd += costUsd;
    latestStore.usage.history.unshift({
      timestamp: Date.now(),
      model: activeModel,
      promptTokens: totalPrompt,
      completionTokens: totalCompletion,
      costUsd,
    });
    latestStore.usage.history = latestStore.usage.history.slice(0, 100);
    writeStore(latestStore);

    // Export clean Markdown snapshot to shared-knowledge/ so Antigravity can read it too
    if (targetConv) {
      try {
        const md = [
          `# ${targetConv.title}`,
          `- **ID:** ${targetConv.id}`,
          `- **Model:** ${targetConv.model}`,
          `- **Updated:** ${new Date(targetConv.updatedAt).toISOString()}`,
          '',
          ...targetConv.messages.map((m) => `### ${m.role === 'user' ? 'User' : 'Assistant'}\n\n${m.content}\n`),
        ].join('\n');
        fs.writeFileSync(path.join(SHARED_KB_DIR, `${targetConv.id}.md`), md, 'utf8');
      } catch (err) { console.warn('[server/index.js]', err?.message || err); }
    }

    sendEvent('done', {
      tokens: { prompt: totalPrompt, completion: totalCompletion },
      costUsd,
      totalCostUsd: latestStore.usage.totalCostUsd,
      savedProject,
      nextStep,
      strategy,
      routedModel: activeModel,
      routeReason: routing?.reason || null,
    });
  } catch (err) {
    // Preserve partial tool work so the next "continue" knows exactly what already ran
    if (toolSteps.length > 0) {
      try {
        const errStore = readStore();
        const targetConv = errStore.conversations.find((c) => c.id === conv.id);
        if (targetConv) {
          targetConv.messages.push({
            id: `msg_${Date.now()}_a`,
            role: 'assistant',
            content: `Turn interrupted after ${toolSteps.length} tool call(s): ${err.message}`,
            tools: toolSteps,
            model: activeModel,
            timestamp: Date.now(),
          });
          targetConv.updatedAt = Date.now();
          writeStore(errStore);
        }
      } catch (saveErr) {
        console.warn('[server/index.js] Could not persist partial tool steps:', saveErr?.message || saveErr);
      }
    }
    sendEvent('error', { message: err.message });
  } finally {
    clearInterval(sseHeartbeat);
    res.end();
  }
});

// ---------- Antigravity Shared Bridge (Projects, Conversations & Global Rules) ----------
const os = require('os');
const AGY_ROOT = path.join(os.homedir(), '.gemini', 'antigravity');
const AGY_SCRATCH = path.join(AGY_ROOT, 'scratch');
const AGY_BRAIN = path.join(AGY_ROOT, 'brain');
const AGY_GLOBAL_RULES = path.join(os.homedir(), '.gemini', 'GEMINI.md');

function readAntigravityGlobalRules() {
  try {
    if (fs.existsSync(AGY_GLOBAL_RULES)) {
      return fs.readFileSync(AGY_GLOBAL_RULES, 'utf8');
    }
  } catch (err) { console.warn('[server/index.js]', err?.message || err); }
  return '';
}

function parseTranscriptPreview(convDir) {
  const transcriptPath = path.join(convDir, '.system_generated', 'logs', 'transcript.jsonl');
  if (!fs.existsSync(transcriptPath)) return null;
  try {
    const stat = fs.statSync(transcriptPath);
    const lines = fs.readFileSync(transcriptPath, 'utf8').split('\n').filter(Boolean);
    let title = '';
    let messageCount = 0;
    for (const line of lines.slice(0, 80)) {
      try {
        const obj = JSON.parse(line);
        if (obj.type === 'USER_INPUT' && obj.content) {
          messageCount++;
          if (!title) {
            const m = obj.content.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/);
            title = (m ? m[1] : obj.content).replace(/\s+/g, ' ').trim().slice(0, 72);
          }
        } else if (obj.type === 'PLANNER_RESPONSE') {
          messageCount++;
        }
      } catch (err) { console.warn('[server/index.js]', err?.message || err); }
    }
    const artifacts = fs
      .readdirSync(convDir)
      .filter((f) => f.endsWith('.md'))
      .slice(0, 10);
    return {
      id: path.basename(convDir),
      title: title || path.basename(convDir),
      updatedAt: stat.mtimeMs,
      messageCount,
      artifacts,
    };
  } catch {
    return null;
  }
}

function parseFullTranscript(convDir) {
  const transcriptPath = path.join(convDir, '.system_generated', 'logs', 'transcript.jsonl');
  if (!fs.existsSync(transcriptPath)) return [];
  const lines = fs.readFileSync(transcriptPath, 'utf8').split('\n').filter(Boolean);
  const messages = [];
  for (const line of lines) {
    try {
      const obj = JSON.parse(line);
      if (obj.type === 'USER_INPUT' && obj.content) {
        const m = obj.content.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/);
        const text = (m ? m[1] : obj.content).trim();
        if (text) {
          messages.push({
            id: `agy_u_${obj.step_index ?? messages.length}`,
            role: 'user',
            content: text,
            timestamp: obj.created_at ? Date.parse(obj.created_at) : Date.now(),
          });
        }
      } else if (obj.type === 'PLANNER_RESPONSE') {
        const text = (obj.response || obj.content || '').trim();
        if (text) {
          messages.push({
            id: `agy_a_${obj.step_index ?? messages.length}`,
            role: 'assistant',
            content: text,
            model: obj.model || 'antigravity',
            timestamp: obj.created_at ? Date.parse(obj.created_at) : Date.now(),
          });
        }
      }
    } catch (err) { console.warn('[server/index.js]', err?.message || err); }
  }
  return messages.slice(-60);
}

// ---------- Antigravity Sync Routes ----------
registerAntigravityRoutes(app, {
  readStore,
  writeStore,
  AGY_SCRATCH,
  AGY_BRAIN,
  SHARED_KB_DIR,
  parseTranscriptPreview,
  parseFullTranscript,
  readAntigravityGlobalRules,
});

// ---------- Integrations (MCP Registry, Strategy Advisor, Treg, REA) ----------
registerIntegrationRoutes(app, {
  readStore,
  writeStore,
  mcpRegistry,
  tregManager,
  reaManager,
  selectStrategyForTask,
  selectModelForTask,
});

process.on('exit', () => {
  reaManager.disconnect().catch(() => {});
});

function saveReaArtifactsFromReply(workspaceRoot, convTitle, finalReply, toolSteps) {
  const usedRea = toolSteps.some((t) => reaManager.isReaTool(t.name));
  if (!usedRea || !finalReply || !finalReply.trim()) return null;

  const slugBase = String(convTitle || 'rea-app')
    .toLowerCase()
    .replace(/https?:\/\//g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  let folderName = 'rea-project';
  if (/muse/i.test(finalReply) || /muse/i.test(convTitle || '')) {
    folderName = 'muse-clone';
  } else if (slugBase) {
    folderName = `${slugBase.slice(0, 28)}-clone`;
  }

  const targetDir = safeResolve(workspaceRoot, folderName);
  fs.mkdirSync(targetDir, { recursive: true });
  const savedFiles = [];

  // Always save the concrete evidence report locally
  fs.writeFileSync(path.join(targetDir, 'REA_ANALYSIS.md'), finalReply, 'utf8');
  savedFiles.push('REA_ANALYSIS.md');

  // Auto-extract the first substantial HTML block as index.html so it's immediately previewable
  const htmlMatch = finalReply.match(/```html\s*([\s\S]*?)```/i);
  let hasIndexHtml = fs.existsSync(path.join(targetDir, 'index.html'));
  if (htmlMatch && htmlMatch[1] && htmlMatch[1].trim().length > 100) {
    fs.writeFileSync(path.join(targetDir, 'index.html'), htmlMatch[1].trim(), 'utf8');
    savedFiles.push('index.html');
    hasIndexHtml = true;
  }

  return {
    folder: folderName,
    path: targetDir,
    files: savedFiles,
    hasIndexHtml,
  };
}

// ---------- Workspace Files Explorer (Sandboxed to active project) ----------
function collectFilesRecursive(root, dir, depth = 0, out = []) {
  if (depth > 12 || out.length >= 500) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => {
    if (a.isDirectory() && !b.isDirectory()) return -1;
    if (!a.isDirectory() && b.isDirectory()) return 1;
    return a.name.localeCompare(b.name);
  });
  for (const e of entries) {
    if (out.length >= 300) break;
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const full = path.join(dir, e.name);
    const rel = path.relative(root, full).replace(/\\/g, '/');
    if (e.isDirectory()) {
      out.push({ path: rel, name: e.name, type: 'dir', depth });
      collectFilesRecursive(root, full, depth + 1, out);
    } else {
      let size = 0;
      try {
        size = fs.statSync(full).size;
      } catch (err) { console.warn('[server/index.js]', err?.message || err); }
      out.push({ path: rel, name: e.name, type: 'file', size, depth });
    }
  }
  return out;
}

// ---------- Workspace, Checkpoints & Sandboxed Preview Routes ----------
registerWorkspaceRoutes(app, {
  readStore,
  DEFAULT_WORKSPACE,
  safeResolve,
  collectFilesRecursive,
  listCheckpoints,
  restoreCheckpoint,
});

// ---------- Deploy Center (GitHub + Firebase Hosting via local authenticated CLIs) ----------
// runCli (child_process.exec) already captures stdout and stderr separately, so no
// shell-specific stderr redirection is needed — commands are identical on Windows, macOS and Linux.
function runCli(command, cwd, timeoutMs = 120_000) {
  return new Promise((resolve) => {
    exec(
      command,
      {
        cwd,
        shell: process.platform === 'win32' ? 'powershell.exe' : '/bin/bash',
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          code: err ? err.code || 1 : 0,
          stdout: (stdout || '').trim(),
          stderr: (stderr || '').trim(),
          output: `${stdout || ''}\n${stderr || ''}`.trim(),
        });
      }
    );
  });
}

// ---------- Deploy Center Routes (GitHub, Isolated Firebase, Vercel) ----------
registerDeployRoutes(app, {
  readStore,
  DEFAULT_WORKSPACE,
  safeResolve,
  runCli,
  reaManager,
  validateBody,
  deployVercelSchema,
  deployGithubSchema,
  deployFirebaseSchema,
});

// (Workspace saved-apps, checkpoints & /preview/* routes mounted via server/routes/workspace.js)

// ---------- Production Static Frontend ----------
const CLIENT_DIST = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(path.join(CLIENT_DIST, 'index.html'))) {
  app.use(express.static(CLIENT_DIST));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(CLIENT_DIST, 'index.html'));
  });
}

// Return clean JSON 404 for unknown /api/* routes instead of HTML fallback
app.all('/api/*', (req, res) => {
  res.status(404).json({ ok: false, error: `API endpoint not found: ${req.method} ${req.path}` });
});

// R23: Global Express error middleware — never leak raw stack traces to clients
app.use((err, req, res, _next) => {
  console.error(`[${new Date().toISOString()}] Unhandled error on ${req.method} ${req.path}:`, err.message);
  if (res.headersSent) return;
  res.status(err.status || 500).json({ error: 'Internal server error' });
});

function startServer(port = PORT) {
  activePort = port;
  const host = process.env.HOST || (IS_CLOUD ? '0.0.0.0' : '127.0.0.1');
  refreshFxRates().catch(() => {});
  return new Promise((resolve) => {
    const srv = app.listen(port, host, () => {
      console.log(`Open Gravity server running on http://${host}:${port} (${IS_CLOUD ? 'cloud' : 'local'})`);
      // Auto-reconnect REA and saved MCP plugins in the background
      try {
        const s = readStore();
        if (s.settings.reaEnabled) {
          reaManager
            .connect(s.settings.reaPath)
            .then((st) => console.log(`REA auto-connected (${st.activeToolCount} active tools)`))
            .catch((err) => console.warn(`REA auto-connect skipped: ${err.message}`));
        }
        if (Array.isArray(s.settings.customMcpServers) && s.settings.customMcpServers.length > 0) {
          mcpRegistry
            .connectSavedServers(s.settings.customMcpServers)
            .then((res) => {
              const okCount = res.filter((r) => r.ok).length;
              if (okCount > 0) console.log(`MCP plugins auto-connected (${okCount}/${res.length})`);
            })
            .catch((err) => console.warn(`MCP auto-connect skipped: ${err.message}`));
        }
      } catch (err) { console.warn('[server/index.js]', err?.message || err); }
      resolve(srv);
    });
  });
}

if (require.main === module) {
  startServer(PORT);
}

module.exports = {
  app,
  startServer,
  safeResolve,
  selectStrategyForTask,
  selectModelForTask,
  buildCompactDiff,
  requestApproval,
  getSessionToken,
};
