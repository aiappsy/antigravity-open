import React, { useState } from 'react';
import {
  X,
  SearchCode,
  Globe,
  Cpu,
  Smartphone,
  Package,
  Loader2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  AlertCircle,
  Power,
  Sparkles,
  ArrowRight,
  ExternalLink,
} from 'lucide-react';

const QUICK_ACTIONS = [
  {
    id: 'web',
    category: 'web',
    icon: Globe,
    title: 'Inspect a Website',
    desc: 'Analyze how a live web app feature works with real CDP evidence.',
    prompt:
      'Use rea__list_browser_targets with endpoint "http://127.0.0.1:9222" to find the open tab, then call rea__inspect_web_page to inspect the live page with concrete evidence, explain how the feature works, and build a clean version for my project.',
  },
  {
    id: 'electron',
    category: 'js',
    icon: Package,
    title: 'Analyze Electron / JS App',
    desc: 'Unpack bundled JS, trace IPC handlers, or inspect app logic.',
    prompt:
      'Use REA to inspect this Electron or JavaScript app package and map out its main features, entry points, and IPC/API calls: C:\\path\\to\\app',
  },
  {
    id: 'binary',
    category: 'native',
    icon: Cpu,
    title: 'Examine a Binary / EXE',
    desc: 'Look inside compiled executables, DLLs, or native artifacts.',
    prompt:
      'Use REA to examine this binary, summarize what it does with concrete evidence (strings, imports, or instructions), and list any limitations: C:\\path\\to\\program.exe',
  },
  {
    id: 'android',
    category: 'android',
    icon: Smartphone,
    title: 'Inspect Android APK',
    desc: 'Review app structure, manifest, permissions, and key flows.',
    prompt:
      'Use REA to inspect this Android APK and explain its key components, permissions, and network/API behavior: C:\\path\\to\\app.apk',
  },
];

const CATEGORIES = [
  { id: 'web', label: 'Web' },
  { id: 'js', label: 'Electron / JS' },
  { id: 'android', label: 'Android' },
  { id: 'native', label: 'Native' },
  { id: 'all', label: 'All' },
];

export default function ReaModal({
  open,
  onClose,
  reaStatus,
  loading,
  error,
  onConnect,
  onDisconnect,
  onToggleSkill,
  onChangeCategory,
  onLaunchBrowser,
  onSavePath,
  onUsePrompt,
}) {
  const [showTools, setShowTools] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [pathInput, setPathInput] = useState(reaStatus?.reaPath || '');
  const [browserUrl, setBrowserUrl] = useState('https://example.com');
  const [launchingBrowser, setLaunchingBrowser] = useState(false);

  if (!open) return null;

  const isConnected = Boolean(reaStatus?.connected);
  const tools = reaStatus?.tools || [];
  const activeCategory = reaStatus?.category || 'web';
  const counts = reaStatus?.countsByCategory || {};
  const browser = reaStatus?.browser || { running: false, tabs: [] };

  const handleLaunch = async () => {
    setLaunchingBrowser(true);
    try {
      await onLaunchBrowser(browserUrl.trim() || 'https://example.com');
    } finally {
      setLaunchingBrowser(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="REA Reverse Engineering" className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center">
              <SearchCode className="w-4 h-4" />
            </div>
            <div>
              <div className="font-semibold text-sm text-neutral-900">
                REA — Reverse Engineer Anything
              </div>
              <div className="text-[11px] text-neutral-500">
                Inspect live websites, Electron/JS apps, APKs, and binaries right from chat
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-neutral-400 hover:text-neutral-700 p-1 rounded-lg"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
          {/* Step 1: Connection Card */}
          <div
            className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              isConnected
                ? 'bg-emerald-50/70 border-emerald-200'
                : 'bg-neutral-50 border-neutral-200'
            }`}
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2 font-semibold text-neutral-900">
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    isConnected ? 'bg-emerald-500' : loading ? 'bg-amber-400 animate-pulse' : 'bg-neutral-300'
                  }`}
                />
                {loading
                  ? 'Starting REA MCP server...'
                  : isConnected
                    ? `Connected · ${reaStatus.activeToolCount ?? tools.length} active of ${reaStatus.toolCount} tools`
                    : 'Not connected'}
              </div>
              <div className="text-[11px] text-neutral-600">
                {isConnected
                  ? `Running via ${reaStatus.mode === 'local' ? 'local REA checkout' : 'npx rea-agents'}. Only the selected category is sent to save tokens.`
                  : 'Click Connect to start REA. Its tools will automatically appear in OpenRouter Direct chats.'}
              </div>
            </div>

            {isConnected ? (
              <button
                type="button"
                onClick={onDisconnect}
                disabled={loading}
                className="px-3.5 py-2 rounded-xl border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-800 font-medium flex items-center gap-1.5 shrink-0"
              >
                <Power className="w-3.5 h-3.5" />
                Disconnect
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onConnect(pathInput.trim() || undefined)}
                disabled={loading}
                className="px-4 py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 disabled:opacity-60 text-white font-medium flex items-center gap-1.5 shrink-0"
              >
                {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Power className="w-3.5 h-3.5" />}
                {loading ? 'Connecting...' : 'Connect REA'}
              </button>
            )}
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <div className="min-w-0 break-words">
                <strong>Could not start REA:</strong> {error}
              </div>
            </div>
          )}

          {/* Step 2: Live Debug Browser (for real website inspection) */}
          <div className="p-3.5 rounded-xl border border-neutral-200 bg-white space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium text-neutral-900">
                <Globe className="w-4 h-4 text-blue-600" />
                Live Debug Browser (required for live website inspection)
              </div>
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-medium ${
                  browser.running
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-neutral-100 text-neutral-500'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    browser.running ? 'bg-emerald-500' : 'bg-neutral-400'
                  }`}
                />
                {browser.running ? `Ready · ${browser.tabs?.length || 0} tab(s)` : 'Not running'}
              </span>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={browserUrl}
                onChange={(e) => setBrowserUrl(e.target.value)}
                placeholder="https://example.com"
                className="flex-1 px-3 py-1.5 rounded-xl border border-neutral-200 text-xs focus:outline-none focus:border-neutral-400"
              />
              <button
                type="button"
                onClick={handleLaunch}
                disabled={launchingBrowser}
                className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-medium flex items-center gap-1.5 shrink-0"
              >
                {launchingBrowser ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ExternalLink className="w-3.5 h-3.5" />
                )}
                {browser.running ? 'Open URL' : 'Launch Debug Browser'}
              </button>
            </div>
            <div className="text-[11px] text-neutral-500">
              Opens a clean Chrome/Edge window on <code className="bg-neutral-100 px-1 rounded">http://127.0.0.1:9222</code> so REA can passively inspect the live DOM, scripts, and player elements with real evidence.
            </div>
          </div>

          {/* Step 3: Tool Category Filter (saves ~90% tokens!) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-neutral-800">Active Tool Category</span>
              <span className="text-[10px] text-emerald-700 font-medium">
                Keeps prompts fast &amp; cheap (~90% fewer tokens)
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((c) => {
                const count = counts[c.id];
                const active = activeCategory === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onChangeCategory(c.id)}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-medium transition ${
                      active
                        ? 'bg-neutral-900 text-white border-neutral-900'
                        : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50'
                    }`}
                  >
                    {c.label}
                    {typeof count === 'number' && isConnected ? ` (${count})` : ''}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Skill Toggle */}
          <div className="p-3.5 rounded-xl border border-neutral-200 bg-white flex items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Sparkles className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-medium text-neutral-900">
                  Auto-include REA workflow instructions
                </div>
                <div className="text-[11px] text-neutral-500 mt-0.5">
                  Guides the AI to show concrete evidence and avoid guessing when inspecting targets.
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onToggleSkill(!reaStatus?.skillEnabled)}
              className={`w-10 h-5 rounded-full transition relative shrink-0 ${
                reaStatus?.skillEnabled !== false ? 'bg-indigo-600' : 'bg-neutral-300'
              }`}
              aria-label="Toggle REA skill instructions"
            >
              <span
                className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition ${
                  reaStatus?.skillEnabled !== false ? 'left-5' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          {/* Quick Actions */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-neutral-800">
                Quick Actions — pick what you want to investigate
              </span>
              <span className="text-[10px] text-neutral-400">Sets filter &amp; prefills chat</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {QUICK_ACTIONS.map((a) => {
                const Icon = a.icon;
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => {
                      if (a.category && a.category !== activeCategory) {
                        onChangeCategory(a.category);
                      }
                      onUsePrompt(a.prompt);
                    }}
                    className="group p-3.5 rounded-xl border border-neutral-200 hover:border-indigo-300 hover:bg-indigo-50/40 text-left transition flex flex-col justify-between gap-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 font-medium text-neutral-900">
                        <Icon className="w-4 h-4 text-indigo-600 shrink-0" />
                        {a.title}
                      </div>
                      <ArrowRight className="w-3.5 h-3.5 text-neutral-300 group-hover:text-indigo-500 transition shrink-0" />
                    </div>
                    <div className="text-[11px] text-neutral-500 leading-relaxed">{a.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Discovered Tools */}
          {tools.length > 0 && (
            <div className="rounded-xl border border-neutral-200 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowTools(!showTools)}
                className="w-full px-3.5 py-2.5 bg-neutral-50 hover:bg-neutral-100/80 flex items-center justify-between font-medium text-neutral-800 transition"
              >
                <span className="flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  Active REA tools in &ldquo;{activeCategory}&rdquo; ({tools.length})
                </span>
                {showTools ? (
                  <ChevronDown className="w-4 h-4 text-neutral-400" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-neutral-400" />
                )}
              </button>
              {showTools && (
                <div className="max-h-48 overflow-y-auto divide-y divide-neutral-100 bg-white">
                  {tools.map((t) => (
                    <div key={t.name} className="px-3.5 py-2">
                      <div className="font-mono text-[11px] font-medium text-indigo-700">
                        {t.name}
                      </div>
                      {t.description && (
                        <div className="text-[11px] text-neutral-500 mt-0.5">{t.description}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Advanced: Custom Path */}
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="text-[11px] text-neutral-400 hover:text-neutral-700 flex items-center gap-1"
            >
              {showAdvanced ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
              Advanced: local REA repository path
            </button>
            {showAdvanced && (
              <div className="mt-2 flex gap-2">
                <input
                  type="text"
                  value={pathInput}
                  onChange={(e) => setPathInput(e.target.value)}
                  placeholder="/path/to/rea"
                  className="flex-1 px-3 py-1.5 rounded-xl border border-neutral-200 font-mono text-[11px] focus:outline-none focus:border-neutral-400"
                />
                <button
                  type="button"
                  onClick={() => onSavePath(pathInput.trim())}
                  className="px-3 py-1.5 rounded-xl border border-neutral-200 hover:bg-neutral-50 font-medium text-neutral-700"
                >
                  Save
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
