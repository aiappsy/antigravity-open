const fs = require('fs');
const path = require('path');

function registerDeployRoutes(app, deps) {
  const {
    readStore,
    DEFAULT_WORKSPACE,
    safeResolve,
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
    const store = readStore();
    const folder = String(req.body?.folder || '').trim();
    const project = store.projects.find((p) => p.id === req.body?.projectId) || store.projects[0];
    const root = project?.path || store.settings.workspacePath || DEFAULT_WORKSPACE;
    let targetDir;
    try {
      targetDir = safeResolve(root, folder);
    } catch (err) {
      return res.status(403).json({ ok: false, error: err.message });
    }
    if (!fs.existsSync(targetDir)) {
      return res.status(404).json({ ok: false, error: `Folder not found: ${folder}` });
    }
    const result = await runCli('vercel --prod --yes', targetDir, 180_000);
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
    const store = readStore();
    const folder = String(req.body?.folder || '').trim();
    const repoName = String(req.body?.repoName || folder)
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const isPrivate = req.body?.visibility !== 'public';

    if (!folder || !repoName) {
      return res.status(400).json({ ok: false, error: 'Project folder and repo name are required.' });
    }

    const project = store.projects.find((p) => p.id === req.body?.projectId) || store.projects[0];
    const root = project?.path || store.settings.workspacePath || DEFAULT_WORKSPACE;
    let targetDir;
    try {
      targetDir = safeResolve(root, folder);
    } catch (err) {
      return res.status(403).json({ ok: false, error: err.message });
    }
    if (!fs.existsSync(targetDir)) {
      return res.status(404).json({ ok: false, error: `Folder not found: ${folder}` });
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

  app.post('/api/deploy/firebase', validateBody(deployFirebaseSchema), async (req, res) => {
    const store = readStore();
    const folder = String(req.body?.folder || '').trim();
    const firebaseProjectId = String(req.body?.firebaseProjectId || '').trim();
    const publicDir = String(req.body?.publicDir || '.').trim() || '.';
    const hostingSiteId = String(req.body?.hostingSiteId || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const allowOverwriteExisting = req.body?.allowOverwriteExisting === true;

    if (!folder || !firebaseProjectId) {
      return res.status(400).json({ ok: false, error: 'Project folder and Firebase Project ID are required.' });
    }
    if (!/^[a-z0-9-]+$/i.test(firebaseProjectId)) {
      return res.status(400).json({ ok: false, error: 'Invalid Firebase Project ID.' });
    }
    if (!hostingSiteId) {
      return res.status(400).json({
        ok: false,
        error:
          'Enter a dedicated Hosting Site ID (e.g. openmuse-app) so no existing site in this project is overwritten.',
      });
    }
    if (hostingSiteId === firebaseProjectId.toLowerCase() && !allowOverwriteExisting) {
      return res.status(400).json({
        ok: false,
        error: `Refusing to overwrite the default site "${firebaseProjectId}". Pick a unique Site ID (e.g. ${folder}-app) so other apps stay untouched.`,
      });
    }

    const project = store.projects.find((p) => p.id === req.body?.projectId) || store.projects[0];
    const root = project?.path || store.settings.workspacePath || DEFAULT_WORKSPACE;
    let targetDir;
    try {
      targetDir = safeResolve(root, folder);
    } catch (err) {
      return res.status(403).json({ ok: false, error: err.message });
    }
    if (!fs.existsSync(targetDir)) {
      return res.status(404).json({ ok: false, error: `Folder not found: ${folder}` });
    }

    const listRes = await runCli(
      `firebase hosting:sites:list --project ${firebaseProjectId} --json`,
      targetDir,
      20_000
    );
    let existingSiteIds = [];
    try {
      const parsed = JSON.parse(listRes.stdout || '{}');
      const rawSites = parsed.result?.sites || parsed.result || [];
      if (Array.isArray(rawSites)) {
        existingSiteIds = rawSites.map((s) =>
          ((s.name || '').split('/').pop() || s.site || s.id || '').toLowerCase()
        );
      }
    } catch (err) { console.warn('[server/routes/deploy.js]', err?.message || err); }

    const siteExists = existingSiteIds.includes(hostingSiteId);
    if (siteExists && !allowOverwriteExisting) {
      return res.status(409).json({
        ok: false,
        code: 'SITE_EXISTS',
        error: `Site "${hostingSiteId}" already exists in ${firebaseProjectId}. Choose a new unique Site ID — or check "Allow updating existing site" if this is the same app.`,
      });
    }

    if (!siteExists) {
      const createRes = await runCli(
        `firebase hosting:sites:create ${hostingSiteId} --project ${firebaseProjectId} --non-interactive`,
        targetDir,
        30_000
      );
      if (!createRes.ok && !/already exists/i.test(createRes.output)) {
        return res.status(500).json({
          ok: false,
          error: `Could not create isolated site "${hostingSiteId}": ${createRes.output}`,
        });
      }
    }

    const fbConfigPath = path.join(targetDir, 'firebase.json');
    let existingFbConfig = {};
    if (fs.existsSync(fbConfigPath)) {
      try {
        existingFbConfig = JSON.parse(fs.readFileSync(fbConfigPath, 'utf8'));
      } catch (err) {
        console.warn('[server/routes/deploy.js] Could not parse existing firebase.json:', err?.message || err);
        existingFbConfig = {};
      }
    }
    const fbConfig = {
      ...existingFbConfig,
      hosting: {
        site: hostingSiteId,
        public: publicDir,
        ignore: ['firebase.json', '**/.*', '**/node_modules/**'],
        rewrites: [{ source: '**', destination: '/index.html' }],
      },
    };
    fs.writeFileSync(fbConfigPath, JSON.stringify(fbConfig, null, 2), 'utf8');
    fs.writeFileSync(
      path.join(targetDir, '.firebaserc'),
      JSON.stringify({ projects: { default: firebaseProjectId } }, null, 2),
      'utf8'
    );

    const result = await runCli(
      `firebase deploy --only hosting:${hostingSiteId} --project ${firebaseProjectId} --non-interactive`,
      targetDir,
      180_000
    );

    const urlMatch = result.output.match(/Hosting URL:\s*(https:\/\/[^\s]+)/i);
    const hostingUrl = urlMatch ? urlMatch[1] : `https://${hostingSiteId}.web.app`;

    if (!result.ok) {
      return res.status(500).json({ ok: false, error: result.output || 'Firebase deploy failed.' });
    }

    res.json({
      ok: true,
      firebaseProjectId,
      hostingSiteId,
      hostingUrl,
      createdNewSite: !siteExists,
      log: result.output,
    });
  });
}

module.exports = { registerDeployRoutes };
