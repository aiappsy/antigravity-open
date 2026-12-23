const fs = require('fs');
const path = require('path');
const { validateBody, antigravityAttachSchema } = require('../lib/schemas');

function registerAntigravityRoutes(app, deps) {
  const {
    readStore,
    writeStore,
    AGY_SCRATCH,
    AGY_BRAIN,
    SHARED_KB_DIR,
    parseTranscriptPreview,
    parseFullTranscript,
    readAntigravityGlobalRules,
  } = deps;

  app.get('/api/antigravity/summary', (req, res) => {
    let projects = [];
    if (fs.existsSync(AGY_SCRATCH)) {
      projects = fs
        .readdirSync(AGY_SCRATCH, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => {
          const fullPath = path.join(AGY_SCRATCH, d.name);
          let mtime = 0;
          try {
            mtime = fs.statSync(fullPath).mtimeMs;
          } catch (err) { console.warn('[server/routes/antigravity.js]', err?.message || err); }
          return { name: d.name, path: fullPath, updatedAt: mtime };
        })
        .sort((a, b) => b.updatedAt - a.updatedAt);
    }

    let conversations = [];
    if (fs.existsSync(AGY_BRAIN)) {
      const dirs = fs
        .readdirSync(AGY_BRAIN, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => {
          const full = path.join(AGY_BRAIN, d.name);
          let mtime = 0;
          try {
            mtime = fs.statSync(full).mtimeMs;
          } catch (err) { console.warn('[server/routes/antigravity.js]', err?.message || err); }
          return { full, mtime };
        })
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 60);

      for (const d of dirs) {
        const preview = parseTranscriptPreview(d.full);
        if (preview) conversations.push(preview);
      }
    }

    const globalRules = readAntigravityGlobalRules();
    res.json({
      ok: true,
      hasGlobalRules: Boolean(globalRules),
      globalRulesLength: globalRules.length,
      projectsCount: projects.length,
      projects,
      conversationsCount: conversations.length,
      conversations,
      sharedKnowledgeDir: SHARED_KB_DIR,
    });
  });

  app.post('/api/antigravity/projects/attach', validateBody(antigravityAttachSchema), (req, res) => {
    const store = readStore();
    const { name, path: projPath } = req.body || {};
    if (!name || !projPath) return res.status(400).json({ error: 'name and path are required' });
    let existing = store.projects.find((p) => p.path.toLowerCase() === projPath.toLowerCase());
    if (!existing) {
      existing = {
        id: `agy_proj_${Date.now()}`,
        name,
        path: projPath,
        source: 'antigravity',
        createdAt: Date.now(),
      };
      store.projects.unshift(existing);
      writeStore(store);
    }
    res.json({ ok: true, project: existing });
  });

  app.post('/api/antigravity/conversations/:id/import', (req, res) => {
    const store = readStore();
    const agyId = req.params.id;
    const convDir = path.join(AGY_BRAIN, agyId);
    if (!fs.existsSync(convDir)) {
      return res.status(404).json({ error: 'Antigravity conversation not found locally.' });
    }
    const messages = parseFullTranscript(convDir);
    const preview = parseTranscriptPreview(convDir);

    let existing = store.conversations.find((c) => c.antigravityId === agyId);
    if (!existing) {
      existing = {
        id: `conv_agy_${agyId.slice(0, 12)}`,
        antigravityId: agyId,
        projectId: req.body?.projectId || store.projects[0]?.id || 'default-workspace',
        title: `[AGY] ${preview?.title || agyId.slice(0, 12)}`,
        model: store.settings.defaultModel,
        engine: 'openrouter',
        messages,
        costUsd: 0,
        updatedAt: Date.now(),
      };
      store.conversations.unshift(existing);
    } else {
      existing.messages = messages;
      existing.updatedAt = Date.now();
    }
    writeStore(store);
    res.json({ ok: true, conversation: existing });
  });

  app.post('/api/antigravity/sync-rules', (req, res) => {
    const rules = readAntigravityGlobalRules();
    if (!rules) return res.status(404).json({ ok: false, error: 'No GEMINI.md found in ~/.gemini' });
    const store = readStore();
    store.customizations.globalRules = rules;
    writeStore(store);
    res.json({ ok: true, length: rules.length, globalRules: rules });
  });
}

module.exports = { registerAntigravityRoutes };
