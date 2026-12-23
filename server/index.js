const express = require('express');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { ReaManager } = require('./reaManager');
const {
  encryptStoreSecrets,
  decryptStoreSecrets,
  getSecretStorageMode,
} = require('./lib/secrets');
const {
  createCheckpoint,
  listCheckpoints,
  restoreCheckpoint,
} = require('./lib/checkpoints');
const { getSessionToken, requireLocalAuth } = require('./lib/localAuth');
const { getCachedFxRates, getFxRates, refreshFxRates } = require('./lib/fxRates');
const {
  validateBody,
  chatSchema,
  settingsSchema,
  approvalSchema,
  checkpointRestoreSchema,
  deployGithubSchema,
  deployFirebaseSchema,
  deployVercelSchema,
  mcpServerSchema,
} = require('./lib/schemas');
const { TregManager } = require('./tregManager');
const { McpRegistry } = require('./mcpRegistry');

const reaManager = new ReaManager();
const tregManager = new TregManager();
const mcpRegistry = new McpRegistry();

const app = express();
const PORT = process.env.PORT || 3456;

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

app.use((req, res, next) => {
  const host = req.headers.host;
  if (host && !LOCAL_HOST_RE.test(host)) {
    return res.status(403).json({ error: 'Forbidden: invalid Host header.' });
  }
  const origin = req.headers.origin;
  if (origin) {
    if (!LOCAL_ORIGIN_RE.test(origin)) {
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

// R18: Issue per-session local auth token (protected by Host/Origin checks above)
// and require X-Local-Auth on all mutating /api/* routes.
app.get('/api/session', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ token: getSessionToken() });
});
app.use('/api', requireLocalAuth);

// ---------- Local JSON Store ----------
const DATA_DIR = path.join(__dirname, '..', 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const DEFAULT_WORKSPACE = path.join(__dirname, '..', 'workspace');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(DEFAULT_WORKSPACE)) fs.mkdirSync(DEFAULT_WORKSPACE, { recursive: true });

const DEFAULT_STORE = {
  settings: {
    openRouterApiKey: '',
    openHandsUrl: 'http://localhost:3000',
    engine: 'openrouter', // 'openhands' | 'openrouter' (OpenRouter works out of the box; OpenHands needs Docker)
    defaultModel: 'deepseek/deepseek-chat-v3-0324',
    approvalMode: 'ask', // 'turbo' | 'ask' (new installs start safe; users can opt into Turbo)
    currency: 'USD', // 'USD' | 'NOK' | 'EUR'
    maxTurnCostUsd: 0.25, // pause & ask before continuing a turn that exceeds this cap
    workspacePath: DEFAULT_WORKSPACE,
    nokRate: 10.8,
  },
  customizations: {
    globalRules: 'Respond concisely and clearly in the same language the user writes in.',
  },
  projects: [
    {
      id: 'default-workspace',
      name: 'workspace',
      path: DEFAULT_WORKSPACE,
      createdAt: Date.now(),
    },
  ],
  conversations: [],
  importedModels: [],
  modelsUpdatedAt: null,
  usage: {
    totalPromptTokens: 0,
    totalCompletionTokens: 0,
    totalCostUsd: 0,
    history: [],
  },
};

function readStore() {
  try {
    if (!fs.existsSync(STORE_PATH)) {
      writeStore(DEFAULT_STORE);
      return structuredClone(DEFAULT_STORE);
    }
    const raw = decryptStoreSecrets(JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')));
    const mergedSettings = { ...DEFAULT_STORE.settings, ...(raw.settings || {}) };
    if (!mergedSettings.openRouterApiKey && process.env.OPENROUTER_API_KEY) {
      mergedSettings.openRouterApiKey = process.env.OPENROUTER_API_KEY;
    }
    if (process.env.OPENHANDS_URL) {
      mergedSettings.openHandsUrl = process.env.OPENHANDS_URL;
    }
    return {
      ...DEFAULT_STORE,
      ...raw,
      settings: mergedSettings,
      customizations: { ...DEFAULT_STORE.customizations, ...(raw.customizations || {}) },
      usage: { ...DEFAULT_STORE.usage, ...(raw.usage || {}) },
    };
  } catch (err) {
    // Never silently discard a store we could not parse: the next writeStore()
    // would overwrite it with defaults and wipe all conversations, usage and
    // settings. Move it aside so it can be recovered by hand.
    if (err instanceof SyntaxError) {
      try {
        const quarantined = `${STORE_PATH}.corrupt-${Date.now()}`;
        fs.renameSync(STORE_PATH, quarantined);
        console.error(`store.json is not valid JSON (${err.message}). Moved to ${quarantined}; starting from defaults.`);
      } catch (moveErr) {
        console.error('store.json is corrupt and could not be quarantined:', moveErr);
      }
    } else {
      console.error('readStore failed:', err);
    }
    return structuredClone(DEFAULT_STORE);
  }
}

// Synchronous on purpose: the 20+ callers read the store again right after
// writing, so the write must be finished when this function returns. Node runs
// this on one thread, so writes cannot interleave; write-to-temp + rename makes
// each write atomic, so a crash can never leave a half-written store.json.
// The file holds the OpenRouter API key in plain text, hence mode 0600
// (no effect on Windows, where it is ignored).
function writeStore(data) {
  const tmpPath = `${STORE_PATH}.tmp`;
  const persisted = encryptStoreSecrets(data);
  fs.writeFileSync(tmpPath, JSON.stringify(persisted, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, STORE_PATH);
}

// ---------- Curated OpenRouter Models (offline fallback pricing $/1M tokens) ----------
const CURATED_MODELS = [
  {
    id: 'deepseek/deepseek-chat-v3-0324',
    name: 'DeepSeek V3',
    tier: 'Budget',
    badge: 'Lowest cost',
    promptPer1M: 0.27,
    completionPer1M: 1.10,
    desc: 'Ultra-low-cost and strong for daily engineering and coding',
  },
  {
    id: 'google/gemini-2.5-flash-preview',
    name: 'Gemini 2.5 Flash',
    tier: 'Budget',
    badge: 'Fast',
    promptPer1M: 0.15,
    completionPer1M: 0.60,
    desc: 'Very fast for everyday tasks, drafts, and summaries',
  },
  {
    id: 'openai/gpt-4o-mini',
    name: 'GPT-4o mini',
    tier: 'Budget',
    badge: 'Low cost',
    promptPer1M: 0.15,
    completionPer1M: 0.60,
    desc: 'Affordable OpenAI model for lightweight tasks',
  },
  {
    id: 'anthropic/claude-3.7-sonnet',
    name: 'Claude 3.7 Sonnet',
    tier: 'Recommended',
    badge: 'Best for code',
    promptPer1M: 3.0,
    completionPer1M: 15.0,
    desc: 'Top-tier model for coding, agentic tasks, and writing',
  },
  {
    id: 'openai/gpt-4o',
    name: 'GPT-4o',
    tier: 'Recommended',
    badge: 'All-rounder',
    promptPer1M: 2.5,
    completionPer1M: 10.0,
    desc: 'Reliable all-rounder from OpenAI',
  },
  {
    id: 'google/gemini-2.5-pro-preview',
    name: 'Gemini 2.5 Pro',
    tier: 'Recommended',
    badge: 'Powerful',
    promptPer1M: 1.25,
    completionPer1M: 10.0,
    desc: 'Strong reasoning with a large context window',
  },
  {
    id: 'deepseek/deepseek-r1',
    name: 'DeepSeek R1',
    tier: 'Deep Reasoning',
    badge: 'Reasoning',
    promptPer1M: 0.55,
    completionPer1M: 2.19,
    desc: 'Deep step-by-step reasoning at a fraction of flagship cost',
  },
  {
    id: 'anthropic/claude-opus-4',
    name: 'Claude Opus 4',
    tier: 'Deep Reasoning',
    badge: 'Heavy',
    promptPer1M: 15.0,
    completionPer1M: 75.0,
    desc: 'Maximum capability for the hardest architecture and debugging problems',
  },
];

// ---------- Store Endpoints ----------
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
  const incoming = req.body || {};
  // Preserve existing key if not provided
  if (incoming.openRouterApiKey === undefined || incoming.openRouterApiKey === '__KEEP__') {
    delete incoming.openRouterApiKey;
  }
  store.settings = { ...store.settings, ...incoming };
  writeStore(store);

  // If OpenHands is reachable, sync OpenRouter LLM settings automatically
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

app.post('/api/customizations', (req, res) => {
  const store = readStore();
  store.customizations = { ...store.customizations, ...(req.body || {}) };
  writeStore(store);
  res.json({ ok: true });
});

app.post('/api/projects', (req, res) => {
  const store = readStore();
  const { name, path: projPath } = req.body || {};
  if (!name || !projPath) return res.status(400).json({ error: 'Name and path required' });
  const project = {
    id: `proj_${Date.now()}`,
    name,
    path: projPath,
    createdAt: Date.now(),
  };
  store.projects.unshift(project);
  writeStore(store);
  res.json(project);
});

app.delete('/api/conversations/:id', (req, res) => {
  const store = readStore();
  store.conversations = store.conversations.filter((c) => c.id !== req.params.id);
  writeStore(store);
  res.json({ ok: true });
});

function normalizeOpenRouterModel(m) {
  const promptPerToken = parseFloat(m.pricing?.prompt || '0') || 0;
  const completionPerToken = parseFloat(m.pricing?.completion || '0') || 0;
  const promptPer1M = Number((promptPerToken * 1_000_000).toFixed(4));
  const completionPer1M = Number((completionPerToken * 1_000_000).toFixed(4));
  const provider = (m.id || '').split('/')[0] || 'other';
  const curatedMatch = CURATED_MODELS.find((c) => c.id === m.id);

  let tier = curatedMatch?.tier;
  let badge = curatedMatch?.badge || provider;
  if (!tier) {
    if (promptPer1M === 0 && completionPer1M === 0) {
      tier = 'Gratis';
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

app.post('/api/models/import', async (req, res) => {
  const store = readStore();
  const apiKey = (req.body?.openRouterApiKey || '').trim() || store.settings.openRouterApiKey;
  if (!apiKey) {
    return res.status(400).json({ ok: false, error: 'Legg inn OpenRouter API-nøkkel først.' });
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
        error: data.error?.message || `Kunne ikke hente modeller fra OpenRouter (HTTP ${r.status})`,
      });
    }

    const imported = data.data
      .filter((m) => m && m.id)
      .map(normalizeOpenRouterModel)
      .sort((a, b) => {
        // Put curated favorites first, then sort by price/name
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

app.post('/api/models/test', async (req, res) => {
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

app.post('/api/models/deploy', async (req, res) => {
  const store = readStore();
  const modelId = req.body?.modelId;
  if (!modelId) return res.status(400).json({ ok: false, error: 'modelId er påkrevd' });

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

// ---------- Smart Model Advisor (Recommends from saved OpenRouter models) ----------
app.post('/api/models/recommend', async (req, res) => {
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
    const f1 = freeModels.find((m) => m.id.includes('deepseek') || m.id.includes('gemini')) || freeModels[0] || pick(['deepseek-chat']);
    const f2 = freeModels.find((m) => m.id !== f1.id && (m.id.includes('llama') || m.id.includes('qwen'))) || freeModels[1] || pick(['gpt-4o-mini']);
    const cheap = pick(['deepseek/deepseek-chat-v3', 'google/gemini-2.5-flash', 'openai/gpt-4o-mini']);
    summary = 'For maximum savings, use free OpenRouter endpoints or ultra-low-cost fast models.';
    recs = [
      { role: 'Free #1', ...f1, reason: '$0 on OpenRouter — great for testing, drafts, and simple questions.' },
      { role: 'Free #2', ...f2, reason: 'Solid free backup when the primary free model is rate-limited.' },
      { role: 'Lowest cost with high reliability', ...cheap, reason: 'Very low cost per million tokens without free-tier rate limits.' },
    ];
  } else if (q.includes('kode') || q.includes('code') || q.includes('app') || q.includes('debug') || q.includes('react') || q.includes('python') || q.includes('utvikling')) {
    const budget = pick(['deepseek/deepseek-chat-v3', 'qwen/qwen-2.5-coder', 'google/gemini-2.5-flash']);
    const balanced = pick(['anthropic/claude-sonnet-4', 'anthropic/claude-3.7-sonnet', 'openai/gpt-4o']);
    const heavy = pick(['deepseek/deepseek-r1', 'anthropic/claude-opus-4', 'openai/o3']);
    summary = 'For coding and app development, use DeepSeek V3 for everyday implementation and switch to Claude Sonnet for complex architecture.';
    recs = [
      { role: 'Best budget', ...budget, reason: 'Strong coding and tool-calling at a fraction of flagship pricing.' },
      { role: 'Best balance (Recommended)', ...balanced, reason: 'Leading quality for clean code, refactoring, and fewer mistakes.' },
      { role: 'Deep debugging', ...heavy, reason: 'Steps through hard bugs and architecture trade-offs methodically.' },
    ];
  } else if (q.includes('dokument') || q.includes('pdf') || q.includes('oppsummer') || q.includes('lang') || q.includes('analyse') || q.includes('document') || q.includes('summary')) {
    const budget = pick(['google/gemini-2.5-flash', 'google/gemini-2.0-flash', 'deepseek/deepseek-chat-v3']);
    const balanced = pick(['google/gemini-2.5-pro', 'anthropic/claude-3.7-sonnet', 'openai/gpt-4o']);
    const heavy = pick(['deepseek/deepseek-r1', 'anthropic/claude-opus-4']);
    summary = 'For large documents and summarization, Gemini models excel thanks to huge context windows and low cost.';
    recs = [
      { role: 'Best budget', ...budget, reason: 'Massive context window (up to 1M tokens) at very low cost.' },
      { role: 'Best balance', ...balanced, reason: 'Sharp document analysis, tables, and accurate summaries.' },
      { role: 'Deep analysis', ...heavy, reason: 'Best when cross-checking complex data requires deep reasoning.' },
    ];
  } else if (q.includes('skriv') || q.includes('markedsfør') || q.includes('salg') || q.includes('epost') || q.includes('e-post') || q.includes('tekst') || q.includes('write') || q.includes('copy') || q.includes('email')) {
    const budget = pick(['google/gemini-2.5-flash', 'openai/gpt-4o-mini', 'deepseek/deepseek-chat-v3']);
    const balanced = pick(['anthropic/claude-sonnet-4', 'anthropic/claude-3.7-sonnet', 'openai/gpt-4o']);
    const heavy = pick(['anthropic/claude-opus-4', 'openai/gpt-4o']);
    summary = 'For natural prose, emails, and marketing copy, Claude delivers the most human tone while Flash/mini handle quick drafts cheaply.';
    recs = [
      { role: 'Fast & cheap', ...budget, reason: 'Great for daily emails, translations, and quick drafts.' },
      { role: 'Best writing (Recommended)', ...balanced, reason: 'Natural, persuasive tone without sounding robotic.' },
      { role: 'Premium copywriting', ...heavy, reason: 'Use for high-stakes landing pages, strategy, or pitches.' },
    ];
  } else {
    // General daily tasks / custom project
    const budget = pick(['deepseek/deepseek-chat-v3', 'google/gemini-2.5-flash', 'openai/gpt-4o-mini']);
    const balanced = pick(['anthropic/claude-3.7-sonnet', 'openai/gpt-4o', 'google/gemini-2.5-pro']);
    const heavy = pick(['deepseek/deepseek-r1', 'anthropic/claude-opus-4']);
    summary = 'For mixed daily work, this combination keeps routine costs minimal while keeping flagship quality one click away.';
    recs = [
      { role: 'Everyday model (Budget)', ...budget, reason: 'Very low cost per message — ideal as your default model.' },
      { role: 'All-rounder (Recommended)', ...balanced, reason: 'High accuracy across writing, planning, and coding.' },
      { role: 'Deep reasoning', ...heavy, reason: 'Use when a task requires step-by-step reasoning or tough decisions.' },
    ];
  }

  // Optional tailored 2-sentence project advice using cheap DeepSeek V3 if custom task was written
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
    } catch {
      customAdvice = '';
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

// ---------- OpenHands Health & Bridge ----------
app.get('/api/openhands/health', async (req, res) => {
  const store = readStore();
  const baseUrl = (store.settings.openHandsUrl || 'http://localhost:3000').replace(/\/$/, '');
  try {
    const r = await fetch(`${baseUrl}/api/options/config`, { signal: AbortSignal.timeout(2500) });
    if (r.ok) {
      const data = await r.json().catch(() => ({}));
      return res.json({ online: true, url: baseUrl, config: data });
    }
    // Fallback check on root
    const root = await fetch(baseUrl, { signal: AbortSignal.timeout(2500) });
    return res.json({ online: root.ok, url: baseUrl });
  } catch (err) {
    return res.json({ online: false, url: baseUrl, error: err.message });
  }
});

// Start a new OpenHands conversation
app.post('/api/openhands/conversations', async (req, res) => {
  const store = readStore();
  const baseUrl = (store.settings.openHandsUrl || 'http://localhost:3000').replace(/\/$/, '');
  const { initialMessage, model, projectId } = req.body || {};

  try {
    // Ensure OpenHands has current model & API key
    if (store.settings.openRouterApiKey) {
      await fetch(`${baseUrl}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          llm_model: `openrouter/${model || store.settings.defaultModel}`,
          llm_api_key: store.settings.openRouterApiKey,
          confirmation_mode: store.settings.approvalMode === 'ask',
        }),
        signal: AbortSignal.timeout(4000),
      }).catch(() => {});
    }

    const r = await fetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        initial_user_msg: initialMessage || '',
      }),
      signal: AbortSignal.timeout(15000),
    });

    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      return res.status(r.status).json({ error: data.detail || data.message || 'OpenHands failed to start conversation' });
    }

    // Persist a local conversation that remembers the OpenHands session id.
    // Without this, every message (including follow-ups) started a brand new
    // OpenHands session and nothing survived a page reload.
    const ohId = data.conversation_id || data.id;
    let localConversationId = null;
    if (ohId) {
      const fresh = readStore();
      const project = fresh.projects.find((p) => p.id === projectId) || fresh.projects[0];
      const now = Date.now();
      const conv = {
        id: `conv_${now}`,
        projectId: project?.id || 'default-workspace',
        title: (initialMessage || 'New conversation').slice(0, 48),
        model: model || fresh.settings.defaultModel,
        engine: 'openhands',
        openHandsId: String(ohId),
        messages: [{ id: `msg_${now}`, role: 'user', content: initialMessage || '', timestamp: now }],
        costUsd: 0,
        updatedAt: now,
      };
      fresh.conversations.unshift(conv);
      writeStore(fresh);
      localConversationId = conv.id;
    }
    res.json({ ...data, localConversationId });
  } catch (err) {
    res.status(503).json({ error: `Kunne ikke koble til OpenHands (${baseUrl}): ${err.message}` });
  }
});

// Fetch OpenHands events for a conversation
app.get('/api/openhands/conversations/:ohId/events', async (req, res) => {
  const store = readStore();
  const baseUrl = (store.settings.openHandsUrl || 'http://localhost:3000').replace(/\/$/, '');
  const { ohId } = req.params;

  try {
    // Try both v1 and standard OpenHands event endpoints
    let r = await fetch(`${baseUrl}/api/conversations/${ohId}/events`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) {
      r = await fetch(`${baseUrl}/api/v1/conversation/${ohId}/events/search`, { signal: AbortSignal.timeout(5000) });
    }
    const data = await r.json().catch(() => ({ events: [] }));
    res.json(data);
  } catch (err) {
    res.status(503).json({ error: err.message, events: [] });
  }
});

// Send follow-up message or confirmation to OpenHands
app.post('/api/openhands/conversations/:ohId/message', async (req, res) => {
  const store = readStore();
  const baseUrl = (store.settings.openHandsUrl || 'http://localhost:3000').replace(/\/$/, '');
  const { ohId } = req.params;
  const { message } = req.body || {};

  try {
    const r = await fetch(`${baseUrl}/api/conversations/${ohId}/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok && typeof message === 'string') {
      const fresh = readStore();
      const conv = fresh.conversations.find((c) => c.openHandsId === ohId);
      if (conv) {
        const now = Date.now();
        conv.messages.push({ id: `msg_${now}`, role: 'user', content: message, timestamp: now });
        conv.updatedAt = now;
        writeStore(fresh);
      }
    }
    res.status(r.status).json(data);
  } catch (err) {
    res.status(503).json({ error: err.message });
  }
});

// Store the agent's final reply for an OpenHands turn on the local conversation.
app.post('/api/openhands/conversations/:ohId/commit', (req, res) => {
  const { ohId } = req.params;
  const { content, tools, model } = req.body || {};
  const store = readStore();
  const conv = store.conversations.find((c) => c.openHandsId === ohId);
  if (!conv) {
    return res.status(404).json({ error: 'Fant ingen lokal samtale for denne OpenHands-økten.' });
  }
  const now = Date.now();
  conv.messages.push({
    id: `msg_${now}_a`,
    role: 'assistant',
    content: typeof content === 'string' ? content.slice(0, 200000) : '',
    tools: Array.isArray(tools) ? tools.slice(0, 200) : [],
    model: typeof model === 'string' ? model : `openhands/${conv.model}`,
    timestamp: now,
  });
  conv.updatedAt = now;
  writeStore(store);

  // Keep the Antigravity-readable Markdown snapshot in sync, as /api/chat does.
  try {
    const md = [
      `# ${conv.title}`,
      `- **ID:** ${conv.id}`,
      `- **Model:** ${conv.model}`,
      `- **Updated:** ${new Date(conv.updatedAt).toISOString()}`,
      '',
      ...conv.messages.map((m) => `### ${m.role === 'user' ? 'User' : 'Assistant'}\n\n${m.content}\n`),
    ].join('\n');
    fs.writeFileSync(path.join(SHARED_KB_DIR, `${conv.id}.md`), md, 'utf8');
  } catch {}

  res.json({ ok: true });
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
      description: 'Read text contents of a file inside the workspace',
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
      description: 'Run a PowerShell command in the active workspace directory',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Command to execute' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_push',
      description: 'Initialize git if needed, commit, and create/push a project subfolder to GitHub using the authenticated gh CLI.',
      parameters: {
        type: 'object',
        properties: {
          folder: { type: 'string', description: 'Subfolder name inside workspace (e.g. muse-clone-app)' },
          repoName: { type: 'string', description: 'GitHub repository name to create or push to' },
          visibility: { type: 'string', enum: ['private', 'public'], description: 'Repo visibility for new repos (default private)' },
        },
        required: ['folder', 'repoName'],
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
      name: 'firebase_deploy_isolated',
      description: 'Safely deploy a project subfolder to its OWN dedicated Firebase Hosting site (creates the site if new; refuses to overwrite any existing or default site).',
      parameters: {
        type: 'object',
        properties: {
          folder: { type: 'string', description: 'Subfolder name inside workspace (e.g. muse-clone-app)' },
          firebaseProjectId: { type: 'string', description: 'Firebase project ID (e.g. my-firebase-project)' },
          hostingSiteId: { type: 'string', description: 'Unique dedicated Hosting site ID (e.g. my-app-web) — must NOT match any existing app site' },
          publicDir: { type: 'string', description: 'Public directory inside folder (default ".")' },
        },
        required: ['folder', 'firebaseProjectId', 'hostingSiteId'],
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

async function executeDeployTool(fnName, args, workspaceRoot, projectId) {
  const port = process.env.PORT || 3456;
  const base = `http://127.0.0.1:${port}`;
  if (fnName === 'github_push') {
    const r = await fetch(`${base}/api/deploy/github`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId,
        folder: args.folder,
        repoName: args.repoName,
        visibility: args.visibility || 'private',
      }),
    });
    const d = await r.json();
    return d.ok ? `Pushed to GitHub: ${d.repoUrl} (${d.visibility})` : `GitHub push failed: ${d.error}`;
  }
  if (fnName === 'firebase_list_sites') {
    const r = await fetch(`${base}/api/deploy/firebase/sites?projectId=${encodeURIComponent(args.firebaseProjectId || '')}`);
    const d = await r.json();
    if (!d.ok) return `Could not list Firebase sites: ${d.error}`;
    return `Existing sites in ${d.projectId}:\n${(d.sites || []).map((s) => `- ${s.siteId} (${s.type})`).join('\n') || '(none)'}`;
  }
  if (fnName === 'firebase_deploy_isolated') {
    const r = await fetch(`${base}/api/deploy/firebase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId,
        folder: args.folder,
        firebaseProjectId: args.firebaseProjectId,
        hostingSiteId: args.hostingSiteId,
        publicDir: args.publicDir || '.',
        allowOverwriteExisting: false,
      }),
    });
    const d = await r.json();
    return d.ok
      ? `Deployed safely to isolated site: ${d.hostingUrl} (project: ${d.firebaseProjectId}, site: ${d.hostingSiteId})`
      : `Firebase deploy blocked/failed: ${d.error}`;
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
  if (name === 'edit_file') {
    const targetPath = safeResolve(workspaceRoot, args.relativePath);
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
    const startDir = safeResolve(workspaceRoot, args.subpath || '');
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
                const rel = path.relative(workspaceRoot, full).replace(/\\/g, '/');
                hits.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 140)}`);
                if (hits.length >= 60) return;
              }
            }
          } catch {}
        }
      }
    };
    walk(startDir, 0);
    return hits.length ? hits.join('\n') : `No matches for "${args.query}".`;
  }
  if (name === 'list_files') {
    const dir = safeResolve(workspaceRoot, args.subpath || '');
    if (!fs.existsSync(dir)) return `Directory not found: ${args.subpath || '.'}`;
    const entries = fs.readdirSync(dir, { withFileTypes: true }).slice(0, 100);
    return entries.map((e) => `${e.isDirectory() ? '[DIR] ' : '[FILE] '}${e.name}`).join('\n') || '(Tom mappe)';
  }
  if (name === 'read_file') {
    const target = safeResolve(workspaceRoot, args.relativePath);
    if (!fs.existsSync(target)) return `Filen finnes ikke: ${args.relativePath}`;
    return fs.readFileSync(target, 'utf8').slice(0, 20000);
  }
  if (name === 'write_file') {
    const target = safeResolve(workspaceRoot, args.relativePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, args.content, 'utf8');
    return `Skrev ${args.content.length} tegn til ${args.relativePath}`;
  }
  if (name === 'run_command') {
    return new Promise((resolve) => {
      exec(
        args.command,
        {
          cwd: workspaceRoot,
          shell: process.platform === 'win32' ? 'powershell.exe' : '/bin/bash',
          timeout: 20000,
          maxBuffer: 1024 * 1024,
        },
        (err, stdout, stderr) => {
          const out = `${stdout || ''}${stderr ? `\nSTDERR:\n${stderr}` : ''}`.trim();
          resolve(err ? `Error (exit ${err.code}):\n${out || err.message}` : out || '(Completed with no output)');
        }
      );
    });
  }
  return `Unknown tool: ${name}`;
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
--- App Architect Playbook (How to choose between AI Model, REA, and Treg Tools) ---
Before building or editing an app, briefly advise the user on the smartest, lowest-cost approach:
1. **Build Directly with AI Model** (cheapest & fastest): Best for greenfield apps, custom UIs, React/Vite/Node/Firebase code, dashboards, refactors, debugging, and GitHub/Firebase deploys.
2. **Reverse-Engineer with REA** (evidence first): Recommend REA ONLY when the goal references an existing live website (https://...), Electron/JS app (.asar), Android APK (.apk), or native binary (.exe/.dll) — to recover real structure, routes, and client-side behavior with concrete evidence before rebuilding cleanly.
3. **Use Treg Tools** (live records & real media): Recommend Treg (treg__catalog_search -> treg__catalog_get -> treg__call) when the app needs structured live external data (leads, people, emails, local businesses, SEO/backlinks, rankings, social posts, reviews, ads, hard-to-scrape sites) or real AI media generation (image/video/voice/music). Always check the price first.
4. **Combine them when appropriate** (e.g. REA to study a reference UX -> Treg to power live data/media -> AI model to build, preview, push to GitHub, and deploy isolated to Firebase).
Always note if a recommended tool (REA or Treg) is currently disconnected so the user can enable it in one click.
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

  // Stage 3: Quick everyday questions / small edits -> GPT-4o mini
  return {
    model: pickAvailableModel(
      store,
      ['openai/gpt-4o-mini', 'google/gemini-2.5-flash-lite', 'deepseek/deepseek-chat-v3-0324'],
      'deepseek/deepseek-chat-v3-0324'
    ),
    stage: 'quick',
    reason: 'Auto-picked lowest-cost model for quick question / tweak',
  };
}

function suggestNextSteps(message = '', finalReply = '', toolSteps = [], savedProject = null) {
  const toolNames = toolSteps.map((t) => t.name || '');
  const usedRea = toolNames.some((n) => n.startsWith('rea__'));
  const usedTreg = toolNames.some((n) => n.startsWith('treg__'));
  const wroteFiles = toolNames.includes('write_file');
  const pushedGithub = toolNames.includes('github_push');
  const deployedFirebase = toolNames.includes('firebase_deploy_isolated');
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

  if (deployedFirebase) {
    return {
      stage: 'Live',
      question: 'Your app is live on an isolated Firebase Hosting site! What would you like to do next?',
      folder,
      actions: [
        { type: 'preview_live', label: 'Preview Live Site' },
        { type: 'prompt', label: 'Keep Improving', prompt: `Let's improve ${folder || 'the app'} — add polish, mobile layout checks, and connect real AI chat.` },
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

  const useAutoModel = autoModel !== undefined ? Boolean(autoModel) : store.settings.autoModel !== false;
  const routing = useAutoModel ? selectModelForTask(message, store) : null;
  const activeModel = routing ? routing.model : model || store.settings.defaultModel;
  const project = store.projects.find((p) => p.id === projectId) || store.projects[0];
  const workspaceRoot = project?.path || store.settings.workspacePath || DEFAULT_WORKSPACE;

  // R20: Auto-checkpoint the workspace before each agent turn so any bad edit can be undone
  await createCheckpoint(workspaceRoot, message || 'agent turn');

  let conv = store.conversations.find((c) => c.id === conversationId);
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
  writeStore(store);

  // Set up SSE
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const sendEvent = (type, payload) => {
    res.write(`data: ${JSON.stringify({ type, ...payload })}\n\n`);
  };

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
    return { category: 'web', targetUrl: urlMatch[0], reason: 'detected URL' };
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

  const llmMessages = [
    {
      role: 'system',
      content: `${store.customizations.globalRules || ''}${APP_ARCHITECT_PLAYBOOK}${reaSkillSuffix}${tregSkillSuffix}\n\nDu er en proaktiv, veiledende arkitekt- og kodeagent med tilgang til brukerens lokale arbeidsområde: ${workspaceRoot}. Current recommended strategy for this message: **${strategy.label}** (${strategy.reason}).${strategy.missing?.length ? ` Missing connections: ${strategy.missing.join('; ')}.` : ''} Bruk verktøyene direkte når brukeren ber deg lese, opprette, kjøre kode, pushe til GitHub (github_push) eller deploye isolert til Firebase (firebase_list_sites / firebase_deploy_isolated). Avslutt ALLTID svaret med én kort, naturlig anbefaling om neste steg og spør om brukeren vil at du skal gjøre det.`,
    },
    ...conv.messages.map((m) => ({ role: m.role, content: m.content })),
  ];

  let totalPrompt = 0;
  let totalCompletion = 0;
  const toolSteps = [];
  let finalReply = '';

  try {
    // Up to 12 agentic tool loops so multi-step REA workflows can complete
    const MAX_AGENT_STEPS = 12;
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
        throw new Error(data.error?.message || `OpenRouter svarte med ${response.status}`);
      }

      if (data.usage) {
        totalPrompt += data.usage.prompt_tokens || 0;
        totalCompletion += data.usage.completion_tokens || 0;
      }

      const choice = data.choices?.[0]?.message;
      if (!choice) throw new Error('Tomt svar fra modellen');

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
          } else if (['github_push', 'firebase_list_sites', 'firebase_deploy_isolated'].includes(fnName)) {
            if (fnName !== 'firebase_list_sites' && store.settings.approvalMode === 'ask') {
              const approved = await requestApproval(sendEvent, fnName, parsedArgs, (id) => myApprovals.add(id));
              result = approved
                ? await executeDeployTool(fnName, parsedArgs, workspaceRoot, project?.id)
                : 'Deployment action was not approved by the user.';
            } else {
              result = await executeDeployTool(fnName, parsedArgs, workspaceRoot, project?.id);
            }
          } else if (fnName === 'run_command' && store.settings.approvalMode === 'ask') {
            const approved = await requestApproval(sendEvent, fnName, parsedArgs, (id) => myApprovals.add(id));
            result = approved
              ? await executeLocalTool(fnName, parsedArgs, workspaceRoot)
              : 'Kommandoen ble ikke godkjent av brukeren (avvist eller tidsavbrudd). Ikke prøv å kjøre den på nytt uten å spørre.';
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
            } catch {}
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
      } catch {}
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
    sendEvent('error', { message: err.message });
  } finally {
    res.end();
  }
});

// ---------- Test OpenRouter API Key ----------
app.post('/api/test-key', async (req, res) => {
  const store = readStore();
  const candidateKey = (req.body?.openRouterApiKey || '').trim() || store.settings.openRouterApiKey;
  if (!candidateKey) {
    return res.status(400).json({ ok: false, error: 'Ingen OpenRouter API-nøkkel er lagt inn.' });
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

// ---------- Antigravity Shared Bridge (Projects, Conversations & Global Rules) ----------
const os = require('os');
const AGY_ROOT = path.join(os.homedir(), '.gemini', 'antigravity');
const AGY_SCRATCH = path.join(AGY_ROOT, 'scratch');
const AGY_BRAIN = path.join(AGY_ROOT, 'brain');
const AGY_GLOBAL_RULES = path.join(os.homedir(), '.gemini', 'GEMINI.md');
const SHARED_KB_DIR = path.join(__dirname, '..', 'shared-knowledge');
if (!fs.existsSync(SHARED_KB_DIR)) fs.mkdirSync(SHARED_KB_DIR, { recursive: true });

function readAntigravityGlobalRules() {
  try {
    if (fs.existsSync(AGY_GLOBAL_RULES)) {
      return fs.readFileSync(AGY_GLOBAL_RULES, 'utf8');
    }
  } catch {}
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
      } catch {}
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
    } catch {}
  }
  return messages.slice(-60);
}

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
        } catch {}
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
        } catch {}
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

app.post('/api/antigravity/projects/attach', (req, res) => {
  const store = readStore();
  const { name, path: projPath } = req.body || {};
  if (!name || !projPath) return res.status(400).json({ error: 'name og path er påkrevd' });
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
  if (!rules) return res.status(404).json({ ok: false, error: 'Fant ingen GEMINI.md i ~/.gemini' });
  const store = readStore();
  store.customizations.globalRules = rules;
  writeStore(store);
  res.json({ ok: true, length: rules.length, globalRules: rules });
});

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
  const { id, name, command, args, env, connectNow } = req.body || {};
  if (!id || !command) return res.status(400).json({ ok: false, error: 'id and command are required.' });
  const list = Array.isArray(store.settings.customMcpServers) ? store.settings.customMcpServers : [];
  const cfg = {
    id: String(id).replace(/[^a-z0-9_-]+/gi, '-').toLowerCase(),
    name: name || id,
    command,
    args: Array.isArray(args) ? args : [],
    env: env && typeof env === 'object' ? env : {},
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
      return res.status(502).json({ ok: false, error: err.message, server: cfg });
    }
  }
  res.json({ ok: true, server: cfg, status });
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
app.post('/api/advisor/strategy', (req, res) => {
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

app.post('/api/treg/settings', (req, res) => {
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

app.post('/api/treg/test', async (req, res) => {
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

app.post('/api/rea/settings', async (req, res) => {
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

app.post('/api/rea/browser/launch', async (req, res) => {
  try {
    const url = String(req.body?.url || 'https://example.com').trim() || 'https://example.com';
    const browser = await reaManager.launchDebugBrowser(url);
    res.json({ ok: true, browser });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/rea/connect', async (req, res) => {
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
      error: err.message || 'Kunne ikke starte REA MCP-serveren.',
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
      } catch {}
      out.push({ path: rel, name: e.name, type: 'file', size, depth });
    }
  }
  return out;
}

app.get('/api/workspace/files', (req, res) => {
  const store = readStore();
  const project = store.projects.find((p) => p.id === req.query.projectId) || store.projects[0];
  const root = project?.path || store.settings.workspacePath || DEFAULT_WORKSPACE;
  if (!fs.existsSync(root)) return res.json({ root, files: [] });
  const files = collectFilesRecursive(root, root, 0, []);
  res.json({ root, projectName: project?.name || 'workspace', files });
});

app.get('/api/workspace/file', (req, res) => {
  const store = readStore();
  const project = store.projects.find((p) => p.id === req.query.projectId) || store.projects[0];
  const root = project?.path || store.settings.workspacePath || DEFAULT_WORKSPACE;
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

app.post('/api/workspace/open', (req, res) => {
  const store = readStore();
  const project = store.projects.find((p) => p.id === req.body?.projectId) || store.projects[0];
  const root = project?.path || store.settings.workspacePath || DEFAULT_WORKSPACE;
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

  const vercelConnected = vcWho.ok && vcWho.stdout && !/error|not logged|not recognized/i.test(vcWho.output);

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
    return res.status(500).json({ ok: false, error: result.output || 'Vercel deploy failed. Run `vercel login` first.' });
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

  // Ensure safe .gitignore
  const giPath = path.join(targetDir, '.gitignore');
  if (!fs.existsSync(giPath)) {
    fs.writeFileSync(giPath, 'node_modules/\n.env\n.env.local\ndist/\n*.log\n', 'utf8');
  }

  // Init git if needed
  if (!fs.existsSync(path.join(targetDir, '.git'))) {
    await runCli('git init -b main', targetDir, 15_000);
  }
  await runCli('git add .', targetDir, 20_000);
  await runCli(`git commit -m "Deploy ${repoName} from Open Gravity"`, targetDir, 20_000);

  // Check if remote origin already exists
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
  } catch {}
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
  // SAFETY: Never deploy silently to the project's default site where another live app may reside.
  if (!hostingSiteId) {
    return res.status(400).json({
      ok: false,
      error: 'Enter a dedicated Hosting Site ID (e.g. openmuse-app) so no existing site in this project is overwritten.',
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

  // Create dedicated site if it doesn't exist yet (safe no-op check via sites:list)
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
      existingSiteIds = rawSites.map((s) => ((s.name || '').split('/').pop() || s.site || s.id || '').toLowerCase());
    }
  } catch {}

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

  // Scope firebase.json strictly to this single Hosting site
  const fbConfig = {
    hosting: {
      site: hostingSiteId,
      public: publicDir,
      ignore: ['firebase.json', '**/.*', '**/node_modules/**'],
      rewrites: [{ source: '**', destination: '/index.html' }],
    },
  };
  fs.writeFileSync(path.join(targetDir, 'firebase.json'), JSON.stringify(fbConfig, null, 2), 'utf8');
  fs.writeFileSync(
    path.join(targetDir, '.firebaserc'),
    JSON.stringify({ projects: { default: firebaseProjectId } }, null, 2),
    'utf8'
  );

  // Deploy ONLY to hosting:<hostingSiteId>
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

// ---------- Saved REA Projects (auto-shown on home screen) ----------
app.get('/api/workspace/saved-apps', (req, res) => {
  const store = readStore();
  const project = store.projects.find((p) => p.id === req.query.projectId) || store.projects[0];
  const root = project?.path || store.settings.workspacePath || DEFAULT_WORKSPACE;
  if (!fs.existsSync(root)) return res.json({ apps: [] });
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
      } catch {}
      apps.push({
        folder: e.name,
        hasIndexHtml,
        hasAnalysis,
        hasReadme,
        fileCount,
        previewUrl: hasIndexHtml
          ? `http://127.0.0.1:3456/preview/${encodeURIComponent(e.name)}/index.html`
          : null,
      });
    }
  }
  res.json({ apps });
});

// ---------- Workspace Git Checkpoints (Undo / Restore) ----------
app.get('/api/workspace/checkpoints', async (req, res) => {
  const store = readStore();
  const project = store.projects.find((p) => p.id === req.query.projectId) || store.projects[0];
  const root = project?.path || store.settings.workspacePath || DEFAULT_WORKSPACE;
  const result = await listCheckpoints(root, req.query.limit || 20);
  res.json(result);
});

app.post('/api/workspace/checkpoints/restore', validateBody(checkpointRestoreSchema), async (req, res) => {
  const store = readStore();
  const { projectId, sha } = req.body || {};
  const project = store.projects.find((p) => p.id === projectId) || store.projects[0];
  const root = project?.path || store.settings.workspacePath || DEFAULT_WORKSPACE;
  const result = await restoreCheckpoint(root, sha);
  res.status(result.ok ? 200 : 400).json(result);
});

// ---------- Live Preview for Saved Workspace Apps ----------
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

app.get('/preview/:folder', (req, res) => {
  res.redirect(`/preview/${encodeURIComponent(req.params.folder)}/index.html`);
});

app.get('/preview/:folder/*', (req, res) => {
  const store = readStore();
  const project = store.projects.find((p) => p.id === req.query.projectId) || store.projects[0];
  const root = project?.path || store.settings.workspacePath || DEFAULT_WORKSPACE;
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

// ---------- Production Static Frontend ----------
const CLIENT_DIST = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(path.join(CLIENT_DIST, 'index.html'))) {
  app.use(express.static(CLIENT_DIST));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(CLIENT_DIST, 'index.html'));
  });
}

// R23: Global Express error middleware — never leak raw stack traces to clients
app.use((err, req, res, _next) => {
  console.error(`[${new Date().toISOString()}] Unhandled error on ${req.method} ${req.path}:`, err.message);
  if (res.headersSent) return;
  res.status(err.status || 500).json({ error: 'Internal server error' });
});

function startServer(port = PORT) {
  refreshFxRates().catch(() => {});
  return new Promise((resolve) => {
    const srv = app.listen(port, '127.0.0.1', () => {
      console.log(`Open Gravity server running on http://localhost:${port}`);
      // Auto-reconnect REA in the background if user previously enabled it
      try {
        const s = readStore();
        if (s.settings.reaEnabled) {
          reaManager
            .connect(s.settings.reaPath)
            .then((st) => console.log(`REA auto-connected (${st.activeToolCount} active tools)`))
            .catch((err) => console.warn(`REA auto-connect skipped: ${err.message}`));
        }
      } catch {}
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
