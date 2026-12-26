const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const {
  validateBody,
  checkpointRestoreSchema,
  workspaceOpenSchema,
  workspaceUploadSchema,
} = require('../lib/schemas');
const { readLocalFileWithPdfSupport, classifyFileKind } = require('../lib/localFileReader');

const PREVIEW_CSP = [
  "default-src 'self' data: blob: https:",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https:",
  "style-src 'self' 'unsafe-inline' https:",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob: https:",
  "font-src 'self' data: https:",
  "connect-src https: wss:",
  "frame-ancestors 'self' http://localhost:* http://127.0.0.1:*",
].join('; ');

function registerWorkspaceRoutes(app, deps) {
  const {
    readStore,
    DEFAULT_WORKSPACE,
    safeResolve,
    collectFilesRecursive,
    listCheckpoints,
    restoreCheckpoint,
  } = deps;

  const resolveProjectRoot = (projectId) => {
    const store = readStore();
    const project = store.projects.find((p) => p.id === projectId) || store.projects[0];
    return {
      project,
      root: project?.path || store.settings.workspacePath || DEFAULT_WORKSPACE,
    };
  };

  app.get('/api/workspace/files', (req, res) => {
    const { project, root } = resolveProjectRoot(req.query.projectId);
    if (!fs.existsSync(root)) return res.json({ root, files: [] });
    const files = collectFilesRecursive(root, root, 0, []);
    res.json({ root, projectName: project?.name || 'workspace', files });
  });

  app.get('/api/workspace/file', (req, res) => {
    const { root } = resolveProjectRoot(req.query.projectId);
    try {
      const target = safeResolve(root, String(req.query.relativePath || ''));
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        return res.status(404).json({ error: 'File not found' });
      }
      const content = fs.readFileSync(target, 'utf8').slice(0, 60000);
      res.json({ ok: true, relativePath: req.query.relativePath, content });
    } catch (err) {
      res.status(403).json({ error: err.message });
    }
  });

  app.post('/api/workspace/open', validateBody(workspaceOpenSchema), (req, res) => {
    const { root } = resolveProjectRoot(req.body?.projectId);
    try {
      const target = req.body?.subpath ? safeResolve(root, String(req.body.subpath)) : root;
      if (process.platform === 'win32') {
        exec(`explorer.exe "${target}"`);
      }
      res.json({ ok: true, path: target });
    } catch (err) {
      res.status(403).json({ error: err.message });
    }
  });

  app.post('/api/workspace/upload', validateBody(workspaceUploadSchema), async (req, res) => {
    const { root } = resolveProjectRoot(req.body?.projectId);
    const rawName = path.basename(String(req.body.filename || 'upload.bin'));
    const safeName = rawName.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '') || 'upload.bin';
    const relPath = path.join('uploads', `${Date.now()}_${safeName}`);
    try {
      const target = safeResolve(root, relPath);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const buffer = Buffer.from(req.body.contentBase64, 'base64');
      fs.writeFileSync(target, buffer);
      const ext = path.extname(safeName).toLowerCase();
      let extractedText;
      if (ext === '.patch' || ext === '.diff') {
        const rawPatch = buffer.toString('utf8');
        const files = [...rawPatch.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)].map((m) => m[2]);
        const lineCount = rawPatch.split(/\r?\n/).length;
        extractedText = [
          `Git patch file (${lineCount} lines, ${files.length} file(s)):`,
          files.length ? files.slice(0, 40).map((f) => `- ${f}`).join('\n') : '(standard unified diff)',
          '',
          `IMPORTANT: Apply this patch directly using \`run_command\` with \`git apply --check "${target}"\` and \`git apply "${target}"\` (do NOT rewrite files manually).`,
        ].join('\n');
      } else {
        extractedText = await readLocalFileWithPdfSupport(target, 16_000);
      }
      res.json({
        ok: true,
        filename: rawName,
        relativePath: relPath.replace(/\\/g, '/'),
        savedPath: target,
        size: buffer.length,
        kind: classifyFileKind(ext),
        extractedText,
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/workspace/saved-apps', (req, res) => {
    const { project, root } = resolveProjectRoot(req.query.projectId);
    if (!fs.existsSync(root)) return res.json({ apps: [], liveUrl: null, firebaseSiteId: null });
    let liveUrl = null;
    let firebaseSiteId = null;
    try {
      const fbPath = path.join(root, 'firebase.json');
      if (fs.existsSync(fbPath)) {
        const fb = JSON.parse(fs.readFileSync(fbPath, 'utf8'));
        const hosting = Array.isArray(fb.hosting) ? fb.hosting[0] : fb.hosting;
        if (hosting?.site) {
          firebaseSiteId = String(hosting.site).trim();
          liveUrl = `https://${firebaseSiteId}.web.app`;
        }
      }
    } catch {
      /* ignore invalid firebase.json */
    }
    const projQuery = project?.id ? `?projectId=${encodeURIComponent(project.id)}` : '';
    const apps = [];
    for (const e of fs.readdirSync(root, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name === 'node_modules' || e.name === '.git') continue;
      const dir = path.join(root, e.name);
      const hasIndexHtml = fs.existsSync(path.join(dir, 'index.html'));
      const hasAnalysis = fs.existsSync(path.join(dir, 'REA_ANALYSIS.md'));
      const hasReadme = fs.existsSync(path.join(dir, 'README.md'));
      if (hasIndexHtml || hasAnalysis || e.name.endsWith('-export') || e.name.endsWith('-clone')) {
        let fileCount = 0;
        try {
          fileCount = collectFilesRecursive(dir, dir, 0, []).filter((f) => f.type === 'file').length;
        } catch (err) { console.warn('[server/routes/workspace.js]', err?.message || err); }
        apps.push({
          folder: e.name,
          hasIndexHtml,
          hasAnalysis,
          hasReadme,
          fileCount,
          previewUrl: hasIndexHtml
            ? `/preview/${encodeURIComponent(e.name)}/index.html${projQuery}`
            : null,
        });
      }
    }
    res.json({ apps, liveUrl, firebaseSiteId });
  });

  app.get('/api/workspace/checkpoints', async (req, res) => {
    const { root } = resolveProjectRoot(req.query.projectId);
    const result = await listCheckpoints(root, req.query.limit || 20);
    res.json(result);
  });

  app.post(
    '/api/workspace/checkpoints/restore',
    validateBody(checkpointRestoreSchema),
    async (req, res) => {
      const { projectId, sha } = req.body || {};
      const { root } = resolveProjectRoot(projectId);
      const result = await restoreCheckpoint(root, sha);
      res.status(result.ok ? 200 : 400).json(result);
    }
  );

  app.get('/preview/:folder', (req, res) => {
    res.redirect(`/preview/${encodeURIComponent(req.params.folder)}/index.html`);
  });

  app.get('/preview/:folder/*', (req, res) => {
    const store = readStore();
    const fallbackProjId = req.query.projectId || store.ui?.activeProjectId;
    const { root } = resolveProjectRoot(fallbackProjId);
    const rel = path.join(req.params.folder, req.params[0] || 'index.html');
    try {
      const target = safeResolve(root, rel);
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        return res.status(404).send('Preview file not found');
      }
      res.setHeader('Content-Security-Policy', PREVIEW_CSP);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(target);
    } catch (err) {
      res.status(403).send(err.message);
    }
  });
}

module.exports = { registerWorkspaceRoutes, PREVIEW_CSP };
