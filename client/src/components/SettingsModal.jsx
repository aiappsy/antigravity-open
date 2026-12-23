import React from 'react';
import { X, KeyRound, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';

export default function SettingsModal({
  open,
  onClose,
  appState,
  apiKeyInput,
  setApiKeyInput,
  testingKey,
  onTestKey,
  keyTestResult,
  importedCount,
  importingModels,
  onImportModels,
  manualModelId,
  setManualModelId,
  testingModelId,
  deployingModelId,
  modelTestResults,
  onTestModel,
  onDeployModel,
  ohUrlInput,
  setOhUrlInput,
  saveNotice,
  setSaveNotice,
  onSave,
  onRefreshState,
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <KeyRound className="w-4 h-4" />
            Settings (OpenRouter &amp; OpenHands)
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settings"
            className="text-neutral-400 hover:text-neutral-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={onSave} className="p-5 space-y-4 text-xs max-h-[82vh] overflow-y-auto">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block font-medium text-neutral-700">OpenRouter API key</label>
              {appState?.settings?.hasApiKey && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-medium text-emerald-700">
                  <CheckCircle2 className="w-3 h-3" />
                  Active ({appState.settings.openRouterApiKeyMasked})
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={
                  appState?.settings?.hasApiKey
                    ? 'Leave blank to keep saved key'
                    : 'sk-or-v1-...'
                }
                className="flex-1 px-3 py-2 rounded-xl border border-neutral-200 focus:outline-none focus:border-neutral-400"
              />
              <button
                type="button"
                onClick={onTestKey}
                disabled={testingKey || (!apiKeyInput.trim() && !appState?.settings?.hasApiKey)}
                className="px-3 py-2 rounded-xl border border-neutral-200 hover:bg-neutral-50 disabled:opacity-50 text-neutral-800 font-medium shrink-0 flex items-center gap-1.5"
              >
                {testingKey ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                Test key
              </button>
            </div>
            <p className="text-[11px] text-neutral-400 mt-1">
              {appState?.settings?.secretStorageMode === 'safeStorage'
                ? 'Encrypted at rest via OS safeStorage (desktop mode).'
                : 'Web mode: stored locally in data/store.json (plaintext, gitignored). Use Electron desktop mode or OPENROUTER_API_KEY env var for encrypted/ephemeral storage.'}
            </p>
          </div>

          {keyTestResult && (
            <div
              className={`p-2.5 rounded-xl border text-xs ${
                keyTestResult.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {keyTestResult.ok ? (
                <span>
                  <strong>API key verified!</strong> ({keyTestResult.label}
                  {keyTestResult.usageUsd !== null
                    ? ` · Used: $${Number(keyTestResult.usageUsd).toFixed(4)}`
                    : ''}
                  {keyTestResult.limitUsd !== null
                    ? ` / Limit: $${Number(keyTestResult.limitUsd).toFixed(2)}`
                    : ''}
                  )
                </span>
              ) : (
                <span>
                  <strong>Error:</strong> {keyTestResult.error}
                </span>
              )}
            </div>
          )}

          {/* Imported Models */}
          <div className="p-3 rounded-xl bg-neutral-50 border border-neutral-200/80 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-medium text-neutral-800">Imported AI models</div>
                <div className="text-[11px] text-neutral-500">
                  {importedCount > 0
                    ? `${importedCount} models saved and ready for select, test, and deploy`
                    : 'No catalog imported yet (using 8 defaults)'}
                </div>
              </div>
              <button
                type="button"
                onClick={onImportModels}
                disabled={importingModels || (!apiKeyInput.trim() && !appState?.settings?.hasApiKey)}
                className="px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 disabled:opacity-50 text-white font-medium text-[11px] flex items-center gap-1.5 shrink-0"
              >
                <RefreshCw className={`w-3 h-3 ${importingModels ? 'animate-spin' : ''}`} />
                {importingModels ? 'Importing...' : 'Import models'}
              </button>
            </div>
            {appState?.settings?.defaultModel && (
              <div className="text-[11px] text-neutral-600 pt-1 border-t border-neutral-200/70">
                Active (Deployed):{' '}
                <span className="font-mono font-medium text-neutral-900">
                  {appState.settings.defaultModel}
                </span>
              </div>
            )}
          </div>

          {/* Manual OpenRouter Model ID */}
          <div>
            <label className="block font-medium text-neutral-700 mb-1">
              Manual OpenRouter Model ID
            </label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={manualModelId}
                onChange={(e) => setManualModelId(e.target.value)}
                placeholder="e.g. anthropic/claude-sonnet-4.5 or deepseek/deepseek-r1"
                className="flex-1 px-3 py-2 rounded-xl border border-neutral-200 font-mono text-[11px] focus:outline-none focus:border-neutral-400"
              />
              <button
                type="button"
                onClick={(e) => onTestModel(manualModelId.trim(), e)}
                disabled={!manualModelId.trim() || testingModelId === manualModelId.trim()}
                className="px-2.5 py-2 rounded-xl border border-neutral-200 hover:bg-neutral-50 disabled:opacity-50 text-neutral-800 font-medium shrink-0"
              >
                {testingModelId === manualModelId.trim() ? '...' : 'Test'}
              </button>
              <button
                type="button"
                onClick={async (e) => {
                  const id = manualModelId.trim();
                  if (!id) return;
                  await onDeployModel(id, e);
                  setSaveNotice(`Deployed model: ${id}`);
                }}
                disabled={!manualModelId.trim() || deployingModelId === manualModelId.trim()}
                className="px-3 py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 disabled:opacity-50 text-white font-medium shrink-0"
              >
                {deployingModelId === manualModelId.trim() ? '...' : 'Deploy'}
              </button>
            </div>
            {manualModelId.trim() && modelTestResults[manualModelId.trim()] && (
              <div
                className={`mt-1.5 px-2.5 py-1.5 rounded-lg text-[11px] ${
                  modelTestResults[manualModelId.trim()].ok
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-red-50 text-red-700 border border-red-200'
                }`}
              >
                {modelTestResults[manualModelId.trim()].ok
                  ? `✓ Model responds (${modelTestResults[manualModelId.trim()].latencyMs} ms)`
                  : `✗ Error: ${modelTestResults[manualModelId.trim()].error}`}
              </div>
            )}
          </div>

          <div>
            <label className="block font-medium text-neutral-700 mb-1">Display Currency</label>
            <select
              value={appState?.settings?.currency || 'USD'}
              onChange={async (e) => {
                await fetch('/api/settings', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ currency: e.target.value, openRouterApiKey: '__KEEP__' }),
                });
                await onRefreshState();
              }}
              className="w-full px-3 py-2 rounded-xl border border-neutral-200 bg-white text-xs"
            >
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
              <option value="NOK">NOK (kr)</option>
            </select>
          </div>

          <div>
            <label className="block font-medium text-neutral-700 mb-1">
              Turn Cost Budget Guard (USD)
            </label>
            <input
              type="number"
              min="0.01"
              step="0.05"
              defaultValue={appState?.settings?.maxTurnCostUsd ?? 0.25}
              onBlur={async (e) => {
                const val = parseFloat(e.target.value);
                if (!Number.isFinite(val) || val <= 0) return;
                await fetch('/api/settings', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ maxTurnCostUsd: val, openRouterApiKey: '__KEEP__' }),
                });
                await onRefreshState();
              }}
              className="w-full px-3 py-2 rounded-xl border border-neutral-200 bg-white text-xs font-mono"
            />
            <p className="text-[11px] text-neutral-400 mt-1">
              Pauses and asks for approval before continuing if a single turn reaches this spend cap.
            </p>
          </div>

          <div>
            <label className="block font-medium text-neutral-700 mb-1">OpenHands Server URL</label>
            <input
              type="text"
              value={ohUrlInput}
              onChange={(e) => setOhUrlInput(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-neutral-200 focus:outline-none focus:border-neutral-400"
            />
          </div>

          {saveNotice && (
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800">
              {saveNotice}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl border border-neutral-200 text-neutral-700 hover:bg-neutral-50"
            >
              Close
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-neutral-900 text-white font-medium hover:bg-neutral-800"
            >
              Save
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
