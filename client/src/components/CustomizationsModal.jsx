import React from 'react';
import { X } from 'lucide-react';

export default function CustomizationsModal({
  open,
  onClose,
  globalRulesInput,
  setGlobalRulesInput,
  onSave,
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50"
      role="dialog"
      aria-modal="true"
      aria-label="Customizations (Global Rules)"
    >
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between">
          <div className="font-semibold text-sm">Customizations (Global Rules)</div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Customizations"
            className="text-neutral-400 hover:text-neutral-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 space-y-3 text-xs">
          <p className="text-neutral-500">Instructions sent to every model you use in this app:</p>
          <textarea
            rows={6}
            value={globalRulesInput}
            onChange={(e) => setGlobalRulesInput(e.target.value)}
            aria-label="Global instructions"
            className="w-full p-3 rounded-xl border border-neutral-200 focus:outline-none focus:border-neutral-400"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl border border-neutral-200 text-neutral-700"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onSave}
              className="px-4 py-2 rounded-xl bg-neutral-900 text-white font-medium"
            >
              Save rules
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
