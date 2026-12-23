import React from 'react';
import { X } from 'lucide-react';

export default function AddProjectModal({
  open,
  onClose,
  newProjName,
  setNewProjName,
  newProjPath,
  setNewProjPath,
  onSubmit,
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50"
      role="dialog"
      aria-modal="true"
      aria-label="Add Project Folder"
    >
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between">
          <div className="font-semibold text-sm">Add Project Folder</div>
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
            <label className="block font-medium text-neutral-700 mb-1">Name</label>
            <input
              value={newProjName}
              onChange={(e) => setNewProjName(e.target.value)}
              placeholder="e.g. my-app"
              className="w-full px-3 py-2 rounded-xl border border-neutral-200"
            />
          </div>
          <div>
            <label className="block font-medium text-neutral-700 mb-1">Local path</label>
            <input
              value={newProjPath}
              onChange={(e) => setNewProjPath(e.target.value)}
              placeholder="/path/to/your/project"
              className="w-full px-3 py-2 rounded-xl border border-neutral-200"
            />
          </div>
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
              className="px-4 py-2 rounded-xl bg-neutral-900 text-white font-medium"
            >
              Add project
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
