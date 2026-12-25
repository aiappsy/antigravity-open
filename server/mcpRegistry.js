const path = require('path');
const { exec } = require('child_process');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

// Scope the filesystem preset to workspace/ only — never the app root, which holds data/store.json (API keys).
const WORKSPACE_DIR = path.join(__dirname, '..', 'workspace');

function npxCommand(pkgArgs) {
  if (process.platform === 'win32') {
    return { command: 'cmd.exe', args: ['/d', '/s', '/c', 'npx', '-y', ...pkgArgs] };
  }
  return { command: 'npx', args: ['-y', ...pkgArgs] };
}

function getGhCliToken() {
  return new Promise((resolve) => {
    exec(
      'gh auth token',
      { shell: process.platform === 'win32' ? 'powershell.exe' : '/bin/bash', timeout: 8_000 },
      (err, stdout) => {
        if (err || !stdout) return resolve('');
        resolve(stdout.trim());
      }
    );
  });
}

// Antigravity-style curated MCP Plugin Catalog
const CURATED_PRESETS = [
  {
    id: 'github',
    name: 'GitHub',
    category: 'Developer',
    description: 'Official GitHub MCP server for repos, files, branches, commits, issues, PRs, and code search. Auto-uses your local `gh` login if token is left blank.',
    autoAuthFromGh: true,
    envFields: [
      { key: 'GITHUB_PERSONAL_ACCESS_TOKEN', label: 'GitHub PAT (optional — auto-uses `gh auth token`)', secret: true },
    ],
    ...npxCommand(['@modelcontextprotocol/server-github']),
  },
  {
    id: 'firebase',
    name: 'Firebase',
    category: 'Cloud & Deploy',
    description: 'Official Firebase MCP server for projects, Firestore, Auth, Hosting, Security Rules, and Realtime Database using your local Firebase login.',
    envFields: [],
    ...npxCommand(['firebase-tools@latest', 'experimental:mcp']),
  },
  {
    id: 'playwright',
    name: 'Playwright Browser',
    category: 'Browser & Web',
    description: 'Interactive headless/visible browser automation for navigating, clicking, filling forms, and inspecting live web pages.',
    envFields: [],
    ...npxCommand(['@playwright/mcp@latest']),
  },
  {
    id: 'context7',
    name: 'Context7 Docs',
    category: 'Developer',
    description: 'Live, up-to-date library and framework documentation lookup (React, Next.js, Firebase, Tailwind, etc.).',
    envFields: [],
    ...npxCommand(['@upstash/context7-mcp@latest']),
  },
  {
    id: 'supabase',
    name: 'Supabase',
    category: 'Cloud & Deploy',
    description: 'Official Supabase MCP server for Postgres queries, migrations, auth, storage, and Edge Functions.',
    envFields: [
      { key: 'SUPABASE_ACCESS_TOKEN', label: 'Supabase Access Token', secret: true },
    ],
    ...npxCommand(['@supabase/mcp-server-supabase@latest']),
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare',
    category: 'Cloud & Deploy',
    description: 'Manage Cloudflare Workers, KV, R2, D1 databases, and DNS directly from chat.',
    envFields: [
      { key: 'CLOUDFLARE_API_TOKEN', label: 'Cloudflare API Token', secret: true },
    ],
    ...npxCommand(['@cloudflare/mcp-server-cloudflare']),
  },
  {
    id: 'notion',
    name: 'Notion',
    category: 'Productivity',
    description: 'Search, read, create, and update Notion pages, wikis, and databases.',
    envFields: [
      { key: 'OPENAPI_MCP_HEADERS', label: 'Notion Authorization JSON (e.g. {"Authorization":"Bearer ntn_...","Notion-Version":"2022-06-28"})', secret: true },
    ],
    ...npxCommand(['@notionhq/notion-mcp-server']),
  },
  {
    id: 'linear',
    name: 'Linear',
    category: 'Productivity',
    description: 'Manage Linear issues, cycles, projects, and team workflows.',
    envFields: [],
    ...npxCommand(['mcp-remote', 'https://mcp.linear.app/sse']),
  },
  {
    id: 'memory',
    name: 'Persistent Memory',
    category: 'AI & Reasoning',
    description: 'Knowledge-graph memory server so agents remember facts and decisions across conversations.',
    envFields: [],
    ...npxCommand(['@modelcontextprotocol/server-memory']),
  },
  {
    id: 'sequential-thinking',
    name: 'Sequential Thinking',
    category: 'AI & Reasoning',
    description: 'Structured step-by-step reasoning tool for planning complex architecture and debugging.',
    envFields: [],
    ...npxCommand(['@modelcontextprotocol/server-sequential-thinking']),
  },
  {
    id: 'filesystem-extra',
    name: 'Filesystem (Workspace)',
    category: 'Developer',
    description: 'Official MCP server for structured directory access scoped safely to workspace/.',
    envFields: [],
    ...npxCommand(['@modelcontextprotocol/server-filesystem', WORKSPACE_DIR]),
  },
];

class McpRegistry {
  constructor() {
    this.connections = new Map(); // id -> { client, transport, tools, config }
  }

  getPresets() {
    return CURATED_PRESETS;
  }

  getPresetById(id) {
    return CURATED_PRESETS.find((p) => p.id === id) || null;
  }

  listStatuses(savedServers = []) {
    return savedServers.map((cfg) => {
      const conn = this.connections.get(cfg.id);
      return {
        ...cfg,
        envKeys: Object.keys(cfg.env || {}),
        env: undefined, // Never leak raw secret env values back to client UI
        connected: Boolean(conn),
        toolCount: conn ? conn.tools.length : 0,
        tools: conn ? conn.tools.map((t) => ({ name: t.name, description: (t.description || '').slice(0, 160) })) : [],
      };
    });
  }

  async connectServer(cfg) {
    if (!cfg?.id || !cfg?.command) {
      throw new Error('MCP server id and command are required.');
    }
    await this.disconnectServer(cfg.id);

    const runtimeEnv = { ...process.env, ...(cfg.env || {}) };
    const preset = this.getPresetById(cfg.id);
    if (
      (cfg.autoAuthFromGh || preset?.autoAuthFromGh) &&
      !runtimeEnv.GITHUB_PERSONAL_ACCESS_TOKEN
    ) {
      const ghToken = await getGhCliToken();
      if (ghToken) {
        runtimeEnv.GITHUB_PERSONAL_ACCESS_TOKEN = ghToken;
      }
    }

    const transport = new StdioClientTransport({
      command: cfg.command,
      args: Array.isArray(cfg.args) ? cfg.args : [],
      env: runtimeEnv,
      stderr: 'pipe',
    });
    const client = new Client(
      { name: 'open-gravity', version: '0.2.0' },
      { capabilities: {} }
    );
    await client.connect(transport, { timeout: 60_000 });
    const listed = await client.listTools();
    const tools = Array.isArray(listed?.tools) ? listed.tools : [];
    this.connections.set(cfg.id, { client, transport, tools, config: cfg });
    return {
      id: cfg.id,
      connected: true,
      toolCount: tools.length,
      tools: tools.map((t) => ({ name: t.name, description: (t.description || '').slice(0, 160) })),
    };
  }

  async connectSavedServers(savedServers = []) {
    const enabled = (Array.isArray(savedServers) ? savedServers : []).filter((s) => s.enabled !== false);
    const results = [];
    for (const cfg of enabled) {
      try {
        const st = await this.connectServer(cfg);
        results.push({ id: cfg.id, ok: true, toolCount: st.toolCount });
      } catch (err) {
        console.warn(`[mcpRegistry] Auto-connect skipped for ${cfg.id}:`, err?.message || err);
        results.push({ id: cfg.id, ok: false, error: err?.message || String(err) });
      }
    }
    return results;
  }

  async disconnectServer(id) {
    const conn = this.connections.get(id);
    if (!conn) return;
    this.connections.delete(id);
    try {
      await conn.client.close();
    } catch (err) { console.warn('[server/mcpRegistry.js]', err?.message || err); }
    try {
      await conn.transport.close();
    } catch (err) { console.warn('[server/mcpRegistry.js]', err?.message || err); }
  }

  async disconnectAll() {
    for (const id of [...this.connections.keys()]) {
      await this.disconnectServer(id);
    }
  }

  getOpenAiToolDefinitions() {
    const defs = [];
    for (const [serverId, conn] of this.connections.entries()) {
      const safePrefix = `mcp_${serverId.replace(/[^a-z0-9_]/gi, '_')}__`;
      for (const t of conn.tools) {
        defs.push({
          type: 'function',
          function: {
            name: `${safePrefix}${t.name}`.slice(0, 64),
            description: `[MCP:${serverId}] ${(t.description || t.name).slice(0, 260)}`,
            parameters:
              t.inputSchema && typeof t.inputSchema === 'object'
                ? t.inputSchema
                : { type: 'object', properties: {} },
          },
        });
      }
    }
    return defs;
  }

  findTool(fnName) {
    for (const [serverId, conn] of this.connections.entries()) {
      const safePrefix = `mcp_${serverId.replace(/[^a-z0-9_]/gi, '_')}__`;
      if (!fnName.startsWith(safePrefix)) continue;
      const tool = conn.tools.find((t) => `${safePrefix}${t.name}`.slice(0, 64) === fnName);
      if (tool) return { serverId, conn, tool };
    }
    return null;
  }

  async callTool(fnName, args = {}) {
    const match = this.findTool(fnName);
    if (!match) throw new Error(`Custom MCP tool not found: ${fnName}`);
    const result = await match.conn.client.callTool(
      { name: match.tool.name, arguments: args || {} },
      undefined,
      { timeout: 60_000 }
    );
    if (Array.isArray(result?.content)) {
      return result.content
        .map((c) => (c.type === 'text' ? c.text : JSON.stringify(c)))
        .join('\n')
        .slice(0, 12000);
    }
    return JSON.stringify(result).slice(0, 12000);
  }
}

module.exports = { McpRegistry, CURATED_PRESETS };
