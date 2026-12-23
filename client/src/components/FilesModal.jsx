import React, { useState, useEffect } from 'react';
import {
  X,
  Folder,
  FileCode2,
  FolderOpen,
  RefreshCw,
  Loader2,
  Copy,
  Check,
  History,
  RotateCcw,
} from 'lucide-react';

function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function FilesModal({ open, onClose, projectId }) {
  const [loading, setLoading] = useState(false);
  const [rootPath, setRootPath] = useState('');
  const [projectName, setProjectName] = useState('workspace');
  const [files, setFiles] = useState([]);
  const [selectedPath, setSelectedPath] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [loadingFile, setLoadingFile] = useState(false);
  const [filter, setFilter] = useState('');
  const [copied, setCopied] = useState(false);
  const [checkpoints, setCheckpoints] = useState([]);
  const [selectedSha, setSelectedSha] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [checkpointNotice, setCheckpointNotice] = useState('');

  const loadCheckpoints = async () => {
    try {
      const r = await fetch(
        `/api/workspace/checkpoints?projectId=${encodeURIComponent(projectId || '')}&limit=20`
      ).then((res) => res.json());
      const list = r.checkpoints || [];
      setCheckpoints(list);
      if (list.length > 0 && !list.some((c) => c.sha === selectedSha)) {
        setSelectedSha(list[0].sha);
      }
    } catch {
      setCheckpoints([]);
    }
  };

  const handleRestoreCheckpoint = async () => {
    if (!selectedSha) return;
    setRestoring(true);
    setCheckpointNotice('');
    try {
      const r = await fetch('/api/workspace/checkpoints/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, sha: selectedSha }),
      }).then((res) => res.json());
      if (r.ok) {
        setCheckpointNotice(`Restored workspace to ${r.shortSha}.`);
        await loadFiles();
        await loadCheckpoints();
        if (selectedPath) openFile(selectedPath);
      } else {
        setCheckpointNotice(r.error || 'Restore failed.');
      }
    } catch (err) {
      setCheckpointNotice(err.message || 'Restore failed.');
    } finally {
      setRestoring(false);
    }
  };

  const loadFiles = async () => {
    setLoading(true);
    try {
      const r = await fetch(`/api/workspace/files?projectId=${encodeURIComponent(projectId || '')}`).then(
        (res) => res.json()
      );
      setRootPath(r.root || '');
      setProjectName(r.projectName || 'workspace');
      setFiles(r.files || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      loadFiles();
      loadCheckpoints();
    }
  }, [open, projectId]);

  const openFile = async (relPath) => {
    setSelectedPath(relPath);
    setLoadingFile(true);
    try {
      const r = await fetch(
        `/api/workspace/file?projectId=${encodeURIComponent(projectId || '')}&relativePath=${encodeURIComponent(relPath)}`
      ).then((res) => res.json());
      setFileContent(r.content ?? r.error ?? '');
    } finally {
      setLoadingFile(false);
    }
  };

  const openInExplorer = async (subpath = '') => {
    await fetch('/api/workspace/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId, subpath }),
    });
  };

  const copyContent = async () => {
    try {
      await navigator.clipboard.writeText(fileContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };

  if (!open) return null;

  const visibleFiles = files.filter(
    (f) => !filter.trim() || f.path.toLowerCase().includes(filter.toLowerCase())
  );
  const fileCount = files.filter((f) => f.type === 'file').length;

  return (
    <div
      className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50"
      role="dialog"
      aria-modal="true"
      aria-label="Workspace Files"
    >
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-5xl h-[82vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-neutral-100 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="font-semibold text-sm text-neutral-900 flex items-center gap-2">
              <Folder className="w-4 h-4 text-blue-600" />
              Workspace Files — {projectName}
              <span className="text-[11px] font-normal text-neutral-400">
                ({fileCount} files)
              </span>
            </div>
            <div className="font-mono text-[10px] text-neutral-400 truncate mt-0.5">{rootPath}</div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={loadFiles}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 hover:bg-neutral-50 text-xs text-neutral-700 flex items-center gap-1.5"
              title="Refresh files"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => openInExplorer('')}
              className="px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-xs text-white font-medium flex items-center gap-1.5"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Open Folder
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Checkpoints / Undo bar */}
        <div className="px-5 py-2 border-b border-neutral-100 bg-neutral-50/70 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2 text-neutral-600 min-w-0">
            <History className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
            <span className="font-medium text-neutral-700 shrink-0">Checkpoints</span>
            {checkpoints.length === 0 ? (
              <span className="text-[11px] text-neutral-400">
                Auto-saved before each agent turn (none yet)
              </span>
            ) : (
              <select
                value={selectedSha}
                onChange={(e) => setSelectedSha(e.target.value)}
                aria-label="Select workspace checkpoint"
                className="px-2 py-1 rounded-lg border border-neutral-200 bg-white text-[11px] text-neutral-700 max-w-md truncate focus:outline-none focus:border-neutral-400"
              >
                {checkpoints.map((cp) => (
                  <option key={cp.sha} value={cp.sha}>
                    {cp.shortSha} · {cp.message}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {checkpointNotice && (
              <span className="text-[11px] text-emerald-700 font-medium">{checkpointNotice}</span>
            )}
            <button
              type="button"
              onClick={handleRestoreCheckpoint}
              disabled={restoring || !selectedSha || checkpoints.length === 0}
              className="px-2.5 py-1 rounded-lg border border-neutral-200 bg-white hover:bg-neutral-100 disabled:opacity-40 text-[11px] font-medium text-neutral-800 flex items-center gap-1"
              title="Reset workspace files to the selected checkpoint"
            >
              {restoring ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
              Restore
            </button>
          </div>
        </div>

        {/* Body split pane */}
        <div className="flex-1 flex min-h-0">
          {/* Left: Tree/List */}
          <div className="w-80 shrink-0 border-r border-neutral-200/80 flex flex-col bg-[#F9FAFB]">
            <div className="p-2.5 border-b border-neutral-200/70">
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter files (e.g. muse-export)..."
                className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 bg-white text-xs focus:outline-none focus:border-neutral-400"
              />
            </div>
            <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5 text-xs">
              {loading && files.length === 0 ? (
                <div className="py-10 flex items-center justify-center gap-2 text-neutral-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading files...
                </div>
              ) : visibleFiles.length === 0 ? (
                <div className="py-8 text-center text-neutral-400">No files found</div>
              ) : (
                visibleFiles.map((item) => {
                  const isSelected = selectedPath === item.path;
                  return (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() =>
                        item.type === 'dir' ? openInExplorer(item.path) : openFile(item.path)
                      }
                      style={{ paddingLeft: `${8 + item.depth * 12}px` }}
                      className={`w-full pr-2 py-1.5 rounded-lg flex items-center justify-between gap-2 text-left transition ${
                        isSelected
                          ? 'bg-white border border-neutral-200 shadow-xs text-neutral-900 font-medium'
                          : 'hover:bg-neutral-200/50 text-neutral-700'
                      }`}
                      title={item.path}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        {item.type === 'dir' ? (
                          <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        ) : (
                          <FileCode2 className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                        )}
                        <span className="truncate">{item.name}</span>
                      </span>
                      {item.type === 'file' && (
                        <span className="text-[10px] text-neutral-400 shrink-0">
                          {formatBytes(item.size)}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: File Preview */}
          <div className="flex-1 flex flex-col min-w-0 bg-white">
            <div className="px-4 py-2 border-b border-neutral-100 flex items-center justify-between gap-2 text-xs shrink-0">
              <span className="font-mono text-[11px] text-neutral-600 truncate">
                {selectedPath || 'Select a file on the left to preview its contents'}
              </span>
              {selectedPath && (
                <button
                  type="button"
                  onClick={copyContent}
                  className="px-2 py-1 rounded-md border border-neutral-200 hover:bg-neutral-50 text-[11px] text-neutral-600 flex items-center gap-1 shrink-0"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              )}
            </div>
            <div className="flex-1 overflow-auto p-4">
              {loadingFile ? (
                <div className="py-10 flex items-center justify-center gap-2 text-neutral-400 text-xs">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Reading file...
                </div>
              ) : selectedPath ? (
                <pre className="text-[11px] leading-relaxed font-mono text-neutral-800 whitespace-pre-wrap break-words">
                  {fileContent}
                </pre>
              ) : (
                <div className="h-full flex items-center justify-center text-neutral-400 text-xs">
                  Click any exported file (like those in <code className="mx-1 bg-neutral-100 px-1.5 py-0.5 rounded">muse-export</code>) to inspect it here.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
