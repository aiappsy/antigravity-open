const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

const DEFAULT_REA_DIR = path.resolve(__dirname, '..', '..', 'rea');
const REA_TOOL_PREFIX = 'rea__';
const MAX_SKILL_CHARS = 4500;
const DEFAULT_CDP_PORT = 9222;
const DEFAULT_CDP_URL = `http://127.0.0.1:${DEFAULT_CDP_PORT}`;

const CATEGORY_MATCHERS = {
  web: /(web|browser|cdp|har|screenshot|webmcp)/i,
  js: /(javascript|electron|bundle|source_location|module_imports|export_shapes|asar)/i,
  android: /(android|apk|jadx|dex|manifest|smali|frida)/i,
  native: /(native|binary|hopper|ghidra|ida|cutter|lldb|instruction|address|procedure|bookmark|comment|disassembl|symbol|import|export|macho|elf|\bpe\b)/i,
};

function findBrowserExecutable() {
  if (process.platform === 'win32') {
    const candidates = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    ];
    return candidates.find((p) => p && fs.existsSync(p)) || null;
  }
  if (process.platform === 'darwin') {
    const candidates = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ];
    return candidates.find((p) => fs.existsSync(p)) || null;
  }
  return null;
}

class ReaManager {
  constructor() {
    this.client = null;
    this.transport = null;
    this.connected = false;
    this.connecting = false;
    this.tools = [];
    this.mode = null; // 'local' | 'npx'
    this.lastError = null;
    this.reaPath = DEFAULT_REA_DIR;
    this.connectedAt = null;
  }

  resolveLocalCheckout(customPath) {
    const dir = (customPath || this.reaPath || DEFAULT_REA_DIR).trim();
    const entryScript = path.join(dir, 'scripts', 'rea.mjs');
    const distMain = path.join(dir, 'dist', 'mcp', 'main.js');
    const skillPath = path.join(dir, '.agents', 'skills', 'reverse-engineer-anything', 'SKILL.md');
    return {
      dir,
      exists: fs.existsSync(dir),
      hasEntry: fs.existsSync(entryScript),
      hasBuild: fs.existsSync(distMain),
      hasSkill: fs.existsSync(skillPath),
      entryScript,
      distMain,
      skillPath,
    };
  }

  async checkDebugBrowser() {
    try {
      const r = await fetch(`${DEFAULT_CDP_URL}/json/list`, {
        signal: AbortSignal.timeout(1500),
      });
      if (!r.ok) return { running: false, url: DEFAULT_CDP_URL, tabs: [] };
      const list = await r.json();
      const tabs = (Array.isArray(list) ? list : [])
        .filter((t) => t.type === 'page')
        .map((t) => ({ id: t.id, title: t.title, url: t.url }));
      return { running: true, url: DEFAULT_CDP_URL, tabs };
    } catch {
      return { running: false, url: DEFAULT_CDP_URL, tabs: [] };
    }
  }

  async launchDebugBrowser(targetUrl = 'https://muse.ai/') {
    const status = await this.checkDebugBrowser();
    if (status.running) {
      // Open the requested URL in a new tab if CDP browser is already running
      try {
        await fetch(`${DEFAULT_CDP_URL}/json/new?${encodeURIComponent(targetUrl)}`, {
          method: 'PUT',
          signal: AbortSignal.timeout(2500),
        });
      } catch (err) { console.warn('[server/reaManager.js]', err?.message || err); }
      return await this.checkDebugBrowser();
    }

    const exe = findBrowserExecutable();
    if (!exe) {
      throw new Error('Could not find Chrome or Edge on this computer.');
    }

    const profileDir = path.join(os.tmpdir(), 'open-gravity-rea-cdp');
    fs.mkdirSync(profileDir, { recursive: true });

    const args = [
      `--remote-debugging-port=${DEFAULT_CDP_PORT}`,
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      targetUrl,
    ];

    const child = spawn(exe, args, { detached: true, stdio: 'ignore' });
    child.unref();

    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 400));
      const check = await this.checkDebugBrowser();
      if (check.running) return check;
    }
    return { running: false, url: DEFAULT_CDP_URL, tabs: [], launching: true };
  }

  getFilteredTools(category = 'web') {
    if (!category || category === 'all') return this.tools;
    const matcher = CATEGORY_MATCHERS[category];
    if (!matcher) return this.tools;
    return this.tools.filter((t) => matcher.test(t.name));
  }

  getCountsByCategory() {
    return {
      web: this.getFilteredTools('web').length,
      js: this.getFilteredTools('js').length,
      android: this.getFilteredTools('android').length,
      native: this.getFilteredTools('native').length,
      all: this.tools.length,
    };
  }

  getSkillPrompt(customPath, category = 'web', cdpRunning = false) {
    const cdpHint = cdpRunning
      ? `\nA live Chrome/Edge debugging browser is ALREADY running at ${DEFAULT_CDP_URL}. For live website or Electron inspection, call ${REA_TOOL_PREFIX}list_browser_targets with endpoint "${DEFAULT_CDP_URL}" first, then ${REA_TOOL_PREFIX}inspect_web_page (or ${REA_TOOL_PREFIX}analyze_web_bundle / ${REA_TOOL_PREFIX}observe_web_session) on the target page.`
      : `\nIf live browser inspection fails because no CDP browser is running on ${DEFAULT_CDP_URL}, clearly tell the user to click "Launch Debug Browser" in the REA panel first.`;

    const info = this.resolveLocalCheckout(customPath);
    if (info.hasSkill) {
      try {
        const raw = fs.readFileSync(info.skillPath, 'utf8');
        const stripped = raw.replace(/^---[\s\S]*?---\s*/, '').trim();
        return `\n\n--- REA (Reverse Engineer Anything | Active filter: ${category}) ---${cdpHint}\n${stripped.slice(0, MAX_SKILL_CHARS)}`;
      } catch (err) { console.warn('[server/reaManager.js]', err?.message || err); }
    }
    return `\n\n--- REA (Reverse Engineer Anything | Active filter: ${category}) ---${cdpHint}\nYou have access to REA tools (prefixed with "${REA_TOOL_PREFIX}"). Ground every claim in concrete evidence returned by REA tools.`;
  }

  getStatus(settings = {}) {
    const targetPath = settings.reaPath || this.reaPath || DEFAULT_REA_DIR;
    const category = settings.reaCategory || 'web';
    const local = this.resolveLocalCheckout(targetPath);
    const activeTools = this.getFilteredTools(category);
    return {
      connected: this.connected,
      connecting: this.connecting,
      mode: this.mode,
      connectedAt: this.connectedAt,
      reaPath: targetPath,
      localExists: local.exists,
      localBuilt: local.hasBuild,
      hasSkill: local.hasSkill,
      skillEnabled: settings.reaSkillEnabled !== false,
      enabled: Boolean(settings.reaEnabled),
      category,
      countsByCategory: this.getCountsByCategory(),
      activeToolCount: activeTools.length,
      toolCount: this.tools.length,
      tools: activeTools.map((t) => ({
        name: t.name,
        prefixedName: `${REA_TOOL_PREFIX}${t.name}`,
        description: (t.description || '').slice(0, 260),
      })),
      cdpUrl: DEFAULT_CDP_URL,
      lastError: this.lastError,
    };
  }

  async connect(customPath) {
    if (this.connected) return this.getStatus({ reaPath: this.reaPath });
    if (this.connecting) return { ...this.getStatus({ reaPath: customPath }), connecting: true };

    this.connecting = true;
    this.lastError = null;
    if (customPath) this.reaPath = customPath.trim();

    const local = this.resolveLocalCheckout(this.reaPath);
    try {
      let command;
      let args;
      let cwd;

      if (local.hasEntry && local.hasBuild) {
        command = process.execPath;
        args = [local.entryScript, 'mcp'];
        cwd = local.dir;
        this.mode = 'local';
      } else if (process.platform === 'win32') {
        command = process.env.ComSpec || 'cmd.exe';
        args = ['/d', '/s', '/c', 'npx', '-y', 'rea-agents@latest', 'mcp'];
        cwd = local.exists ? local.dir : process.cwd();
        this.mode = 'npx';
      } else {
        command = 'npx';
        args = ['-y', 'rea-agents@latest', 'mcp'];
        cwd = local.exists ? local.dir : process.cwd();
        this.mode = 'npx';
      }

      const stderrChunks = [];
      const transport = new StdioClientTransport({
        command,
        args,
        cwd,
        env: { ...process.env },
        stderr: 'pipe',
      });
      if (transport.stderr) {
        transport.stderr.on('data', (chunk) => {
          stderrChunks.push(chunk.toString('utf8'));
          if (stderrChunks.length > 40) stderrChunks.shift();
        });
      }

      const client = new Client(
        { name: 'open-gravity', version: '0.2.0' },
        { capabilities: {} }
      );

      try {
        await client.connect(transport, { timeout: 60_000 });
      } catch (connectErr) {
        const stderrText = stderrChunks.join('').trim().slice(-600);
        throw new Error(stderrText ? `${connectErr.message} — ${stderrText}` : connectErr.message);
      }
      const listed = await client.listTools();
      this.transport = transport;
      this.client = client;
      this.tools = Array.isArray(listed?.tools) ? listed.tools : [];
      this.connected = true;
      this.connectedAt = Date.now();
      return this.getStatus({ reaPath: this.reaPath, reaEnabled: true });
    } catch (err) {
      this.lastError = err?.message || String(err);
      await this.disconnect();
      throw err;
    } finally {
      this.connecting = false;
    }
  }

  async disconnect() {
    this.connected = false;
    this.connectedAt = null;
    this.tools = [];
    const oldClient = this.client;
    const oldTransport = this.transport;
    this.client = null;
    this.transport = null;
    this.mode = null;
    try {
      if (oldClient) await oldClient.close();
    } catch (err) { console.warn('[server/reaManager.js]', err?.message || err); }
    try {
      if (oldTransport) await oldTransport.close();
    } catch (err) { console.warn('[server/reaManager.js]', err?.message || err); }
  }

  getOpenAiToolDefinitions(category = 'web') {
    if (!this.connected || !this.tools.length) return [];
    const subset = this.getFilteredTools(category);
    // OpenAI / OpenRouter cap function names at 64 chars and prefer smaller tool lists
    return subset.map((t) => {
      const fnName = `${REA_TOOL_PREFIX}${t.name}`.slice(0, 64);
      const schema = t.inputSchema && typeof t.inputSchema === 'object'
        ? t.inputSchema
        : { type: 'object', properties: {} };
      return {
        type: 'function',
        function: {
          name: fnName,
          description: (t.description || `REA tool: ${t.name}`).slice(0, 320),
          parameters: schema,
        },
      };
    });
  }

  isReaTool(fnName) {
    return typeof fnName === 'string' && fnName.startsWith(REA_TOOL_PREFIX);
  }

  resolveToolName(prefixedName) {
    const raw = prefixedName.slice(REA_TOOL_PREFIX.length);
    const exact = this.tools.find((t) => t.name === raw);
    if (exact) return exact.name;
    // Handle any name truncated to 64 chars
    const match = this.tools.find((t) => `${REA_TOOL_PREFIX}${t.name}`.slice(0, 64) === prefixedName);
    return match ? match.name : raw;
  }

  async callTool(prefixedName, args = {}, workspaceRoot = null) {
    if (!this.connected || !this.client) {
      throw new Error('REA er ikke tilkoblet. Åpne REA-panelet og klikk "Connect".');
    }
    const toolName = this.resolveToolName(prefixedName);
    // Longer timeout (180s) so heavy tools like analyze_web_bundle finish cleanly instead of timing out at 60s
    const result = await this.client.callTool(
      {
        name: toolName,
        arguments: args || {},
      },
      undefined,
      { timeout: 180_000 }
    );

    const evidenceDir = workspaceRoot ? path.join(workspaceRoot, 'rea-evidence') : null;
    if (evidenceDir) {
      try {
        fs.mkdirSync(evidenceDir, { recursive: true });
      } catch (err) { console.warn('[server/reaManager.js]', err?.message || err); }
    }
    const stamp = Date.now();
    const savedPaths = [];
    const parts = [];

    const extractEmbeddedPng = (rawText) => {
      if (typeof rawText !== 'string' || !evidenceDir) return rawText;
      // Replace huge inline base64 PNG strings with a real saved .png file on disk
      return rawText.replace(
        /"(data_base64|base64|image_base64|png_base64|data)"\s*:\s*"([A-Za-z0-9+/=]{2000,})"/g,
        (match, key, b64) => {
          try {
            const fname = `${toolName}-${stamp}.png`;
            const fpath = path.join(evidenceDir, fname);
            fs.writeFileSync(fpath, Buffer.from(b64, 'base64'));
            savedPaths.push(`rea-evidence/${fname}`);
            return `"${key}":"[saved screenshot to rea-evidence/${fname}]"`;
          } catch {
            return `"${key}":"[base64 image omitted: ${b64.length} chars]"`;
          }
        }
      );
    };

    if (result?.content && Array.isArray(result.content)) {
      for (const c of result.content) {
        if (c.type === 'image' && c.data && evidenceDir) {
          try {
            const ext = (c.mimeType || 'image/png').split('/')[1] || 'png';
            const fname = `${toolName}-${stamp}.${ext}`;
            fs.writeFileSync(path.join(evidenceDir, fname), Buffer.from(c.data, 'base64'));
            savedPaths.push(`rea-evidence/${fname}`);
            parts.push(`[Saved screenshot: rea-evidence/${fname} (${c.mimeType || 'image/png'})]`);
          } catch (e) {
            parts.push(`[Image omitted: ${e.message}]`);
          }
        } else if (c.type === 'text') {
          parts.push(extractEmbeddedPng(c.text));
        } else if (c.type === 'resource') {
          parts.push(extractEmbeddedPng(c.resource?.text || JSON.stringify(c.resource)));
        } else {
          parts.push(extractEmbeddedPng(JSON.stringify(c)));
        }
      }
    } else {
      parts.push(extractEmbeddedPng(JSON.stringify(result)));
    }

    const combined = parts.join('\n');

    // Persist 100% UNTRUNCATED output locally so nothing REA discovers is ever lost
    let fullEvidenceRel = null;
    if (evidenceDir && combined.length > 0) {
      try {
        const fname = `${toolName}-${stamp}.json`;
        fs.writeFileSync(path.join(evidenceDir, fname), combined, 'utf8');
        fullEvidenceRel = `rea-evidence/${fname}`;
        savedPaths.push(fullEvidenceRel);
      } catch (err) { console.warn('[server/reaManager.js]', err?.message || err); }
    }

    const header = savedPaths.length
      ? `[Full REA output saved locally (untruncated): ${savedPaths.join(', ')} | ${combined.length} chars]\n`
      : '';

    return combined.length > 10000
      ? `${header}${combined.slice(0, 10000)}\n...[preview truncated; full ${combined.length} chars saved at ${fullEvidenceRel || 'disk'}]`
      : `${header}${combined}`;
  }
}

module.exports = { ReaManager, DEFAULT_REA_DIR, REA_TOOL_PREFIX };
