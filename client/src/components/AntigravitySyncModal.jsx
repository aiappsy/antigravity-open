import React from 'react';
import { RefreshCw, X, Loader2, Folder } from 'lucide-react';

export default function AntigravitySyncModal({
  open,
  onClose,
  syncTab,
  setSyncTab,
  syncData,
  syncNotice,
  syncLoading,
  syncSearch,
  setSyncSearch,
  appState,
  timeAgo,
  onImportConversation,
  onAttachProject,
  onSyncRules,
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50"
      role="dialog"
      aria-modal="true"
      aria-label="Antigravity Sync"
    >
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <RefreshCw className="w-4 h-4 text-emerald-600" />
            Antigravity Sync — Shared knowledge, projects &amp; conversations
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Antigravity Sync"
            className="text-neutral-400 hover:text-neutral-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 border-b border-neutral-100 flex items-center gap-2 text-xs shrink-0">
          {[
            { id: 'conversations', label: `Conversations (${syncData?.conversationsCount || 0})` },
            { id: 'projects', label: `Projects (${syncData?.projectsCount || 0})` },
            { id: 'rules', label: 'Shared knowledge & rules' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSyncTab(t.id)}
              className={`px-3 py-2 border-b-2 font-medium transition ${
                syncTab === t.id
                  ? 'border-neutral-900 text-neutral-900'
                  : 'border-transparent text-neutral-500 hover:text-neutral-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="p-5 overflow-y-auto space-y-3 text-xs flex-1">
          {syncNotice && (
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800">
              {syncNotice}
            </div>
          )}

          {syncLoading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-neutral-400">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading local Antigravity projects and conversations...
            </div>
          ) : (
            <>
              {(syncTab === 'conversations' || syncTab === 'projects') && (
                <input
                  type="text"
                  value={syncSearch}
                  onChange={(e) => setSyncSearch(e.target.value)}
                  aria-label={
                    syncTab === 'conversations'
                      ? 'Search Antigravity conversations'
                      : 'Search Antigravity projects'
                  }
                  placeholder={
                    syncTab === 'conversations'
                      ? 'Search Antigravity conversations...'
                      : 'Search Antigravity projects...'
                  }
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 focus:outline-none focus:border-neutral-400"
                />
              )}

              {syncTab === 'conversations' && (
                <div className="space-y-1.5">
                  {(syncData?.conversations || [])
                    .filter(
                      (c) => !syncSearch.trim() || c.title.toLowerCase().includes(syncSearch.toLowerCase())
                    )
                    .map((c) => (
                      <div
                        key={c.id}
                        className="p-3 rounded-xl border border-neutral-200 hover:bg-neutral-50 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-neutral-900 truncate">{c.title}</div>
                          <div className="text-[10px] text-neutral-400 mt-0.5">
                            {c.messageCount} messages · {timeAgo(c.updatedAt)}
                            {c.artifacts?.length ? ` · ${c.artifacts.length} artifacts` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onImportConversation(c.id)}
                          className="px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white font-medium shrink-0"
                        >
                          Open &amp; continue
                        </button>
                      </div>
                    ))}
                </div>
              )}

              {syncTab === 'projects' && (
                <div className="space-y-1.5">
                  {(syncData?.projects || [])
                    .filter(
                      (p) => !syncSearch.trim() || p.name.toLowerCase().includes(syncSearch.toLowerCase())
                    )
                    .slice(0, 80)
                    .map((p) => {
                      const attached = (appState?.projects || []).some(
                        (x) => x.path?.toLowerCase() === p.path.toLowerCase()
                      );
                      return (
                        <div
                          key={p.path}
                          className="p-3 rounded-xl border border-neutral-200 hover:bg-neutral-50 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-neutral-900 truncate flex items-center gap-1.5">
                              <Folder className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                              {p.name}
                            </div>
                            <div className="text-[10px] text-neutral-400 truncate mt-0.5 font-mono">
                              {p.path}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onAttachProject(p)}
                            className={`px-3 py-1.5 rounded-lg font-medium shrink-0 ${
                              attached
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-neutral-900 hover:bg-neutral-800 text-white'
                            }`}
                          >
                            {attached ? 'Connected ✓' : 'Connect'}
                          </button>
                        </div>
                      );
                    })}
                </div>
              )}

              {syncTab === 'rules' && (
                <div className="space-y-3">
                  <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 space-y-2">
                    <div className="font-semibold text-neutral-900">
                      1. Global rules (Antigravity → Open Gravity)
                    </div>
                    <p className="text-neutral-600">
                      Syncs your global rules from Antigravity (<code>~/.gemini/GEMINI.md</code>) straight
                      into Customizations here so OpenRouter models follow the same guidelines.
                    </p>
                    <button
                      type="button"
                      onClick={onSyncRules}
                      className="px-3.5 py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white font-medium"
                    >
                      Sync global rules now
                    </button>
                  </div>

                  <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 space-y-1.5">
                    <div className="font-semibold text-neutral-900">
                      2. Two-way knowledge sharing (Open Gravity → Antigravity)
                    </div>
                    <p className="text-neutral-600">
                      All conversations in Open Gravity are automatically exported as clean Markdown files
                      here so Antigravity can read them anytime:
                    </p>
                    <div className="font-mono text-[11px] bg-white border border-neutral-200 rounded-lg px-2.5 py-1.5 text-neutral-700 break-all">
                      {syncData?.sharedKnowledgeDir}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
