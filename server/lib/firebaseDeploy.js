// Full Firebase deploy engine for Open Gravity.
// Detects the framework (Next.js / Vite / CRA / Astro / static, incl. pnpm/yarn
// monorepos), installs deps, injects the target project's Firebase web config,
// builds, and deploys ONLY to a dedicated Hosting site so other apps in the same
// Firebase project are never touched. Backend (rules/indexes) deploys are
// separate and guarded because they are project-wide.
const fs = require('fs');
const path = require('path');

const ID_RE = /^[a-z0-9-]+$/i;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function parseCliJson(stdout) {
  if (!stdout) return null;
  try {
    return JSON.parse(stdout);
  } catch {
    const start = stdout.indexOf('{');
    const end = stdout.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(stdout.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

// The firebase CLI often only prints "See firebase-debug.log". Pull the real
// reason out of that log so the agent/UI can show it and react properly.
function readDebugError(cwd) {
  try {
    const p = path.join(cwd, 'firebase-debug.log');
    if (!fs.existsSync(p)) return '';
    const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/).slice(-200);
    const hit = [...lines].reverse().find((l) => /FirebaseError:|"message":"/.test(l));
    if (!hit) return '';
    const m = hit.match(/FirebaseError:\s*(.+)$/) || hit.match(/"message":"([^"]+)"/);
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

function explainFailure(output, cwd) {
  const reason = readDebugError(cwd) || String(output || '').split(/\r?\n/).filter(Boolean).slice(-6).join('\n');
  let advice = '';
  if (/project quota/i.test(reason)) {
    advice =
      'Your Google account has hit its Google Cloud PROJECT QUOTA, so no new project can be created. Options: (1) reuse an existing Firebase project that hosts no other apps, with a new dedicated Hosting site; (2) delete unused projects at https://console.cloud.google.com/cloud-resource-manager (they keep counting for 30 days while pending deletion); (3) request more quota at https://support.google.com/code/contact/project_quota_increase.';
  } else if (/already exists|ALREADY_EXISTS|not available/i.test(reason)) {
    advice = 'That ID is taken globally. Retry with a more unique ID (e.g. add a random suffix).';
  } else if (/billing|Blaze/i.test(reason)) {
    advice = 'This feature needs the Blaze (pay-as-you-go) plan on the project. Upgrade in the Firebase Console > Usage and billing.';
  } else if (/permission|PERMISSION_DENIED|403/i.test(reason)) {
    advice = 'The logged-in Firebase account lacks permission. Run `firebase login --reauth` or use a project you own.';
  } else if (/not been used|is disabled|SERVICE_DISABLED|enable it/i.test(reason)) {
    advice = 'A required Google API/service is not enabled yet (e.g. Firestore, Storage, RTDB). Open the Firebase Console once for that product and click Get started, then retry.';
  }
  return `${reason}${advice ? `\nWhat to do: ${advice}` : ''}`;
}

function slugify(v) {
  return String(v || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function findUp(startDir, names, stopAt) {
  let dir = path.resolve(startDir);
  const stop = stopAt ? path.resolve(stopAt) : path.parse(dir).root;
  for (;;) {
    for (const n of names) {
      if (fs.existsSync(path.join(dir, n))) return { dir, file: n };
    }
    if (dir === stop || dir === path.dirname(dir)) return null;
    dir = path.dirname(dir);
  }
}

function detectPackageManager(dir) {
  const hit = findUp(dir, ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'yarn.lock', 'package-lock.json']);
  if (!hit) return { pm: 'npm', root: dir };
  if (hit.file.startsWith('pnpm')) return { pm: 'pnpm', root: hit.dir };
  if (hit.file === 'yarn.lock') return { pm: 'yarn', root: hit.dir };
  return { pm: 'npm', root: hit.dir };
}

// Pick the actual web app directory inside a repo (handles monorepos).
function findAppDir(targetDir) {
  const candidates = ['.', 'apps/web', 'apps/client', 'apps/frontend', 'web', 'client', 'frontend', 'packages/web'];
  for (const c of candidates) {
    const pkg = readJson(path.join(targetDir, c, 'package.json'));
    if (!pkg) continue;
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    if (deps.next || deps.vite || deps['react-scripts'] || deps.astro || pkg.scripts?.build) {
      // Skip a monorepo root whose build is just turbo/nx orchestration if a real app exists deeper.
      if (c === '.' && (pkg.workspaces || fs.existsSync(path.join(targetDir, 'pnpm-workspace.yaml')))) continue;
      return { appRel: c, pkg, deps };
    }
  }
  return null;
}

function nextConfigText(appDir) {
  for (const f of ['next.config.ts', 'next.config.mjs', 'next.config.js', 'next.config.cjs']) {
    const p = path.join(appDir, f);
    if (fs.existsSync(p)) return { file: f, text: fs.readFileSync(p, 'utf8') };
  }
  return null;
}

function hasServerOnlyNextFeatures(appDir) {
  const roots = ['src/app', 'app', 'src/pages/api', 'pages/api'].map((r) => path.join(appDir, r));
  if (fs.existsSync(path.join(appDir, 'middleware.ts')) || fs.existsSync(path.join(appDir, 'src', 'middleware.ts'))) {
    return true;
  }
  const stack = roots.filter((r) => fs.existsSync(r));
  while (stack.length) {
    const d = stack.pop();
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (p.includes(`${path.sep}api`) && /pages/.test(p)) return true;
        stack.push(p);
      } else if (/^route\.(t|j)sx?$/.test(e.name)) {
        return true;
      } else if (/\.(t|j)sx?$/.test(e.name)) {
        const t = fs.readFileSync(p, 'utf8');
        if (/^\s*['"]use server['"]/m.test(t)) return true;
      }
    }
  }
  return false;
}

/**
 * Inspect a folder and return a build plan.
 * framework: next-static | next-ssr | vite | cra | astro | generic | static
 */
function detectBuildPlan(targetDir) {
  const app = findAppDir(targetDir);
  if (!app) {
    if (fs.existsSync(path.join(targetDir, 'index.html'))) {
      return { framework: 'static', appRel: '.', publicDir: '.', needsBuild: false };
    }
    for (const d of ['public', 'dist', 'build', 'out', 'www']) {
      if (fs.existsSync(path.join(targetDir, d, 'index.html'))) {
        return { framework: 'static', appRel: '.', publicDir: d, needsBuild: false };
      }
    }
    return { framework: 'unknown', appRel: '.', publicDir: '.', needsBuild: false };
  }
  const appDir = path.join(targetDir, app.appRel);
  const { pm, root } = detectPackageManager(appDir);
  const rel = (p) => path.relative(targetDir, path.join(appDir, p)).replace(/\\/g, '/') || '.';
  const base = { appRel: app.appRel, appDir, pm, installRoot: root, needsBuild: true, pkgName: app.pkg.name };

  if (app.deps.next) {
    const cfg = nextConfigText(appDir);
    const exportOutput = cfg && /output\s*:\s*['"]export['"]/.test(cfg.text);
    const serverFeatures = hasServerOnlyNextFeatures(appDir);
    if (exportOutput || !serverFeatures) {
      return {
        ...base,
        framework: 'next-static',
        publicDir: rel('out'),
        nextConfig: cfg,
        needsExportPatch: !exportOutput,
        envPrefix: 'NEXT_PUBLIC_',
      };
    }
    return { ...base, framework: 'next-ssr', publicDir: null, envPrefix: 'NEXT_PUBLIC_' };
  }
  if (app.deps.vite) return { ...base, framework: 'vite', publicDir: rel('dist'), envPrefix: 'VITE_' };
  if (app.deps['react-scripts']) return { ...base, framework: 'cra', publicDir: rel('build'), envPrefix: 'REACT_APP_' };
  if (app.deps.astro) return { ...base, framework: 'astro', publicDir: rel('dist'), envPrefix: 'PUBLIC_' };
  const outGuess = ['dist', 'build', 'out'].find((d) => fs.existsSync(path.join(appDir, d))) || 'dist';
  return { ...base, framework: 'generic', publicDir: rel(outGuess), envPrefix: '' };
}

// Make a Next.js config emit a static export (out/) — required for plain Hosting.
function patchNextStaticExport(plan) {
  const cfg = plan.nextConfig;
  if (!cfg) {
    fs.writeFileSync(
      path.join(plan.appDir, 'next.config.mjs'),
      "/** @type {import('next').NextConfig} */\nexport default { output: 'export', images: { unoptimized: true } };\n",
      'utf8'
    );
    return 'Created next.config.mjs with output: "export"';
  }
  const m = cfg.text.match(/(const\s+\w+\s*(?::\s*\w+)?\s*=\s*\{|module\.exports\s*=\s*\{|export\s+default\s*\{)/);
  if (!m) return null;
  const injected = cfg.text.replace(m[0], `${m[0]}\n  output: 'export',\n  images: { unoptimized: true },`);
  fs.writeFileSync(path.join(plan.appDir, cfg.file), injected, 'utf8');
  return `Patched ${cfg.file} with output: "export" (static Hosting build)`;
}

function appUsesFirebaseEnv(plan) {
  if (!plan.envPrefix) return false;
  const needle = `${plan.envPrefix}FIREBASE_`;
  const roots = [plan.installRoot || plan.appDir];
  const stack = [...roots];
  let scanned = 0;
  while (stack.length && scanned < 4000) {
    const d = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (['node_modules', '.git', '.next', 'out', 'dist', 'build', '.turbo'].includes(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (/\.(t|j)sx?$|\.mjs$/.test(e.name)) {
        scanned++;
        try {
          if (fs.readFileSync(p, 'utf8').includes(needle)) return true;
        } catch {
          /* unreadable file — skip */
        }
      }
    }
  }
  return false;
}

async function getOrCreateWebAppConfig(runCli, firebaseProjectId, displayName, cwd) {
  const list = await runCli(`firebase apps:list WEB --project ${firebaseProjectId} --json`, cwd, 30_000);
  const parsed = parseCliJson(list.stdout);
  // Only reuse a Web App registered for THIS site — never borrow another app's registration.
  let appId = (parsed?.result || []).find((a) => a.displayName === displayName)?.appId;
  if (!appId) {
    const created = await runCli(
      `firebase apps:create WEB "${displayName}" --project ${firebaseProjectId} --json`,
      cwd,
      60_000
    );
    appId = parseCliJson(created.stdout)?.result?.appId;
    if (!appId) throw new Error(`Could not create a Firebase Web App: ${created.output.slice(0, 400)}`);
  }
  const sdk = await runCli(`firebase apps:sdkconfig WEB ${appId} --project ${firebaseProjectId} --json`, cwd, 30_000);
  const cfg = parseCliJson(sdk.stdout)?.result?.sdkConfig || parseCliJson(sdk.stdout)?.result;
  if (!cfg?.apiKey) throw new Error(`Could not read Firebase SDK config: ${sdk.output.slice(0, 400)}`);
  return cfg;
}

function writeFirebaseEnv(plan, cfg, firebaseProjectId) {
  const p = plan.envPrefix;
  const lines = [
    '# Auto-generated by Open Gravity deploy — Firebase web config is public by design.',
    `${p}FIREBASE_API_KEY=${cfg.apiKey}`,
    `${p}FIREBASE_AUTH_DOMAIN=${cfg.authDomain || `${firebaseProjectId}.firebaseapp.com`}`,
    `${p}FIREBASE_PROJECT_ID=${cfg.projectId || firebaseProjectId}`,
    `${p}FIREBASE_STORAGE_BUCKET=${cfg.storageBucket || ''}`,
    `${p}FIREBASE_MESSAGING_SENDER_ID=${cfg.messagingSenderId || ''}`,
    `${p}FIREBASE_APP_ID=${cfg.appId || ''}`,
    `${p}FIREBASE_DATABASE_URL=${cfg.databaseURL || `https://${firebaseProjectId}-default-rtdb.firebaseio.com`}`,
    `${p}USE_FIREBASE_EMULATORS=false`,
    '',
  ];
  const file = path.join(plan.appDir, '.env.production.local');
  fs.writeFileSync(file, lines.join('\n'), 'utf8');
  return file;
}

function installCommand(pm) {
  if (pm === 'pnpm') return 'npx --yes pnpm@10 install --frozen-lockfile=false';
  if (pm === 'yarn') return 'npx --yes yarn install';
  return 'npm install --no-audit --no-fund';
}

function buildCommand(plan) {
  if (plan.pm === 'pnpm') {
    return plan.installRoot !== plan.appDir && plan.pkgName
      ? `npx --yes pnpm@10 --filter "${plan.pkgName}" run build`
      : 'npx --yes pnpm@10 run build';
  }
  if (plan.pm === 'yarn') return 'npx --yes yarn build';
  return 'npm run build';
}

async function listSites(runCli, firebaseProjectId, cwd) {
  const r = await runCli(`firebase hosting:sites:list --project ${firebaseProjectId} --json`, cwd, 30_000);
  const parsed = parseCliJson(r.stdout);
  const raw = parsed?.result?.sites || parsed?.result || [];
  return Array.isArray(raw)
    ? raw.map((s) => ({
        siteId: ((s.name || '').split('/').pop() || s.site || s.id || '').toLowerCase(),
        defaultUrl: s.defaultUrl || '',
        type: s.type || 'USER_SITE',
      }))
    : [];
}

/**
 * Build (when needed) and deploy to a dedicated Hosting site.
 * Never touches Firestore/Storage/RTDB rules or other sites.
 */
async function deployHosting(opts) {
  const { runCli, targetDir, firebaseProjectId, allowOverwriteExisting = false, log = () => {} } = opts;
  let hostingSiteId = slugify(opts.hostingSiteId);
  const steps = [];
  const note = (s) => {
    steps.push(s);
    log(s);
  };

  if (!ID_RE.test(firebaseProjectId || '')) throw Object.assign(new Error('Invalid Firebase Project ID.'), { status: 400 });
  if (!hostingSiteId) {
    throw Object.assign(new Error('A dedicated Hosting Site ID is required (e.g. chatwave-app).'), { status: 400 });
  }
  if (hostingSiteId === firebaseProjectId.toLowerCase() && !allowOverwriteExisting) {
    throw Object.assign(
      new Error(`Refusing to overwrite the default site "${firebaseProjectId}". Pick a unique Site ID.`),
      { status: 400 }
    );
  }

  const sites = await listSites(runCli, firebaseProjectId, targetDir);
  const siteExists = sites.some((s) => s.siteId === hostingSiteId);
  // A site this same folder deployed before (recorded in its firebase.json) is OUR app — updating it is safe.
  const ownSite = readJson(path.join(targetDir, 'firebase.json'))?.hosting?.site === hostingSiteId;
  if (siteExists && !allowOverwriteExisting && !ownSite) {
    throw Object.assign(
      new Error(
        `Site "${hostingSiteId}" already exists in ${firebaseProjectId}. Choose a new unique Site ID, or allow updating it if it is this same app.`
      ),
      { status: 409, code: 'SITE_EXISTS' }
    );
  }

  // 1. Detect framework + build plan
  const plan = detectBuildPlan(targetDir);
  const manualPublic = opts.publicDir && opts.publicDir !== '.' && opts.publicDir !== 'auto' ? opts.publicDir : null;
  note(`Detected: ${plan.framework}${plan.pm ? ` (${plan.pm})` : ''}${plan.appRel !== '.' ? ` app at ${plan.appRel}` : ''}`);
  if (plan.framework === 'next-ssr') {
    throw Object.assign(
      new Error(
        'This Next.js app uses server features (route handlers / middleware / server actions) and cannot be a static Hosting site. Use Firebase App Hosting or Vercel (vercel_deploy) instead, or remove server-only features.'
      ),
      { status: 422 }
    );
  }
  if (plan.framework === 'unknown' && !manualPublic) {
    throw Object.assign(new Error('Could not find a web app (no package.json build or index.html) in this folder.'), {
      status: 422,
    });
  }

  if (plan.needsBuild) {
    // 2. Inject the real Firebase config for this project when the app reads it from env
    if (appUsesFirebaseEnv(plan)) {
      const cfg = await getOrCreateWebAppConfig(runCli, firebaseProjectId, hostingSiteId, targetDir);
      const envFile = writeFirebaseEnv(plan, cfg, firebaseProjectId);
      note(`Wrote Firebase web config for ${firebaseProjectId} to ${path.relative(targetDir, envFile)}`);
    }
    // 3. Static export patch for Next.js
    if (plan.framework === 'next-static' && plan.needsExportPatch) {
      const msg = patchNextStaticExport(plan);
      if (!msg) throw Object.assign(new Error('Could not patch next.config for static export.'), { status: 422 });
      note(msg);
    }
    // 4. Install
    if (!fs.existsSync(path.join(plan.installRoot, 'node_modules'))) {
      note(`Installing dependencies with ${plan.pm}...`);
      const inst = await runCli(installCommand(plan.pm), plan.installRoot, 600_000);
      if (!inst.ok) throw new Error(`Dependency install failed:\n${inst.output.slice(-2000)}`);
    }
    // 5. Build
    note(`Building: ${buildCommand(plan)}`);
    const build = await runCli(buildCommand(plan), plan.installRoot, 900_000);
    if (!build.ok) throw new Error(`Build failed:\n${build.output.slice(-3000)}`);
  }

  const publicDir = manualPublic || plan.publicDir;
  if (!fs.existsSync(path.join(targetDir, publicDir, 'index.html'))) {
    throw new Error(`Build output "${publicDir}" has no index.html — nothing to deploy.`);
  }

  // 6. Dedicated site (site IDs are GLOBAL across Firebase — auto-pick Google's suggested free ID)
  if (!siteExists) {
    let createRes = await runCli(
      `firebase hosting:sites:create ${hostingSiteId} --project ${firebaseProjectId} --non-interactive`,
      targetDir,
      60_000
    );
    const suggestion = createRes.output.match(/reserved by another project; try something like `([a-z0-9-]+)`/i);
    if (!createRes.ok && suggestion) {
      note(`Site ID "${hostingSiteId}" is taken globally — using "${suggestion[1]}"`);
      hostingSiteId = suggestion[1];
      createRes = await runCli(
        `firebase hosting:sites:create ${hostingSiteId} --project ${firebaseProjectId} --non-interactive`,
        targetDir,
        60_000
      );
    }
    if (!createRes.ok && !/already exists/i.test(createRes.output)) {
      throw new Error(`Could not create isolated site "${hostingSiteId}": ${explainFailure(createRes.output, targetDir)}`);
    }
    note(`Created dedicated Hosting site ${hostingSiteId}`);
  }

  // 7. Merge hosting into firebase.json (keeps firestore/storage/database/emulators and any custom
  //    headers/rewrites/redirects the project already defined)
  const fbPath = path.join(targetDir, 'firebase.json');
  const existing = readJson(fbPath) || {};
  const prevHosting = (Array.isArray(existing.hosting) ? existing.hosting[0] : existing.hosting) || {};
  const spa = plan.framework !== 'next-static';
  existing.hosting = {
    ...prevHosting,
    site: hostingSiteId,
    public: publicDir,
    ignore: prevHosting.ignore || ['firebase.json', '**/.*', '**/node_modules/**'],
    ...(prevHosting.rewrites || prevHosting.redirects
      ? {}
      : spa
        ? { rewrites: [{ source: '**', destination: '/index.html' }] }
        : { cleanUrls: true }),
  };
  fs.writeFileSync(fbPath, JSON.stringify(existing, null, 2), 'utf8');
  const rcPath = path.join(targetDir, '.firebaserc');
  const rc = readJson(rcPath) || {};
  rc.projects = { ...(rc.projects || {}), default: rc.projects?.default || firebaseProjectId };
  fs.writeFileSync(rcPath, JSON.stringify(rc, null, 2), 'utf8');

  // 8. Deploy ONLY this site
  note(`Deploying hosting:${hostingSiteId} to ${firebaseProjectId}...`);
  const result = await runCli(
    `firebase deploy --only hosting:${hostingSiteId} --project ${firebaseProjectId} --non-interactive`,
    targetDir,
    600_000
  );
  if (!result.ok) throw new Error(`Firebase deploy failed: ${explainFailure(result.output, targetDir)}`);
  const urlMatch = result.output.match(/Hosting URL:\s*(https:\/\/[^\s]+)/i);
  return {
    ok: true,
    firebaseProjectId,
    hostingSiteId,
    hostingUrl: urlMatch ? urlMatch[1] : `https://${hostingSiteId}.web.app`,
    createdNewSite: !siteExists,
    framework: plan.framework,
    publicDir,
    steps,
    log: result.output.slice(-4000),
  };
}

/**
 * Deploy Firestore/Storage/RTDB rules + indexes declared in firebase.json.
 * These are PROJECT-WIDE, so we refuse shared projects (other Hosting sites)
 * unless the caller explicitly confirms.
 */
async function deployBackend(opts) {
  const { runCli, targetDir, firebaseProjectId, confirmSharedProject = false } = opts;
  if (!ID_RE.test(firebaseProjectId || '')) throw Object.assign(new Error('Invalid Firebase Project ID.'), { status: 400 });
  const cfg = readJson(path.join(targetDir, 'firebase.json'));
  if (!cfg) throw Object.assign(new Error('No firebase.json found in this folder.'), { status: 422 });

  const targets = [];
  if (cfg.firestore?.rules) targets.push('firestore:rules');
  if (cfg.firestore?.indexes) targets.push('firestore:indexes');
  if (cfg.storage) targets.push('storage');
  if (cfg.database) targets.push('database');
  const requested = Array.isArray(opts.only) && opts.only.length ? opts.only : null;
  const only = requested ? targets.filter((t) => requested.some((r) => t.startsWith(r))) : targets;
  if (!only.length) {
    throw Object.assign(new Error('firebase.json declares no firestore/storage/database rules to deploy.'), {
      status: 422,
    });
  }

  const sites = await listSites(runCli, firebaseProjectId, targetDir);
  const ownSite = cfg.hosting?.site;
  const otherApps = sites.filter((s) => s.siteId !== firebaseProjectId.toLowerCase() && s.siteId !== ownSite);
  if (otherApps.length && !confirmSharedProject) {
    throw Object.assign(
      new Error(
        `Project ${firebaseProjectId} hosts ${otherApps.length} other app(s) (${otherApps
          .slice(0, 5)
          .map((s) => s.siteId)
          .join(', ')}). Rules are project-wide and would affect them. Use a dedicated Firebase project (firebase_create_project), or explicitly confirm the shared project.`
      ),
      { status: 409, code: 'SHARED_PROJECT' }
    );
  }

  const result = await runCli(
    `firebase deploy --only ${only.join(',')} --project ${firebaseProjectId} --non-interactive`,
    targetDir,
    300_000
  );
  if (!result.ok) throw new Error(`Rules deploy failed: ${explainFailure(result.output, targetDir)}`);
  return { ok: true, firebaseProjectId, deployed: only, log: result.output.slice(-3000) };
}

/** Create a brand-new dedicated Firebase project (+ default Firestore DB). */
async function createProject(opts) {
  const { runCli, cwd } = opts;
  const projectId = slugify(opts.projectId);
  if (!/^[a-z][a-z0-9-]{5,29}$/.test(projectId)) {
    throw Object.assign(new Error('Project ID must be 6-30 chars: lowercase letters, digits, hyphens, starting with a letter.'), {
      status: 400,
    });
  }
  const displayName = String(opts.displayName || projectId).replace(/"/g, '').slice(0, 30);
  const created = await runCli(
    `firebase projects:create ${projectId} --display-name "${displayName}" --non-interactive`,
    cwd,
    180_000
  );
  if (!created.ok && !/already exists/i.test(created.output)) {
    throw new Error(`Project creation failed: ${explainFailure(created.output, cwd)}`);
  }
  const steps = [`Created Firebase project ${projectId}`];
  if (opts.createFirestore !== false) {
    const location = /^[a-z0-9-]+$/.test(opts.location || '') ? opts.location : 'eur3';
    const db = await runCli(
      `firebase firestore:databases:create "(default)" --location ${location} --project ${projectId}`,
      cwd,
      120_000
    );
    steps.push(db.ok ? `Created Firestore (default) in ${location}` : `Firestore not created: ${explainFailure(db.output, cwd)}`);
  }
  return {
    ok: true,
    projectId,
    consoleUrl: `https://console.firebase.google.com/project/${projectId}/overview`,
    steps,
    note: 'Enable Authentication providers and Cloud Storage once in the Firebase Console (not available via CLI).',
  };
}

function readProjectFirebaseConfig(targetDir) {
  const rc = readJson(path.join(targetDir, '.firebaserc')) || {};
  const fb = readJson(path.join(targetDir, 'firebase.json')) || {};
  const hosting = Array.isArray(fb.hosting) ? fb.hosting[0] : fb.hosting || {};
  const firebaseProjectId = rc?.projects?.default || '';
  const hostingSiteId = hosting?.site || '';
  const publicDir = hosting?.public || '';
  return {
    firebaseProjectId,
    hostingSiteId,
    publicDir,
    hostingUrl: hostingSiteId ? `https://${hostingSiteId}.web.app` : firebaseProjectId ? `https://${firebaseProjectId}.web.app` : '',
    hasFirebaseJson: fs.existsSync(path.join(targetDir, 'firebase.json')),
    hasFirebaserc: fs.existsSync(path.join(targetDir, '.firebaserc')),
  };
}

async function checkLiveUrl(url) {
  if (!url) return { reachable: false, status: null, lastModified: null };
  try {
    let res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(8000) });
    if (res.status === 405 || res.status === 501) {
      res = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(8000) });
    }
    return {
      reachable: res.ok,
      status: res.status,
      lastModified: res.headers.get('last-modified') || null,
    };
  } catch (err) {
    return { reachable: false, status: null, lastModified: null, error: err.message };
  }
}

function getLastLocalDeployTime(targetDir) {
  try {
    const fbDir = path.join(targetDir, '.firebase');
    if (!fs.existsSync(fbDir)) return null;
    const caches = fs.readdirSync(fbDir).filter((f) => f.startsWith('hosting.') && f.endsWith('.cache'));
    let latestMs = 0;
    for (const c of caches) {
      const mtime = fs.statSync(path.join(fbDir, c)).mtimeMs;
      if (mtime > latestMs) latestMs = mtime;
    }
    return latestMs ? new Date(latestMs).toISOString() : null;
  } catch {
    return null;
  }
}

/**
 * Inspect live Firebase Hosting deployment status for a project folder.
 */
async function getDeploymentStatus(opts) {
  const { runCli, targetDir } = opts;
  const cfg = readProjectFirebaseConfig(targetDir);
  const firebaseProjectId = String(opts.firebaseProjectId || cfg.firebaseProjectId || '').trim();
  const hostingSiteId = slugify(opts.hostingSiteId || cfg.hostingSiteId || '');
  const hostingUrl = hostingSiteId
    ? `https://${hostingSiteId}.web.app`
    : firebaseProjectId
      ? `https://${firebaseProjectId}.web.app`
      : '';
  const plan = detectBuildPlan(targetDir);

  let lastReleaseTime = null;
  let channelUrl = hostingUrl;
  if (firebaseProjectId && hostingSiteId && runCli) {
    const ch = await runCli(
      `firebase hosting:channel:list --site ${hostingSiteId} --project ${firebaseProjectId} --json`,
      targetDir,
      20_000
    );
    const parsed = parseCliJson(ch.stdout);
    const channels = parsed?.result?.channels || parsed?.result || [];
    const live = Array.isArray(channels)
      ? channels.find((c) => /\/channels\/live$/i.test(c.name || '') || c.channelId === 'live')
      : null;
    if (live) {
      lastReleaseTime = live.updateTime || live.release?.releaseTime || null;
      if (live.url) channelUrl = live.url;
    }
  }

  const liveCheck = channelUrl ? await checkLiveUrl(channelUrl) : { reachable: false, status: null, lastModified: null };
  const lastLocalDeployTime = getLastLocalDeployTime(targetDir);

  return {
    configured: Boolean(firebaseProjectId && hostingSiteId),
    firebaseProjectId: firebaseProjectId || null,
    hostingSiteId: hostingSiteId || null,
    hostingUrl: channelUrl || null,
    framework: plan.framework,
    publicDir: cfg.publicDir || plan.publicDir || null,
    liveReachable: liveCheck.reachable,
    liveHttpStatus: liveCheck.status,
    lastReleaseTime: lastReleaseTime || liveCheck.lastModified || null,
    lastLocalDeployTime,
  };
}

function detectBuildEnvSecrets(targetDir, plan) {
  const candidates = [];
  const checkFiles = [
    path.join(targetDir, '.env.example'),
    path.join(plan.appDir || targetDir, '.env.example'),
    path.join(plan.appDir || targetDir, 'vite.config.ts'),
    path.join(plan.appDir || targetDir, 'vite.config.js'),
  ];
  const found = new Set();
  for (const f of checkFiles) {
    if (!fs.existsSync(f)) continue;
    try {
      const txt = fs.readFileSync(f, 'utf8');
      if (/GEMINI_API_KEY/.test(txt)) found.add('GEMINI_API_KEY');
    } catch {
      /* ignore */
    }
  }
  for (const name of found) candidates.push(name);
  return candidates;
}

/**
 * Set up automatic GitHub Actions -> Firebase Hosting deployment on push to main.
 * Writes a valid .github/workflows/firebase-hosting-merge.yml, checks existing
 * GitHub Actions secrets, and optionally commits & pushes to GitHub.
 */
async function setupGithubAutoDeploy(opts) {
  const { runCli, targetDir, githubTools } = opts;
  const cfg = readProjectFirebaseConfig(targetDir);
  const firebaseProjectId = String(opts.firebaseProjectId || cfg.firebaseProjectId || '').trim();
  const hostingSiteId = slugify(opts.hostingSiteId || cfg.hostingSiteId || '');
  if (!firebaseProjectId || !ID_RE.test(firebaseProjectId)) {
    throw Object.assign(
      new Error('Firebase Project ID not found in .firebaserc and none was provided. Pass firebaseProjectId explicitly.'),
      { status: 400 }
    );
  }
  if (!hostingSiteId) {
    throw Object.assign(
      new Error('Firebase Hosting Site ID not found in firebase.json and none was provided. Pass hostingSiteId explicitly.'),
      { status: 400 }
    );
  }

  const plan = detectBuildPlan(targetDir);
  const publicDir = cfg.publicDir || plan.publicDir || 'dist';

  // Ensure firebase.json and .firebaserc explicitly lock this dedicated site so CI never touches other sites
  const fbPath = path.join(targetDir, 'firebase.json');
  const existingFb = readJson(fbPath) || {};
  const spa = plan.framework !== 'next-static';
  existingFb.hosting = {
    ...(existingFb.hosting && !Array.isArray(existingFb.hosting) ? existingFb.hosting : {}),
    site: hostingSiteId,
    public: publicDir,
    ignore: existingFb.hosting?.ignore || ['firebase.json', '**/.*', '**/node_modules/**'],
    ...(existingFb.hosting?.rewrites || existingFb.hosting?.cleanUrls
      ? {}
      : spa
        ? { rewrites: [{ source: '**', destination: '/index.html' }] }
        : { cleanUrls: true }),
  };
  fs.writeFileSync(fbPath, JSON.stringify(existingFb, null, 2), 'utf8');

  const rcPath = path.join(targetDir, '.firebaserc');
  const existingRc = readJson(rcPath) || {};
  existingRc.projects = { ...(existingRc.projects || {}), default: firebaseProjectId };
  fs.writeFileSync(rcPath, JSON.stringify(existingRc, null, 2), 'utf8');

  // Detect branch name
  let branch = String(opts.branch || '').trim();
  if (!branch && runCli) {
    const b = await runCli('git rev-parse --abbrev-ref HEAD', targetDir, 10_000);
    if (b.ok && b.stdout && b.stdout.trim() !== 'HEAD') branch = b.stdout.trim();
  }
  branch = branch || 'main';

  // Check existing GitHub Actions secrets so we reuse an already-configured secret name when possible
  const defaultSecretName = `FIREBASE_SERVICE_ACCOUNT_${firebaseProjectId.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
  let existingSecrets = [];
  if (runCli) {
    const s = await runCli('gh secret list', targetDir, 15_000);
    if (s.ok && s.stdout) {
      existingSecrets = s.stdout
        .split(/\r?\n/)
        .map((l) => l.trim().split(/\s+/)[0])
        .filter(Boolean);
    }
  }
  let secretName = String(opts.secretName || '').trim();
  if (!secretName) {
    if (existingSecrets.includes(defaultSecretName)) secretName = defaultSecretName;
    else if (existingSecrets.includes('FIREBASE_SERVICE_ACCOUNT')) secretName = 'FIREBASE_SERVICE_ACCOUNT';
    else secretName = defaultSecretName;
  }
  const secretConfigured = existingSecrets.includes(secretName);

  // Build steps matching the detected package manager & monorepo structure
  const buildSecrets = detectBuildEnvSecrets(targetDir, plan);
  const envBlock = buildSecrets.length
    ? `\n        env:\n${buildSecrets.map((k) => `          ${k}: \${{ secrets.${k} }}`).join('\n')}`
    : '';
  const workdirLine = plan.appRel && plan.appRel !== '.' ? `\n        working-directory: ${plan.appRel}` : '';

  let installAndBuildSteps = '';
  if (plan.needsBuild) {
    if (plan.pm === 'pnpm') {
      installAndBuildSteps = `      - uses: pnpm/action-setup@v4
        with:
          version: 10
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: pnpm
      - run: pnpm install --frozen-lockfile=false
      - run: ${plan.installRoot !== plan.appDir && plan.pkgName ? `pnpm --filter "${plan.pkgName}" run build` : 'pnpm run build'}${envBlock}`;
    } else if (plan.pm === 'yarn') {
      installAndBuildSteps = `      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: yarn
      - run: yarn install${workdirLine}
      - run: yarn build${workdirLine}${envBlock}`;
    } else {
      const hasLock = fs.existsSync(path.join(plan.installRoot || targetDir, 'package-lock.json'));
      installAndBuildSteps = `      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
      - run: ${hasLock ? 'npm ci' : 'npm install'}${workdirLine}
      - run: npm run build${workdirLine}${envBlock}`;
    }
  }

  const workflowYaml = [
    `name: Deploy to Firebase Hosting on push (${hostingSiteId})`,
    `on:`,
    `  push:`,
    `    branches:`,
    `      - ${branch}`,
    `  workflow_dispatch:`,
    ``,
    `jobs:`,
    `  build_and_deploy:`,
    `    runs-on: ubuntu-latest`,
    `    steps:`,
    `      - uses: actions/checkout@v4`,
    ...(installAndBuildSteps ? [installAndBuildSteps] : []),
    `      - uses: FirebaseExtended/action-hosting-deploy@v0`,
    `        with:`,
    `          repoToken: \${{ secrets.GITHUB_TOKEN }}`,
    `          firebaseServiceAccount: \${{ secrets.${secretName} }}`,
    `          channelId: live`,
    `          projectId: ${firebaseProjectId}`,
    ``,
  ].join('\n');

  const wfRel = '.github/workflows/firebase-hosting-merge.yml';
  const wfAbs = path.join(targetDir, wfRel);
  fs.mkdirSync(path.dirname(wfAbs), { recursive: true });
  fs.writeFileSync(wfAbs, workflowYaml, 'utf8');

  let pushed = false;
  let pushResult = null;
  let pushError = null;
  if (opts.push !== false && githubTools && runCli) {
    try {
      pushResult = await githubTools.pushFolderToGitHub(runCli, targetDir, {
        repoName: path.basename(targetDir),
        commitMessage: `ci: enable automatic Firebase Hosting deploy for ${hostingSiteId}`,
      });
      pushed = Boolean(pushResult?.ok);
    } catch (err) {
      pushError = err.message;
    }
  }

  const missingBuildSecrets = buildSecrets.filter((k) => !existingSecrets.includes(k));
  const nextActions = [];
  if (!secretConfigured) {
    nextActions.push(
      `Add the GitHub Actions secret \`${secretName}\` by running \`firebase init hosting:github\` in this repo (or creating a Firebase Service Account JSON key in Google Cloud IAM / Firebase Console > Project Settings > Service accounts and adding it under GitHub repo Settings > Secrets and variables > Actions).`
    );
  }
  if (missingBuildSecrets.length) {
    nextActions.push(`Add optional build secret(s) in GitHub Actions if needed by your build: ${missingBuildSecrets.join(', ')}.`);
  }
  if (!pushed && pushError) {
    nextActions.push(`Commit and push ${wfRel} to GitHub (auto-push failed: ${pushError}).`);
  }

  return {
    ok: true,
    workflowPath: wfRel,
    branch,
    firebaseProjectId,
    hostingSiteId,
    hostingUrl: `https://${hostingSiteId}.web.app`,
    secretName,
    secretConfigured,
    missingBuildSecrets,
    pushed,
    pushResult,
    pushError,
    nextActions,
  };
}

/**
 * End-to-end Antigravity-style "Update & Deploy":
 * 1. Auto-detects Firebase project & site from .firebaserc / firebase.json (unless overridden)
 * 2. Syncs with GitHub (pulls latest if behind, or commits & pushes if commitAndPush=true)
 * 3. Builds & deploys to the project's dedicated Firebase Hosting site
 * 4. Verifies the live URL responds HTTP 200
 */
async function syncAndDeploy(opts) {
  const {
    runCli,
    targetDir,
    githubTools,
    pullFirst = true,
    commitAndPush = false,
    commitMessage,
    allowOverwriteExisting = true,
  } = opts;
  const cfg = readProjectFirebaseConfig(targetDir);
  const firebaseProjectId = String(opts.firebaseProjectId || cfg.firebaseProjectId || '').trim();
  const hostingSiteId = slugify(opts.hostingSiteId || cfg.hostingSiteId || '');
  if (!firebaseProjectId) {
    throw Object.assign(
      new Error('No Firebase Project ID found in .firebaserc. Provide firebaseProjectId to deploy.'),
      { status: 400 }
    );
  }
  if (!hostingSiteId) {
    throw Object.assign(
      new Error('No Firebase Hosting Site ID found in firebase.json. Provide hostingSiteId to deploy.'),
      { status: 400 }
    );
  }

  const steps = [];
  let gitInfo = null;
  if (githubTools && fs.existsSync(path.join(targetDir, '.git'))) {
    gitInfo = await githubTools.getRepoStatusAndPull(runCli, targetDir, { pull: false, fetchRemote: true });
    if (commitAndPush && (gitInfo.isDirty || gitInfo.ahead > 0)) {
      const pushed = await githubTools.pushFolderToGitHub(runCli, targetDir, {
        repoName: path.basename(targetDir),
        commitMessage: commitMessage || `Update and deploy ${hostingSiteId}`,
      });
      steps.push(`Committed & pushed to GitHub (${pushed.branch} @ ${pushed.commit || 'HEAD'})`);
      gitInfo = await githubTools.getRepoStatusAndPull(runCli, targetDir, { pull: false, fetchRemote: false });
    } else if (pullFirst && gitInfo.behind > 0) {
      if (gitInfo.isDirty) {
        steps.push(`Skipped git pull (${gitInfo.dirtyFiles.length} uncommitted local file(s); deploying local state)`);
      } else {
        gitInfo = await githubTools.getRepoStatusAndPull(runCli, targetDir, { pull: true, fetchRemote: false });
        steps.push(gitInfo.pullOutput || `Pulled latest from origin/${gitInfo.branch}`);
      }
    } else {
      steps.push(
        `Git ${gitInfo.branch} @ ${gitInfo.localCommit?.hash || 'HEAD'}${gitInfo.isDirty ? ` (${gitInfo.dirtyFiles.length} uncommitted local changes)` : ' (clean)'}`
      );
    }
  }

  const deploy = await deployHosting({
    runCli,
    targetDir,
    firebaseProjectId,
    hostingSiteId,
    publicDir: opts.publicDir || '',
    allowOverwriteExisting,
  });
  steps.push(...(deploy.steps || []));

  const liveCheck = await checkLiveUrl(deploy.hostingUrl);
  steps.push(
    liveCheck.reachable
      ? `Verified live URL ${deploy.hostingUrl} (HTTP ${liveCheck.status})`
      : `Live URL check returned ${liveCheck.status || liveCheck.error || 'unreachable'}`
  );

  return {
    ok: true,
    firebaseProjectId: deploy.firebaseProjectId,
    hostingSiteId: deploy.hostingSiteId,
    hostingUrl: deploy.hostingUrl,
    framework: deploy.framework,
    publicDir: deploy.publicDir,
    git: gitInfo,
    liveCheck,
    steps,
  };
}

module.exports = {
  detectBuildPlan,
  readProjectFirebaseConfig,
  checkLiveUrl,
  getDeploymentStatus,
  setupGithubAutoDeploy,
  syncAndDeploy,
  deployHosting,
  deployBackend,
  createProject,
  listSites,
  parseCliJson,
  slugify,
};
