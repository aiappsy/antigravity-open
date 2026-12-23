import React, { useState, useEffect } from 'react';
import {
  X,
  Wrench,
  Search,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Sparkles,
  ArrowRight,
  Users,
  MapPin,
  TrendingUp,
  Image as ImageIcon,
} from 'lucide-react';

const QUICK_ACTIONS = [
  {
    id: 'leads',
    icon: Users,
    title: 'Find People / Leads',
    desc: 'Search profiles, companies, or work emails via Treg.',
    prompt: 'Use Treg (treg__catalog_search) to find the best tool for finding B2B leads and work emails, check the price, and tell me before calling.',
  },
  {
    id: 'local',
    icon: MapPin,
    title: 'Local Business Data',
    desc: 'Find local businesses, ratings, and websites in any city.',
    prompt: 'Use Treg (treg__catalog_search) to find a tool for searching local businesses in Oslo with websites and ratings, show the price, and ask before calling.',
  },
  {
    id: 'seo',
    icon: TrendingUp,
    title: 'SEO & Backlinks',
    desc: 'Check keyword volume, rankings, traffic, or backlinks.',
    prompt: 'Use Treg (treg__catalog_search) to find the best SEO / backlink tool for analyzing a domain, show the price per call, and ask before calling.',
  },
  {
    id: 'media',
    icon: ImageIcon,
    title: 'AI Image / Video / Voice',
    desc: 'Generate media with real models through Treg.',
    prompt: 'Use Treg (treg__catalog_search) to find the best tool for generating an image or short video via Treg, show the price, and ask before calling.',
  },
];

export default function TregModal({
  open,
  onClose,
  tregStatus,
  onRefreshStatus,
  onUsePrompt,
}) {
  const [baseUrl, setBaseUrl] = useState(tregStatus?.baseUrl || 'https://treg.to');
  const [tokenInput, setTokenInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [saveMsg, setSaveMsg] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchOutput, setSearchOutput] = useState('');
  const [searchError, setSearchError] = useState('');

  useEffect(() => {
    if (open && tregStatus?.baseUrl) {
      setBaseUrl(tregStatus.baseUrl);
    }
  }, [open, tregStatus?.baseUrl]);

  if (!open) return null;

  const isEnabled = Boolean(tregStatus?.enabled);
  const isConfigured = Boolean(tregStatus?.configured);

  const handleSave = async (e) => {
    e?.preventDefault();
    setSaving(true);
    setSaveMsg('');
    try {
      const payload = {
        tregBaseUrl: baseUrl.trim() || 'https://treg.to',
        tregEnabled: tokenInput.trim() ? true : tregStatus?.enabled,
      };
      if (tokenInput.trim()) payload.tregToken = tokenInput.trim();
      else payload.tregToken = '__KEEP__';

      const r = await fetch('/api/treg/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      await r.json();
      setTokenInput('');
      setSaveMsg('Saved Treg settings locally.');
      await onRefreshStatus();
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const r = await fetch('/api/treg/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tregBaseUrl: baseUrl.trim() || 'https://treg.to',
          tregToken: tokenInput.trim() || undefined,
        }),
      });
      const data = await r.json();
      setTestResult(data);
    } catch (err) {
      setTestResult({ ok: false, error: err.message });
    } finally {
      setTesting(false);
    }
  };

  const handleToggleEnabled = async () => {
    await fetch('/api/treg/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tregEnabled: !tregStatus?.enabled }),
    });
    await onRefreshStatus();
  };

  const handleToggleSkill = async () => {
    await fetch('/api/treg/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tregSkillEnabled: !tregStatus?.skillEnabled }),
    });
    await onRefreshStatus();
  };

  const handleSearch = async (e) => {
    e?.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    setSearchError('');
    setSearchOutput('');
    try {
      const r = await fetch(`/api/treg/search?q=${encodeURIComponent(searchQuery.trim())}&limit=8`);
      const data = await r.json();
      if (!r.ok || !data.ok) {
        setSearchError(data.error || 'Search failed.');
      } else {
        setSearchOutput(data.raw || '(No results)');
      }
    } catch (err) {
      setSearchError(err.message);
    } finally {
      setSearching(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Treg Tools" className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-50 border border-amber-100 text-amber-600 flex items-center justify-center">
              <Wrench className="w-4 h-4" />
            </div>
            <div>
              <div className="font-semibold text-sm text-neutral-900">
                Treg Tools — OpenRouter for Agent Tools
              </div>
              <div className="text-[11px] text-neutral-500">
                5 compact tools · live data APIs, SEO, leads, scraping &amp; AI media (treg.to or self-hosted)
              </div>
            </div>
          </div>
          <button onClick={onClose} className="text-neutral-400 hover:text-neutral-700 p-1 rounded-lg">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
          {/* Status + Enable Toggle */}
          <div
            className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 ${
              isEnabled ? 'bg-emerald-50/70 border-emerald-200' : 'bg-neutral-50 border-neutral-200'
            }`}
          >
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 font-semibold text-neutral-900">
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    isEnabled ? 'bg-emerald-500' : 'bg-neutral-300'
                  }`}
                />
                {isEnabled
                  ? 'Active · 5 Treg tools ready in chat'
                  : isConfigured
                    ? 'Paused (token saved)'
                    : 'Not configured yet'}
              </div>
              <div className="text-[11px] text-neutral-600">
                {isConfigured
                  ? `Token: ${tregStatus.tokenMasked} · ${tregStatus.baseUrl}`
                  : 'Add your X-Treg-Token below (from treg.to or your self-hosted aiappsy/treg server).'}
              </div>
            </div>
            {isConfigured && (
              <button
                type="button"
                onClick={handleToggleEnabled}
                className="px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 font-medium text-neutral-800 shrink-0"
              >
                {isEnabled ? 'Pause' : 'Enable'}
              </button>
            )}
          </div>

          {/* Token & Base URL Form */}
          <form onSubmit={handleSave} className="p-4 rounded-xl border border-neutral-200 bg-white space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="sm:col-span-2 space-y-1">
                <label className="block font-medium text-neutral-700">Treg Token (X-Treg-Token)</label>
                <input
                  type="password"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder={isConfigured ? 'Leave blank to keep saved token' : 'Paste your Treg team token...'}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 focus:outline-none focus:border-neutral-400"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium text-neutral-700">Base URL</label>
                <input
                  type="text"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://treg.to"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 font-mono text-[11px] focus:outline-none focus:border-neutral-400"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-neutral-400">
                Always sent via <code className="bg-neutral-100 px-1 rounded">X-Treg-Token</code> (never leaked as Bearer).
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleTest}
                  disabled={testing || (!tokenInput.trim() && !isConfigured)}
                  className="px-3 py-1.5 rounded-lg border border-neutral-200 hover:bg-neutral-50 disabled:opacity-50 font-medium text-neutral-700 flex items-center gap-1"
                >
                  {testing ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                  Test Token
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-3.5 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white font-medium"
                >
                  {saving ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>

            {saveMsg && <div className="text-[11px] text-emerald-700">{saveMsg}</div>}
            {testResult && (
              <div
                className={`p-2.5 rounded-xl border text-[11px] flex items-start gap-2 ${
                  testResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {testResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
                )}
                <div className="break-all">
                  {testResult.ok ? (
                    <>
                      <strong>Connected!</strong>{' '}
                      {testResult.balanceRaw || JSON.stringify(testResult.balance || {})}
                    </>
                  ) : (
                    testResult.error
                  )}
                </div>
              </div>
            )}
          </form>

          {/* Skill Toggle */}
          <div className="p-3.5 rounded-xl border border-neutral-200 bg-white flex items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-medium text-neutral-900">Auto-include Treg skill instructions</div>
                <div className="text-[11px] text-neutral-500 mt-0.5">
                  Teaches the AI to search the catalog, check the price first, and confirm paid calls in Ask mode.
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleToggleSkill}
              className={`w-10 h-5 rounded-full transition relative shrink-0 ${
                tregStatus?.skillEnabled !== false ? 'bg-amber-500' : 'bg-neutral-300'
              }`}
            >
              <span
                className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition ${
                  tregStatus?.skillEnabled !== false ? 'left-5' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          {/* Live Catalog Search */}
          <div className="p-4 rounded-xl border border-neutral-200 bg-neutral-50/70 space-y-2.5">
            <div className="font-semibold text-neutral-800 flex items-center gap-1.5">
              <Search className="w-3.5 h-3.5 text-neutral-500" />
              Browse Treg Tool Catalog
            </div>
            <form onSubmit={handleSearch} className="flex gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder='Search e.g. "backlinks", "local business", "email finder", "video"'
                className="flex-1 px-3 py-1.5 rounded-xl border border-neutral-200 bg-white text-xs focus:outline-none focus:border-neutral-400"
              />
              <button
                type="submit"
                disabled={searching || !searchQuery.trim()}
                className="px-3.5 py-1.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 disabled:opacity-50 text-white font-medium shrink-0"
              >
                {searching ? 'Searching...' : 'Search'}
              </button>
            </form>
            {searchError && <div className="text-[11px] text-red-600">{searchError}</div>}
            {searchOutput && (
              <pre className="p-3 rounded-xl bg-white border border-neutral-200 text-[10px] font-mono text-neutral-700 max-h-44 overflow-auto whitespace-pre-wrap">
                {searchOutput}
              </pre>
            )}
          </div>

          {/* Quick Actions */}
          <div className="space-y-2">
            <div className="font-semibold text-neutral-800">Quick Actions — ask for the job, not the tool</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {QUICK_ACTIONS.map((a) => {
                const Icon = a.icon;
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => onUsePrompt(a.prompt)}
                    className="group p-3 rounded-xl border border-neutral-200 hover:border-amber-300 hover:bg-amber-50/40 text-left transition"
                  >
                    <div className="flex items-center justify-between gap-2 font-medium text-neutral-900">
                      <span className="flex items-center gap-1.5">
                        <Icon className="w-3.5 h-3.5 text-amber-600" />
                        {a.title}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-neutral-300 group-hover:text-amber-600" />
                    </div>
                    <div className="text-[11px] text-neutral-500 mt-1">{a.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
