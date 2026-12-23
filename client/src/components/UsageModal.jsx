import React from 'react';
import { X, Activity } from 'lucide-react';

export default function UsageModal({ open, onClose, appState, formatCost, nokRate }) {
  if (!open) return null;
  const currency = appState?.settings?.currency || 'USD';

  return (
    <div role="dialog" aria-modal="true" aria-label="Usage and Cost History" className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Activity className="w-4 h-4 text-emerald-600" />
            Usage &amp; Cost (OpenRouter)
          </div>
          <button onClick={onClose} className="text-neutral-400 hover:text-neutral-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200/80">
              <div className="text-neutral-400">Estimated total cost</div>
              <div className="text-lg font-semibold text-neutral-900 mt-0.5">
                {formatCost(appState?.usage?.totalCostUsd || 0, currency, nokRate)}
              </div>
              <div className="text-[11px] text-neutral-400">
                ${(appState?.usage?.totalCostUsd || 0).toFixed(4)} USD
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200/80">
              <div className="text-neutral-400">Total tokens</div>
              <div className="text-lg font-semibold text-neutral-900 mt-0.5">
                {(
                  (appState?.usage?.totalPromptTokens || 0) +
                  (appState?.usage?.totalCompletionTokens || 0)
                ).toLocaleString('en-US')}
              </div>
              <div className="text-[11px] text-neutral-400">0 Google points used</div>
            </div>
          </div>

          <div>
            <div className="font-medium text-neutral-700 mb-2">Recent calls</div>
            <div className="max-h-48 overflow-y-auto space-y-1.5">
              {(appState?.usage?.history || []).length === 0 ? (
                <div className="text-neutral-400 text-center py-4">No calls yet</div>
              ) : (
                appState.usage.history.slice(0, 15).map((h, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between px-3 py-2 rounded-lg bg-neutral-50 border border-neutral-100"
                  >
                    <span className="truncate font-medium text-neutral-700">
                      {h.model?.split('/').pop()}
                    </span>
                    <span className="text-neutral-500 shrink-0">
                      {formatCost(h.costUsd, currency, nokRate)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
