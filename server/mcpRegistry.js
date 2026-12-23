const path = require('path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

// Scope the filesystem preset to workspace/ only — never the app root, which holds data/store.json (API keys).
const WORKSPACE_DIR = path.join(__dirname, '..', 'workspace');

const CURATED_PRESETS = [
  {
    id: 'filesystem-extra',
    name: 'Filesystem (MCP)',
    description: 'Official MCP server for structured directory access across an approved folder.',
    command: process.platform === 'win32' ? 'cmd.exe' : 'npx',
    args: process.platform === 'win32'
      ? ['/d', '/s', '/c', 'npx', '-y', '@modelcontextprotocol/server-filesystem', WORKSPACE_DIR]
      : ['-y', '@modelcontextprotocol/server-filesystem', WORKSPACE_DIR],
  },
  {
    id: 'memory',
    name: 'Persistent Memory (MCP)',
    description: 'Knowledge-graph memory server so agents remember facts across conversations.',
    command: process.platform === 'win32' ? 'cmd.exe' : 'npx',
    args: process.platform === 'win32'
      ? ['/d', '/s', '/c', 'npx', '-y', '@modelcontextprotocol/server-memory']
      : ['-y', '@modelcontextprotocol/server-memory'],
  },
  {
    id: 'sequential-thinking',
    name: 'Sequential Thinking (MCP)',
    description: 'Structured step-by-step reasoning tool for planning complex multi-step tasks.',
    command: process.platform === 'win32' ? 'cmd.exe' : 'npx',
    args: process.platform === 'win32'
      ? ['/d', '/s', '/c', 'npx', '-y', '@modelcontextprotocol/server-sequential-thinking']
      : ['-y', '@modelcontextprotocol/server-sequential-thinking'],
  },
];

class McpRegistry {
  constructor() {
    this.connections = new Map(); // id -> { client, transport, tools, config }
  }

  getPresets() {
    return CURATED_PRESETS;
  }

  listStatuses(savedServers = []) {
    return savedServers.map((cfg) => {
      const conn = this.connections.get(cfg.id);
      return {
        ...cfg,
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
    const transport = new StdioClientTransport({
      command: cfg.command,
      args: Array.isArray(cfg.args) ? cfg.args : [],
      env: { ...process.env, ...(cfg.env || {}) },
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
