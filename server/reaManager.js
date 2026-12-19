const fs = require('fs');
const path = require('path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

const DEFAULT_REA_DIR = path.resolve(__dirname, '..', '..', 'rea');
const REA_TOOL_PREFIX = 'rea__';
const MAX_SKILL_CHARS = 8000;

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

  getSkillPrompt(customPath) {
    const info = this.resolveLocalCheckout(customPath);
    if (info.hasSkill) {
      try {
        const raw = fs.readFileSync(info.skillPath, 'utf8');
        const stripped = raw.replace(/^---[\s\S]*?---\s*/, '').trim();
        return `\n\n--- REA (Reverse Engineer Anything) Skill ---\n${stripped.slice(0, MAX_SKILL_CHARS)}`;
      } catch {}
    }
    return `\n\n--- REA (Reverse Engineer Anything) Skill ---\nYou have access to REA tools (prefixed with "${REA_TOOL_PREFIX}") for inspecting native binaries, Electron/JavaScript apps, .NET assemblies, Android APKs, and websites. Always ground every claim in concrete evidence returned by REA tools, clearly note limitations, and explain findings concisely before proposing or building an implementation.`;
  }

  getStatus(settings = {}) {
    const targetPath = settings.reaPath || this.reaPath || DEFAULT_REA_DIR;
    const local = this.resolveLocalCheckout(targetPath);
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
      toolCount: this.tools.length,
      tools: this.tools.map((t) => ({
        name: t.name,
        prefixedName: `${REA_TOOL_PREFIX}${t.name}`,
        description: (t.description || '').slice(0, 260),
      })),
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
        { name: 'antigravity-open', version: '1.0.0' },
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
    } catch {}
    try {
      if (oldTransport) await oldTransport.close();
    } catch {}
  }

  getOpenAiToolDefinitions() {
    if (!this.connected || !this.tools.length) return [];
    // OpenAI / OpenRouter cap function names at 64 chars
    return this.tools.map((t) => {
      const fnName = `${REA_TOOL_PREFIX}${t.name}`.slice(0, 64);
      const schema = t.inputSchema && typeof t.inputSchema === 'object'
        ? t.inputSchema
        : { type: 'object', properties: {} };
      return {
        type: 'function',
        function: {
          name: fnName,
          description: (t.description || `REA tool: ${t.name}`).slice(0, 500),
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

  async callTool(prefixedName, args = {}) {
    if (!this.connected || !this.client) {
      throw new Error('REA er ikke tilkoblet. Åpne REA-panelet og klikk "Connect".');
    }
    const toolName = this.resolveToolName(prefixedName);
    const result = await this.client.callTool({
      name: toolName,
      arguments: args || {},
    });
    if (result?.content && Array.isArray(result.content)) {
      return result.content
        .map((c) => {
          if (c.type === 'text') return c.text;
          if (c.type === 'resource') return c.resource?.text || JSON.stringify(c.resource);
          return JSON.stringify(c);
        })
        .join('\n')
        .slice(0, 24000);
    }
    return JSON.stringify(result).slice(0, 24000);
  }
}

module.exports = { ReaManager, DEFAULT_REA_DIR, REA_TOOL_PREFIX };
