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
  ShieldCheck,
  RefreshCw,
  Zap,
} from 'lucide-react';

function cleanSlug(str = '') {
  return String(str)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30);
}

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

  // Firebase state (multi-site isolated by default)
  const [fbProjectId, setFbProjectId] = useState('');
  const [hostingSiteId, setHostingSiteId] = useState('');
  const [publicDir, setPublicDir] = useState('auto');
  const [existingSites, setExistingSites] = useState([]);
  const [loadingSites, setLoadingSites] = useState(false);
  const [allowOverwrite, setAllowOverwrite] = useState(false);
  const [fbDeploying, setFbDeploying] = useState(false);
  const [fbResult, setFbResult] = useState(null);
  const [vcDeploying, setVcDeploying] = useState(false);
  const [vcResult, setVcResult] = useState(null);
  const [syncStatus, setSyncStatus] = useState(null);
  const [loadingSync, setLoadingSync] = useState(false);
  const [syncDeploying, setSyncDeploying] = useState(false);
  const [syncResult, setSyncResult] = useState(null);
  const [autoDeploying, setAutoDeploying] = useState(false);
  const [autoDeployResult, setAutoDeployResult] = useState(null);

  const loadSyncStatus = () => {
    setLoadingSync(true);
    const qs = new URLSearchParams({
      folder: folder || '.',
      ...(projectId ? { projectId } : {}),
    });
    fetch(`/api/deploy/sync-status?${qs.toString()}`)
      .then((r) => r.json())
      .then((data) => {
        if (data?.ok) {
          setSyncStatus(data);
          if (data.firebase?.firebaseProjectId) setFbProjectId(data.firebase.firebaseProjectId);
          if (data.firebase?.hostingSiteId) {
            setHostingSiteId(data.firebase.hostingSiteId);
            setAllowOverwrite(true);
          }
        }
      })
      .catch(() => {})
      .finally(() => setLoadingSync(false));
  };

  const handleSyncAndDeploy = async (commitAndPush = false) => {
    setSyncDeploying(true);
    setSyncResult(null);
    try {
      const res = await fetch('/api/deploy/sync-and-deploy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          folder: folder || '.',
          projectId,
          firebaseProjectId: fbProjectId.trim() || undefined,
          hostingSiteId: normalizedSiteId || undefined,
          pullFirst: true,
          commitAndPush,
        }),
      });
      const data = await res.json();
      setSyncResult(data);
      if (data.ok) loadSyncStatus();
    } catch (err) {
      setSyncResult({ ok: false, error: err.message });
    } finally {
      setSyncDeploying(false);
    }
  };

  const handleEnableAutoDeploy = async () => {
    setAutoDeploying(true);
    setAutoDeployResult(null);
    try {
      const res = await fetch('/api/deploy/github-autodeploy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          folder: folder || '.',
          projectId,
          firebaseProjectId: fbProjectId.trim() || undefined,
          hostingSiteId: normalizedSiteId || undefined,
          push: true,
        }),
      });
      const data = await res.json();
      setAutoDeployResult(data);
      if (data.ok) loadSyncStatus();
    } catch (err) {
      setAutoDeployResult({ ok: false, error: err.message });
    } finally {
      setAutoDeploying(false);
    }
  };

  const handleVercelDeploy = async () => {
    setVcDeploying(true);
    setVcResult(null);
    try {
      const res = await fetch('/api/deploy/vercel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder, projectId }),
      });
      const data = await res.json();
      setVcResult(data);
    } catch (err) {
      setVcResult({ ok: false, error: err.message });
    } finally {
      setVcDeploying(false);
    }
  };

  useEffect(() => {
    if (folder) {
      const slug = cleanSlug(folder);
      setRepoName(slug);
      setHostingSiteId(slug.endsWith('-app') ? slug : `${slug}-app`);
      setAllowOverwrite(false);
      setGhResult(null);
      setFbResult(null);
    }
  }, [folder, open]);

  useEffect(() => {
    if (!open) return;
    setLoadingStatus(true);
    setSyncResult(null);
    setAutoDeployResult(null);
    loadSyncStatus();
    fetch('/api/deploy/status')
      .then((r) => r.json())
      .then((data) => {
        setStatus(data);
        if (!fbProjectId && data.firebase?.projects?.[0]?.projectId) {
          setFbProjectId((prev) => prev || data.firebase.projects[0].projectId);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingStatus(false));
  }, [open]);

  // Fetch existing Hosting sites for the selected Firebase project to prevent overwriting any live app
  useEffect(() => {
    if (!open || !fbProjectId) {
      setExistingSites([]);
      return;
    }
    setLoadingSites(true);
    fetch(`/api/deploy/firebase/sites?projectId=${encodeURIComponent(fbProjectId)}`)
      .then((r) => r.json())
      .then((data) => setExistingSites(data.sites || []))
      .catch(() => setExistingSites([]))
      .finally(() => setLoadingSites(false));
  }, [open, fbProjectId]);

  if (!open) return null;

  const normalizedSiteId = cleanSlug(hostingSiteId);
  const siteExists = existingSites.some(
    (s) => (s.siteId || '').toLowerCase() === normalizedSiteId
  );
  const isDefaultSite = normalizedSiteId && normalizedSiteId === fbProjectId.toLowerCase();
  const siteBlocked = !normalizedSiteId || ((siteExists || isDefaultSite) && !allowOverwrite);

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
          hostingSiteId: normalizedSiteId,
          publicDir: publicDir.trim() || '.',
          allowOverwriteExisting: allowOverwrite,
        }),
      });
      const data = await res.json();
      setFbResult(data);
      if (data.ok) {
        // Refresh sites list
        fetch(`/api/deploy/firebase/sites?projectId=${encodeURIComponent(fbProjectId)}`)
          .then((r) => r.json())
          .then((d) => setExistingSites(d.sites || []))
          .catch(() => {});
      }
    } catch (err) {
      setFbResult({ ok: false, error: err.message });
    } finally {
      setFbDeploying(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Deploy Project" className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50">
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
                Isolated deploys — never overwrites other apps in your Firebase project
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
                status?.vercel?.connected
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-neutral-50 border-neutral-200 text-neutral-500'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  status?.vercel?.connected ? 'bg-emerald-500' : 'bg-neutral-400'
                }`}
              />
              Vercel {status?.vercel?.connected ? `(${status.vercel.account})` : loadingStatus ? '...' : 'Not logged in'}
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

          {/* Antigravity-Style Sync, Update & Auto-Deploy Card */}
          <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/40 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-neutral-900 flex items-center gap-2">
                <Zap className="w-4 h-4 text-emerald-600" />
                Live Sync &amp; Auto-Deploy
              </div>
              <button
                type="button"
                onClick={loadSyncStatus}
                disabled={loadingSync}
                className="text-[11px] text-neutral-600 hover:text-neutral-900 inline-flex items-center gap-1"
              >
                <RefreshCw className={`w-3 h-3 ${loadingSync ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            {syncStatus ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                <div className="p-2.5 rounded-lg bg-white border border-neutral-200 space-y-0.5">
                  <div className="font-medium text-neutral-700">GitHub Repo</div>
                  {syncStatus.git?.isGitRepo ? (
                    <>
                      <div className="font-mono text-neutral-600 truncate">
                        {syncStatus.git.branch} @ {syncStatus.git.localCommit?.hash || 'HEAD'}
                      </div>
                      <div className="text-neutral-500">
                        {syncStatus.git.behind > 0
                          ? `Behind remote by ${syncStatus.git.behind}`
                          : syncStatus.git.ahead > 0
                            ? `Ahead of remote by ${syncStatus.git.ahead}`
                            : 'Up to date with remote'}
                        {syncStatus.git.isDirty ? ` · ${syncStatus.git.dirtyFiles.length} uncommitted` : ''}
                      </div>
                    </>
                  ) : (
                    <div className="text-neutral-500">Not initialized yet</div>
                  )}
                </div>
                <div className="p-2.5 rounded-lg bg-white border border-neutral-200 space-y-0.5">
                  <div className="font-medium text-neutral-700">Firebase Hosting &amp; CI/CD</div>
                  {syncStatus.firebase?.configured ? (
                    <>
                      <a
                        href={syncStatus.firebase.hostingUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-emerald-700 underline inline-flex items-center gap-1 truncate max-w-full"
                      >
                        {syncStatus.firebase.hostingSiteId}.web.app
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                      <div className="text-neutral-500">
                        Auto-deploy:{' '}
                        <strong className={syncStatus.workflow?.hasFirebaseAutoDeploy ? 'text-emerald-700' : 'text-amber-700'}>
                          {syncStatus.workflow?.hasFirebaseAutoDeploy ? 'Workflow active' : 'Not configured'}
                        </strong>
                      </div>
                    </>
                  ) : (
                    <div className="text-neutral-500">Not linked to a Firebase site yet</div>
                  )}
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-neutral-500">
                {loadingSync ? 'Checking GitHub, Firebase Hosting, and Actions status...' : 'Status unavailable.'}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleSyncAndDeploy(Boolean(syncStatus?.git?.isDirty))}
                disabled={syncDeploying || !fbProjectId || !normalizedSiteId}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-medium flex items-center gap-1.5"
              >
                {syncDeploying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Rocket className="w-3.5 h-3.5" />}
                {syncDeploying
                  ? 'Syncing & Deploying...'
                  : syncStatus?.git?.isDirty
                    ? 'Commit, Push & Redeploy'
                    : 'Sync & Redeploy Now'}
              </button>
              <button
                type="button"
                onClick={handleEnableAutoDeploy}
                disabled={autoDeploying || !fbProjectId || !normalizedSiteId}
                className="px-3.5 py-2 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-300 disabled:opacity-50 text-neutral-800 font-medium flex items-center gap-1.5"
              >
                {autoDeploying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitBranch className="w-3.5 h-3.5" />}
                {autoDeploying
                  ? 'Configuring CI/CD...'
                  : syncStatus?.workflow?.hasFirebaseAutoDeploy
                    ? 'Update GitHub Auto-Deploy'
                    : 'Enable GitHub Auto-Deploy'}
              </button>
            </div>

            {syncResult && (
              <div
                className={`p-2.5 rounded-xl border text-xs flex items-start justify-between gap-2 ${
                  syncResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                <div className="min-w-0 break-all">
                  {syncResult.ok ? (
                    <>
                      <strong>Updated &amp; Live!</strong>{' '}
                      <a href={syncResult.hostingUrl} target="_blank" rel="noreferrer" className="underline font-medium">
                        {syncResult.hostingUrl}
                      </a>{' '}
                      {syncResult.liveCheck?.status ? `(HTTP ${syncResult.liveCheck.status})` : ''}
                    </>
                  ) : (
                    <span>{syncResult.error}</span>
                  )}
                </div>
                {syncResult.ok && onOpenPreview && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenPreview(syncResult.hostingUrl);
                      onClose();
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white border border-emerald-300 text-emerald-800 font-medium shrink-0"
                  >
                    Preview
                  </button>
                )}
              </div>
            )}

            {autoDeployResult && (
              <div
                className={`p-2.5 rounded-xl border text-xs space-y-1 ${
                  autoDeployResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {autoDeployResult.ok ? (
                  <>
                    <div>
                      <strong>Auto-deploy workflow saved:</strong>{' '}
                      <code className="font-mono">{autoDeployResult.workflowPath}</code>{' '}
                      {autoDeployResult.pushed ? '(pushed to GitHub)' : ''}
                    </div>
                    {autoDeployResult.nextActions?.length > 0 && (
                      <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                        {autoDeployResult.nextActions.map((a, idx) => (
                          <li key={idx}>{a}</li>
                        ))}
                      </ul>
                    )}
                  </>
                ) : (
                  <div>{autoDeployResult.error}</div>
                )}
              </div>
            )}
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

          {/* Step 2: Isolated Firebase Multi-Site Hosting */}
          <div className="p-4 rounded-xl border border-neutral-200 bg-neutral-50/60 space-y-3">
            <div className="flex items-center justify-between">
              <div className="font-semibold text-neutral-900 flex items-center gap-2">
                <Flame className="w-4 h-4 text-amber-500" />
                2. Deploy to Dedicated Firebase Hosting Site
              </div>
              <span className="text-[10px] text-emerald-700 font-medium flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                Isolated site mode
              </span>
            </div>

            <div className="space-y-2">
              <label className="block text-[11px] font-medium text-neutral-600">
                Firebase Project
              </label>
              <select
                value={fbProjectId}
                onChange={(e) => setFbProjectId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 bg-white text-xs"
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
            </div>

            {/* Existing sites in this project (so user sees them clearly) */}
            {fbProjectId && (
              <div className="text-[11px] text-neutral-500">
                <span className="font-medium text-neutral-600">Existing sites in {fbProjectId}: </span>
                {loadingSites ? (
                  <span>checking...</span>
                ) : existingSites.length === 0 ? (
                  <span>none</span>
                ) : (
                  <span className="inline-flex flex-wrap gap-1 mt-1">
                    {existingSites.map((s) => (
                      <span
                        key={s.siteId}
                        className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white border border-neutral-200 text-neutral-600"
                      >
                        {s.siteId}
                      </span>
                    ))}
                  </span>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="sm:col-span-2 space-y-1">
                <label className="block text-[11px] font-medium text-neutral-600">
                  Dedicated Hosting Site ID (must be globally unique)
                </label>
                <input
                  type="text"
                  value={hostingSiteId}
                  onChange={(e) => setHostingSiteId(e.target.value)}
                  placeholder="openmuse-app"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 bg-white font-mono text-xs focus:outline-none focus:border-neutral-400"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-neutral-600">
                  Public Folder
                </label>
                <input
                  type="text"
                  value={publicDir}
                  onChange={(e) => setPublicDir(e.target.value)}
                  placeholder="."
                  title="e.g. . for static index.html, dist for Vite builds"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 bg-white font-mono text-xs"
                />
              </div>
            </div>

            {/* Live Safety Indicator */}
            {normalizedSiteId && (
              <div
                className={`p-2.5 rounded-xl border text-[11px] ${
                  siteExists || isDefaultSite
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                {siteExists || isDefaultSite ? (
                  <div className="space-y-1.5">
                    <div className="font-medium">
                      ⚠ Site <code className="font-mono">{normalizedSiteId}</code> already exists in{' '}
                      {fbProjectId}.
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowOverwrite}
                        onChange={(e) => setAllowOverwrite(e.target.checked)}
                      />
                      <span>I confirm this is the SAME app and I want to update it</span>
                    </label>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-600" />
                    <span>
                      <strong>Safe:</strong> creates isolated site{' '}
                      <code className="font-mono">https://{normalizedSiteId}.web.app</code> — other apps in{' '}
                      {fbProjectId} will NOT be touched.
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleFirebaseDeploy}
                disabled={fbDeploying || !fbProjectId || siteBlocked}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-medium flex items-center gap-1.5 shrink-0"
              >
                {fbDeploying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                {fbDeploying
                  ? `Deploying to ${normalizedSiteId}...`
                  : siteExists
                    ? `Update ${normalizedSiteId}`
                    : `Create & Deploy ${normalizedSiteId || 'Site'}`}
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
                        <strong>Live (isolated)!</strong>{' '}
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

          {/* Step 3: Vercel Production Deploy */}
          <div className="p-4 rounded-xl border border-neutral-200 bg-neutral-50/60 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-neutral-900">3. Deploy to Vercel (Alternative)</div>
                <div className="text-[11px] text-neutral-500 mt-0.5">
                  Deploys <code className="font-mono">workspace/{folder}</code> using the local <code className="font-mono">vercel</code> CLI.
                </div>
              </div>
              <button
                type="button"
                onClick={handleVercelDeploy}
                disabled={vcDeploying}
                className="px-4 py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 disabled:opacity-50 text-white font-medium flex items-center gap-1.5 shrink-0"
              >
                {vcDeploying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                {vcDeploying ? 'Deploying...' : 'Deploy to Vercel'}
              </button>
            </div>
            {vcResult && (
              <div
                className={`p-2.5 rounded-xl border text-xs flex items-start justify-between gap-2 ${
                  vcResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                <div className="break-all">
                  {vcResult.ok ? (
                    <>
                      <strong>Live on Vercel!</strong>{' '}
                      {vcResult.deployUrl && (
                        <a href={vcResult.deployUrl} target="_blank" rel="noreferrer" className="underline font-medium">
                          {vcResult.deployUrl}
                        </a>
                      )}
                    </>
                  ) : (
                    vcResult.error
                  )}
                </div>
                {vcResult.ok && vcResult.deployUrl && onOpenPreview && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenPreview(vcResult.deployUrl);
                      onClose();
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white border border-emerald-300 text-emerald-800 font-medium shrink-0"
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
