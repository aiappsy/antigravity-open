import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  ExternalLink,
  AppWindow,
  X,
  Globe,
  Folder,
  Loader2,
} from 'lucide-react';

const DEFAULT_PREVIEW_URL = '/preview/muse-clone/index.html';

function normalizeUrlInput(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return `https://${trimmed}`;
}

function toAbsoluteUrl(raw) {
  if (!raw) return '';
  if (raw.startsWith('/')) {
    return `${window.location.origin}${raw}`;
  }
  return raw;
}

function isLocalGeneratedPreview(raw) {
  if (!raw) return false;
  if (raw.startsWith('/preview/')) return true;
  try {
    const parsed = new URL(raw);
    return parsed.origin === window.location.origin && parsed.pathname.startsWith('/preview/');
  } catch {
    return false;
  }
}

export default function PreviewPane({
  open,
  url,
  onUrlChange,
  onClose,
  width = 480,
  liveUrl = '',
  projectName = '',
}) {
  const [draftUrl, setDraftUrl] = useState(url || DEFAULT_PREVIEW_URL);
  const [frameKey, setFrameKey] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [loadError, setLoadError] = useState('');
  const webviewRef = useRef(null);

  const desktopApi = typeof window !== 'undefined' ? window.openGravityDesktop : null;
  const isElectron = Boolean(desktopApi?.isElectron);
  const activeUrl = url || DEFAULT_PREVIEW_URL;
  const resolvedUrl = toAbsoluteUrl(activeUrl);
  const useWebview = isElectron && Boolean(resolvedUrl) && !isLocalGeneratedPreview(activeUrl);

  useEffect(() => {
    if (url) {
      setDraftUrl(url);
      setLoadError('');
    }
  }, [url]);

  // Sync Electron <webview> navigation state back to toolbar & address bar
  useEffect(() => {
    if (!open || !useWebview) return undefined;
    const wv = webviewRef.current;
    if (!wv) return undefined;

    const syncNav = (navUrl) => {
      try {
        setCanGoBack(Boolean(wv.canGoBack && wv.canGoBack()));
        setCanGoForward(Boolean(wv.canGoForward && wv.canGoForward()));
      } catch {
        /* webview not ready yet */
      }
      if (navUrl && typeof navUrl === 'string') {
        setDraftUrl(navUrl);
      }
    };

    const handleStart = () => {
      setIsLoading(true);
      setLoadError('');
    };
    const handleStop = () => {
      setIsLoading(false);
      syncNav();
    };
    const handleNavigate = (e) => {
      syncNav(e.url);
    };
    const handleFail = (e) => {
      // -3 is ERR_ABORTED (normal during redirects)
      if (e.errorCode === -3) return;
      setIsLoading(false);
      setLoadError(e.errorDescription || `Failed to load ${e.validatedURL || resolvedUrl}`);
    };

    wv.addEventListener('did-start-loading', handleStart);
    wv.addEventListener('did-stop-loading', handleStop);
    wv.addEventListener('did-navigate', handleNavigate);
    wv.addEventListener('did-navigate-in-page', handleNavigate);
    wv.addEventListener('did-fail-load', handleFail);

    return () => {
      wv.removeEventListener('did-start-loading', handleStart);
      wv.removeEventListener('did-stop-loading', handleStop);
      wv.removeEventListener('did-navigate', handleNavigate);
      wv.removeEventListener('did-navigate-in-page', handleNavigate);
      wv.removeEventListener('did-fail-load', handleFail);
    };
  }, [open, useWebview, frameKey, resolvedUrl]);

  if (!open) return null;

  const navigate = (nextUrl) => {
    const target = normalizeUrlInput(nextUrl);
    if (!target) return;
    setDraftUrl(target);
    setLoadError('');
    onUrlChange(target);
    if (useWebview && webviewRef.current && !isLocalGeneratedPreview(target)) {
      try {
        webviewRef.current.loadURL(toAbsoluteUrl(target));
        return;
      } catch {
        /* fall through to remount */
      }
    }
    setFrameKey((k) => k + 1);
  };

  const handleReload = () => {
    setLoadError('');
    if (useWebview && webviewRef.current) {
      try {
        webviewRef.current.reload();
        return;
      } catch {
        /* fall through */
      }
    }
    setFrameKey((k) => k + 1);
  };

  const handleBack = () => {
    if (useWebview && webviewRef.current && canGoBack) {
      try {
        webviewRef.current.goBack();
      } catch {
        /* ignore */
      }
    }
  };

  const handleForward = () => {
    if (useWebview && webviewRef.current && canGoForward) {
      try {
        webviewRef.current.goForward();
      } catch {
        /* ignore */
      }
    }
  };

  const handleOpenNewWindow = () => {
    const target = toAbsoluteUrl(draftUrl || activeUrl);
    if (!target) return;
    if (desktopApi?.openNewWindow) {
      desktopApi.openNewWindow(target);
    } else {
      window.open(target, '_blank', 'noopener,noreferrer,width=1280,height=840');
    }
  };

  const handleOpenExternal = () => {
    const target = toAbsoluteUrl(draftUrl || activeUrl);
    if (!target) return;
    if (desktopApi?.openExternal) {
      desktopApi.openExternal(target);
    } else {
      window.open(target, '_blank', 'noopener,noreferrer');
    }
  };

  const isExternalInBrowser = !isElectron && !isLocalGeneratedPreview(activeUrl);

  return (
    <aside
      style={{ width: `${width}px` }}
      className="shrink-0 h-full border-l border-neutral-200/90 bg-white flex flex-col min-w-[320px] max-w-[65vw]"
    >
      {/* Top Preview Toolbar */}
      <div className="h-12 px-2.5 border-b border-neutral-200/80 bg-[#F9FAFB] flex items-center gap-1 shrink-0">
        {useWebview && (
          <>
            <button
              type="button"
              onClick={handleBack}
              disabled={!canGoBack}
              className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-800 disabled:opacity-35 disabled:pointer-events-none transition shrink-0"
              title="Back"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleForward}
              disabled={!canGoForward}
              className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-800 disabled:opacity-35 disabled:pointer-events-none transition shrink-0"
              title="Forward"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        <button
          type="button"
          onClick={handleReload}
          className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-800 transition shrink-0"
          title="Reload"
        >
          {isLoading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RotateCw className="w-3.5 h-3.5" />
          )}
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
            placeholder="https://github.com or /preview/muse-clone/index.html"
            className="w-full bg-transparent text-xs text-neutral-800 focus:outline-none truncate font-mono"
          />
        </form>

        <button
          type="button"
          onClick={handleOpenNewWindow}
          className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-800 transition shrink-0"
          title="Open in new window"
        >
          <AppWindow className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={handleOpenExternal}
          className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-800 transition shrink-0"
          title="Open in default browser"
        >
          <ExternalLink className="w-3.5 h-3.5" />
        </button>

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
        {liveUrl && (
          <button
            type="button"
            onClick={() => navigate(liveUrl)}
            className={`px-2 py-0.5 rounded-md border flex items-center gap-1 shrink-0 transition ${
              activeUrl === liveUrl
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'
            }`}
          >
            <Globe className="w-3 h-3" />
            {projectName ? `${projectName} (Live)` : 'Live Site'}
          </button>
        )}
        <button
          type="button"
          onClick={() => navigate(DEFAULT_PREVIEW_URL)}
          className={`px-2 py-0.5 rounded-md border flex items-center gap-1 shrink-0 transition ${
            activeUrl?.includes('/preview/muse-clone')
              ? 'bg-neutral-900 text-white border-neutral-900'
              : 'bg-neutral-50 text-neutral-600 border-neutral-200 hover:bg-neutral-100'
          }`}
        >
          <Folder className="w-3 h-3" />
          muse-clone
        </button>
        <button
          type="button"
          onClick={() => navigate('https://github.com')}
          className={`px-2 py-0.5 rounded-md border flex items-center gap-1 shrink-0 transition ${
            activeUrl?.includes('github.com')
              ? 'bg-neutral-900 text-white border-neutral-900'
              : 'bg-neutral-50 text-neutral-600 border-neutral-200 hover:bg-neutral-100'
          }`}
        >
          GitHub
        </button>
        <button
          type="button"
          onClick={() => navigate('https://console.firebase.google.com')}
          className={`px-2 py-0.5 rounded-md border flex items-center gap-1 shrink-0 transition ${
            activeUrl?.includes('console.firebase.google.com')
              ? 'bg-neutral-900 text-white border-neutral-900'
              : 'bg-neutral-50 text-neutral-600 border-neutral-200 hover:bg-neutral-100'
          }`}
        >
          Firebase
        </button>
        <button
          type="button"
          onClick={() => navigate('http://localhost:3000')}
          className={`px-2 py-0.5 rounded-md border flex items-center gap-1 shrink-0 transition ${
            activeUrl?.includes(':3000')
              ? 'bg-neutral-900 text-white border-neutral-900'
              : 'bg-neutral-50 text-neutral-600 border-neutral-200 hover:bg-neutral-100'
          }`}
        >
          OpenHands :3000
        </button>
      </div>

      {/* Browser-mode notice for external sites that block iframes */}
      {isExternalInBrowser && (
        <div className="px-3 py-1.5 bg-amber-50 border-b border-amber-200/80 text-[11px] text-amber-800 flex items-center justify-between gap-2 shrink-0">
          <span className="truncate">
            Some sites (like GitHub) block browser iframes. Use the desktop app or pop out:
          </span>
          <button
            type="button"
            onClick={handleOpenNewWindow}
            className="px-2 py-0.5 rounded bg-amber-900 text-white font-medium shrink-0 hover:bg-amber-800 transition"
          >
            New Window
          </button>
        </div>
      )}

      {/* Load error notice */}
      {loadError && (
        <div className="px-3 py-2 bg-red-50 border-b border-red-200 text-xs text-red-700 flex items-center justify-between gap-2 shrink-0">
          <span className="truncate">{loadError}</span>
          <button
            type="button"
            onClick={handleOpenNewWindow}
            className="px-2 py-0.5 rounded bg-red-700 text-white text-[11px] font-medium shrink-0 hover:bg-red-800 transition"
          >
            Open in New Window
          </button>
        </div>
      )}

      {/* Live Preview Surface */}
      <div className="flex-1 bg-white min-h-0 relative">
        {resolvedUrl ? (
          useWebview ? (
            <>
              {/* eslint-disable react/no-unknown-property */}
              <webview
                key={frameKey}
                ref={webviewRef}
                src={resolvedUrl}
                partition="persist:opengravity-browser"
                allowpopups="true"
                className="w-full h-full border-0 bg-white"
              />
              {/* eslint-enable react/no-unknown-property */}
            </>
          ) : (
            <iframe
              key={frameKey}
              src={activeUrl}
              title="Live Preview"
              className="w-full h-full border-0 bg-white"
              sandbox="allow-scripts allow-forms allow-popups allow-modals"
            />
          )
        ) : (
          <div className="h-full flex items-center justify-center text-xs text-neutral-400 p-6 text-center">
            Enter any URL above (e.g. <strong className="mx-1">github.com</strong>) or click{' '}
            <strong className="mx-1">Preview</strong> on any card to open it here.
          </div>
        )}
      </div>
    </aside>
  );
}
