const fs = require('fs');
const path = require('path');
const { encryptStoreSecrets, decryptStoreSecrets } = require('./secrets');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const DEFAULT_WORKSPACE = path.join(__dirname, '..', '..', 'workspace');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(DEFAULT_WORKSPACE)) fs.mkdirSync(DEFAULT_WORKSPACE, { recursive: true });

const DEFAULT_STORE = {
  settings: {
    openRouterApiKey: '',
    openHandsUrl: 'http://localhost:3000',
    engine: 'openrouter',
    defaultModel: 'deepseek/deepseek-chat-v3-0324',
    approvalMode: 'ask',
    currency: 'USD',
    maxTurnCostUsd: 0.25,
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

const CURATED_MODELS = [
  {
    id: 'deepseek/deepseek-chat-v3-0324',
    name: 'DeepSeek V3',
    tier: 'Budget',
    badge: 'Lowest cost',
    promptPer1M: 0.27,
    completionPer1M: 1.1,
    desc: 'Ultra-low-cost and strong for daily engineering and coding',
  },
  {
    id: 'google/gemini-2.5-flash-preview',
    name: 'Gemini 2.5 Flash',
    tier: 'Budget',
    badge: 'Fast',
    promptPer1M: 0.15,
    completionPer1M: 0.6,
    desc: 'Very fast for everyday tasks, drafts, and summaries',
  },
  {
    id: 'openai/gpt-4o-mini',
    name: 'GPT-4o mini',
    tier: 'Budget',
    badge: 'Low cost',
    promptPer1M: 0.15,
    completionPer1M: 0.6,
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

function writeStore(data) {
  const tmpPath = `${STORE_PATH}.tmp`;
  let existingRawSettings = null;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const existing = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
      existingRawSettings = existing?.settings || null;
    }
  } catch {
    existingRawSettings = null;
  }
  const persisted = encryptStoreSecrets(data, existingRawSettings);
  fs.writeFileSync(tmpPath, JSON.stringify(persisted, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, STORE_PATH);
}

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
    if (err instanceof SyntaxError) {
      try {
        const quarantined = `${STORE_PATH}.corrupt-${Date.now()}`;
        fs.renameSync(STORE_PATH, quarantined);
        console.error(
          `store.json is not valid JSON (${err.message}). Moved to ${quarantined}; starting from defaults.`
        );
      } catch (moveErr) {
        console.error('store.json is corrupt and could not be quarantined:', moveErr);
      }
    } else {
      console.error('readStore failed:', err);
    }
    return structuredClone(DEFAULT_STORE);
  }
}

module.exports = {
  DATA_DIR,
  STORE_PATH,
  DEFAULT_WORKSPACE,
  DEFAULT_STORE,
  CURATED_MODELS,
  readStore,
  writeStore,
};
