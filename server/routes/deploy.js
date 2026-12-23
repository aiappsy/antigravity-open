const fs = require('fs');
const path = require('path');
const firebaseDeploy = require('../lib/firebaseDeploy');

// Resolve a deploy target: a subfolder of the active project, "." for the project
// root, or an absolute path to any existing local folder (e.g. a cloned repo).
function resolveDeployTarget({ readStore, DEFAULT_WORKSPACE, safeResolve }, body) {
  const store = readStore();
  const folder = String(body?.folder || '').trim();
  if (folder && path.isAbsolute(folder)) {
    const abs = path.resolve(folder);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
      throw Object.assign(new Error(`Folder not found: ${folder}`), { status: 404 });
    }
    return abs;
  }
  const project = store.projects.find((p) => p.id === body?.projectId) || store.projects[0];
  const root = project?.path || store.settings.workspacePath || DEFAULT_WORKSPACE;
  let targetDir;
  try {
    targetDir = safeResolve(root, folder || '.');
  } catch (err) {
    throw Object.assign(err, { status: 403 });
  }
  if (!fs.existsSync(targetDir)) {
    throw Object.assign(new Error(`Folder not found: ${folder}`), { status: 404 });
  }
  return targetDir;
}

function registerDeployRoutes(app, deps) {
  const {
    readStore,
    DEFAULT_WORKSPACE,
    runCli,
    reaManager,
    validateBody,
    deployVercelSchema,
    deployGithubSchema,
    deployFirebaseSchema,
  } = deps;

  app.get('/api/deploy/status', async (req, res) => {
    const [ghAuth, fbList, vcWho] = await Promise.all([
      runCli('gh auth status 2>&1', DEFAULT_WORKSPACE, 10_000),
      runCli('firebase projects:list --json', DEFAULT_WORKSPACE, 15_000),
      runCli('vercel whoami 2>&1', DEFAULT_WORKSPACE, 10_000),
    ]);

    let ghUser = null;
    const userMatch = ghAuth.output.match(/Logged in to github\.com account ([A-Za-z0-9_-]+)/i);
    if (userMatch) ghUser = userMatch[1];

    let firebaseProjects = [];
    let firebaseOk = false;
    try {
      const parsed = JSON.parse(fbList.stdout || '{}');
      if (Array.isArray(parsed.result)) {
        firebaseOk = true;
        firebaseProjects = parsed.result.map((p) => ({
          projectId: p.projectId,
          displayName: p.displayName || p.projectId,
        }));
      }
    } catch {
      firebaseOk = false;
    }

    const vercelConnected =
      vcWho.ok && vcWho.stdout && !/error|not logged|not recognized/i.test(vcWho.output);

    res.json({
      github: {
        connected: Boolean(ghUser) || ghAuth.ok,
        account: ghUser,
      },
      firebase: {
        connected: firebaseOk,
        projects: firebaseProjects,
      },
      vercel: {
        connected: Boolean(vercelConnected),
        account: vercelConnected ? vcWho.stdout.split('\n').pop().trim() : null,
      },
      rea: {
        connected: reaManager.connected,
        activeToolCount: reaManager.getFilteredTools(readStore().settings.reaCategory || 'web').length,
      },
    });
  });

  app.post('/api/deploy/vercel', validateBody(deployVercelSchema), async (req, res) => {
    let targetDir;
    try {
      targetDir = resolveDeployTarget(deps, req.body);
    } catch (err) {
      return res.status(err.status || 500).json({ ok: false, error: err.message });
    }
    const result = await runCli('vercel --prod --yes', targetDir, 600_000);
    if (!result.ok) {
      return res
        .status(500)
        .json({ ok: false, error: result.output || 'Vercel deploy failed. Run `vercel login` first.' });
    }
    const urlMatch = result.output.match(/https:\/\/[a-z0-9.-]+\.vercel\.app[^\s]*/i);
    res.json({
      ok: true,
      deployUrl: urlMatch ? urlMatch[0] : '',
      log: result.output,
    });
  });

  app.post('/api/deploy/github', validateBody(deployGithubSchema), async (req, res) => {
    const folder = String(req.body?.folder || '').trim();
    const repoName = String(req.body?.repoName || path.basename(folder))
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const isPrivate = req.body?.visibility !== 'public';

    if (!folder || !repoName) {
      return res.status(400).json({ ok: false, error: 'Project folder and repo name are required.' });
    }

    let targetDir;
    try {
      targetDir = resolveDeployTarget(deps, req.body);
    } catch (err) {
      return res.status(err.status || 500).json({ ok: false, error: err.message });
    }

    const giPath = path.join(targetDir, '.gitignore');
    if (!fs.existsSync(giPath)) {
      fs.writeFileSync(giPath, 'node_modules/\n.env\n.env.local\ndist/\n*.log\n', 'utf8');
    }

    if (!fs.existsSync(path.join(targetDir, '.git'))) {
      await runCli('git init -b main', targetDir, 15_000);
    }
    await runCli('git add .', targetDir, 20_000);
    await runCli(`git commit -m "Deploy ${repoName} from Open Gravity"`, targetDir, 20_000);

    const remoteCheck = await runCli('git remote get-url origin', targetDir, 10_000);
    let result;
    let repoUrl = '';
    if (remoteCheck.ok && remoteCheck.stdout) {
      repoUrl = remoteCheck.stdout.replace(/\.git$/, '');
      result = await runCli('git push -u origin main', targetDir, 60_000);
    } else {
      const visFlag = isPrivate ? '--private' : '--public';
      result = await runCli(
        `gh repo create ${repoName} ${visFlag} --source=. --remote=origin --push`,
        targetDir,
        60_000
      );
      const urlMatch = result.output.match(/https:\/\/github\.com\/[^\s]+/i);
      repoUrl = urlMatch ? urlMatch[0].replace(/\.git$/, '') : '';
    }

    if (!result.ok && !/Everything up-to-date/i.test(result.output)) {
      return res.status(500).json({ ok: false, error: result.output || 'GitHub push failed.' });
    }

    res.json({
      ok: true,
      repoName,
      repoUrl: repoUrl || `https://github.com/${repoName}`,
      visibility: isPrivate ? 'private' : 'public',
      log: result.output,
    });
  });

  app.get('/api/deploy/firebase/sites', async (req, res) => {
    const firebaseProjectId = String(req.query.projectId || '').trim();
    if (!firebaseProjectId || !/^[a-z0-9-]+$/i.test(firebaseProjectId)) {
      return res.status(400).json({ ok: false, error: 'Invalid Firebase Project ID.' });
    }
    const result = await runCli(
      `firebase hosting:sites:list --project ${firebaseProjectId} --json`,
      DEFAULT_WORKSPACE,
      20_000
    );
    let sites = [];
    try {
      const parsed = JSON.parse(result.stdout || '{}');
      const rawSites = parsed.result?.sites || parsed.result || [];
      if (Array.isArray(rawSites)) {
        sites = rawSites.map((s) => ({
          siteId: (s.name || '').split('/').pop() || s.site || s.id,
          defaultUrl: s.defaultUrl || '',
          type: s.type || 'USER_SITE',
        }));
      }
    } catch (err) { console.warn('[server/routes/deploy.js]', err?.message || err); }
    res.json({ ok: true, projectId: firebaseProjectId, sites });
  });

  app.get('/api/deploy/firebase/plan', (req, res) => {
    try {
      const targetDir = resolveDeployTarget(deps, req.query);
      const plan = firebaseDeploy.detectBuildPlan(targetDir);
      res.json({ ok: true, targetDir, framework: plan.framework, publicDir: plan.publicDir, appRel: plan.appRel, pm: plan.pm || null });
    } catch (err) {
      res.status(err.status || 500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/deploy/firebase', validateBody(deployFirebaseSchema), async (req, res) => {
    try {
      const targetDir = resolveDeployTarget(deps, req.body);
      const result = await firebaseDeploy.deployHosting({
        runCli,
        targetDir,
        firebaseProjectId: String(req.body?.firebaseProjectId || '').trim(),
        hostingSiteId: req.body?.hostingSiteId || req.body?.siteId,
        publicDir: String(req.body?.publicDir || '').trim(),
        allowOverwriteExisting: req.body?.allowOverwriteExisting === true || req.body?.allowOverwrite === true,
      });
      res.json(result);
    } catch (err) {
      res.status(err.status || 500).json({ ok: false, code: err.code, error: err.message });
    }
  });

  app.post('/api/deploy/firebase/backend', async (req, res) => {
    try {
      const targetDir = resolveDeployTarget(deps, req.body);
      const result = await firebaseDeploy.deployBackend({
        runCli,
        targetDir,
        firebaseProjectId: String(req.body?.firebaseProjectId || '').trim(),
        only: Array.isArray(req.body?.only) ? req.body.only.map(String) : null,
        confirmSharedProject: req.body?.confirmSharedProject === true,
      });
      res.json(result);
    } catch (err) {
      res.status(err.status || 500).json({ ok: false, code: err.code, error: err.message });
    }
  });

  app.post('/api/deploy/firebase/project', async (req, res) => {
    try {
      const result = await firebaseDeploy.createProject({
        runCli,
        cwd: DEFAULT_WORKSPACE,
        projectId: req.body?.projectId,
        displayName: req.body?.displayName,
        location: req.body?.location,
        createFirestore: req.body?.createFirestore !== false,
      });
      res.json(result);
    } catch (err) {
      res.status(err.status || 500).json({ ok: false, error: err.message });
    }
  });
}

module.exports = { registerDeployRoutes, resolveDeployTarget };
