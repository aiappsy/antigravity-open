const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { safeResolve, selectStrategyForTask, selectModelForTask, buildCompactDiff } = require('../server/index.js');
const { ReaManager } = require('../server/reaManager.js');
const { TregManager } = require('../server/tregManager.js');
const { McpRegistry } = require('../server/mcpRegistry.js');

test('safeResolve allows paths inside workspace and blocks traversal & sibling prefixes', () => {
  const root = path.join(require('node:os').tmpdir(), 'ag-work');
  assert.equal(
    safeResolve(root, 'muse-clone/index.html'),
    path.join(root, 'muse-clone', 'index.html')
  );
  assert.throws(() => safeResolve(root, '../secret.txt'));
  assert.throws(() => safeResolve(root, path.join('..', 'ag-work-evil', 'pwn.txt')));
});

test('selectStrategyForTask routes ai, rea, treg, and hybrid accurately', () => {
  assert.equal(selectStrategyForTask('Build a habit tracker React app', false, false).primary, 'ai');
  assert.equal(selectStrategyForTask('Inspect https://example.com and clone it', false, false).primary, 'rea');
  assert.equal(selectStrategyForTask('Find local restaurants and SEO backlinks', false, false).primary, 'treg');
  assert.equal(
    selectStrategyForTask('Clone https://example.com and enrich with lead emails', false, false).primary,
    'hybrid'
  );

  const missingCheck = selectStrategyForTask('Inspect https://example.com', false, false);
  assert.ok(missingCheck.missing.length >= 1, 'flags disconnected REA');
});

test('selectModelForTask chooses lowest-cost model per stage', () => {
  const mockStore = {
    importedModels: [
      { id: 'google/gemini-2.5-flash-lite' },
      { id: 'deepseek/deepseek-chat-v3-0324' },
      { id: 'deepseek/deepseek-r1-0528' },
      { id: 'openai/gpt-4o-mini' },
    ],
  };

  assert.equal(selectModelForTask('scan and summarize large rea export', mockStore).model, 'google/gemini-2.5-flash-lite');
  assert.equal(selectModelForTask('debug why this crash happens', mockStore).model, 'deepseek/deepseek-r1-0528');
  assert.equal(selectModelForTask('build a new React app and deploy', mockStore).model, 'deepseek/deepseek-chat-v3-0324');
  assert.equal(selectModelForTask('is everything updated now?', mockStore).model, 'deepseek/deepseek-chat-v3-0324');
});

test('ReaManager filters tools cleanly by name only', () => {
  const mgr = new ReaManager();
  mgr.tools = [
    { name: 'list_browser_targets', description: 'native helper' },
    { name: 'inspect_web_page', description: 'inspects page' },
    { name: 'analyze_javascript_application', description: 'js graph' },
    { name: 'inspect_android_manifest', description: 'apk' },
    { name: 'disassemble_function', description: 'binary' },
  ];
  assert.equal(mgr.getFilteredTools('web').length, 2);
  assert.equal(mgr.getFilteredTools('js').length, 1);
  assert.equal(mgr.getFilteredTools('android').length, 1);
  assert.equal(mgr.getFilteredTools('native').length, 1);
  assert.equal(mgr.getFilteredTools('all').length, 5);
});

test('TregManager uses X-Treg-Token header on REST proxy (never Authorization: Bearer)', () => {
  const mgr = new TregManager();
  const headers = mgr.getHeaders('secret-token-123');
  assert.equal(headers['X-Treg-Token'], 'secret-token-123');
  assert.equal(headers['Authorization'], undefined);
  assert.equal(mgr.getToolDefinitions().length, 5);
});

test('server CLI commands contain no shell-specific stderr redirection (cross-platform)', () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'index.js'), 'utf8');
  assert.equal(/2>\$null/.test(src), false, 'PowerShell-only 2>$null found');
  assert.equal(/2>\/dev\/null/.test(src), false, 'bash-only 2>/dev/null found');
});

test('buildCompactDiff produces clean +/- diff lines', () => {
  const diff = buildCompactDiff('app.js', 'const a = 1;', 'const a = 2;');
  assert.ok(diff.includes('- const a = 1;'));
  assert.ok(diff.includes('+ const a = 2;'));
});

test('McpRegistry exposes presets and isolates tool prefixes safely', () => {
  const reg = new McpRegistry();
  assert.ok(reg.getPresets().length >= 3);
  reg.connections.set('demo', {
    client: {},
    transport: {},
    tools: [{ name: 'ping', description: 'ping tool', inputSchema: { type: 'object', properties: {} } }],
    config: { id: 'demo' },
  });
  const defs = reg.getOpenAiToolDefinitions();
  assert.equal(defs.length, 1);
  assert.equal(defs[0].function.name, 'mcp_demo__ping');
  assert.ok(reg.findTool('mcp_demo__ping'));
  assert.equal(reg.findTool('mcp_other__ping'), null);
});

test('secrets helper encrypts and decrypts API keys when safeStorage backend is active', () => {
  const secrets = require('../server/lib/secrets.js');
  secrets.configureSecretBackend(null);
  assert.equal(secrets.getSecretStorageMode(), 'plaintext');
  assert.equal(secrets.encryptSecret('sk-test-123'), 'sk-test-123');

  secrets.configureSecretBackend({
    isAvailable: () => true,
    encrypt: (str) => Buffer.from(`enc:${str}`, 'utf8'),
    decrypt: (buf) => buf.toString('utf8').replace(/^enc:/, ''),
  });
  assert.equal(secrets.getSecretStorageMode(), 'safeStorage');
  const wrapped = secrets.encryptStoreSecrets({
    settings: { openRouterApiKey: 'sk-test-123', tregToken: 'treg-tok-456', currency: 'USD' },
  });
  assert.equal(wrapped.settings.openRouterApiKey.__enc, 'safeStorage');
  assert.equal(wrapped.settings.tregToken.__enc, 'safeStorage');
  assert.equal(wrapped.settings.currency, 'USD');

  const restored = secrets.decryptStoreSecrets(wrapped);
  assert.equal(restored.settings.openRouterApiKey, 'sk-test-123');
  assert.equal(restored.settings.tregToken, 'treg-tok-456');
  secrets.configureSecretBackend(null);
});

test('PreviewPane iframe sandbox never combines allow-scripts with allow-same-origin', () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(
    path.join(__dirname, '..', 'client', 'src', 'components', 'PreviewPane.jsx'),
    'utf8'
  );
  const match = src.match(/sandbox="([^"]+)"/);
  assert.ok(match, 'sandbox attribute should exist on PreviewPane iframe');
  const tokens = match[1].split(/\s+/);
  assert.ok(tokens.includes('allow-scripts'));
  assert.equal(
    tokens.includes('allow-same-origin'),
    false,
    'allow-same-origin must not be combined with allow-scripts'
  );
});

test('Electron main enables hardened webviewTag and new-window IPC handler', () => {
  const fs = require('node:fs');
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'preload.js'), 'utf8');
  assert.match(mainSrc, /webviewTag:\s*true/);
  assert.match(mainSrc, /will-attach-webview/);
  assert.match(mainSrc, /open-gravity:open-new-window/);
  assert.match(mainSrc, /isAllowedHttpUrl/);
  assert.match(preloadSrc, /openNewWindow/);
});

test('MCP plugin catalog includes GitHub, Firebase, Playwright, Context7, and Supabase presets', () => {
  const { McpRegistry } = require('../server/mcpRegistry.js');
  const reg = new McpRegistry();
  const ids = reg.getPresets().map((p) => p.id);
  for (const requiredId of ['github', 'firebase', 'playwright', 'context7', 'supabase', 'notion', 'cloudflare']) {
    assert.ok(ids.includes(requiredId), `missing preset: ${requiredId}`);
  }
  const gh = reg.getPresetById('github');
  assert.equal(gh.autoAuthFromGh, true);
});

test('checkpoints helper creates, lists, and restores workspace snapshots via git', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const { createCheckpoint, listCheckpoints, restoreCheckpoint } = require('../server/lib/checkpoints.js');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-cp-'));
  try {
    const file = path.join(tmpDir, 'index.html');
    fs.writeFileSync(file, '<h1>v1</h1>', 'utf8');
    const cp1 = await createCheckpoint(tmpDir, 'initial version');
    assert.equal(cp1.ok, true);
    assert.equal(cp1.created, true);

    fs.writeFileSync(file, '<h1>v2 broken</h1>', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'junk.txt'), 'unwanted', 'utf8');

    const listed = await listCheckpoints(tmpDir, 10);
    assert.equal(listed.ok, true);
    assert.equal(listed.checkpoints.length, 1);

    const restored = await restoreCheckpoint(tmpDir, cp1.sha);
    assert.equal(restored.ok, true);
    assert.equal(fs.readFileSync(file, 'utf8'), '<h1>v1</h1>');
    assert.equal(fs.existsSync(path.join(tmpDir, 'junk.txt')), false);

    const bad = await restoreCheckpoint(tmpDir, 'not-a-sha;rm -rf /');
    assert.equal(bad.ok, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fxRates fetches live EUR/NOK rates, caches them, and falls back safely offline', async () => {
  const fx = require('../server/lib/fxRates.js');
  fx.resetFxCache();
  assert.equal(fx.getCachedFxRates().source, 'fallback');

  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return {
      ok: true,
      json: async () => ({ rates: { EUR: 0.9123, NOK: 11.15 } }),
    };
  };

  const live = await fx.getFxRates(mockFetch);
  assert.equal(live.source, 'live');
  assert.equal(live.rates.EUR, 0.9123);
  assert.equal(live.rates.NOK, 11.15);
  assert.equal(calls, 1);

  // Second call within 24h TTL uses cache without calling fetch again
  const cached = await fx.getFxRates(mockFetch);
  assert.equal(cached.rates.NOK, 11.15);
  assert.equal(calls, 1);

  fx.resetFxCache();
});

test('localFileReader reads local text files and handles missing paths safely', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const { readLocalFileWithPdfSupport } = require('../server/lib/localFileReader.js');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-read-'));
  try {
    const file = path.join(tmpDir, 'notes.txt');
    fs.writeFileSync(file, 'Hello from local machine', 'utf8');
    const out = await readLocalFileWithPdfSupport(file);
    assert.match(out, /Hello from local machine/);
    const missing = await readLocalFileWithPdfSupport(path.join(tmpDir, 'nope.pdf'));
    assert.match(missing, /File not found/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('localFileReader extracts XLSX, PPTX, and ZIP archive contents via JSZip', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const JSZip = require('jszip');
  const { readLocalFileWithPdfSupport } = require('../server/lib/localFileReader.js');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-multi-'));
  try {
    // Minimal XLSX
    const xlsx = new JSZip();
    xlsx.file(
      'xl/sharedStrings.xml',
      '<sst><si><t>Hello</t></si><si><t>World</t></si></sst>'
    );
    xlsx.file(
      'xl/worksheets/sheet1.xml',
      '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row></sheetData></worksheet>'
    );
    const xlsxPath = path.join(tmpDir, 'test.xlsx');
    fs.writeFileSync(xlsxPath, await xlsx.generateAsync({ type: 'nodebuffer' }));
    const xlsxOut = await readLocalFileWithPdfSupport(xlsxPath);
    assert.match(xlsxOut, /Hello\tWorld/);

    // Minimal PPTX
    const pptx = new JSZip();
    pptx.file('ppt/slides/slide1.xml', '<p:sld><a:t>Slide One Title</a:t></p:sld>');
    const pptxPath = path.join(tmpDir, 'deck.pptx');
    fs.writeFileSync(pptxPath, await pptx.generateAsync({ type: 'nodebuffer' }));
    const pptxOut = await readLocalFileWithPdfSupport(pptxPath);
    assert.match(pptxOut, /Slide One Title/);

    // ZIP listing
    const zip = new JSZip();
    zip.file('alpha.txt', 'a');
    zip.file('dir/beta.md', 'b');
    const zipPath = path.join(tmpDir, 'bundle.zip');
    fs.writeFileSync(zipPath, await zip.generateAsync({ type: 'nodebuffer' }));
    const zipOut = await readLocalFileWithPdfSupport(zipPath);
    assert.match(zipOut, /alpha\.txt/);
    assert.match(zipOut, /dir\/beta\.md/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
