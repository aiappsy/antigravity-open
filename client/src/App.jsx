import React, { useState, useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { maxEventId, summarizeEvents } from './lib/openhandsEvents.js';
import ReaModal from './components/ReaModal.jsx';
import FilesModal from './components/FilesModal.jsx';
import PreviewPane from './components/PreviewPane.jsx';
import DeployModal from './components/DeployModal.jsx';
import TregModal from './components/TregModal.jsx';
import ApprovalCard from './components/ApprovalCard.jsx';
import {
  Plus,
  SearchCode,
  PanelRight,
  Wrench,
  SlidersHorizontal,
  Folder,
  Settings,
  ChevronDown,
  ChevronRight,
  Shield,
  Send,
  PanelLeft,
  Trash2,
  Terminal,
  FileCode2,
  CheckCircle2,
  Loader2,
  Sparkles,
  Activity,
  X,
  KeyRound,
  Cpu,
  RefreshCw,
  AlertCircle,
  Square,
} from 'lucide-react';

function formatCost(usd, currency = 'USD', nokRate = 10.8) {
  const val = usd || 0;
  if (currency === 'NOK') {
    const nok = val * nokRate;
    if (nok < 0.01 && nok > 0) return '< 0.01 kr';
    return `${nok.toFixed(2)} kr`;
  }
  if (currency === 'EUR') {
    const eur = val * 0.92;
    if (eur < 0.001 && eur > 0) return '< €0.001';
    return `€${eur < 0.01 ? eur.toFixed(4) : eur.toFixed(2)}`;
  }
  if (val < 0.001 && val > 0) return '< $0.001';
  return `$${val < 0.01 ? val.toFixed(4) : val.toFixed(2)}`;
}

function formatNok(usd, rate = 10.8) {
  return formatCost(usd, 'USD', rate);
}

function timeAgo(ts) {
  if (!ts) return '';
  const diff = Math.floor((Date.now() - ts) / 1000);
  if (diff < 60) return 'now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

function ToolCard({ tool }) {
  const [open, setOpen] = useState(false);
  const isRunning = tool.status === 'running';
  return (
    <div className="my-2 rounded-xl border border-neutral-200 bg-neutral-50/80 text-xs overflow-hidden">
      <button
        onClick={() => setOpen(!open)}
        className="w-full flex items-center justify-between px-3 py-2 hover:bg-neutral-100/80 transition text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          {isRunning ? (
            <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          )}
          {tool.name === 'run_command' ? (
            <Terminal className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
          ) : (
            <FileCode2 className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
          )}
          <span className="font-medium text-neutral-800 flex items-center gap-1.5">
            {tool.name?.startsWith('rea__') && (
              <span className="text-[9px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 font-semibold uppercase tracking-wide">
                REA
              </span>
            )}
            {tool.name?.startsWith('treg__') && (
              <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold uppercase tracking-wide">
                TREG
              </span>
            )}
            {['github_push', 'firebase_list_sites', 'firebase_deploy_isolated'].includes(tool.name) && (
              <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold uppercase tracking-wide">
                DEPLOY
              </span>
            )}
            {tool.name?.startsWith('rea__')
              ? tool.name.slice(5)
              : tool.name?.startsWith('treg__')
                ? tool.name.slice(6)
                : tool.name}
          </span>
          <span className="text-neutral-500 truncate">
            {tool.args?.relativePath || tool.args?.command || tool.args?.subpath || ''}
          </span>
        </div>
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
        )}
      </button>
      {open && (
        <div className="px-3 pb-3 pt-1 border-t border-neutral-200/70 space-y-2">
          <div>
            <div className="text-[11px] font-medium text-neutral-400 mb-1">Parametere</div>
            <pre className="bg-white border border-neutral-200 rounded-lg p-2 overflow-x-auto text-[11px] text-neutral-700">
              {JSON.stringify(tool.args || {}, null, 2)}
            </pre>
          </div>
          {tool.result !== undefined && (
            <div>
              <div className="text-[11px] font-medium text-neutral-400 mb-1">Resultat</div>
              <pre className="bg-white border border-neutral-200 rounded-lg p-2 overflow-x-auto max-h-48 text-[11px] text-neutral-700 whitespace-pre-wrap">
                {String(tool.result)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [appState, setAppState] = useState(null);
  const [models, setModels] = useState([]);
  const [openHandsStatus, setOpenHandsStatus] = useState({ online: false, checking: true });

  const [activeConvId, setActiveConvId] = useState(null);
  const [activeProjectId, setActiveProjectId] = useState('default-workspace');
  const [selectedModel, setSelectedModel] = useState('deepseek/deepseek-chat-v3-0324');
  const [autoModel, setAutoModel] = useState(true);
  const [engine, setEngine] = useState('openrouter'); // 'openhands' | 'openrouter'
  const [approvalMode, setApprovalMode] = useState('ask');

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [streamingMsg, setStreamingMsg] = useState(null);
  const [errorBanner, setErrorBanner] = useState('');

  // Menus & Modals
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [newProjOpen, setNewProjOpen] = useState(false);
  const [advisorOpen, setAdvisorOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncTab, setSyncTab] = useState('conversations');
  const [syncData, setSyncData] = useState(null);
  const [syncLoading, setSyncLoading] = useState(false);
  const [syncSearch, setSyncSearch] = useState('');
  const [syncNotice, setSyncNotice] = useState('');
  const [reaOpen, setReaOpen] = useState(false);
  const [reaStatus, setReaStatus] = useState(null);
  const [reaLoading, setReaLoading] = useState(false);
  const [reaError, setReaError] = useState('');
  const [filesOpen, setFilesOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('http://127.0.0.1:3456/preview/muse-clone/index.html');
  const [previewWidth, setPreviewWidth] = useState(500);
  const [savedApps, setSavedApps] = useState([]);
  const [deployFolder, setDeployFolder] = useState(null);
  const [tregOpen, setTregOpen] = useState(false);
  const [tregStatus, setTregStatus] = useState(null);
  const [pendingApproval, setPendingApproval] = useState(null);

  const handleApprovalDecision = async (approvalId, approved) => {
    setPendingApproval(null);
    await fetch(`/api/approvals/${approvalId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approved }),
    }).catch(() => {});
  };

  const loadTregStatus = async () => {
    try {
      const r = await fetch('/api/treg/status').then((res) => res.json());
      setTregStatus(r);
    } catch {}
  };

  const loadSavedApps = async (projId) => {
    try {
      const r = await fetch(
        `/api/workspace/saved-apps?projectId=${encodeURIComponent(projId || activeProjectId || '')}`
      ).then((res) => res.json());
      setSavedApps(r.apps || []);
    } catch {}
  };

  const openInPreview = (url) => {
    setPreviewUrl(url);
    setPreviewOpen(true);
  };

  const startPreviewResize = (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = previewWidth;
    const onMove = (moveEvent) => {
      const next = Math.min(Math.max(startWidth + (startX - moveEvent.clientX), 320), Math.floor(window.innerWidth * 0.65));
      setPreviewWidth(next);
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  // Settings form state
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [manualModelId, setManualModelId] = useState('');
  const [advisorTask, setAdvisorTask] = useState('');
  const [advisorPreset, setAdvisorPreset] = useState('daglig');
  const [advisorLoading, setAdvisorLoading] = useState(false);
  const [advisorResult, setAdvisorResult] = useState(null);
  const [strategyResult, setStrategyResult] = useState(null);
  const [strategyLoading, setStrategyLoading] = useState(false);

  const handleCheckStrategy = async (ideaText) => {
    setStrategyLoading(true);
    try {
      const r = await fetch('/api/advisor/strategy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idea: ideaText !== undefined ? ideaText : advisorTask }),
      }).then((res) => res.json());
      if (r.ok) setStrategyResult(r);
    } finally {
      setStrategyLoading(false);
    }
  };
  const [ohUrlInput, setOhUrlInput] = useState('http://localhost:3000');
  const [globalRulesInput, setGlobalRulesInput] = useState('');
  const [newProjName, setNewProjName] = useState('');
  const [newProjPath, setNewProjPath] = useState('');
  const [saveNotice, setSaveNotice] = useState('');
  const [testingKey, setTestingKey] = useState(false);
  const [keyTestResult, setKeyTestResult] = useState(null);
  const [importedCount, setImportedCount] = useState(0);
  const [modelsUpdatedAt, setModelsUpdatedAt] = useState(null);
  const [importingModels, setImportingModels] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [testingModelId, setTestingModelId] = useState(null);
  const [modelTestResults, setModelTestResults] = useState({});
  const [deployingModelId, setDeployingModelId] = useState(null);

  const handleTestKey = async () => {
    setTestingKey(true);
    setKeyTestResult(null);
    try {
      const r = await fetch('/api/test-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ openRouterApiKey: apiKeyInput.trim() || undefined }),
      });
      const data = await r.json();
      setKeyTestResult(data);
    } catch (err) {
      setKeyTestResult({ ok: false, error: err.message });
    } finally {
      setTestingKey(false);
    }
  };

  const handleImportModels = async () => {
    setImportingModels(true);
    setSaveNotice('');
    try {
      const r = await fetch('/api/models/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ openRouterApiKey: apiKeyInput.trim() || undefined }),
      });
      const data = await r.json();
      if (!r.ok || !data.ok) {
        setErrorBanner(data.error || 'Import av modeller feilet');
      } else {
        setModels(data.models || []);
        setImportedCount(data.importedCount || 0);
        setModelsUpdatedAt(data.modelsUpdatedAt || Date.now());
        setSaveNotice(`Importerte og lagret ${data.importedCount} modeller fra OpenRouter!`);
      }
    } catch (err) {
      setErrorBanner(err.message);
    } finally {
      setImportingModels(false);
    }
  };

  const handleTestModel = async (modelId, e) => {
    e?.stopPropagation();
    setTestingModelId(modelId);
    try {
      const r = await fetch('/api/models/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelId }),
      });
      const data = await r.json();
      setModelTestResults((prev) => ({ ...prev, [modelId]: data }));
    } catch (err) {
      setModelTestResults((prev) => ({ ...prev, [modelId]: { ok: false, error: err.message } }));
    } finally {
      setTestingModelId(null);
    }
  };

  const handleDeployModel = async (modelId, e) => {
    e?.stopPropagation();
    setDeployingModelId(modelId);
    try {
      const r = await fetch('/api/models/deploy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelId }),
      });
      const data = await r.json();
      if (data.ok) {
        setSelectedModel(modelId);
        await loadState();
      }
    } finally {
      setDeployingModelId(null);
    }
  };

  const handleGetAdvice = async (presetOverride, taskOverride) => {
    const chosenPreset = presetOverride !== undefined ? presetOverride : advisorPreset;
    const chosenTask = taskOverride !== undefined ? taskOverride : advisorTask;
    setAdvisorPreset(chosenPreset);
    setAdvisorLoading(true);
    try {
      const r = await fetch('/api/models/recommend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preset: chosenPreset, task: chosenTask }),
      });
      const data = await r.json();
      if (data.ok) setAdvisorResult(data);
    } finally {
      setAdvisorLoading(false);
    }
  };

  const loadAntigravitySync = async () => {
    setSyncLoading(true);
    setSyncNotice('');
    try {
      const r = await fetch('/api/antigravity/summary').then((res) => res.json());
      setSyncData(r);
    } finally {
      setSyncLoading(false);
    }
  };

  const handleImportAgyConv = async (agyId) => {
    const r = await fetch(`/api/antigravity/conversations/${agyId}/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: activeProjectId }),
    }).then((res) => res.json());
    if (r.ok && r.conversation) {
      await loadState();
      setActiveConvId(r.conversation.id);
      setSyncOpen(false);
    }
  };

  const handleAttachAgyProject = async (proj) => {
    const r = await fetch('/api/antigravity/projects/attach', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: proj.name, path: proj.path }),
    }).then((res) => res.json());
    if (r.ok && r.project) {
      await loadState();
      setActiveProjectId(r.project.id);
      setSyncNotice(`Koblet til prosjektet "${proj.name}" — begge appene deler nå mappen!`);
    }
  };

  const handleSyncAgyRules = async () => {
    const r = await fetch('/api/antigravity/sync-rules', { method: 'POST' }).then((res) => res.json());
    if (r.ok) {
      await loadState();
      setSyncNotice(`Synkroniserte globale regler fra Antigravity (${r.length} tegn)!`);
    } else {
      setSyncNotice(r.error || 'Fant ingen globale regler i ~/.gemini/GEMINI.md');
    }
  };

  const messagesEndRef = useRef(null);
  const modelMenuRef = useRef(null);
  const chatAbortRef = useRef(null);

  const handleStopStreaming = () => {
    if (chatAbortRef.current) {
      chatAbortRef.current.abort();
      chatAbortRef.current = null;
    }
    setPendingApproval(null);
    setStreamingMsg(null);
    setSending(false);
  };

  const loadState = async () => {
    try {
      const [stateRes, modelsRes] = await Promise.all([
        fetch('/api/state').then((r) => r.json()),
        fetch('/api/models').then((r) => r.json()),
      ]);
      setAppState(stateRes);
      setModels(modelsRes.models || []);
      setImportedCount(modelsRes.importedCount || 0);
      setModelsUpdatedAt(modelsRes.modelsUpdatedAt || null);
      setSelectedModel(stateRes.settings?.defaultModel || 'deepseek/deepseek-chat-v3-0324');
      setEngine(stateRes.settings?.engine || 'openrouter');
      setApprovalMode(stateRes.settings?.approvalMode || 'ask');
      setOhUrlInput(stateRes.settings?.openHandsUrl || 'http://localhost:3000');
      setGlobalRulesInput(stateRes.customizations?.globalRules || '');
      if (stateRes.projects?.[0] && !activeProjectId) {
        setActiveProjectId(stateRes.projects[0].id);
      }
    } catch (e) {
      setErrorBanner('Kunne ikke kontakte lokal bridge-server (port 3456).');
    }
  };

  const checkOpenHands = async () => {
    setOpenHandsStatus((s) => ({ ...s, checking: true }));
    try {
      const r = await fetch('/api/openhands/health').then((res) => res.json());
      setOpenHandsStatus({ online: Boolean(r.online), checking: false, url: r.url });
    } catch {
      setOpenHandsStatus({ online: false, checking: false });
    }
  };

  const loadReaStatus = async () => {
    try {
      const r = await fetch('/api/rea/status').then((res) => res.json());
      setReaStatus(r);
    } catch {}
  };

  const handleReaConnect = async (customPath) => {
    setReaLoading(true);
    setReaError('');
    try {
      const res = await fetch('/api/rea/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reaPath: customPath }),
      });
      const data = await res.json();
      setReaStatus(data);
      if (!res.ok || data.ok === false) {
        setReaError(data.error || 'Could not start REA MCP server.');
      }
    } catch (err) {
      setReaError(err.message);
    } finally {
      setReaLoading(false);
    }
  };

  const handleReaDisconnect = async () => {
    setReaLoading(true);
    setReaError('');
    try {
      const data = await fetch('/api/rea/disconnect', { method: 'POST' }).then((r) => r.json());
      setReaStatus(data);
    } finally {
      setReaLoading(false);
    }
  };

  const handleReaToggleSkill = async (enabled) => {
    const data = await fetch('/api/rea/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reaSkillEnabled: enabled }),
    }).then((r) => r.json());
    setReaStatus(data);
  };

  const handleReaSavePath = async (reaPath) => {
    const data = await fetch('/api/rea/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reaPath }),
    }).then((r) => r.json());
    setReaStatus(data);
  };

  const handleReaChangeCategory = async (reaCategory) => {
    const data = await fetch('/api/rea/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reaCategory }),
    }).then((r) => r.json());
    setReaStatus(data);
  };

  const handleReaLaunchBrowser = async (url) => {
    setReaError('');
    try {
      const res = await fetch('/api/rea/browser/launch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        setReaError(data.error || 'Could not launch Chrome/Edge debug browser.');
      } else {
        await loadReaStatus();
      }
    } catch (err) {
      setReaError(err.message);
    }
  };

  useEffect(() => {
    loadState();
    checkOpenHands();
    loadReaStatus();
    loadTregStatus();
    loadSavedApps();
    const interval = setInterval(checkOpenHands, 15000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeConvId, appState?.conversations, streamingMsg]);

  useEffect(() => {
    const handler = (e) => {
      if (modelMenuRef.current && !modelMenuRef.current.contains(e.target)) {
        setModelMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const activeConv = appState?.conversations?.find((c) => c.id === activeConvId) || null;
  const activeModelObj = models.find((m) => m.id === selectedModel) || {
    id: selectedModel,
    name: selectedModel.split('/').pop(),
    tier: 'Custom',
  };
  const nokRate = appState?.settings?.nokRate || 10.8;

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setSaveNotice('');
    const payload = {
      openHandsUrl: ohUrlInput,
      defaultModel: selectedModel,
      engine,
      approvalMode,
    };
    if (apiKeyInput.trim()) {
      payload.openRouterApiKey = apiKeyInput.trim();
    } else {
      payload.openRouterApiKey = '__KEEP__';
    }
    const r = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then((res) => res.json());

    setApiKeyInput('');
    await loadState();
    await checkOpenHands();
    setSaveNotice(
      r.openHandsSynced
        ? 'Lagret og synkronisert med OpenHands!'
        : 'Lagret lokalt! (OpenHands synkroniseres automatisk når Docker kjører.)'
    );
  };

  const handleSaveCustomizations = async () => {
    await fetch('/api/customizations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ globalRules: globalRulesInput }),
    });
    await loadState();
    setCustomOpen(false);
  };

  const handleAddProject = async (e) => {
    e.preventDefault();
    if (!newProjName.trim() || !newProjPath.trim()) return;
    const proj = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newProjName.trim(), path: newProjPath.trim() }),
    }).then((r) => r.json());
    setNewProjName('');
    setNewProjPath('');
    setNewProjOpen(false);
    setActiveProjectId(proj.id);
    await loadState();
  };

  const handleDeleteConv = async (id, e) => {
    e.stopPropagation();
    await fetch(`/api/conversations/${id}`, { method: 'DELETE' });
    if (activeConvId === id) setActiveConvId(null);
    await loadState();
  };

  const handleSend = async () => {
    const text = input.trim();
    if (!text || sending) return;
    setErrorBanner('');

    if (!appState?.settings?.hasApiKey) {
      setSettingsOpen(true);
      setErrorBanner('Legg inn din OpenRouter API-nøkkel i Settings for å starte.');
      return;
    }

    // If user selected OpenHands engine, check if OpenHands is running
    if (engine === 'openhands' && !openHandsStatus.online) {
      setErrorBanner(
        'OpenHands-motoren kjører ikke på localhost:3000 ennå. Start Docker Desktop + start-openhands.ps1, eller bytt til "OpenRouter Direct" øverst for å bruke agenten med én gang!'
      );
      return;
    }

    setInput('');
    setSending(true);

    if (engine === 'openhands') {
      const ohModel = `openhands/${selectedModel}`;
      let ohId = activeConv?.openHandsId;
      let turn = { tools: [], text: '', finished: false };
      let committed = false;
      try {
        let afterId = -1;
        if (!ohId) {
          const res = await fetch('/api/openhands/conversations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ initialMessage: text, model: selectedModel, projectId: activeProjectId }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'OpenHands svarte med feil');
          ohId = data.conversation_id || data.id;
          // Remember the session: the server stored a local conversation that carries openHandsId.
          if (data.localConversationId) setActiveConvId(data.localConversationId);
        } else {
          // The events endpoint returns the whole history, so note where it ends now;
          // otherwise the previous turn's "finished" event would end this turn instantly.
          afterId = await fetch(`/api/openhands/conversations/${ohId}/events`)
            .then((r) => r.json())
            .then(maxEventId)
            .catch(() => -1);
          const res = await fetch(`/api/openhands/conversations/${ohId}/message`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ message: text }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || 'Kunne ikke sende melding til OpenHands');
          }
        }

        setStreamingMsg({ role: 'assistant', userPreview: text, content: '', tools: [], model: ohModel });

        // Poll OpenHands event stream until agent finishes or times out (90 x 2 s = 3 min)
        for (let poll = 0; poll < 90 && !turn.finished; poll++) {
          await new Promise((r) => setTimeout(r, 2000));
          const evRes = await fetch(`/api/openhands/conversations/${ohId}/events`).then((r) =>
            r.json()
          );
          turn = summarizeEvents(evRes, afterId);
          setStreamingMsg({ role: 'assistant', userPreview: text, content: turn.text, tools: turn.tools, model: ohModel });
        }

        if (!turn.finished) {
          setErrorBanner(
            'OpenHands er ikke ferdig etter 3 minutter. Svaret under kan være ufullstendig. Send en ny melding for å fortsette samtalen.'
          );
        }
      } catch (err) {
        setErrorBanner(err.message);
      } finally {
        // Save whatever the agent produced so it survives reloads and shows in the sidebar.
        if (ohId && (turn.text || turn.tools.length)) {
          try {
            const cr = await fetch(`/api/openhands/conversations/${ohId}/commit`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ content: turn.text, tools: turn.tools, model: ohModel }),
            });
            committed = cr.ok;
            if (!cr.ok) setErrorBanner('Kunne ikke lagre OpenHands-svaret lokalt.');
          } catch {
            setErrorBanner('Kunne ikke lagre OpenHands-svaret lokalt.');
          }
        }
        // Refresh only the conversation list (loadState() would also reset engine/model pickers).
        try {
          setAppState(await fetch('/api/state').then((r) => r.json()));
        } catch {}
        // Keep the live bubble if saving failed, so the reply is not lost from the screen.
        if (committed || !(turn.text || turn.tools.length)) setStreamingMsg(null);
        setSending(false);
      }
      return;
    }

    // Direct OpenRouter Agent Mode (SSE streaming + real workspace tools)
    const tempConvId = activeConvId || `conv_${Date.now()}`;
    setStreamingMsg({
      role: 'assistant',
      userPreview: text,
      content: '',
      tools: [],
      model: selectedModel,
    });

    try {
      const controller = new AbortController();
      chatAbortRef.current = controller;
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          conversationId: tempConvId,
          projectId: activeProjectId,
          message: text,
          model: selectedModel,
          autoModel,
        }),
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || 'Noe gikk galt med OpenRouter-kallet');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';

        for (const chunk of chunks) {
          if (!chunk.startsWith('data: ')) continue;
          const evt = JSON.parse(chunk.slice(6));
          if (evt.type === 'conversation') {
            setActiveConvId(evt.conversationId);
            if (evt.routedModel) {
              setStreamingMsg((prev) =>
                prev ? { ...prev, model: evt.routedModel, routeReason: evt.routeReason } : prev
              );
            }
          } else if (evt.type === 'approval_request') {
            setPendingApproval({
              id: evt.id,
              name: evt.name,
              args: evt.args,
            });
          } else if (evt.type === 'tool_start') {
            setStreamingMsg((prev) => ({
              ...prev,
              tools: [...(prev?.tools || []), { id: evt.id, name: evt.name, args: evt.args, status: 'running' }],
            }));
          } else if (evt.type === 'tool_done') {
            setStreamingMsg((prev) => ({
              ...prev,
              tools: (prev?.tools || []).map((t) =>
                t.id === evt.id ? { ...t, result: evt.result, status: 'done' } : t
              ),
            }));
          } else if (evt.type === 'delta') {
            setStreamingMsg((prev) => ({
              ...prev,
              content: (prev?.content || '') + evt.text,
            }));
          } else if (evt.type === 'error') {
            setErrorBanner(evt.message);
          }
        }
      }

      await loadState();
    } catch (err) {
      if (err?.name !== 'AbortError') {
        setErrorBanner(err.message);
      }
    } finally {
      chatAbortRef.current = null;
      setStreamingMsg(null);
      setPendingApproval(null);
      setSending(false);
    }
  };

  const groupedModels = models.reduce((acc, m) => {
    if (!acc[m.tier]) acc[m.tier] = [];
    acc[m.tier].push(m);
    return acc;
  }, {});

  return (
    <div className="h-screen w-screen flex bg-white text-neutral-900 overflow-hidden select-none">
      {/* ---------- LEFT SIDEBAR (Antigravity Style) ---------- */}
      {sidebarOpen && (
        <aside className="w-[264px] shrink-0 bg-[#F9FAFB] border-r border-neutral-200/80 flex flex-col justify-between">
          <div className="flex flex-col min-h-0 flex-1">
            {/* Top Brand Bar */}
            <div className="h-12 px-3.5 flex items-center justify-between border-b border-neutral-200/60">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-md bg-neutral-900 text-white flex items-center justify-center font-bold text-xs tracking-tighter">
                  A
                </div>
                <span className="font-semibold text-sm tracking-tight text-neutral-900">
                  Antigravity Open
                </span>
              </div>
              <button
                onClick={() => setSidebarOpen(false)}
                className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-200/60 transition"
                title="Skjul sidepanel"
              >
                <PanelLeft className="w-4 h-4" />
              </button>
            </div>

            {/* Primary Nav */}
            <div className="p-2.5 space-y-0.5">
              <button
                onClick={() => {
                  setActiveConvId(null);
                  setErrorBanner('');
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium text-neutral-800 hover:bg-neutral-200/60 transition"
              >
                <Plus className="w-4 h-4 text-neutral-600" />
                New Conversation
              </button>
              <button
                onClick={() => setCustomOpen(true)}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-neutral-700 hover:bg-neutral-200/60 transition"
              >
                <SlidersHorizontal className="w-4 h-4 text-neutral-500" />
                Customizations
              </button>
              <button
                onClick={() => {
                  setAdvisorOpen(true);
                  if (!advisorResult) handleGetAdvice('daglig', '');
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-neutral-700 hover:bg-neutral-200/60 transition"
              >
                <span className="flex items-center gap-2.5">
                  <Sparkles className="w-4 h-4 text-blue-600" />
                  <span>App Architect</span>
                </span>
              </button>
              <button
                onClick={() => {
                  setSyncOpen(true);
                  loadAntigravitySync();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-neutral-700 hover:bg-neutral-200/60 transition"
              >
                <RefreshCw className="w-4 h-4 text-emerald-600" />
                Antigravity Sync
              </button>
              <button
                onClick={() => {
                  setReaOpen(true);
                  loadReaStatus();
                }}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-sm text-neutral-700 hover:bg-neutral-200/60 transition"
              >
                <span className="flex items-center gap-2.5">
                  <SearchCode className="w-4 h-4 text-indigo-600" />
                  <span>REA</span>
                </span>
                <span className="flex items-center gap-1.5 text-[10px] font-medium text-neutral-500">
                  {reaStatus?.connected ? `${reaStatus.activeToolCount ?? reaStatus.toolCount}` : ''}
                  <span
                    className={`w-2 h-2 rounded-full ${
                      reaStatus?.connected ? 'bg-emerald-500' : 'bg-neutral-300'
                    }`}
                  />
                </span>
              </button>
              <button
                onClick={() => {
                  setTregOpen(true);
                  loadTregStatus();
                }}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-sm text-neutral-700 hover:bg-neutral-200/60 transition"
              >
                <span className="flex items-center gap-2.5">
                  <Wrench className="w-4 h-4 text-amber-600" />
                  <span>Treg Tools</span>
                </span>
                <span className="flex items-center gap-1.5 text-[10px] font-medium text-neutral-500">
                  {tregStatus?.enabled ? '5' : ''}
                  <span
                    className={`w-2 h-2 rounded-full ${
                      tregStatus?.enabled ? 'bg-emerald-500' : 'bg-neutral-300'
                    }`}
                  />
                </span>
              </button>
            </div>

            {/* Projects & Conversations */}
            <div className="px-3.5 pt-3 pb-1 flex items-center justify-between">
              <span className="text-[11px] font-medium uppercase tracking-wider text-neutral-400">
                Projects
              </span>
              <button
                onClick={() => setNewProjOpen(true)}
                className="text-neutral-400 hover:text-neutral-700 p-0.5 rounded"
                title="Legg til prosjektmappe"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-2 pb-4 space-y-2">
              {(appState?.projects || []).map((proj) => {
                const projConvs = (appState?.conversations || []).filter(
                  (c) => c.projectId === proj.id
                );
                const isActiveProj = activeProjectId === proj.id;
                return (
                  <div key={proj.id}>
                    <button
                      onClick={() => setActiveProjectId(proj.id)}
                      className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs font-medium transition ${
                        isActiveProj
                          ? 'text-neutral-900 bg-neutral-200/50'
                          : 'text-neutral-600 hover:bg-neutral-200/40'
                      }`}
                    >
                      <Folder className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                      <span className="truncate">{proj.name}</span>
                    </button>

                    <div className="mt-0.5 pl-4 space-y-0.5">
                      {projConvs.map((c) => (
                        <div
                          key={c.id}
                          onClick={() => setActiveConvId(c.id)}
                          className={`group flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs cursor-pointer transition ${
                            activeConvId === c.id
                              ? 'bg-white shadow-xs border border-neutral-200/80 text-neutral-900 font-medium'
                              : 'text-neutral-600 hover:bg-neutral-200/50'
                          }`}
                        >
                          <span className="truncate">{c.title}</span>
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-[10px] text-neutral-400 group-hover:hidden">
                              {timeAgo(c.updatedAt)}
                            </span>
                            <button
                              onClick={(e) => handleDeleteConv(c.id, e)}
                              className="hidden group-hover:block text-neutral-400 hover:text-red-500"
                              title="Slett samtale"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Sidebar Footer: OpenHands Status + Settings */}
          <div className="p-2.5 border-t border-neutral-200/70 space-y-1.5">
            <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white border border-neutral-200/80 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    openHandsStatus.online ? 'bg-emerald-500' : 'bg-amber-400'
                  }`}
                />
                <span className="text-neutral-700 truncate">
                  OpenHands {openHandsStatus.online ? 'Tilkoblet' : 'Av (Docker)'}
                </span>
              </div>
              <button
                onClick={checkOpenHands}
                className="text-neutral-400 hover:text-neutral-700"
                title="Sjekk OpenHands-status"
              >
                <RefreshCw
                  className={`w-3 h-3 ${openHandsStatus.checking ? 'animate-spin' : ''}`}
                />
              </button>
            </div>

            <button
              onClick={() => setSettingsOpen(true)}
              className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-sm text-neutral-700 hover:bg-neutral-200/60 transition"
            >
              <span className="flex items-center gap-2.5">
                <Settings className="w-4 h-4 text-neutral-500" />
                Settings
              </span>
              {!appState?.settings?.hasApiKey && (
                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                  Missing key
                </span>
              )}
            </button>
          </div>
        </aside>
      )}

      {/* ---------- MAIN CONTENT CANVAS ---------- */}
      <main className="flex-1 flex flex-col min-w-0 bg-white">
        {/* Top Header */}
        <header className="h-12 px-4 border-b border-neutral-200/70 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {!sidebarOpen && (
              <button
                onClick={() => setSidebarOpen(true)}
                className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 transition"
              >
                <PanelLeft className="w-4 h-4" />
              </button>
            )}
            <h1 className="text-sm font-medium text-neutral-800 truncate">
              {activeConv?.title || 'New Conversation'}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            {/* Engine Switcher */}
            <div className="flex items-center bg-neutral-100 p-0.5 rounded-lg text-xs">
              <button
                onClick={() => setEngine('openrouter')}
                className={`px-2.5 py-1 rounded-md font-medium transition ${
                  engine === 'openrouter'
                    ? 'bg-white text-neutral-900 shadow-xs'
                    : 'text-neutral-500 hover:text-neutral-800'
                }`}
              >
                OpenRouter Direct
              </button>
              <button
                onClick={() => setEngine('openhands')}
                className={`px-2.5 py-1 rounded-md font-medium transition flex items-center gap-1.5 ${
                  engine === 'openhands'
                    ? 'bg-white text-neutral-900 shadow-xs'
                    : 'text-neutral-500 hover:text-neutral-800'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    openHandsStatus.online ? 'bg-emerald-500' : 'bg-amber-400'
                  }`}
                />
                OpenHands
              </button>
            </div>

            {/* Workspace Files Button */}
            <button
              onClick={() => setFilesOpen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-neutral-200 hover:bg-neutral-50 text-xs text-neutral-700 transition"
              title="Browse workspace & exported REA files"
            >
              <Folder className="w-3.5 h-3.5 text-blue-600" />
              <span className="font-medium">Files</span>
            </button>

            {/* Live Cost Pill */}
            <button
              onClick={() => setUsageOpen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-neutral-200 hover:bg-neutral-50 text-xs text-neutral-700 transition whitespace-nowrap shrink-0"
              title="View detailed usage & cost"
            >
              <Activity className="w-3.5 h-3.5 text-emerald-600" />
              <span className="font-medium">
                {formatCost(appState?.usage?.totalCostUsd || 0, appState?.settings?.currency || 'USD', nokRate)}
              </span>
            </button>

            {/* Right-Side Preview Pane Toggle */}
            <button
              onClick={() => setPreviewOpen((v) => !v)}
              className={`p-1.5 rounded-lg border transition shrink-0 ${
                previewOpen
                  ? 'bg-neutral-900 text-white border-neutral-900'
                  : 'border-neutral-200 text-neutral-600 hover:bg-neutral-50'
              }`}
              title={previewOpen ? 'Hide preview pane' : 'Open right-side preview pane'}
            >
              <PanelRight className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Error / Status Banner */}
        {errorBanner && (
          <div className="mx-auto mt-3 max-w-3xl w-full px-4">
            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>{errorBanner}</span>
              </div>
              <button onClick={() => setErrorBanner('')} className="text-amber-700 hover:text-amber-950">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Messages Feed */}
        <div className="flex-1 overflow-y-auto px-4 py-6 select-text">
          <div className="max-w-3xl mx-auto space-y-6">
            {!activeConv && !streamingMsg && (
              <div className="pt-14 pb-8 text-center space-y-6">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-neutral-900 text-white flex items-center justify-center shadow-sm">
                  <Sparkles className="w-6 h-6" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-xl font-semibold text-neutral-900">
                    Antigravity Open — Inspect. Build. Ship for pennies.
                  </h2>
                  <p className="text-sm text-neutral-500 max-w-md mx-auto">
                    Auto-routed OpenRouter models, evidence-first REA reverse engineering, 4,500+ Treg
                    data/media tools, and isolated multi-site deploys.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 max-w-2xl mx-auto text-left pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setReaOpen(true);
                      loadReaStatus();
                    }}
                    className="p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/40 hover:bg-indigo-50 transition text-left"
                  >
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-indigo-600 mb-1">
                      Step 1 · Inspect
                    </div>
                    <div className="text-xs font-semibold text-neutral-900 mb-0.5">
                      Reverse-Engineer with REA
                    </div>
                    <div className="text-[11px] text-neutral-600">
                      Open a live site/app &amp; automatically save findings locally.
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => openInPreview('http://127.0.0.1:3456/preview/muse-clone/index.html')}
                    className="p-3.5 rounded-xl border border-neutral-200 bg-white hover:border-neutral-300 hover:bg-neutral-50 transition text-left"
                  >
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-blue-600 mb-1">
                      Step 2 · Preview
                    </div>
                    <div className="text-xs font-semibold text-neutral-900 mb-0.5">
                      Open Right-Side Preview
                    </div>
                    <div className="text-[11px] text-neutral-600">
                      See your saved clone live right beside this chat.
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setInput(
                        'Build the full React app in workspace/muse-app using the saved findings in workspace/muse-clone and workspace/muse-export (do NOT re-inspect the live browser). Include /, /thread, /goals, and /library.'
                      )
                    }
                    className="p-3.5 rounded-xl border border-neutral-200 bg-white hover:border-neutral-300 hover:bg-neutral-50 transition text-left"
                  >
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-600 mb-1">
                      Step 3 · Build
                    </div>
                    <div className="text-xs font-semibold text-neutral-900 mb-0.5">
                      Build Full App
                    </div>
                    <div className="text-[11px] text-neutral-600">
                      Turn saved REA findings into a working multi-view app.
                    </div>
                  </button>
                </div>

                {savedApps.length > 0 && (
                  <div className="max-w-2xl mx-auto text-left pt-2 space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400 px-1">
                      Your Saved REA Projects
                    </div>
                    <div className="space-y-2">
                      {savedApps.map((appItem) => (
                        <div
                          key={appItem.folder}
                          className="p-3.5 rounded-xl border border-neutral-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs font-semibold text-neutral-900">
                              <Folder className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                              <span>workspace/{appItem.folder}</span>
                              <span className="text-[10px] font-normal text-neutral-400">
                                {appItem.fileCount} files
                              </span>
                            </div>
                            <div className="text-[11px] text-neutral-500 mt-0.5">
                              {appItem.hasIndexHtml
                                ? 'Ready to preview live and expand into a full app'
                                : 'Saved REA export ready to inspect or build from'}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setFilesOpen(true)}
                              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 hover:bg-neutral-50 text-xs font-medium text-neutral-700"
                            >
                              Files
                            </button>
                            {appItem.previewUrl && (
                              <button
                                type="button"
                                onClick={() => openInPreview(appItem.previewUrl)}
                                className="px-2.5 py-1.5 rounded-lg border border-neutral-200 hover:bg-neutral-50 text-xs font-medium text-neutral-800"
                              >
                                Preview
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setDeployFolder(appItem.folder)}
                              className="px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-xs font-medium text-emerald-800"
                            >
                              Deploy
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setInput(
                                  `Build the full app in workspace/${appItem.folder}-app using the saved files in workspace/${appItem.folder} (do NOT re-inspect the live browser).`
                                )
                              }
                              className="px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-xs font-medium text-white"
                            >
                              Build App →
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {(activeConv?.messages || []).map((m) => (
              <div key={m.id} className={m.role === 'user' ? 'flex justify-end' : ''}>
                {m.role === 'user' ? (
                  <div className="max-w-[82%] px-4 py-2.5 rounded-2xl bg-neutral-100 text-sm text-neutral-900 whitespace-pre-wrap">
                    {m.content}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {m.tools?.length > 0 && (
                      <div>
                        {m.tools.map((t) => (
                          <ToolCard key={t.id} tool={t} />
                        ))}
                      </div>
                    )}
                    <div className="prose-ag text-sm text-neutral-800">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                    </div>
                    {m.nextStep && (
                      <div className="mt-3 p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-0.5 min-w-0">
                          <div className="text-xs font-semibold text-neutral-900 flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                            <span>Next Step · {m.nextStep.stage}</span>
                          </div>
                          <div className="text-[11px] text-neutral-600">{m.nextStep.question}</div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {(m.nextStep.actions || []).map((act, idx) => (
                            <button
                              key={`${act.type}_${idx}`}
                              type="button"
                              onClick={() => {
                                if (act.type === 'files') setFilesOpen(true);
                                else if (act.type === 'preview')
                                  openInPreview(
                                    `http://127.0.0.1:3456/preview/${encodeURIComponent(
                                      act.folder || m.nextStep.folder || 'muse-clone'
                                    )}/index.html`
                                  );
                                else if (act.type === 'preview_live') setPreviewOpen(true);
                                else if (act.type === 'deploy')
                                  setDeployFolder(act.folder || m.nextStep.folder || 'muse-clone-app');
                                else if (act.type === 'rea') {
                                  setReaOpen(true);
                                  loadReaStatus();
                                } else if (act.type === 'prompt' && act.prompt) {
                                  setInput(act.prompt);
                                }
                              }}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition ${
                                act.primary
                                  ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
                                  : 'border border-neutral-200 bg-white hover:bg-neutral-50 text-neutral-700'
                              }`}
                            >
                              {act.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {!m.nextStep && (m.savedProject || m.tools?.some((t) => t.name?.startsWith('rea__'))) && (() => {
                      const folder = m.savedProject?.folder || (/muse/i.test(m.content || '') ? 'muse-clone' : '');
                      const hasPreview = Boolean(m.savedProject?.hasIndexHtml || folder === 'muse-clone');
                      return (
                        <div className="mt-3 p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-0.5 min-w-0">
                            <div className="text-xs font-semibold text-neutral-900 flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              {folder
                                ? `Saved locally in workspace/${folder}`
                                : 'REA inspection complete'}
                            </div>
                            <div className="text-[11px] text-neutral-600">
                              Ready to build the full app from your saved REA findings?
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setFilesOpen(true)}
                              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 bg-white hover:bg-neutral-50 text-xs font-medium text-neutral-700"
                            >
                              View Files
                            </button>
                            {hasPreview && folder && (
                              <button
                                type="button"
                                onClick={() =>
                                  openInPreview(
                                    `http://127.0.0.1:3456/preview/${encodeURIComponent(folder)}/index.html`
                                  )
                                }
                                className="px-2.5 py-1.5 rounded-lg border border-neutral-200 bg-white hover:bg-neutral-50 text-xs font-medium text-neutral-700"
                              >
                                Preview
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setInput(
                                  folder
                                    ? `Build the full app in workspace/${folder}-app using the concrete REA findings already saved in workspace/${folder} (do NOT re-inspect the live browser). Create a clean, working multi-view React app with the main landing view, /thread chat, /goals, and /library.`
                                    : 'Build a clean working app in workspace/rea-app based on the REA findings above (do NOT re-inspect the live browser).'
                                )
                              }
                              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-xs font-medium text-white"
                            >
                              Build Full App
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-neutral-400 pt-1">
                      <span>{m.model?.split('/').pop()}</span>
                      {m.strategy?.label && (
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${
                            m.strategy.primary === 'rea'
                              ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                              : m.strategy.primary === 'treg'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : m.strategy.primary === 'hybrid'
                                  ? 'bg-purple-50 text-purple-700 border-purple-200'
                                  : 'bg-neutral-100 text-neutral-600 border-neutral-200'
                          }`}
                          title={m.strategy.reason}
                        >
                          {m.strategy.label}
                        </span>
                      )}
                      {m.routeReason && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-100">
                          {m.routeReason}
                        </span>
                      )}
                      {m.costUsd !== undefined && (
                        <span>
                          {formatNok(m.costUsd, nokRate)} (${m.costUsd.toFixed(5)})
                        </span>
                      )}
                      {m.tokens && (
                        <span>
                          {m.tokens.prompt + m.tokens.completion} tokens
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}

            {/* Live Streaming Bubble */}
            {streamingMsg && (
              <div className="space-y-4">
                {!activeConv?.messages?.some((m) => m.content === streamingMsg.userPreview) && (
                  <div className="flex justify-end">
                    <div className="max-w-[82%] px-4 py-2.5 rounded-2xl bg-neutral-100 text-sm text-neutral-900">
                      {streamingMsg.userPreview}
                    </div>
                  </div>
                )}
                <div className="space-y-2">
                  {streamingMsg.tools?.map((t) => (
                    <ToolCard key={t.id} tool={t} />
                  ))}
                  {pendingApproval && (
                    <ApprovalCard
                      approval={pendingApproval}
                      onDecision={handleApprovalDecision}
                    />
                  )}
                  {streamingMsg.content ? (
                    <div className="prose-ag text-sm text-neutral-800">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{streamingMsg.content}</ReactMarkdown>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-xs text-neutral-400">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Agenten jobber ({activeModelObj.name})...</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        </div>

        {/* ---------- BOTTOM FLOATING COMPOSER (Antigravity Style) ---------- */}
        <div className="px-4 pb-4 pt-2 shrink-0">
          <div className="max-w-3xl mx-auto rounded-2xl border border-neutral-200/90 bg-white shadow-[0_2px_12px_rgba(0,0,0,0.04)] focus-within:border-neutral-300 transition">
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder="Ask anything, paste a URL to inspect with REA, or tell the agent to build & deploy..."
              className="w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-sm text-neutral-900 placeholder:text-neutral-400 focus:outline-none"
            />

            <div className="px-3 pb-2.5 flex items-center justify-between gap-2">
              {/* Left: Auto Router Toggle + Model Dropdown */}
              <div className="relative flex items-center gap-1.5" ref={modelMenuRef}>
                <button
                  type="button"
                  onClick={() => setAutoModel((v) => !v)}
                  className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium border transition ${
                    autoModel
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-white border-neutral-200 text-neutral-500 hover:bg-neutral-50'
                  }`}
                  title={
                    autoModel
                      ? 'Auto Model Router ON: automatically picks the cheapest, smartest model for each task'
                      : 'Auto Model Router OFF: uses your selected model below'
                  }
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Auto</span>
                </button>
                <button
                  onClick={() => setModelMenuOpen(!modelMenuOpen)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-neutral-100/90 hover:bg-neutral-200/70 text-xs font-medium text-neutral-800 transition"
                >
                  <Cpu className="w-3.5 h-3.5 text-neutral-600" />
                  <span>{autoModel ? 'Auto-routing' : activeModelObj.name}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-neutral-500" />
                </button>

                {modelMenuOpen && (
                  <div className="absolute bottom-11 left-0 w-[390px] bg-white rounded-2xl border border-neutral-200 shadow-xl py-2 z-50">
                    <div className="px-3 pb-2 space-y-2 border-b border-neutral-100">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-neutral-500">
                          {importedCount > 0
                            ? `${importedCount} lagrede OpenRouter-modeller`
                            : 'OpenRouter-modeller (pris / 1M tokens)'}
                        </span>
                        <button
                          type="button"
                          onClick={handleImportModels}
                          disabled={importingModels}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-neutral-100 hover:bg-neutral-200 text-[11px] font-medium text-neutral-700 disabled:opacity-50"
                          title="Importer og lagre alle modeller fra OpenRouter"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${importingModels ? 'animate-spin' : ''}`}
                          />
                          {importingModels ? 'Importerer...' : 'Sync modeller'}
                        </button>
                      </div>
                      <input
                        type="text"
                        value={modelSearch}
                        onChange={(e) => setModelSearch(e.target.value)}
                        placeholder="Søk i modeller (f.eks. claude, deepseek, gemini, gpt)..."
                        className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 text-xs focus:outline-none focus:border-neutral-400"
                      />
                    </div>

                    <div className="max-h-80 overflow-y-auto px-1.5 py-1.5 space-y-1">
                      {models
                        .filter((m) => {
                          if (!modelSearch.trim()) return true;
                          const q = modelSearch.toLowerCase();
                          return (
                            m.name.toLowerCase().includes(q) ||
                            m.id.toLowerCase().includes(q) ||
                            (m.tier || '').toLowerCase().includes(q)
                          );
                        })
                        .slice(0, 60)
                        .map((m) => {
                          const isDeployed = appState?.settings?.defaultModel === m.id;
                          const testRes = modelTestResults[m.id];
                          return (
                            <div
                              key={m.id}
                              onClick={() => {
                                setSelectedModel(m.id);
                                setModelMenuOpen(false);
                              }}
                              className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl cursor-pointer transition ${
                                selectedModel === m.id
                                  ? 'bg-neutral-100 text-neutral-950 font-medium'
                                  : 'hover:bg-neutral-50 text-neutral-700'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 text-xs">
                                  <span className="truncate">{m.name}</span>
                                  {isDeployed && (
                                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold shrink-0">
                                      Deployed
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-neutral-400 truncate mt-0.5">
                                  ${m.promptPer1M} inn · ${m.completionPer1M} ut
                                  {testRes && (
                                    <span
                                      className={`ml-2 font-medium ${
                                        testRes.ok ? 'text-emerald-600' : 'text-red-500'
                                      }`}
                                    >
                                      {testRes.ok
                                        ? `✓ ${testRes.latencyMs}ms`
                                        : `✗ ${testRes.error?.slice(0, 24)}`}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => handleTestModel(m.id, e)}
                                  disabled={testingModelId === m.id}
                                  className="px-2 py-1 rounded-lg border border-neutral-200 bg-white hover:bg-neutral-100 text-[10px] font-medium text-neutral-700"
                                  title="Test modellen live mot OpenRouter"
                                >
                                  {testingModelId === m.id ? '...' : 'Test'}
                                </button>
                                {!isDeployed && (
                                  <button
                                    type="button"
                                    onClick={(e) => handleDeployModel(m.id, e)}
                                    disabled={deployingModelId === m.id}
                                    className="px-2 py-1 rounded-lg bg-neutral-900 hover:bg-neutral-700 text-[10px] font-medium text-white"
                                    title="Sett som aktiv standardmodell (deploy)"
                                  >
                                    {deployingModelId === m.id ? '...' : 'Deploy'}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                    </div>

                    <div className="mt-1 pt-1.5 border-t border-neutral-100 px-1.5">
                      <button
                        onClick={() => {
                          setModelMenuOpen(false);
                          setUsageOpen(true);
                        }}
                        className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs text-neutral-700 hover:bg-neutral-50 transition"
                      >
                        <span className="flex items-center gap-2">
                          <Activity className="w-3.5 h-3.5 text-neutral-500" />
                          View Usage
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 text-neutral-400" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Right: Turbo Toggle + Send */}
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setApprovalMode(approvalMode === 'turbo' ? 'ask' : 'turbo')}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs text-neutral-600 hover:bg-neutral-100 transition"
                  title="Turbo runs tools automatically; Ask requests approval first"
                >
                  <Shield className="w-3.5 h-3.5 text-neutral-500" />
                  <span>{approvalMode === 'turbo' ? 'Turbo' : 'Ask'}</span>
                </button>

                {sending ? (
                  <button
                    type="button"
                    onClick={handleStopStreaming}
                    className="w-8 h-8 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center transition"
                    title="Stop generation"
                  >
                    <Square className="w-3 h-3 fill-current" />
                  </button>
                ) : (
                  <button
                    onClick={handleSend}
                    disabled={!input.trim()}
                    className="w-8 h-8 rounded-full bg-neutral-900 hover:bg-neutral-800 disabled:bg-neutral-200 text-white disabled:text-neutral-400 flex items-center justify-center transition"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* ---------- RESIZABLE RIGHT-SIDE PREVIEW PANE ---------- */}
      {previewOpen && (
        <div
          onMouseDown={startPreviewResize}
          className="w-1 cursor-col-resize hover:bg-blue-400/60 transition shrink-0 bg-transparent"
          title="Drag to resize preview pane"
        />
      )}
      <PreviewPane
        open={previewOpen}
        url={previewUrl}
        onUrlChange={setPreviewUrl}
        onClose={() => setPreviewOpen(false)}
        width={previewWidth}
      />

      {/* ---------- SETTINGS MODAL ---------- */}
      {settingsOpen && (
        <div className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <KeyRound className="w-4 h-4" />
                Settings (OpenRouter & OpenHands)
              </div>
              <button onClick={() => setSettingsOpen(false)} className="text-neutral-400 hover:text-neutral-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveSettings} className="p-5 space-y-4 text-xs">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block font-medium text-neutral-700">
                    OpenRouter API-nøkkel
                  </label>
                  {appState?.settings?.hasApiKey && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-medium text-emerald-700">
                      <CheckCircle2 className="w-3 h-3" />
                      Aktiv ({appState.settings.openRouterApiKeyMasked})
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
                        ? 'La stå tom for å beholde lagret nøkkel'
                        : 'sk-or-v1-...'
                    }
                    className="flex-1 px-3 py-2 rounded-xl border border-neutral-200 focus:outline-none focus:border-neutral-400"
                  />
                  <button
                    type="button"
                    onClick={handleTestKey}
                    disabled={testingKey || (!apiKeyInput.trim() && !appState?.settings?.hasApiKey)}
                    className="px-3 py-2 rounded-xl border border-neutral-200 hover:bg-neutral-50 disabled:opacity-50 text-neutral-800 font-medium shrink-0 flex items-center gap-1.5"
                  >
                    {testingKey ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    Test nøkkel
                  </button>
                </div>
                <p className="text-[11px] text-neutral-400 mt-1">
                  Lagres kun lokalt (eller via miljøvariabel OPENROUTER_API_KEY ved deploy).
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
                      <strong>API-nøkkel verifisert!</strong> ({keyTestResult.label}
                      {keyTestResult.usageUsd !== null
                        ? ` · Brukt: $${Number(keyTestResult.usageUsd).toFixed(4)}`
                        : ''}
                      {keyTestResult.limitUsd !== null
                        ? ` / Grense: $${Number(keyTestResult.limitUsd).toFixed(2)}`
                        : ''}
                      )
                    </span>
                  ) : (
                    <span>
                      <strong>Feil:</strong> {keyTestResult.error}
                    </span>
                  )}
                </div>
              )}

              {/* Imported Models Section */}
              <div className="p-3 rounded-xl bg-neutral-50 border border-neutral-200/80 space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-medium text-neutral-800">Importerte AI-modeller</div>
                    <div className="text-[11px] text-neutral-500">
                      {importedCount > 0
                        ? `${importedCount} modeller lagret og klare for valg, test og deploy`
                        : 'Ingen katalog importert ennå (bruker 8 standardmodeller)'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleImportModels}
                    disabled={importingModels || (!apiKeyInput.trim() && !appState?.settings?.hasApiKey)}
                    className="px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 disabled:opacity-50 text-white font-medium text-[11px] flex items-center gap-1.5 shrink-0"
                  >
                    <RefreshCw className={`w-3 h-3 ${importingModels ? 'animate-spin' : ''}`} />
                    {importingModels ? 'Importerer...' : 'Importer modeller'}
                  </button>
                </div>
                {appState?.settings?.defaultModel && (
                  <div className="text-[11px] text-neutral-600 pt-1 border-t border-neutral-200/70">
                    Aktiv (Deployed):{' '}
                    <span className="font-mono font-medium text-neutral-900">
                      {appState.settings.defaultModel}
                    </span>
                  </div>
                )}
              </div>

              {/* Manual OpenRouter Model ID Input */}
              <div>
                <label className="block font-medium text-neutral-700 mb-1">
                  Manuell OpenRouter Model ID
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={manualModelId}
                    onChange={(e) => setManualModelId(e.target.value)}
                    placeholder="f.eks. anthropic/claude-sonnet-4 eller deepseek/deepseek-r1"
                    className="flex-1 px-3 py-2 rounded-xl border border-neutral-200 font-mono text-[11px] focus:outline-none focus:border-neutral-400"
                  />
                  <button
                    type="button"
                    onClick={(e) => handleTestModel(manualModelId.trim(), e)}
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
                      await handleDeployModel(id, e);
                      setSaveNotice(`Deployed modell: ${id}`);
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
                      ? `✓ Modellen svarer (${modelTestResults[manualModelId.trim()].latencyMs} ms)`
                      : `✗ Feil: ${modelTestResults[manualModelId.trim()].error}`}
                  </div>
                )}
              </div>

              <div>
                <label className="block font-medium text-neutral-700 mb-1">
                  Display Currency
                </label>
                <select
                  value={appState?.settings?.currency || 'USD'}
                  onChange={async (e) => {
                    await fetch('/api/settings', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ currency: e.target.value, openRouterApiKey: '__KEEP__' }),
                    });
                    await loadState();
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
                    await loadState();
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 bg-white text-xs font-mono"
                />
                <p className="text-[11px] text-neutral-400 mt-1">
                  Pauses and asks for approval before continuing if a single turn reaches this spend cap.
                </p>
              </div>

              <div>
                <label className="block font-medium text-neutral-700 mb-1">
                  OpenHands Server URL
                </label>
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
                  onClick={() => setSettingsOpen(false)}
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
      )}

      {/* ---------- ANTIGRAVITY SYNC MODAL ---------- */}
      {syncOpen && (
        <div className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <RefreshCw className="w-4 h-4 text-emerald-600" />
                Antigravity Sync — Delt kunnskap, prosjekter & samtaler
              </div>
              <button onClick={() => setSyncOpen(false)} className="text-neutral-400 hover:text-neutral-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pt-3 border-b border-neutral-100 flex items-center gap-2 text-xs shrink-0">
              {[
                { id: 'conversations', label: `Samtaler (${syncData?.conversationsCount || 0})` },
                { id: 'projects', label: `Prosjekter (${syncData?.projectsCount || 0})` },
                { id: 'rules', label: 'Delt kunnskap & regler' },
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => setSyncTab(t.id)}
                  className={`px-3 py-2 border-b-2 font-medium transition ${
                    syncTab === t.id
                      ? 'border-neutral-900 text-neutral-900'
                      : 'border-transparent text-neutral-500 hover:text-neutral-800'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="p-5 overflow-y-auto space-y-3 text-xs flex-1">
              {syncNotice && (
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800">
                  {syncNotice}
                </div>
              )}

              {syncLoading ? (
                <div className="py-10 flex items-center justify-center gap-2 text-neutral-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Leser lokale Antigravity-prosjekter og samtaler...
                </div>
              ) : (
                <>
                  {(syncTab === 'conversations' || syncTab === 'projects') && (
                    <input
                      type="text"
                      value={syncSearch}
                      onChange={(e) => setSyncSearch(e.target.value)}
                      placeholder={
                        syncTab === 'conversations'
                          ? 'Søk i dine Antigravity-samtaler...'
                          : 'Søk i dine Antigravity-prosjekter...'
                      }
                      className="w-full px-3 py-2 rounded-xl border border-neutral-200 focus:outline-none focus:border-neutral-400"
                    />
                  )}

                  {syncTab === 'conversations' && (
                    <div className="space-y-1.5">
                      {(syncData?.conversations || [])
                        .filter((c) => !syncSearch.trim() || c.title.toLowerCase().includes(syncSearch.toLowerCase()))
                        .map((c) => (
                          <div
                            key={c.id}
                            className="p-3 rounded-xl border border-neutral-200 hover:bg-neutral-50 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-neutral-900 truncate">{c.title}</div>
                              <div className="text-[10px] text-neutral-400 mt-0.5">
                                {c.messageCount} meldinger · {timeAgo(c.updatedAt)}
                                {c.artifacts?.length ? ` · ${c.artifacts.length} artifacts` : ''}
                              </div>
                            </div>
                            <button
                              onClick={() => handleImportAgyConv(c.id)}
                              className="px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white font-medium shrink-0"
                            >
                              Åpne & fortsett
                            </button>
                          </div>
                        ))}
                    </div>
                  )}

                  {syncTab === 'projects' && (
                    <div className="space-y-1.5">
                      {(syncData?.projects || [])
                        .filter((p) => !syncSearch.trim() || p.name.toLowerCase().includes(syncSearch.toLowerCase()))
                        .slice(0, 80)
                        .map((p) => {
                          const attached = (appState?.projects || []).some(
                            (x) => x.path?.toLowerCase() === p.path.toLowerCase()
                          );
                          return (
                            <div
                              key={p.path}
                              className="p-3 rounded-xl border border-neutral-200 hover:bg-neutral-50 flex items-center justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-neutral-900 truncate flex items-center gap-1.5">
                                  <Folder className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                                  {p.name}
                                </div>
                                <div className="text-[10px] text-neutral-400 truncate mt-0.5 font-mono">
                                  {p.path}
                                </div>
                              </div>
                              <button
                                onClick={() => handleAttachAgyProject(p)}
                                className={`px-3 py-1.5 rounded-lg font-medium shrink-0 ${
                                  attached
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : 'bg-neutral-900 hover:bg-neutral-800 text-white'
                                }`}
                              >
                                {attached ? 'Tilkoblet ✓' : 'Koble til'}
                              </button>
                            </div>
                          );
                        })}
                    </div>
                  )}

                  {syncTab === 'rules' && (
                    <div className="space-y-3">
                      <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 space-y-2">
                        <div className="font-semibold text-neutral-900">
                          1. Globale regler (Antigravity → Antigravity Open)
                        </div>
                        <p className="text-neutral-600">
                          Synkroniserer dine globale regler fra Antigravity (<code>~/.gemini/GEMINI.md</code>) rett inn i Customizations her, slik at OpenRouter-modellene følger nøyaktig samme retningslinjer.
                        </p>
                        <button
                          onClick={handleSyncAgyRules}
                          className="px-3.5 py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white font-medium"
                        >
                          Synk globale regler nå
                        </button>
                      </div>

                      <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 space-y-1.5">
                        <div className="font-semibold text-neutral-900">
                          2. Toveis kunnskapsdeling (Antigravity Open → Antigravity)
                        </div>
                        <p className="text-neutral-600">
                          Alle samtaler du har i Antigravity Open eksporteres automatisk som rene Markdown-filer her, slik at Antigravity kan lese dem når som helst:
                        </p>
                        <div className="font-mono text-[11px] bg-white border border-neutral-200 rounded-lg px-2.5 py-1.5 text-neutral-700 break-all">
                          {syncData?.sharedKnowledgeDir}
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ---------- MODEL ADVISOR MODAL ---------- */}
      {advisorOpen && (
        <div className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <Sparkles className="w-4 h-4 text-blue-600" />
                App Architect &amp; Model Advisor (AI vs REA vs Treg)
              </div>
              <button onClick={() => setAdvisorOpen(false)} className="text-neutral-400 hover:text-neutral-700">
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
                      if (e.key === 'Enter') handleCheckStrategy(advisorTask);
                    }}
                    placeholder="e.g. Build a dashboard like https://example.com that finds local Oslo leads..."
                    className="flex-1 px-3 py-2 rounded-xl border border-neutral-200 bg-white focus:outline-none focus:border-neutral-400"
                  />
                  <button
                    type="button"
                    onClick={() => handleCheckStrategy(advisorTask)}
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
                        onClick={() => {
                          setInput(strategyResult.starterPrompt);
                          setAdvisorOpen(false);
                        }}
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
                <div className="font-medium text-neutral-700 mb-2">Velg oppgavetype:</div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'daglig', label: 'Daglige oppgaver' },
                    { id: 'kode', label: 'Koding & App-utvikling' },
                    { id: 'skriv', label: 'Skriving, E-post & Salg' },
                    { id: 'dokument', label: 'Store dokumenter & Analyse' },
                    { id: 'gratis', label: 'Gratis / Maks sparing' },
                  ].map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleGetAdvice(p.id, advisorTask)}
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
                  Eller beskriv ditt konkrete prosjekt / arbeidsoppgave:
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={advisorTask}
                    onChange={(e) => setAdvisorTask(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleGetAdvice(advisorPreset, advisorTask);
                    }}
                    placeholder="f.eks. Bygge en web-app med kundedatabase og skrive norsk salgstekst..."
                    className="flex-1 px-3 py-2 rounded-xl border border-neutral-200 focus:outline-none focus:border-neutral-400"
                  />
                  <button
                    type="button"
                    onClick={() => handleGetAdvice(advisorPreset, advisorTask)}
                    disabled={advisorLoading}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium shrink-0 flex items-center gap-1.5"
                  >
                    {advisorLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    Få råd
                  </button>
                </div>
              </div>

              {/* Advisor Output */}
              {advisorLoading && (
                <div className="py-8 flex items-center justify-center gap-2 text-neutral-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Analyserer dine {importedCount || models.length} lagrede OpenRouter-modeller...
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
                              <span className="font-semibold text-neutral-900 text-xs">
                                {rec.name}
                              </span>
                              {isDeployed && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold">
                                  Deployed
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-[10px] text-neutral-400">
                              {rec.modelId} · ${rec.promptPer1M} inn / ${rec.completionPer1M} ut per 1M tokens
                            </div>
                            <div className="text-neutral-600">{rec.reason}</div>
                            {tRes && (
                              <div className={`text-[11px] font-medium ${tRes.ok ? 'text-emerald-600' : 'text-red-500'}`}>
                                {tRes.ok ? `✓ Live test OK (${tRes.latencyMs} ms)` : `✗ ${tRes.error}`}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => handleTestModel(rec.modelId, e)}
                              disabled={testingModelId === rec.modelId}
                              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 hover:bg-neutral-50 font-medium text-neutral-700"
                            >
                              {testingModelId === rec.modelId ? '...' : 'Test'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedModel(rec.modelId);
                                setAdvisorOpen(false);
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 hover:bg-neutral-50 font-medium text-neutral-800"
                            >
                              Bruk nå
                            </button>
                            {!isDeployed && (
                              <button
                                type="button"
                                onClick={(e) => handleDeployModel(rec.modelId, e)}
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
      )}

      {/* ---------- VIEW USAGE MODAL ---------- */}
      {usageOpen && (
        <div className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <Activity className="w-4 h-4 text-emerald-600" />
                Usage &amp; Cost (OpenRouter)
              </div>
              <button onClick={() => setUsageOpen(false)} className="text-neutral-400 hover:text-neutral-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200/80">
                  <div className="text-neutral-400">Estimert totalkostnad</div>
                  <div className="text-lg font-semibold text-neutral-900 mt-0.5">
                    {formatNok(appState?.usage?.totalCostUsd || 0, nokRate)}
                  </div>
                  <div className="text-[11px] text-neutral-400">
                    ${(appState?.usage?.totalCostUsd || 0).toFixed(4)} USD
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200/80">
                  <div className="text-neutral-400">Totalt antall tokens</div>
                  <div className="text-lg font-semibold text-neutral-900 mt-0.5">
                    {(
                      (appState?.usage?.totalPromptTokens || 0) +
                      (appState?.usage?.totalCompletionTokens || 0)
                    ).toLocaleString('nb-NO')}
                  </div>
                  <div className="text-[11px] text-neutral-400">
                    Null Google-poeng brukt
                  </div>
                </div>
              </div>

              <div>
                <div className="font-medium text-neutral-700 mb-2">Recent calls</div>
                <div className="max-h-48 overflow-y-auto space-y-1.5">
                  {(appState?.usage?.history || []).length === 0 ? (
                    <div className="text-neutral-400 text-center py-4">No calls yet</div>
                  ) : (
                    appState.usage.history.slice(0, 15).map((h, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between px-3 py-2 rounded-lg bg-neutral-50 border border-neutral-100"
                      >
                        <span className="truncate font-medium text-neutral-700">
                          {h.model?.split('/').pop()}
                        </span>
                        <span className="text-neutral-500 shrink-0">
                          {formatNok(h.costUsd, nokRate)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---------- CUSTOMIZATIONS MODAL ---------- */}
      {customOpen && (
        <div className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between">
              <div className="font-semibold text-sm">Customizations (Global Rules)</div>
              <button onClick={() => setCustomOpen(false)} className="text-neutral-400 hover:text-neutral-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <p className="text-neutral-500">
                Instruksjoner som sendes til alle modeller du bruker i denne appen:
              </p>
              <textarea
                rows={6}
                value={globalRulesInput}
                onChange={(e) => setGlobalRulesInput(e.target.value)}
                className="w-full p-3 rounded-xl border border-neutral-200 focus:outline-none focus:border-neutral-400"
              />
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => setCustomOpen(false)}
                  className="px-3.5 py-2 rounded-xl border border-neutral-200 text-neutral-700"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveCustomizations}
                  className="px-4 py-2 rounded-xl bg-neutral-900 text-white font-medium"
                >
                  Save rules
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---------- ADD PROJECT MODAL ---------- */}
      {newProjOpen && (
        <div className="fixed inset-0 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between">
              <div className="font-semibold text-sm">Add Project Folder</div>
              <button onClick={() => setNewProjOpen(false)} className="text-neutral-400 hover:text-neutral-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddProject} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-neutral-700 mb-1">Navn</label>
                <input
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  placeholder="f.eks. min-app"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200"
                />
              </div>
              <div>
                <label className="block font-medium text-neutral-700 mb-1">Sti på maskinen</label>
                <input
                  value={newProjPath}
                  onChange={(e) => setNewProjPath(e.target.value)}
                  placeholder="/path/to/your/project"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNewProjOpen(false)}
                  className="px-3.5 py-2 rounded-xl border border-neutral-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-neutral-900 text-white font-medium"
                >
                  Legg til
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <FilesModal
        open={filesOpen}
        onClose={() => setFilesOpen(false)}
        projectId={activeProjectId}
      />
      <DeployModal
        open={Boolean(deployFolder)}
        onClose={() => setDeployFolder(null)}
        folder={deployFolder}
        projectId={activeProjectId}
        onOpenPreview={(url) => openInPreview(url)}
      />
      <TregModal
        open={tregOpen}
        onClose={() => setTregOpen(false)}
        tregStatus={tregStatus}
        onRefreshStatus={loadTregStatus}
        onUsePrompt={(prompt) => {
          setInput(prompt);
          setTregOpen(false);
          setEngine('openrouter');
        }}
      />
      <ReaModal
        open={reaOpen}
        onClose={() => setReaOpen(false)}
        reaStatus={reaStatus}
        loading={reaLoading}
        error={reaError}
        onConnect={handleReaConnect}
        onDisconnect={handleReaDisconnect}
        onToggleSkill={handleReaToggleSkill}
        onChangeCategory={handleReaChangeCategory}
        onLaunchBrowser={handleReaLaunchBrowser}
        onSavePath={handleReaSavePath}
        onUsePrompt={(prompt) => {
          setInput(prompt);
          setReaOpen(false);
          setEngine('openrouter');
        }}
      />
    </div>
  );
}
