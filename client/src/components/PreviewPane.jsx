import React, { useState, useEffect } from 'react';
import {
  RotateCw,
  ExternalLink,
  X,
  Globe,
  Folder,
} from 'lucide-react';

export default function PreviewPane({
  open,
  url,
  onUrlChange,
  onClose,
  width = 480,
}) {
  const [draftUrl, setDraftUrl] = useState(url || 'http://127.0.0.1:3456/preview/muse-clone/index.html');
  const [frameKey, setFrameKey] = useState(0);

  useEffect(() => {
    if (url) setDraftUrl(url);
  }, [url]);

  if (!open) return null;

  const navigate = (nextUrl) => {
    let target = (nextUrl || '').trim();
    if (!target) return;
    if (
      !target.startsWith('http://') &&
      !target.startsWith('https://') &&
      !target.startsWith('/')
    ) {
      target = `http://${target}`;
    }
    setDraftUrl(target);
    onUrlChange(target);
    setFrameKey((k) => k + 1);
  };

  return (
    <aside
      style={{ width: `${width}px` }}
      className="shrink-0 h-full border-l border-neutral-200/90 bg-white flex flex-col min-w-[320px] max-w-[65vw]"
    >
      {/* Top Preview Toolbar (mirrors Antigravity right pane) */}
      <div className="h-12 px-2.5 border-b border-neutral-200/80 bg-[#F9FAFB] flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setFrameKey((k) => k + 1)}
          className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-800 transition shrink-0"
          title="Reload preview"
        >
          <RotateCw className="w-3.5 h-3.5" />
        </button>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            navigate(draftUrl);
          }}
          className="flex-1 flex items-center gap-1.5 px-2.5 h-8 rounded-full bg-white border border-neutral-200 focus-within:border-neutral-400 transition min-w-0"
        >
          <Globe className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
          <input
            type="text"
            value={draftUrl}
            onChange={(e) => setDraftUrl(e.target.value)}
            placeholder="http://127.0.0.1:3456/preview/muse-clone/index.html"
            className="w-full bg-transparent text-xs text-neutral-800 focus:outline-none truncate font-mono"
          />
        </form>

        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-800 transition shrink-0"
          title="Open in new browser tab"
        >
          <ExternalLink className="w-3.5 h-3.5" />
        </a>

        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-800 transition shrink-0"
          title="Close preview pane"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Quick switch chips */}
      <div className="px-3 py-1.5 border-b border-neutral-100 bg-white flex items-center gap-1.5 overflow-x-auto text-[11px] shrink-0">
        <button
          type="button"
          onClick={() => navigate('http://127.0.0.1:3456/preview/muse-clone/index.html')}
          className={`px-2 py-0.5 rounded-md border flex items-center gap-1 shrink-0 transition ${
            url?.includes('/preview/muse-clone')
              ? 'bg-neutral-900 text-white border-neutral-900'
              : 'bg-neutral-50 text-neutral-600 border-neutral-200 hover:bg-neutral-100'
          }`}
        >
          <Folder className="w-3 h-3" />
          muse-clone
        </button>
        <button
          type="button"
          onClick={() => navigate('http://localhost:3000')}
          className={`px-2 py-0.5 rounded-md border flex items-center gap-1 shrink-0 transition ${
            url?.includes(':3000')
              ? 'bg-neutral-900 text-white border-neutral-900'
              : 'bg-neutral-50 text-neutral-600 border-neutral-200 hover:bg-neutral-100'
          }`}
        >
          OpenHands :3000
        </button>
      </div>

      {/* Live Preview Iframe */}
      <div className="flex-1 bg-white min-h-0 relative">
        {url ? (
          <iframe
            key={frameKey}
            src={url}
            title="Live Preview"
            className="w-full h-full border-0 bg-white"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
          />
        ) : (
          <div className="h-full flex items-center justify-center text-xs text-neutral-400 p-6 text-center">
            Enter a URL above or click <strong className="mx-1">Preview</strong> on any REA card to see your app live here.
          </div>
        )}
      </div>
    </aside>
  );
}
