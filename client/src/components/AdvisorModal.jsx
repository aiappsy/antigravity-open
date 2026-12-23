import React from 'react';
import { Sparkles, X, Loader2 } from 'lucide-react';

export default function AdvisorModal({
  open,
  onClose,
  advisorTask,
  setAdvisorTask,
  advisorPreset,
  advisorLoading,
  advisorResult,
  strategyLoading,
  strategyResult,
  importedCount,
  modelsCount,
  appState,
  modelTestResults,
  testingModelId,
  deployingModelId,
  onCheckStrategy,
  onGetAdvice,
  onStartPlan,
  onTestModel,
  onUseModel,
  onDeployModel,
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50"
      role="dialog"
      aria-modal="true"
      aria-label="App Architect and Model Advisor"
    >
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Sparkles className="w-4 h-4 text-blue-600" />
            App Architect &amp; Model Advisor (AI vs REA vs Treg)
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Model Advisor"
            className="text-neutral-400 hover:text-neutral-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Smart Build Strategy Check */}
          <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 space-y-2.5">
            <div className="font-semibold text-neutral-900">
              Should I use an AI Model, REA, or Treg Tools?
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={advisorTask}
                onChange={(e) => setAdvisorTask(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onCheckStrategy(advisorTask);
                }}
                aria-label="Describe your app idea"
                placeholder="e.g. Build a dashboard like https://example.com that finds local leads..."
                className="flex-1 px-3 py-2 rounded-xl border border-neutral-200 bg-white focus:outline-none focus:border-neutral-400"
              />
              <button
                type="button"
                onClick={() => onCheckStrategy(advisorTask)}
                disabled={strategyLoading}
                className="px-3.5 py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 disabled:opacity-50 text-white font-medium shrink-0"
              >
                {strategyLoading ? 'Checking...' : 'Check Strategy'}
              </button>
            </div>

            {strategyResult?.strategy && (
              <div className="p-3 rounded-xl bg-white border border-neutral-200 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                    Recommended: {strategyResult.strategy.label}
                  </span>
                  <span className="text-[11px] font-mono text-emerald-700">
                    Model: {strategyResult.recommendedModel}
                  </span>
                </div>
                <div className="text-neutral-700">{strategyResult.strategy.reason}</div>
                <ol className="list-decimal list-inside space-y-1 text-[11px] text-neutral-600">
                  {(strategyResult.strategy.steps || []).map((st, idx) => (
                    <li key={idx}>{st}</li>
                  ))}
                </ol>
                {strategyResult.strategy.missing?.length > 0 && (
                  <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-800">
                    Missing: {strategyResult.strategy.missing.join(' · ')}
                  </div>
                )}
                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={() => onStartPlan(strategyResult.starterPrompt)}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium"
                  >
                    Start This Plan →
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Quick task presets */}
          <div>
            <div className="font-medium text-neutral-700 mb-2">Choose task type:</div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'daglig', label: 'Daily tasks' },
                { id: 'kode', label: 'Coding & App Development' },
                { id: 'skriv', label: 'Writing, Email & Copy' },
                { id: 'dokument', label: 'Large Docs & Analysis' },
                { id: 'gratis', label: 'Free / Max Savings' },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onGetAdvice(p.id, advisorTask)}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-medium transition ${
                    advisorPreset === p.id
                      ? 'bg-neutral-900 text-white border-neutral-900'
                      : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Custom project description */}
          <div>
            <label className="block font-medium text-neutral-700 mb-1">
              Or describe your specific project / task:
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={advisorTask}
                onChange={(e) => setAdvisorTask(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onGetAdvice(advisorPreset, advisorTask);
                }}
                placeholder="e.g. Build a web app with a customer database and landing page copy..."
                className="flex-1 px-3 py-2 rounded-xl border border-neutral-200 focus:outline-none focus:border-neutral-400"
              />
              <button
                type="button"
                onClick={() => onGetAdvice(advisorPreset, advisorTask)}
                disabled={advisorLoading}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium shrink-0 flex items-center gap-1.5"
              >
                {advisorLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                Get advice
              </button>
            </div>
          </div>

          {/* Advisor Output */}
          {advisorLoading && (
            <div className="py-8 flex items-center justify-center gap-2 text-neutral-400">
              <Loader2 className="w-4 h-4 animate-spin" />
              Analyzing your {importedCount || modelsCount} saved OpenRouter models...
            </div>
          )}

          {!advisorLoading && advisorResult && (
            <div className="space-y-3">
              <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-100 text-neutral-800 leading-relaxed">
                {advisorResult.summary}
              </div>

              <div className="space-y-2.5">
                {(advisorResult.recommendations || []).map((rec) => {
                  const isDeployed = appState?.settings?.defaultModel === rec.modelId;
                  const tRes = modelTestResults[rec.modelId];
                  return (
                    <div
                      key={rec.modelId}
                      className="p-3.5 rounded-xl border border-neutral-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-700">
                            {rec.role}
                          </span>
                          <span className="font-semibold text-neutral-900 text-xs">{rec.name}</span>
                          {isDeployed && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold">
                              Deployed
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[10px] text-neutral-400">
                          {rec.modelId} · ${rec.promptPer1M} in / ${rec.completionPer1M} out per 1M tokens
                        </div>
                        <div className="text-neutral-600">{rec.reason}</div>
                        {tRes && (
                          <div
                            className={`text-[11px] font-medium ${tRes.ok ? 'text-emerald-600' : 'text-red-500'}`}
                          >
                            {tRes.ok ? `✓ Live test OK (${tRes.latencyMs} ms)` : `✗ ${tRes.error}`}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => onTestModel(rec.modelId, e)}
                          disabled={testingModelId === rec.modelId}
                          className="px-2.5 py-1.5 rounded-lg border border-neutral-200 hover:bg-neutral-50 font-medium text-neutral-700"
                        >
                          {testingModelId === rec.modelId ? '...' : 'Test'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onUseModel(rec.modelId)}
                          className="px-2.5 py-1.5 rounded-lg border border-neutral-200 hover:bg-neutral-50 font-medium text-neutral-800"
                        >
                          Use now
                        </button>
                        {!isDeployed && (
                          <button
                            type="button"
                            onClick={(e) => onDeployModel(rec.modelId, e)}
                            disabled={deployingModelId === rec.modelId}
                            className="px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white font-medium"
                          >
                            {deployingModelId === rec.modelId ? '...' : 'Deploy'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
