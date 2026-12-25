const {
  validateBody,
  mcpServerSchema,
  strategySchema,
  tregSettingsSchema,
  tregTestSchema,
  reaSettingsSchema,
  reaBrowserLaunchSchema,
  reaConnectSchema,
} = require('../lib/schemas');

function registerIntegrationRoutes(app, deps) {
  const {
    readStore,
    writeStore,
    mcpRegistry,
    tregManager,
    reaManager,
    selectStrategyForTask,
    selectModelForTask,
  } = deps;

  // ---------- Custom Open MCP Plugin Registry ----------
  app.get('/api/mcp/servers', (req, res) => {
    const store = readStore();
    res.json({
      servers: mcpRegistry.listStatuses(store.settings.customMcpServers || []),
      presets: mcpRegistry.getPresets(),
    });
  });

  app.post('/api/mcp/servers', validateBody(mcpServerSchema), async (req, res) => {
    const store = readStore();
    const { presetId, id, name, command, args, env, connectNow } = req.body || {};
    const preset = presetId ? mcpRegistry.getPresetById(presetId) : null;
    const finalId = String(preset?.id || id || '')
      .replace(/[^a-z0-9_-]+/gi, '-')
      .toLowerCase();
    const finalCommand = preset?.command || command;
    const finalArgs = Array.isArray(args) && args.length > 0 ? args : preset?.args || [];
    if (!finalId || !finalCommand) {
      return res.status(400).json({ ok: false, error: 'id/presetId and command are required.' });
    }
    const list = Array.isArray(store.settings.customMcpServers) ? store.settings.customMcpServers : [];
    const existing = list.find((s) => s.id === finalId);
    const mergedEnv = { ...(existing?.env || {}) };
    if (env && typeof env === 'object') {
      for (const [k, v] of Object.entries(env)) {
        if (typeof v === 'string' && v.trim()) mergedEnv[k] = v.trim();
      }
    }
    const cfg = {
      id: finalId,
      name: name || preset?.name || existing?.name || finalId,
      command: finalCommand,
      args: finalArgs,
      env: mergedEnv,
      autoAuthFromGh: Boolean(preset?.autoAuthFromGh || existing?.autoAuthFromGh),
      enabled: true,
    };
    const idx = list.findIndex((s) => s.id === cfg.id);
    if (idx >= 0) list[idx] = cfg;
    else list.push(cfg);
    store.settings.customMcpServers = list;
    writeStore(store);

    let status = null;
    if (connectNow !== false) {
      try {
        status = await mcpRegistry.connectServer(cfg);
      } catch (err) {
        return res.status(502).json({ ok: false, error: err.message, server: { ...cfg, env: undefined } });
      }
    }
    res.json({ ok: true, server: { ...cfg, env: undefined }, status });
  });

  app.post('/api/mcp/servers/:id/connect', async (req, res) => {
    const store = readStore();
    const list = Array.isArray(store.settings.customMcpServers) ? store.settings.customMcpServers : [];
    const cfg = list.find((s) => s.id === req.params.id);
    if (!cfg) return res.status(404).json({ ok: false, error: 'Plugin not installed.' });
    cfg.enabled = true;
    writeStore(store);
    try {
      const status = await mcpRegistry.connectServer(cfg);
      res.json({ ok: true, status });
    } catch (err) {
      res.status(502).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/mcp/servers/:id/disconnect', async (req, res) => {
    const store = readStore();
    const list = Array.isArray(store.settings.customMcpServers) ? store.settings.customMcpServers : [];
    const cfg = list.find((s) => s.id === req.params.id);
    if (cfg) {
      cfg.enabled = false;
      writeStore(store);
    }
    await mcpRegistry.disconnectServer(req.params.id);
    res.json({ ok: true });
  });

  app.delete('/api/mcp/servers/:id', async (req, res) => {
    const store = readStore();
    await mcpRegistry.disconnectServer(req.params.id);
    store.settings.customMcpServers = (store.settings.customMcpServers || []).filter(
      (s) => s.id !== req.params.id
    );
    writeStore(store);
    res.json({ ok: true });
  });

  // ---------- App Build Strategy Advisor (AI Model vs REA vs Treg) ----------
  app.post('/api/advisor/strategy', validateBody(strategySchema), (req, res) => {
    const store = readStore();
    const idea = String(req.body?.idea || '').trim();
    const tregStatus = tregManager.getStatus(store.settings);
    const strategy = selectStrategyForTask(idea, reaManager.connected, tregStatus.enabled);
    const routing = selectModelForTask(idea, store);

    let starterPrompt = idea || 'Help me plan and build a clean web app in workspace/my-app.';
    if (strategy.primary === 'rea') {
      starterPrompt = `${idea}\n\nFirst inspect with REA (auto-saves full evidence to workspace/rea-evidence/), explain how it works with concrete evidence, and then propose the clean app structure.`;
    } else if (strategy.primary === 'treg') {
      starterPrompt = `${idea}\n\nFirst use Treg (treg__catalog_search) to find the best live data/media tools and check their per-call price, then show me the plan before calling treg__call.`;
    } else if (strategy.primary === 'hybrid') {
      starterPrompt = `${idea}\n\nUse a hybrid plan: (1) inspect the reference target with REA, (2) search Treg catalog for the live data/media APIs we need and check pricing, then (3) build the clean app locally.`;
    }

    res.json({
      ok: true,
      strategy,
      recommendedModel: routing.model,
      modelReason: routing.reason,
      starterPrompt,
      connections: {
        rea: reaManager.connected,
        treg: tregStatus.enabled,
      },
    });
  });

  // ---------- Treg (treg.to / aiappsy/treg) Tool Catalog Integration ----------
  app.get('/api/treg/status', (req, res) => {
    const store = readStore();
    res.json(tregManager.getStatus(store.settings));
  });

  app.post('/api/treg/settings', validateBody(tregSettingsSchema), (req, res) => {
    const store = readStore();
    const { tregBaseUrl, tregToken, tregEnabled, tregSkillEnabled } = req.body || {};
    if (typeof tregBaseUrl === 'string' && tregBaseUrl.trim()) {
      store.settings.tregBaseUrl = tregBaseUrl.trim().replace(/\/+$/, '');
    }
    if (tregToken !== undefined && tregToken !== '__KEEP__') {
      store.settings.tregToken = String(tregToken || '').trim();
    }
    if (tregEnabled !== undefined) store.settings.tregEnabled = Boolean(tregEnabled);
    if (tregSkillEnabled !== undefined) store.settings.tregSkillEnabled = Boolean(tregSkillEnabled);
    writeStore(store);
    res.json(tregManager.getStatus(store.settings));
  });

  app.post('/api/treg/test', validateBody(tregTestSchema), async (req, res) => {
    const store = readStore();
    const settings = {
      ...store.settings,
      tregBaseUrl: (req.body?.tregBaseUrl || '').trim() || store.settings.tregBaseUrl,
      tregToken: (req.body?.tregToken || '').trim() || store.settings.tregToken,
    };
    const result = await tregManager.testConnection(settings);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.get('/api/treg/search', async (req, res) => {
    const store = readStore();
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ ok: true, raw: '' });
    try {
      const raw = await tregManager.searchCatalog(store.settings, q, Number(req.query.limit) || 10);
      res.json({ ok: true, query: q, raw });
    } catch (err) {
      res.status(502).json({ ok: false, error: err.message });
    }
  });

  // ---------- REA (Reverse Engineer Anything) MCP Integration ----------
  app.get('/api/rea/status', async (req, res) => {
    const store = readStore();
    const browser = await reaManager.checkDebugBrowser();
    res.json({ ...reaManager.getStatus(store.settings), browser });
  });

  app.post('/api/rea/settings', validateBody(reaSettingsSchema), async (req, res) => {
    const store = readStore();
    const { reaEnabled, reaSkillEnabled, reaPath, reaCategory } = req.body || {};
    if (reaEnabled !== undefined) store.settings.reaEnabled = Boolean(reaEnabled);
    if (reaSkillEnabled !== undefined) store.settings.reaSkillEnabled = Boolean(reaSkillEnabled);
    if (typeof reaPath === 'string' && reaPath.trim()) store.settings.reaPath = reaPath.trim();
    if (['web', 'js', 'android', 'native', 'all'].includes(reaCategory)) {
      store.settings.reaCategory = reaCategory;
    }
    writeStore(store);
    const browser = await reaManager.checkDebugBrowser();
    res.json({ ...reaManager.getStatus(store.settings), browser });
  });

  app.get('/api/rea/browser/status', async (req, res) => {
    const browser = await reaManager.checkDebugBrowser();
    res.json(browser);
  });

  app.post('/api/rea/browser/launch', validateBody(reaBrowserLaunchSchema), async (req, res) => {
    try {
      const url = String(req.body?.url || 'https://example.com').trim() || 'https://example.com';
      const browser = await reaManager.launchDebugBrowser(url);
      res.json({ ok: true, browser });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/rea/connect', validateBody(reaConnectSchema), async (req, res) => {
    const store = readStore();
    const customPath = (req.body?.reaPath || '').trim() || store.settings.reaPath;
    try {
      const status = await reaManager.connect(customPath);
      store.settings.reaEnabled = true;
      if (store.settings.reaSkillEnabled === undefined) store.settings.reaSkillEnabled = true;
      if (customPath) store.settings.reaPath = customPath;
      writeStore(store);
      res.json({ ...status, enabled: true, skillEnabled: store.settings.reaSkillEnabled !== false });
    } catch (err) {
      res.status(502).json({
        ...reaManager.getStatus(store.settings),
        ok: false,
        error: err.message || 'Could not start the REA MCP server.',
      });
    }
  });

  app.post('/api/rea/disconnect', async (req, res) => {
    const store = readStore();
    await reaManager.disconnect();
    store.settings.reaEnabled = false;
    writeStore(store);
    res.json(reaManager.getStatus(store.settings));
  });
}

module.exports = { registerIntegrationRoutes };
