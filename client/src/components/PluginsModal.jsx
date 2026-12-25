import React, { useState, useEffect } from 'react';
import {
  X,
  Puzzle,
  CheckCircle2,
  Loader2,
  Plug,
  PowerOff,
  Trash2,
  Plus,
  Search,
  KeyRound,
  RefreshCw,
} from 'lucide-react';

export default function PluginsModal({ open, onClose, onStatusChange }) {
  const [servers, setServers] = useState([]);
  const [presets, setPresets] = useState([]);
  const [nativeStatus, setNativeStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [envDrafts, setEnvDrafts] = useState({});
  const [expandedConfig, setExpandedConfig] = useState({});
  const [showCustom, setShowCustom] = useState(false);
  const [customId, setCustomId] = useState('');
  const [customName, setCustomName] = useState('');
  const [customCommand, setCustomCommand] = useState('');
  const [customArgs, setCustomArgs] = useState('');

  const refresh = async () => {
    setLoading(true);
    setError('');
    try {
      const [mcpRes, deployRes] = await Promise.all([
        fetch('/api/mcp/servers').then((r) => r.json()),
        fetch('/api/deploy/status').then((r) => r.json()),
      ]);
      const nextServers = mcpRes.servers || [];
      setServers(nextServers);
      setPresets(mcpRes.presets || []);
      setNativeStatus(deployRes);
      if (onStatusChange) {
        const connectedCount = nextServers.filter((s) => s.connected).length;
        const toolCount = nextServers.reduce((acc, s) => acc + (s.toolCount || 0), 0);
        onStatusChange({
          connectedCount,
          toolCount,
          githubConnected: Boolean(deployRes?.github?.connected),
          firebaseConnected: Boolean(deployRes?.firebase?.connected),
        });
      }
    } catch (err) {
      setError(err.message || 'Could not load plugins.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      setNotice('');
      refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const installedById = new Map(servers.map((s) => [s.id, s]));

  const handleInstallPreset = async (preset) => {
    setBusyId(preset.id);
    setError('');
    setNotice('');
    try {
      const env = {};
      for (const field of preset.envFields || []) {
        const val = (envDrafts[`${preset.id}:${field.key}`] || '').trim();
        if (val) env[field.key] = val;
      }
      const res = await fetch('/api/mcp/servers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          presetId: preset.id,
          env,
          connectNow: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(`${preset.name}: ${data.error || 'Connection failed'}`);
      } else {
        setNotice(`${preset.name} connected (${data.status?.toolCount || 0} tools ready).`);
        setExpandedConfig((prev) => ({ ...prev, [preset.id]: false }));
      }
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId('');
    }
  };

  const handleToggleServer = async (srv) => {
    setBusyId(srv.id);
    setError('');
    setNotice('');
    try {
      const endpoint = srv.connected
        ? `/api/mcp/servers/${encodeURIComponent(srv.id)}/disconnect`
        : `/api/mcp/servers/${encodeURIComponent(srv.id)}/connect`;
      const res = await fetch(endpoint, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(`${srv.name}: ${data.error || 'Action failed'}`);
      } else {
        setNotice(
          srv.connected
            ? `${srv.name} disconnected.`
            : `${srv.name} connected (${data.status?.toolCount || 0} tools).`
        );
      }
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId('');
    }
  };

  const handleRemoveServer = async (id, name) => {
    setBusyId(id);
    setError('');
    setNotice('');
    try {
      await fetch(`/api/mcp/servers/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setNotice(`Removed ${name}.`);
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId('');
    }
  };

  const handleAddCustom = async (e) => {
    e.preventDefault();
    if (!customId.trim() || !customCommand.trim()) {
      setError('Custom MCP server requires an ID and command.');
      return;
    }
    setBusyId('__custom__');
    setError('');
    setNotice('');
    try {
      const parsedArgs = customArgs
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch('/api/mcp/servers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: customId.trim(),
          name: customName.trim() || customId.trim(),
          command: customCommand.trim(),
          args: parsedArgs,
          connectNow: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || 'Could not connect custom MCP server.');
      } else {
        setNotice(`Connected ${data.server?.name} (${data.status?.toolCount || 0} tools).`);
        setCustomId('');
        setCustomName('');
        setCustomCommand('');
        setCustomArgs('');
        setShowCustom(false);
      }
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId('');
    }
  };

  const q = search.trim().toLowerCase();
  const filteredPresets = presets.filter(
    (p) =>
      !q ||
      p.name.toLowerCase().includes(q) ||
      p.description.toLowerCase().includes(q) ||
      (p.category || '').toLowerCase().includes(q)
  );

  const customInstalled = servers.filter((s) => !presets.some((p) => p.id === s.id));

  return (
    <div
      className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50"
      role="dialog"
      aria-modal="true"
      aria-label="Plugins & MCP Manager"
    >
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-2xl max-h-[86vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Puzzle className="w-4 h-4 text-indigo-600" />
            <div>
              <div className="font-semibold text-sm text-neutral-900">Plugins &amp; MCP Marketplace</div>
              <div className="text-[11px] text-neutral-500">
                Built-in GitHub/Firebase/Vercel plugins + one-click official MCP servers
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={refresh}
              disabled={loading}
              className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 transition"
              title="Refresh plugin status"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Plugins"
              className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {error && (
            <div className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-red-700">
              {error}
            </div>
          )}
          {notice && (
            <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {/* Built-in Native CLI Plugins */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
              Built-in Native Plugins (Always Active)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="p-3 rounded-xl border border-neutral-200 bg-neutral-50/70">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-neutral-900">GitHub</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${
                      nativeStatus?.github?.connected
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {nativeStatus?.github?.connected
                      ? nativeStatus.github.account || 'Connected'
                      : 'Login needed'}
                  </span>
                </div>
                <p className="text-[11px] text-neutral-500 mt-1">
                  Repos, clone, pull, push, issues &amp; PRs via local <code className="font-mono">gh</code> CLI.
                </p>
              </div>

              <div className="p-3 rounded-xl border border-neutral-200 bg-neutral-50/70">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-neutral-900">Firebase</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${
                      nativeStatus?.firebase?.connected
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {nativeStatus?.firebase?.connected
                      ? `${nativeStatus.firebase.projects?.length || 0} projects`
                      : 'Login needed'}
                  </span>
                </div>
                <p className="text-[11px] text-neutral-500 mt-1">
                  Isolated Hosting deploys, Firestore/Storage/RTDB rules, and new projects.
                </p>
              </div>

              <div className="p-3 rounded-xl border border-neutral-200 bg-neutral-50/70">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-neutral-900">Vercel</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${
                      nativeStatus?.vercel?.connected
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-neutral-200 text-neutral-600'
                    }`}
                  >
                    {nativeStatus?.vercel?.connected
                      ? nativeStatus.vercel.account || 'Connected'
                      : 'Not logged in'}
                  </span>
                </div>
                <p className="text-[11px] text-neutral-500 mt-1">
                  One-command production deploys for Next.js SSR &amp; web apps.
                </p>
              </div>
            </div>
          </div>

          {/* Search Catalog */}
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
              MCP Plugin Catalog ({presets.length})
            </div>
            <div className="flex items-center gap-1.5 px-2.5 h-8 rounded-lg border border-neutral-200 bg-white w-56">
              <Search className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search plugins..."
                className="w-full bg-transparent text-xs focus:outline-none"
              />
            </div>
          </div>

          {/* Curated MCP Plugins */}
          <div className="space-y-2">
            {filteredPresets.map((preset) => {
              const installed = installedById.get(preset.id);
              const isBusy = busyId === preset.id;
              const hasEnvFields = (preset.envFields || []).length > 0;
              const showCfg = Boolean(expandedConfig[preset.id]);

              return (
                <div
                  key={preset.id}
                  className="p-3.5 rounded-xl border border-neutral-200 bg-white space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center flex-wrap gap-2">
                        <span className="font-semibold text-neutral-900">{preset.name}</span>
                        {preset.category && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-500">
                            {preset.category}
                          </span>
                        )}
                        {installed?.connected ? (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-medium">
                            Connected · {installed.toolCount} tools
                          </span>
                        ) : installed ? (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium">
                            Installed (off)
                          </span>
                        ) : null}
                      </div>
                      <p className="text-[11px] text-neutral-500 mt-1">{preset.description}</p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {hasEnvFields && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedConfig((prev) => ({ ...prev, [preset.id]: !prev[preset.id] }))
                          }
                          className="px-2 py-1.5 rounded-lg border border-neutral-200 hover:bg-neutral-50 text-neutral-700 flex items-center gap-1"
                          title="Configure token / env"
                        >
                          <KeyRound className="w-3 h-3" />
                          <span>Key</span>
                        </button>
                      )}
                      {installed ? (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleToggleServer(installed)}
                            className={`px-2.5 py-1.5 rounded-lg font-medium flex items-center gap-1 transition ${
                              installed.connected
                                ? 'border border-neutral-200 bg-white hover:bg-neutral-50 text-neutral-700'
                                : 'bg-neutral-900 hover:bg-neutral-800 text-white'
                            }`}
                          >
                            {isBusy ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : installed.connected ? (
                              <PowerOff className="w-3 h-3" />
                            ) : (
                              <Plug className="w-3 h-3" />
                            )}
                            <span>{installed.connected ? 'Disconnect' : 'Connect'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRemoveServer(installed.id, installed.name)}
                            className="p-1.5 rounded-lg text-neutral-400 hover:text-red-600 hover:bg-red-50 transition"
                            title="Uninstall plugin"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleInstallPreset(preset)}
                          className="px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white font-medium flex items-center gap-1.5 transition"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Plug className="w-3 h-3" />
                          )}
                          <span>Connect</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {showCfg && hasEnvFields && (
                    <div className="pt-2 border-t border-neutral-100 space-y-2">
                      {preset.envFields.map((field) => (
                        <div key={field.key}>
                          <label className="block text-[11px] font-medium text-neutral-700 mb-1">
                            {field.label}
                          </label>
                          <input
                            type={field.secret ? 'password' : 'text'}
                            value={envDrafts[`${preset.id}:${field.key}`] || ''}
                            onChange={(e) =>
                              setEnvDrafts((prev) => ({
                                ...prev,
                                [`${preset.id}:${field.key}`]: e.target.value,
                              }))
                            }
                            placeholder={
                              installed?.envKeys?.includes(field.key)
                                ? 'Saved — paste new value to replace'
                                : field.key
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 font-mono text-[11px]"
                          />
                        </div>
                      ))}
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleInstallPreset(preset)}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium"
                        >
                          Save &amp; Connect
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Custom Installed MCP Servers */}
          {customInstalled.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                Custom MCP Servers
              </div>
              {customInstalled.map((srv) => (
                <div
                  key={srv.id}
                  className="p-3 rounded-xl border border-neutral-200 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-neutral-900 flex items-center gap-2">
                      <span>{srv.name}</span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                          srv.connected
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-neutral-100 text-neutral-500'
                        }`}
                      >
                        {srv.connected ? `Connected · ${srv.toolCount} tools` : 'Disconnected'}
                      </span>
                    </div>
                    <div className="text-[11px] text-neutral-500 font-mono truncate">
                      {srv.command} {(srv.args || []).join(' ')}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busyId === srv.id}
                      onClick={() => handleToggleServer(srv)}
                      className="px-2.5 py-1.5 rounded-lg border border-neutral-200 hover:bg-neutral-50 text-neutral-700"
                    >
                      {srv.connected ? 'Disconnect' : 'Connect'}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === srv.id}
                      onClick={() => handleRemoveServer(srv.id, srv.name)}
                      className="p-1.5 rounded-lg text-neutral-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Add Custom MCP Server */}
          <div className="pt-2 border-t border-neutral-100">
            <button
              type="button"
              onClick={() => setShowCustom((s) => !s)}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-700 flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              {showCustom ? 'Hide custom MCP server form' : 'Add Custom MCP Server'}
            </button>
            {showCustom && (
              <form onSubmit={handleAddCustom} className="mt-3 p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={customId}
                    onChange={(e) => setCustomId(e.target.value)}
                    placeholder="id (e.g. stripe)"
                    className="px-2.5 py-1.5 rounded-lg border border-neutral-200 bg-white font-mono text-[11px]"
                  />
                  <input
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder="Display name"
                    className="px-2.5 py-1.5 rounded-lg border border-neutral-200 bg-white text-xs"
                  />
                </div>
                <input
                  value={customCommand}
                  onChange={(e) => setCustomCommand(e.target.value)}
                  placeholder="Command (e.g. npx or node)"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 bg-white font-mono text-[11px]"
                />
                <input
                  value={customArgs}
                  onChange={(e) => setCustomArgs(e.target.value)}
                  placeholder="Args separated by spaces (e.g. -y @modelcontextprotocol/server-fetch)"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 bg-white font-mono text-[11px]"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busyId === '__custom__'}
                    className="px-3.5 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white font-medium"
                  >
                    {busyId === '__custom__' ? 'Connecting…' : 'Install & Connect'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
