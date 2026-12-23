const fs = require('fs');
const path = require('path');

const DEFAULT_TREG_URL = 'https://treg.to';
const TREG_TOOL_PREFIX = 'treg__';
const MAX_SKILL_CHARS = 4000;

class TregManager {
  constructor() {
    this.cachedSkill = null;
    this.cachedSkillAt = 0;
  }

  getBaseUrl(settings = {}) {
    return (settings.tregBaseUrl || process.env.TREG_BASE_URL || DEFAULT_TREG_URL)
      .trim()
      .replace(/\/+$/, '');
  }

  getToken(settings = {}) {
    return (settings.tregToken || process.env.TREG_TOKEN || '').trim();
  }

  getHeaders(token, extra = {}) {
    const h = {
      'Content-Type': 'application/json',
      ...extra,
    };
    // IMPORTANT: Treg forwards Authorization: Bearer upstream, so always use X-Treg-Token
    if (token) h['X-Treg-Token'] = token;
    return h;
  }

  getStatus(settings = {}) {
    const token = this.getToken(settings);
    const baseUrl = this.getBaseUrl(settings);
    const enabled = settings.tregEnabled !== false && Boolean(token);
    return {
      configured: Boolean(token),
      enabled,
      baseUrl,
      tokenMasked: token ? `${token.slice(0, 6)}...${token.slice(-4)}` : '',
      skillEnabled: settings.tregSkillEnabled !== false,
      toolCount: 5,
      tools: this.getToolDefinitions().map((t) => ({
        name: t.function.name.slice(TREG_TOOL_PREFIX.length),
        prefixedName: t.function.name,
        description: t.function.description,
      })),
    };
  }

  getToolDefinitions() {
    return [
      {
        type: 'function',
        function: {
          name: `${TREG_TOOL_PREFIX}catalog_search`,
          description:
            'Search the Treg tool catalog for live data APIs or AI media models (leads, people, local businesses, SEO/backlinks, social posts, web scraping, image/video/voice generation). Returns matching tool IDs and prices.',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string', description: 'What job or data you need, e.g. "backlinks for a domain" or "plumbers in Oslo"' },
              limit: { type: 'number', description: 'Max results to return (default 8)' },
            },
            required: ['query'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: `${TREG_TOOL_PREFIX}catalog_get`,
          description: 'Get full schema, pricing, and example parameters for a specific Treg catalog tool ID.',
          parameters: {
            type: 'object',
            properties: {
              tool_id: { type: 'string', description: 'Exact tool ID from catalog_search, e.g. moz.web.url.metrics' },
            },
            required: ['tool_id'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: `${TREG_TOOL_PREFIX}call`,
          description:
            'Invoke a Treg catalog tool or team tool by tool_id. Treg injects upstream credentials server-side and returns structured JSON records.',
          parameters: {
            type: 'object',
            properties: {
              tool_id: { type: 'string', description: 'Exact tool ID to call, e.g. moz.web.url.metrics' },
              method: { type: 'string', enum: ['GET', 'POST'], description: 'HTTP method (default POST)' },
              body: { type: 'object', description: 'JSON request body for POST calls' },
              query: { type: 'object', description: 'Optional query parameters for GET calls' },
            },
            required: ['tool_id'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: `${TREG_TOOL_PREFIX}balance`,
          description: 'Check the active Treg team balance and account info.',
          parameters: { type: 'object', properties: {} },
        },
      },
      {
        type: 'function',
        function: {
          name: `${TREG_TOOL_PREFIX}my_tools`,
          description: 'List your team’s own connected APIs, OAuth accounts, and skills registered in Treg.',
          parameters: { type: 'object', properties: {} },
        },
      },
    ];
  }

  isTregTool(fnName) {
    return typeof fnName === 'string' && fnName.startsWith(TREG_TOOL_PREFIX);
  }

  async getSkillPrompt(settings = {}) {
    const baseUrl = this.getBaseUrl(settings);
    // Refresh cached skill once per hour
    if (this.cachedSkill && Date.now() - this.cachedSkillAt < 3600_000) {
      return this.cachedSkill;
    }
    try {
      const r = await fetch(`${baseUrl}/skill.md`, { signal: AbortSignal.timeout(5000) });
      if (r.ok) {
        const raw = await r.text();
        const stripped = raw.replace(/^---[\s\S]*?---\s*/, '').trim();
        this.cachedSkill = `\n\n--- Treg Tool Catalog (${baseUrl}) ---\n${stripped.slice(0, MAX_SKILL_CHARS)}`;
        this.cachedSkillAt = Date.now();
        return this.cachedSkill;
      }
    } catch (err) { console.warn('[server/tregManager.js]', err?.message || err); }
    return `\n\n--- Treg Tool Catalog (${baseUrl}) ---\nWhen a task needs live structured data (leads, people, companies, local businesses, SEO/backlinks, social posts, scraping, ads) or AI media generation, use treg__catalog_search first, inspect the price and schema with treg__catalog_get, then call it with treg__call.`;
  }

  // Try MCP HTTP endpoint (uses Authorization: Bearer) — REST /call/ uses X-Treg-Token
  async callMcp(baseUrl, token, toolName, args = {}) {
    const mcpHeaders = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (token) mcpHeaders['Authorization'] = `Bearer ${token}`;
    const r = await fetch(`${baseUrl}/mcp/`, {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name: toolName, arguments: args || {} },
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!r.ok) throw new Error(`Treg MCP HTTP ${r.status}`);
    const ct = r.headers.get('content-type') || '';
    const text = await r.text();
    let payload = null;
    if (ct.includes('text/event-stream')) {
      const dataLines = text
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .filter(Boolean);
      if (dataLines.length) payload = JSON.parse(dataLines[dataLines.length - 1]);
    } else {
      payload = JSON.parse(text);
    }
    if (payload?.error) throw new Error(payload.error.message || JSON.stringify(payload.error));
    const content = payload?.result?.content;
    if (Array.isArray(content)) {
      return content.map((c) => (c.type === 'text' ? c.text : JSON.stringify(c))).join('\n');
    }
    return JSON.stringify(payload?.result ?? payload);
  }

  async searchCatalog(settings, query, limit = 8) {
    const baseUrl = this.getBaseUrl(settings);
    const token = this.getToken(settings);
    try {
      return await this.callMcp(baseUrl, token, 'catalog_search', { query, limit });
    } catch {
      const url = new URL(`${baseUrl}/api/catalog/search`);
      url.searchParams.set('q', query);
      url.searchParams.set('limit', String(limit));
      const r = await fetch(url, {
        headers: this.getHeaders(token),
        signal: AbortSignal.timeout(15_000),
      });
      if (!r.ok) {
        const txt = await r.text().catch(() => '');
        throw new Error(`Treg catalog search failed (HTTP ${r.status}): ${txt.slice(0, 200)}`);
      }
      return await r.text();
    }
  }

  async testConnection(settings) {
    const baseUrl = this.getBaseUrl(settings);
    const token = this.getToken(settings);
    if (!token) return { ok: false, error: 'No Treg token provided.' };
    try {
      const raw = await this.callMcp(baseUrl, token, 'balance', {});
      return { ok: true, baseUrl, balanceRaw: raw };
    } catch (mcpErr) {
      // Fallback: check REST balance/account endpoints
      for (const p of ['/api/balance', '/api/me', '/v1/balance']) {
        try {
          const r = await fetch(`${baseUrl}${p}`, {
            headers: this.getHeaders(token),
            signal: AbortSignal.timeout(10_000),
          });
          if (r.ok) {
            const data = await r.json().catch(() => ({}));
            return { ok: true, baseUrl, balance: data };
          }
          if (r.status === 401 || r.status === 403) {
            return { ok: false, error: `Invalid or unauthorized Treg token (HTTP ${r.status}).` };
          }
        } catch (err) { console.warn('[server/tregManager.js]', err?.message || err); }
      }
      return { ok: false, error: mcpErr.message || 'Could not reach Treg server.' };
    }
  }

  async callTool(prefixedName, args = {}, settings = {}, workspaceRoot = null) {
    const baseUrl = this.getBaseUrl(settings);
    const token = this.getToken(settings);
    const shortName = prefixedName.slice(TREG_TOOL_PREFIX.length);
    if (!token && shortName !== 'catalog_search' && shortName !== 'catalog_get') {
      throw new Error('Treg token is not configured. Open Treg Tools in the sidebar and add your token.');
    }

    let output = '';
    if (shortName === 'catalog_search') {
      output = await this.searchCatalog(settings, args.query || '', args.limit || 8);
    } else if (shortName === 'call') {
      const toolId = String(args.tool_id || '').trim();
      if (!toolId) throw new Error('tool_id is required for treg__call');
      try {
        output = await this.callMcp(baseUrl, token, 'call', args);
      } catch {
        const method = (args.method || 'POST').toUpperCase();
        const url = new URL(`${baseUrl}/call/${encodeURIComponent(toolId)}`);
        if (args.query && typeof args.query === 'object') {
          for (const [k, v] of Object.entries(args.query)) {
            if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
          }
        }
        const r = await fetch(url, {
          method,
          headers: this.getHeaders(token),
          body: method === 'POST' ? JSON.stringify(args.body || {}) : undefined,
          signal: AbortSignal.timeout(60_000),
        });
        const txt = await r.text();
        if (!r.ok) throw new Error(`Treg call HTTP ${r.status}: ${txt.slice(0, 400)}`);
        output = txt;
      }
    } else {
      output = await this.callMcp(baseUrl, token, shortName, args);
    }

    // Persist full output locally in workspace/treg-results/ so nothing is ever lost
    if (workspaceRoot && output && output.length > 0 && shortName === 'call') {
      try {
        const dir = path.join(workspaceRoot, 'treg-results');
        fs.mkdirSync(dir, { recursive: true });
        const safeId = String(args.tool_id || 'result').replace(/[^a-z0-9._-]+/gi, '-');
        const fname = `${safeId}-${Date.now()}.json`;
        fs.writeFileSync(path.join(dir, fname), output, 'utf8');
        const preview = output.length > 10000 ? `${output.slice(0, 10000)}\n...[truncated; full output saved to treg-results/${fname}]` : output;
        return `[Full Treg output saved to treg-results/${fname}]\n${preview}`;
      } catch (err) { console.warn('[server/tregManager.js]', err?.message || err); }
    }

    return output.length > 10000 ? `${output.slice(0, 10000)}\n...[truncated]` : output;
  }
}

module.exports = { TregManager, DEFAULT_TREG_URL, TREG_TOOL_PREFIX };
