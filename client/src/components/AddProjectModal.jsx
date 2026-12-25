import React from 'react';
import { X, FolderOpen } from 'lucide-react';

export default function AddProjectModal({
  open,
  onClose,
  newProjName,
  setNewProjName,
  newProjPath,
  setNewProjPath,
  createIfMissing = false,
  setCreateIfMissing,
  error = '',
  onSubmit,
}) {
  if (!open) return null;

  const canBrowse = Boolean(typeof window !== 'undefined' && window.openGravityDesktop?.pickFolder);

  const handleBrowse = async () => {
    if (!canBrowse) return;
    const picked = await window.openGravityDesktop.pickFolder();
    if (picked?.path) {
      setNewProjPath(picked.path);
      if (!newProjName.trim() && picked.name) {
        setNewProjName(picked.name);
      }
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50"
      role="dialog"
      aria-modal="true"
      aria-label="Open or Add Project Folder"
    >
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between">
          <div className="font-semibold text-sm">Open / Add Project Workspace</div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Add Project Folder"
            className="text-neutral-400 hover:text-neutral-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={onSubmit} className="p-5 space-y-3 text-xs">
          <div>
            <label className="block font-medium text-neutral-700 mb-1">Local folder path</label>
            <div className="flex items-center gap-2">
              <input
                value={newProjPath}
                onChange={(e) => {
                  const v = e.target.value;
                  setNewProjPath(v);
                  if (!newProjName.trim()) {
                    const seg = v.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
                    if (seg && !/^[a-zA-Z]:$/.test(seg)) setNewProjName(seg);
                  }
                }}
                placeholder="C:\Users\...\my-project"
                className="flex-1 px-3 py-2 rounded-xl border border-neutral-200 font-mono text-[11px]"
              />
              {canBrowse && (
                <button
                  type="button"
                  onClick={handleBrowse}
                  className="px-3 py-2 rounded-xl border border-neutral-200 bg-neutral-50 hover:bg-neutral-100 text-neutral-800 font-medium flex items-center gap-1.5 shrink-0 transition"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Browse…
                </button>
              )}
            </div>
          </div>
          <div>
            <label className="block font-medium text-neutral-700 mb-1">Display name</label>
            <input
              value={newProjName}
              onChange={(e) => setNewProjName(e.target.value)}
              placeholder="e.g. salescrafter-b2b"
              className="w-full px-3 py-2 rounded-xl border border-neutral-200"
            />
          </div>
          {typeof setCreateIfMissing === 'function' && (
            <label className="flex items-center gap-2 text-neutral-600 select-none cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(createIfMissing)}
                onChange={(e) => setCreateIfMissing(e.target.checked)}
                className="rounded border-neutral-300"
              />
              Create folder automatically if it does not exist yet
            </label>
          )}
          {error && (
            <div className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-red-700">
              {error}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl border border-neutral-200 text-neutral-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white font-medium transition"
            >
              Open workspace
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
