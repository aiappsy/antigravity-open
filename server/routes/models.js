const fs = require('fs');
const path = require('path');
const {
  validateBody,
  settingsSchema,
  customizationsSchema,
  projectCreateSchema,
  uiStateSchema,
  modelIdSchema,
  modelRecommendSchema,
  testKeySchema,
} = require('../lib/schemas');

function normalizeOpenRouterModel(m, curatedModels) {
  const promptPerToken = parseFloat(m.pricing?.prompt || '0') || 0;
  const completionPerToken = parseFloat(m.pricing?.completion || '0') || 0;
  const promptPer1M = Number((promptPerToken * 1_000_000).toFixed(4));
  const completionPer1M = Number((completionPerToken * 1_000_000).toFixed(4));
  const provider = (m.id || '').split('/')[0] || 'other';
  const curatedMatch = curatedModels.find((c) => c.id === m.id);

  let tier = curatedMatch?.tier;
  let badge = curatedMatch?.badge || provider;
  if (!tier) {
    if (promptPer1M === 0 && completionPer1M === 0) {
      tier = 'Free';
      badge = 'Free';
    } else if (promptPer1M <= 0.6) {
      tier = 'Budget';
    } else if (promptPer1M <= 4.0) {
      tier = 'Recommended';
    } else {
      tier = 'Deep Reasoning';
    }
  }

  return {
    id: m.id,
    name: m.name || m.id.split('/').pop(),
    provider,
    tier,
    badge,
    promptPer1M,
    completionPer1M,
    contextLength: m.context_length || null,
    desc: (m.description || '').slice(0, 140),
  };
}

function registerCoreAndModelRoutes(app, deps) {
  const {
    readStore,
    writeStore,
    CURATED_MODELS,
    getFxRates,
    getCachedFxRates,
    getSecretStorageMode,
    estimateCostUsd,
  } = deps;

  app.get('/api/fx', async (req, res) => {
    const fx = await getFxRates();
    res.json(fx);
  });

  app.get('/api/state', (req, res) => {
    const store = readStore();
    res.json({
      ...store,
      fx: getCachedFxRates(),
      settings: {
        ...store.settings,
        hasApiKey: Boolean(store.settings.openRouterApiKey),
        secretStorageMode: getSecretStorageMode(),
        openRouterApiKeyMasked: store.settings.openRouterApiKey
          ? `${store.settings.openRouterApiKey.slice(0, 8)}...${store.settings.openRouterApiKey.slice(-4)}`
          : '',
      },
    });
  });

  app.post('/api/settings', validateBody(settingsSchema), async (req, res) => {
    const store = readStore();
    const incoming = { ...(req.body || {}) };
    if (incoming.openRouterApiKey === undefined || incoming.openRouterApiKey === '__KEEP__') {
      delete incoming.openRouterApiKey;
    }
    store.settings = { ...store.settings, ...incoming };
    writeStore(store);

    let openHandsSynced = false;
    if (store.settings.openRouterApiKey && store.settings.openHandsUrl) {
      try {
        const ohRes = await fetch(`${store.settings.openHandsUrl.replace(/\/$/, '')}/api/settings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            llm_model: `openrouter/${store.settings.defaultModel}`,
            llm_api_key: store.settings.openRouterApiKey,
            confirmation_mode: store.settings.approvalMode === 'ask',
          }),
          signal: AbortSignal.timeout(3000),
        });
        openHandsSynced = ohRes.ok;
      } catch {
        openHandsSynced = false;
      }
    }

    res.json({ ok: true, openHandsSynced });
  });

  app.post('/api/customizations', validateBody(customizationsSchema), (req, res) => {
    const store = readStore();
    store.customizations = { ...store.customizations, ...(req.body || {}) };
    writeStore(store);
    res.json({ ok: true });
  });

  app.post('/api/projects', validateBody(projectCreateSchema), (req, res) => {
    const store = readStore();
    const { name, path: rawPath, createIfMissing } = req.body || {};
    if (!name || !rawPath) return res.status(400).json({ error: 'Name and local path are required.' });
    const resolvedPath = path.resolve(String(rawPath).trim());
    if (!fs.existsSync(resolvedPath)) {
      if (createIfMissing) {
        try {
          fs.mkdirSync(resolvedPath, { recursive: true });
        } catch (err) {
          return res.status(400).json({ error: `Could not create folder: ${err.message}` });
        }
      } else {
        return res.status(400).json({
          error: `Folder not found: ${resolvedPath}`,
          code: 'FOLDER_NOT_FOUND',
        });
      }
    } else if (!fs.statSync(resolvedPath).isDirectory()) {
      return res.status(400).json({ error: `Path is a file, not a folder: ${resolvedPath}` });
    }

    const norm = resolvedPath.toLowerCase();
    const existing = store.projects.find((p) => path.resolve(p.path || '').toLowerCase() === norm);
    if (existing) {
      store.ui = { ...(store.ui || {}), activeProjectId: existing.id };
      writeStore(store);
      return res.json(existing);
    }

    const project = {
      id: `proj_${Date.now()}`,
      name: String(name).trim(),
      path: resolvedPath,
      createdAt: Date.now(),
    };
    store.projects.unshift(project);
    store.ui = { ...(store.ui || {}), activeProjectId: project.id, activeConversationId: null };
    writeStore(store);
    res.json(project);
  });

  app.delete('/api/projects/:id', (req, res) => {
    const store = readStore();
    const id = req.params.id;
    if (id === 'default-workspace' || store.projects.length <= 1) {
      return res.status(400).json({ error: 'Cannot remove the default workspace.' });
    }
    const before = store.projects.length;
    store.projects = store.projects.filter((p) => p.id !== id);
    if (store.projects.length === before) {
      return res.status(404).json({ error: 'Project not found.' });
    }
    if (store.ui?.activeProjectId === id) {
      store.ui.activeProjectId = store.projects[0]?.id || 'default-workspace';
      store.ui.activeConversationId = null;
    }
    writeStore(store);
    res.json({ ok: true, activeProjectId: store.ui?.activeProjectId || store.projects[0]?.id });
  });

  app.post('/api/ui-state', validateBody(uiStateSchema), (req, res) => {
    const store = readStore();
    const nextUi = { ...(store.ui || {}) };
    if (req.body.activeProjectId !== undefined) {
      const validProj = store.projects.find((p) => p.id === req.body.activeProjectId);
      if (validProj) nextUi.activeProjectId = validProj.id;
    }
    if (req.body.activeConversationId !== undefined) {
      if (req.body.activeConversationId === null) {
        nextUi.activeConversationId = null;
      } else {
        const validConv = store.conversations.find((c) => c.id === req.body.activeConversationId);
        if (validConv) {
          nextUi.activeConversationId = validConv.id;
          if (validConv.projectId) nextUi.activeProjectId = validConv.projectId;
        }
      }
    }
    store.ui = nextUi;
    writeStore(store);
    res.json({ ok: true, ui: store.ui });
  });

  app.delete('/api/conversations/:id', (req, res) => {
    const store = readStore();
    store.conversations = store.conversations.filter((c) => c.id !== req.params.id);
    writeStore(store);
    res.json({ ok: true });
  });

  app.get('/api/models', (req, res) => {
    const store = readStore();
    const hasImported = Array.isArray(store.importedModels) && store.importedModels.length > 0;
    res.json({
      models: hasImported ? store.importedModels : CURATED_MODELS,
      curated: CURATED_MODELS,
      importedCount: hasImported ? store.importedModels.length : 0,
      modelsUpdatedAt: store.modelsUpdatedAt || null,
      deployedModel: store.settings.defaultModel,
    });
  });

  app.post('/api/models/import', validateBody(testKeySchema), async (req, res) => {
    const store = readStore();
    const apiKey = (req.body?.openRouterApiKey || '').trim() || store.settings.openRouterApiKey;
    if (!apiKey) {
      return res.status(400).json({ ok: false, error: 'Add your OpenRouter API key first.' });
    }
    try {
      const r = await fetch('https://openrouter.ai/api/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(15000),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !Array.isArray(data.data)) {
        return res.status(r.status || 502).json({
          ok: false,
          error: data.error?.message || `Could not fetch models from OpenRouter (HTTP ${r.status})`,
        });
      }

      const imported = data.data
        .filter((m) => m && m.id)
        .map((m) => normalizeOpenRouterModel(m, CURATED_MODELS))
        .sort((a, b) => {
          const aCur = CURATED_MODELS.findIndex((c) => c.id === a.id);
          const bCur = CURATED_MODELS.findIndex((c) => c.id === b.id);
          if (aCur !== -1 && bCur !== -1) return aCur - bCur;
          if (aCur !== -1) return -1;
          if (bCur !== -1) return 1;
          return a.name.localeCompare(b.name);
        });

      store.importedModels = imported;
      store.modelsUpdatedAt = Date.now();
      writeStore(store);

      res.json({
        ok: true,
        importedCount: imported.length,
        modelsUpdatedAt: store.modelsUpdatedAt,
        models: imported,
      });
    } catch (err) {
      res.status(502).json({ ok: false, error: `Network error during import: ${err.message}` });
    }
  });

  app.post('/api/models/test', validateBody(modelIdSchema), async (req, res) => {
    const store = readStore();
    const modelId = req.body?.modelId || store.settings.defaultModel;
    const apiKey = store.settings.openRouterApiKey;
    if (!apiKey) {
      return res.status(400).json({ ok: false, error: 'No OpenRouter API key saved.' });
    }
    const started = Date.now();
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'http://localhost:5174',
          'X-Title': 'Open Gravity',
        },
        body: JSON.stringify({
          model: modelId,
          max_tokens: 24,
          messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
        }),
        signal: AbortSignal.timeout(20000),
      });
      const data = await r.json().catch(() => ({}));
      const latencyMs = Date.now() - started;
      if (!r.ok) {
        return res.status(r.status).json({
          ok: false,
          modelId,
          latencyMs,
          error: data.error?.message || `HTTP ${r.status}`,
        });
      }
      const reply = data.choices?.[0]?.message?.content?.trim() || 'OK';
      const promptTokens = data.usage?.prompt_tokens || 0;
      const completionTokens = data.usage?.completion_tokens || 0;
      const costUsd = estimateCostUsd(modelId, promptTokens, completionTokens);
      res.json({
        ok: true,
        modelId,
        latencyMs,
        reply,
        tokens: { prompt: promptTokens, completion: completionTokens },
        costUsd,
      });
    } catch (err) {
      res.status(502).json({ ok: false, modelId, error: err.message });
    }
  });

  app.post('/api/models/deploy', validateBody(modelIdSchema), async (req, res) => {
    const store = readStore();
    const modelId = req.body?.modelId;
    store.settings.defaultModel = modelId;
    writeStore(store);

    let openHandsSynced = false;
    if (store.settings.openRouterApiKey && store.settings.openHandsUrl) {
      try {
        const ohRes = await fetch(`${store.settings.openHandsUrl.replace(/\/$/, '')}/api/settings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            llm_model: `openrouter/${modelId}`,
            llm_api_key: store.settings.openRouterApiKey,
            confirmation_mode: store.settings.approvalMode === 'ask',
          }),
          signal: AbortSignal.timeout(3000),
        });
        openHandsSynced = ohRes.ok;
      } catch {
        openHandsSynced = false;
      }
    }

    res.json({ ok: true, deployedModel: modelId, openHandsSynced });
  });

  app.post('/api/models/recommend', validateBody(modelRecommendSchema), async (req, res) => {
    const store = readStore();
    const catalog =
      Array.isArray(store.importedModels) && store.importedModels.length > 0
        ? store.importedModels
        : CURATED_MODELS;

    const taskText = String(req.body?.task || '').trim();
    const preset = String(req.body?.preset || '').trim().toLowerCase();
    const q = `${preset} ${taskText}`.toLowerCase();

    const pick = (patterns, fallbackIdx = 0) => {
      for (const pat of patterns) {
        const found = catalog.find((m) => m.id.toLowerCase().includes(pat));
        if (found) return found;
      }
      return catalog[fallbackIdx] || CURATED_MODELS[0];
    };

    let recs = [];
    let summary = '';

    if (q.includes('gratis') || q.includes('free') || q.includes('sparing')) {
      const freeModels = catalog.filter((m) => m.promptPer1M === 0 && m.completionPer1M === 0);
      const f1 =
        freeModels.find((m) => m.id.includes('deepseek') || m.id.includes('gemini')) ||
        freeModels[0] ||
        pick(['deepseek-chat']);
      const f2 =
        freeModels.find((m) => m.id !== f1.id && (m.id.includes('llama') || m.id.includes('qwen'))) ||
        freeModels[1] ||
        pick(['gpt-4o-mini']);
      const cheap = pick(['deepseek/deepseek-chat-v3', 'google/gemini-2.5-flash', 'openai/gpt-4o-mini']);
      summary = 'For maximum savings, use free OpenRouter endpoints or ultra-low-cost fast models.';
      recs = [
        { role: 'Free #1', ...f1, reason: '$0 on OpenRouter — great for testing, drafts, and simple questions.' },
        { role: 'Free #2', ...f2, reason: 'Solid free backup when the primary free model is rate-limited.' },
        { role: 'Lowest cost with high reliability', ...cheap, reason: 'Very low cost per million tokens without free-tier rate limits.' },
      ];
    } else if (
      q.includes('kode') ||
      q.includes('code') ||
      q.includes('app') ||
      q.includes('debug') ||
      q.includes('react') ||
      q.includes('python') ||
      q.includes('utvikling')
    ) {
      const budget = pick(['deepseek/deepseek-chat-v3', 'qwen/qwen-2.5-coder', 'google/gemini-2.5-flash']);
      const balanced = pick(['anthropic/claude-sonnet-4', 'anthropic/claude-3.7-sonnet', 'openai/gpt-4o']);
      const heavy = pick(['deepseek/deepseek-r1', 'anthropic/claude-opus-4', 'openai/o3']);
      summary =
        'For coding and app development, use DeepSeek V3 for everyday implementation and switch to Claude Sonnet for complex architecture.';
      recs = [
        { role: 'Best budget', ...budget, reason: 'Strong coding and tool-calling at a fraction of flagship pricing.' },
        { role: 'Best balance (Recommended)', ...balanced, reason: 'Leading quality for clean code, refactoring, and fewer mistakes.' },
        { role: 'Deep debugging', ...heavy, reason: 'Steps through hard bugs and architecture trade-offs methodically.' },
      ];
    } else if (
      q.includes('dokument') ||
      q.includes('pdf') ||
      q.includes('oppsummer') ||
      q.includes('lang') ||
      q.includes('analyse') ||
      q.includes('document') ||
      q.includes('summary')
    ) {
      const budget = pick(['google/gemini-2.5-flash', 'google/gemini-2.0-flash', 'deepseek/deepseek-chat-v3']);
      const balanced = pick(['google/gemini-2.5-pro', 'anthropic/claude-3.7-sonnet', 'openai/gpt-4o']);
      const heavy = pick(['deepseek/deepseek-r1', 'anthropic/claude-opus-4']);
      summary =
        'For large documents and summarization, Gemini models excel thanks to huge context windows and low cost.';
      recs = [
        { role: 'Best budget', ...budget, reason: 'Massive context window (up to 1M tokens) at very low cost.' },
        { role: 'Best balance', ...balanced, reason: 'Sharp document analysis, tables, and accurate summaries.' },
        { role: 'Deep analysis', ...heavy, reason: 'Best when cross-checking complex data requires deep reasoning.' },
      ];
    } else if (
      q.includes('skriv') ||
      q.includes('markedsfør') ||
      q.includes('salg') ||
      q.includes('epost') ||
      q.includes('e-post') ||
      q.includes('tekst') ||
      q.includes('write') ||
      q.includes('copy') ||
      q.includes('email')
    ) {
      const budget = pick(['google/gemini-2.5-flash', 'openai/gpt-4o-mini', 'deepseek/deepseek-chat-v3']);
      const balanced = pick(['anthropic/claude-sonnet-4', 'anthropic/claude-3.7-sonnet', 'openai/gpt-4o']);
      const heavy = pick(['anthropic/claude-opus-4', 'openai/gpt-4o']);
      summary =
        'For natural prose, emails, and marketing copy, Claude delivers the most human tone while Flash/mini handle quick drafts cheaply.';
      recs = [
        { role: 'Fast & cheap', ...budget, reason: 'Great for daily emails, translations, and quick drafts.' },
        { role: 'Best writing (Recommended)', ...balanced, reason: 'Natural, persuasive tone without sounding robotic.' },
        { role: 'Premium copywriting', ...heavy, reason: 'Use for high-stakes landing pages, strategy, or pitches.' },
      ];
    } else {
      const budget = pick(['deepseek/deepseek-chat-v3', 'google/gemini-2.5-flash', 'openai/gpt-4o-mini']);
      const balanced = pick(['anthropic/claude-3.7-sonnet', 'openai/gpt-4o', 'google/gemini-2.5-pro']);
      const heavy = pick(['deepseek/deepseek-r1', 'anthropic/claude-opus-4']);
      summary =
        'For mixed daily work, this combination keeps routine costs minimal while keeping flagship quality one click away.';
      recs = [
        { role: 'Everyday model (Budget)', ...budget, reason: 'Very low cost per message — ideal as your default model.' },
        { role: 'All-rounder (Recommended)', ...balanced, reason: 'High accuracy across writing, planning, and coding.' },
        { role: 'Deep reasoning', ...heavy, reason: 'Use when a task requires step-by-step reasoning or tough decisions.' },
      ];
    }

    let customAdvice = '';
    if (taskText && store.settings.openRouterApiKey) {
      try {
        const advisorModel = pick(['deepseek/deepseek-chat-v3', 'google/gemini-2.5-flash', 'openai/gpt-4o-mini']).id;
        const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${store.settings.openRouterApiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'http://localhost:5174',
            'X-Title': 'Open Gravity',
          },
          body: JSON.stringify({
            model: advisorModel,
            max_tokens: 160,
            messages: [
              {
                role: 'system',
                content:
                  'You are a concise AI model advisor. Give practical advice in 2-3 short sentences on how to combine the suggested models for the user task to get the best quality at the lowest cost.',
              },
              {
                role: 'user',
                content: `Task/project: "${taskText}". Suggested models: ${recs
                  .map((x) => `${x.role}: ${x.id} ($${x.promptPer1M}/$${x.completionPer1M})`)
                  .join(', ')}.`,
              },
            ],
          }),
          signal: AbortSignal.timeout(10000),
        });
        const data = await r.json().catch(() => ({}));
        if (r.ok && data.choices?.[0]?.message?.content) {
          customAdvice = data.choices[0].message.content.trim();
        }
      } catch (err) {
        console.warn('Model advisor custom advice failed:', err.message);
      }
    }

    res.json({
      ok: true,
      summary: customAdvice || summary,
      recommendations: recs.map((r) => ({
        role: r.role,
        modelId: r.id,
        name: r.name,
        promptPer1M: r.promptPer1M,
        completionPer1M: r.completionPer1M,
        contextLength: r.contextLength || null,
        reason: r.reason,
      })),
    });
  });

  app.post('/api/test-key', validateBody(testKeySchema), async (req, res) => {
    const store = readStore();
    const candidateKey = (req.body?.openRouterApiKey || req.body?.apiKey || '').trim() || store.settings.openRouterApiKey;
    if (!candidateKey) {
      return res.status(400).json({ ok: false, error: 'No OpenRouter API key provided.' });
    }
    try {
      const r = await fetch('https://openrouter.ai/api/v1/auth/key', {
        headers: { Authorization: `Bearer ${candidateKey}` },
        signal: AbortSignal.timeout(8000),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        return res.status(r.status).json({
          ok: false,
          error: data.error?.message || `Invalid key (HTTP ${r.status})`,
        });
      }
      const info = data.data || {};
      res.json({
        ok: true,
        label: info.label || 'OpenRouter Key',
        usageUsd: info.usage ?? null,
        limitUsd: info.limit ?? null,
        isFreeTier: Boolean(info.is_free_tier),
      });
    } catch (err) {
      res.status(502).json({ ok: false, error: `Network error reaching OpenRouter: ${err.message}` });
    }
  });
}

module.exports = { registerCoreAndModelRoutes, normalizeOpenRouterModel };
