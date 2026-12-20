import React, { useState, useEffect } from 'react';
import {
  X,
  Rocket,
  CheckCircle2,
  Loader2,
  ExternalLink,
  AlertCircle,
  GitBranch,
  Flame,
} from 'lucide-react';

export default function DeployModal({
  open,
  onClose,
  folder,
  projectId,
  onOpenPreview,
}) {
  const [status, setStatus] = useState(null);
  const [loadingStatus, setLoadingStatus] = useState(false);

  // GitHub state
  const [repoName, setRepoName] = useState(folder || 'my-app');
  const [visibility, setVisibility] = useState('private');
  const [ghDeploying, setGhDeploying] = useState(false);
  const [ghResult, setGhResult] = useState(null);

  // Firebase state
  const [fbProjectId, setFbProjectId] = useState('');
  const [publicDir, setPublicDir] = useState('.');
  const [fbDeploying, setFbDeploying] = useState(false);
  const [fbResult, setFbResult] = useState(null);

  useEffect(() => {
    if (folder) {
      setRepoName(folder.toLowerCase().replace(/[^a-z0-9._-]+/g, '-'));
      setGhResult(null);
      setFbResult(null);
    }
  }, [folder, open]);

  useEffect(() => {
    if (!open) return;
    setLoadingStatus(true);
    fetch('/api/deploy/status')
      .then((r) => r.json())
      .then((data) => {
        setStatus(data);
        if (!fbProjectId && data.firebase?.projects?.[0]?.projectId) {
          setFbProjectId(data.firebase.projects[0].projectId);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingStatus(false));
  }, [open]);

  if (!open) return null;

  const handleGithubDeploy = async () => {
    setGhDeploying(true);
    setGhResult(null);
    try {
      const res = await fetch('/api/deploy/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          folder,
          projectId,
          repoName: repoName.trim(),
          visibility,
        }),
      });
      const data = await res.json();
      setGhResult(data);
    } catch (err) {
      setGhResult({ ok: false, error: err.message });
    } finally {
      setGhDeploying(false);
    }
  };

  const handleFirebaseDeploy = async () => {
    setFbDeploying(true);
    setFbResult(null);
    try {
      const res = await fetch('/api/deploy/firebase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          folder,
          projectId,
          firebaseProjectId: fbProjectId.trim(),
          publicDir: publicDir.trim() || '.',
        }),
      });
      const data = await res.json();
      setFbResult(data);
    } catch (err) {
      setFbResult({ ok: false, error: err.message });
    } finally {
      setFbDeploying(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-100 text-emerald-600 flex items-center justify-center">
              <Rocket className="w-4 h-4" />
            </div>
            <div>
              <div className="font-semibold text-sm text-neutral-900">
                Deploy — workspace/{folder}
              </div>
              <div className="text-[11px] text-neutral-500">
                Push to GitHub and deploy live to Firebase Hosting in one click
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-neutral-400 hover:text-neutral-700 p-1 rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
          {/* Connected Integrations Bar */}
          <div className="flex flex-wrap gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium ${
                status?.github?.connected
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-neutral-50 border-neutral-200 text-neutral-500'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  status?.github?.connected ? 'bg-emerald-500' : 'bg-neutral-400'
                }`}
              />
              GitHub {status?.github?.account ? `(${status.github.account})` : loadingStatus ? '...' : 'Not connected'}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium ${
                status?.firebase?.connected
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-neutral-50 border-neutral-200 text-neutral-500'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  status?.firebase?.connected ? 'bg-emerald-500' : 'bg-neutral-400'
                }`}
              />
              Firebase {status?.firebase?.connected ? `(${status.firebase.projects?.length || 0} projects)` : loadingStatus ? '...' : 'Not connected'}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium ${
                status?.rea?.connected
                  ? 'bg-indigo-50 border-indigo-200 text-indigo-800'
                  : 'bg-neutral-50 border-neutral-200 text-neutral-500'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  status?.rea?.connected ? 'bg-indigo-500' : 'bg-neutral-400'
                }`}
              />
              REA MCP {status?.rea?.connected ? `(${status.rea.activeToolCount} tools)` : 'Off'}
            </span>
          </div>

          {/* Step 1: GitHub */}
          <div className="p-4 rounded-xl border border-neutral-200 bg-neutral-50/60 space-y-3">
            <div className="flex items-center justify-between">
              <div className="font-semibold text-neutral-900 flex items-center gap-2">
                <GitBranch className="w-4 h-4 text-neutral-800" />
                1. Push to GitHub
              </div>
              <span className="text-[10px] text-neutral-400">Uses authenticated gh CLI</span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={repoName}
                onChange={(e) => setRepoName(e.target.value)}
                placeholder="repo-name"
                className="flex-1 px-3 py-2 rounded-xl border border-neutral-200 bg-white font-mono text-xs focus:outline-none focus:border-neutral-400"
              />
              <select
                value={visibility}
                onChange={(e) => setVisibility(e.target.value)}
                className="px-3 py-2 rounded-xl border border-neutral-200 bg-white text-xs"
              >
                <option value="private">Private</option>
                <option value="public">Public</option>
              </select>
              <button
                type="button"
                onClick={handleGithubDeploy}
                disabled={ghDeploying || !repoName.trim()}
                className="px-4 py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 disabled:opacity-60 text-white font-medium flex items-center justify-center gap-1.5 shrink-0"
              >
                {ghDeploying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                {ghDeploying ? 'Pushing...' : 'Push to GitHub'}
              </button>
            </div>

            {ghResult && (
              <div
                className={`p-2.5 rounded-xl border text-xs flex items-start gap-2 ${
                  ghResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {ghResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                )}
                <div className="min-w-0 break-all">
                  {ghResult.ok ? (
                    <>
                      <strong>Pushed!</strong>{' '}
                      <a
                        href={ghResult.repoUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="underline inline-flex items-center gap-1 font-medium"
                      >
                        {ghResult.repoUrl}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </>
                  ) : (
                    <span>{ghResult.error}</span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Step 2: Firebase Hosting */}
          <div className="p-4 rounded-xl border border-neutral-200 bg-neutral-50/60 space-y-3">
            <div className="flex items-center justify-between">
              <div className="font-semibold text-neutral-900 flex items-center gap-2">
                <Flame className="w-4 h-4 text-amber-500" />
                2. Deploy Live to Firebase Hosting
              </div>
              <span className="text-[10px] text-neutral-400">Uses local firebase CLI</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={fbProjectId}
                onChange={(e) => setFbProjectId(e.target.value)}
                className="sm:col-span-2 px-3 py-2 rounded-xl border border-neutral-200 bg-white text-xs"
              >
                {(status?.firebase?.projects || []).length === 0 ? (
                  <option value="">No Firebase projects found</option>
                ) : (
                  status.firebase.projects.map((p) => (
                    <option key={p.projectId} value={p.projectId}>
                      {p.displayName} ({p.projectId})
                    </option>
                  ))
                )}
              </select>
              <input
                type="text"
                value={publicDir}
                onChange={(e) => setPublicDir(e.target.value)}
                placeholder="public dir (.)"
                title="Public folder to deploy (e.g. . for static index.html, dist for Vite)"
                className="px-3 py-2 rounded-xl border border-neutral-200 bg-white font-mono text-xs"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-neutral-500">
                Warning: deploys to the selected project&apos;s default Hosting site.
              </span>
              <button
                type="button"
                onClick={handleFirebaseDeploy}
                disabled={fbDeploying || !fbProjectId}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white font-medium flex items-center gap-1.5 shrink-0"
              >
                {fbDeploying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                {fbDeploying ? 'Deploying...' : 'Deploy Live'}
              </button>
            </div>

            {fbResult && (
              <div
                className={`p-2.5 rounded-xl border text-xs flex items-start justify-between gap-2 ${
                  fbResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                <div className="flex items-start gap-2 min-w-0 break-all">
                  {fbResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                  )}
                  <div>
                    {fbResult.ok ? (
                      <>
                        <strong>Live!</strong>{' '}
                        <a
                          href={fbResult.hostingUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="underline inline-flex items-center gap-1 font-medium"
                        >
                          {fbResult.hostingUrl}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </>
                    ) : (
                      <span>{fbResult.error}</span>
                    )}
                  </div>
                </div>
                {fbResult.ok && onOpenPreview && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenPreview(fbResult.hostingUrl);
                      onClose();
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white border border-emerald-300 text-emerald-800 font-medium shrink-0 hover:bg-emerald-100"
                  >
                    Preview
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
