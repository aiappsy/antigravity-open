import React, { useState, useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { maxEventId, summarizeEvents } from './lib/openhandsEvents.js';
import ReaModal from './components/ReaModal.jsx';
import FilesModal from './components/FilesModal.jsx';
import PreviewPane from './components/PreviewPane.jsx';
import DeployModal from './components/DeployModal.jsx';
import TregModal from './components/TregModal.jsx';
import PluginsModal from './components/PluginsModal.jsx';
import ApprovalCard from './components/ApprovalCard.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import UsageModal from './components/UsageModal.jsx';
import AntigravitySyncModal from './components/AntigravitySyncModal.jsx';
import AdvisorModal from './components/AdvisorModal.jsx';
import CustomizationsModal from './components/CustomizationsModal.jsx';
import AddProjectModal from './components/AddProjectModal.jsx';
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
  Cpu,
  RefreshCw,
  AlertCircle,
  Square,
  Paperclip,
  Puzzle,
} from 'lucide-react';

function formatCost(usd, currency = 'USD', nokRate = 10.8, eurRate = 0.92) {
  const val = usd || 0;
  if (currency === 'NOK') {
    const nok = val * nokRate;
    if (nok < 0.01 && nok > 0) return '< 0.01 kr';
    return `${nok.toFixed(2)} kr`;
  }
  if (currency === 'EUR') {
    const eur = val * eurRate;
    if (eur < 0.001 && eur > 0) return '< €0.001';
    return `€${eur < 0.01 ? eur.toFixed(4) : eur.toFixed(2)}`;
  }
  if (val < 0.001 && val > 0) return '< $0.001';
  return `$${val < 0.01 ? val.toFixed(4) : val.toFixed(2)}`;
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
  const [attachments, setAttachments] = useState([]);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [sending, setSending] = useState(false);
  const [streamingMsg, setStreamingMsg] = useState(null);
  const [errorBanner, setErrorBanner] = useState('');

  // Menus & Modals
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [newProjOpen, setNewProjOpen] = useState(false);
  const [newProjCreate, setNewProjCreate] = useState(false);
  const [newProjError, setNewProjError] = useState('');
  const hydratedUiRef = useRef(false);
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
  const [previewUrl, setPreviewUrl] = useState('/preview/muse-clone/index.html');
  const [previewWidth, setPreviewWidth] = useState(500);
  const [savedApps, setSavedApps] = useState([]);
  const [activeProjectLiveUrl, setActiveProjectLiveUrl] = useState('');
  const [deployFolder, setDeployFolder] = useState(null);
  const [tregOpen, setTregOpen] = useState(false);
  const [tregStatus, setTregStatus] = useState(null);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [pluginsSummary, setPluginsSummary] = useState({ connectedCount: 0, toolCount: 0 });
  const [pendingApproval, setPendingApproval] = useState(null);
  const [cloudAuth, setCloudAuth] = useState({ checked: false, required: false, authenticated: true });
  const [cloudPassword, setCloudPassword] = useState('');
  const [cloudAuthError, setCloudAuthError] = useState('');
  const [cloudAuthBusy, setCloudAuthBusy] = useState(false);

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

  const loadPluginsSummary = async () => {
    try {
      const r = await fetch('/api/mcp/servers').then((res) => res.json());
      const list = r.servers || [];
      setPluginsSummary({
        connectedCount: list.filter((s) => s.connected).length,
        toolCount: list.reduce((acc, s) => acc + (s.toolCount || 0), 0),
      });
    } catch {}
  };

  const persistUiState = (nextProjectId, nextConvId) => {
    const body = {};
    if (nextProjectId !== undefined) body.activeProjectId = nextProjectId;
    if (nextConvId !== undefined) body.activeConversationId = nextConvId;
    fetch('/api/ui-state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => {});
  };

  const selectProject = (projId, { keepConv = false } = {}) => {
    setActiveProjectId(projId);
    setErrorBanner('');
    if (!keepConv) {
      setActiveConvId(null);
      persistUiState(projId, null);
    } else {
      persistUiState(projId, undefined);
    }
    loadSavedApps(projId, { autoOpenLive: true });
  };

  const selectConversation = (conv) => {
    if (!conv) return;
    const nextProj = conv.projectId || activeProjectId;
    setActiveConvId(conv.id);
    if (nextProj && nextProj !== activeProjectId) {
      setActiveProjectId(nextProj);
      loadSavedApps(nextProj, { autoOpenLive: true });
    }
    setErrorBanner('');
    persistUiState(nextProj, conv.id);
  };

  const handleOpenProjectFolder = async (projectId) => {
    await fetch('/api/workspace/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: projectId || activeProjectId }),
    }).catch(() => {});
  };

  const handleDeleteProject = async (projId, e) => {
    e.stopPropagation();
    const res = await fetch(`/api/projects/${encodeURIComponent(projId)}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErrorBanner(data.error || 'Could not remove project.');
      return;
    }
    if (activeProjectId === projId && data.activeProjectId) {
      setActiveProjectId(data.activeProjectId);
      setActiveConvId(null);
      loadSavedApps(data.activeProjectId);
    }
    await loadState();
  };

  const loadSavedApps = async (projId, { autoOpenLive = false } = {}) => {
    try {
      const r = await fetch(
        `/api/workspace/saved-apps?projectId=${encodeURIComponent(projId || activeProjectId || '')}`
      ).then((res) => res.json());
      setSavedApps(r.apps || []);
      const nextLive = r.liveUrl || '';
      setActiveProjectLiveUrl(nextLive);
      if (autoOpenLive && nextLive) {
        openInPreview(nextLive);
      }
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
        setErrorBanner(data.error || 'Model import failed');
      } else {
        setModels(data.models || []);
        setImportedCount(data.importedCount || 0);
        setModelsUpdatedAt(data.modelsUpdatedAt || Date.now());
        setSaveNotice(`Imported and saved ${data.importedCount} models from OpenRouter!`);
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
      selectProject(r.project.id);
      setSyncNotice(`Connected to project "${proj.name}" — both apps now share this folder!`);
    }
  };

  const handleSyncAgyRules = async () => {
    const r = await fetch('/api/antigravity/sync-rules', { method: 'POST' }).then((res) => res.json());
    if (r.ok) {
      await loadState();
      setSyncNotice(`Synced global rules from Antigravity (${r.length} chars)!`);
    } else {
      setSyncNotice(r.error || 'No global rules found in ~/.gemini/GEMINI.md');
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
      if (!hydratedUiRef.current) {
        hydratedUiRef.current = true;
        const savedProjId = stateRes.ui?.activeProjectId;
        const validProj = (stateRes.projects || []).find((p) => p.id === savedProjId) || stateRes.projects?.[0];
        if (validProj) {
          setActiveProjectId(validProj.id);
          loadSavedApps(validProj.id, { autoOpenLive: true });
        }
        const savedConvId = stateRes.ui?.activeConversationId;
        if (savedConvId && (stateRes.conversations || []).some((c) => c.id === savedConvId)) {
          setActiveConvId(savedConvId);
        }
      } else if (stateRes.projects?.[0] && !(stateRes.projects || []).some((p) => p.id === activeProjectId)) {
        setActiveProjectId(stateRes.projects[0].id);
      }
    } catch {
      setErrorBanner('Could not connect to local Open Gravity server.');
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
    let interval;
    const boot = async () => {
      let authRes = null;
      try {
        authRes = await fetch('/api/auth/status').then((r) => r.json());
        if (authRes?.required && !authRes?.authenticated) {
          setCloudAuth({ checked: true, required: true, authenticated: false });
          return;
        }
        setCloudAuth({ checked: true, required: Boolean(authRes?.required), authenticated: true });
      } catch {
        setCloudAuth({ checked: true, required: false, authenticated: true });
      }
      const isCloudMode = authRes?.mode === 'cloudrun';
      loadState();
      if (!isCloudMode) checkOpenHands();
      loadReaStatus();
      loadTregStatus();
      loadPluginsSummary();
      loadSavedApps();
      if (!isCloudMode) {
        interval = setInterval(checkOpenHands, 15000);
      }
    };
    boot();
    return () => {
      if (interval) clearInterval(interval);
    };
  }, []);

  const handleCloudLogin = async (e) => {
    e.preventDefault();
    setCloudAuthError('');
    if (!cloudPassword.trim()) return;
    setCloudAuthBusy(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: cloudPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setCloudAuthError(data.error || 'Incorrect password.');
        return;
      }
      setCloudPassword('');
      setCloudAuth({ checked: true, required: true, authenticated: true });
      loadState();
      checkOpenHands();
      loadReaStatus();
      loadTregStatus();
      loadPluginsSummary();
      loadSavedApps();
    } catch (err) {
      setCloudAuthError(err.message || 'Login failed.');
    } finally {
      setCloudAuthBusy(false);
    }
  };

  useEffect(() => {
    if (activeProjectId) {
      loadSavedApps(activeProjectId);
    }
  }, [activeProjectId]);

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

  const activeProject =
    (appState?.projects || []).find((p) => p.id === activeProjectId) ||
    appState?.projects?.[0] ||
    { id: 'default-workspace', name: 'workspace', path: '' };
  const activeProjectConvs = (appState?.conversations || []).filter(
    (c) => c.projectId === activeProject.id
  );
  const activeConv = appState?.conversations?.find((c) => c.id === activeConvId) || null;
  const activeModelObj = models.find((m) => m.id === selectedModel) || {
    id: selectedModel,
    name: selectedModel.split('/').pop(),
    tier: 'Custom',
  };
  const nokRate = appState?.fx?.rates?.NOK || appState?.settings?.nokRate || 10.8;
  const eurRate = appState?.fx?.rates?.EUR || 0.92;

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
        ? 'Saved and synced with OpenHands!'
        : 'Saved locally! (OpenHands syncs automatically when Docker is running.)'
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
    setNewProjError('');
    if (!newProjName.trim() || !newProjPath.trim()) {
      setNewProjError('Please enter both a folder path and a display name.');
      return;
    }
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newProjName.trim(),
          path: newProjPath.trim(),
          createIfMissing: newProjCreate,
        }),
      });
      const proj = await res.json().catch(() => ({}));
      if (!res.ok || !proj?.id) {
        setNewProjError(proj.error || 'Could not open that folder.');
        return;
      }
      setNewProjName('');
      setNewProjPath('');
      setNewProjCreate(false);
      setNewProjError('');
      setNewProjOpen(false);
      await loadState();
      selectProject(proj.id);
    } catch (err) {
      setNewProjError(err.message || 'Could not add project.');
    }
  };

  const handleDeleteConv = async (id, e) => {
    e.stopPropagation();
    await fetch(`/api/conversations/${id}`, { method: 'DELETE' });
    if (activeConvId === id) setActiveConvId(null);
    await loadState();
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    if (file.size > 7 * 1024 * 1024) {
      setErrorBanner('File is too large (max 7 MB via upload button). For larger local files, paste the path directly.');
      return;
    }
    setUploadingFile(true);
    setErrorBanner('');
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read file.'));
        reader.readAsDataURL(file);
      });
      const contentBase64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      const res = await fetch('/api/workspace/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: activeProjectId,
          filename: file.name,
          contentBase64,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Upload failed.');
      }
      setAttachments((prev) => [...prev, data]);
    } catch (err) {
      setErrorBanner(err.message || 'Upload failed.');
    } finally {
      setUploadingFile(false);
    }
  };

  const handleSend = async () => {
    const baseText = input.trim();
    if ((!baseText && attachments.length === 0) || sending) return;
    const attachmentBlock = attachments.length
      ? attachments
          .map(
            (a) =>
              `\n\n---\n**Attached file:** \`${a.savedPath}\` (${a.kind})\n${a.extractedText || ''}`
          )
          .join('')
      : '';
    const text = `${baseText || 'Please inspect and summarize the attached file(s).'}${attachmentBlock}`;
    setAttachments([]);
    setErrorBanner('');

    if (!appState?.settings?.hasApiKey) {
      setSettingsOpen(true);
      setErrorBanner('Add your OpenRouter API key in Settings to start.');
      return;
    }

    // If user selected OpenHands engine, check if OpenHands is running
    if (engine === 'openhands' && !openHandsStatus.online) {
      setErrorBanner(
        'OpenHands engine is not running on localhost:3000. Start Docker Desktop + start-openhands.ps1, or switch to "OpenRouter Direct" at the top.'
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
            throw new Error(data.error || 'Could not send message to OpenHands');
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
            'OpenHands did not finish within 3 minutes. The answer below may be incomplete. Send a new message to continue.'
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
            if (!cr.ok) setErrorBanner('Could not save OpenHands response locally.');
          } catch {
            setErrorBanner('Could not save OpenHands response locally.');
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
            if (
              ['firebase_sync_and_deploy', 'firebase_deploy_isolated', 'vercel_deploy'].includes(evt.name) &&
              !/FAILED/i.test(String(evt.result || ''))
            ) {
              const urlMatch = String(evt.result || '').match(
                /https:\/\/[^\s)"']+\.(?:web\.app|firebaseapp\.com|vercel\.app|run\.app)[^\s)"']*/i
              );
              if (urlMatch) {
                openInPreview(urlMatch[0].replace(/[.,;]+$/, ''));
              }
            }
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

  if (cloudAuth.required && !cloudAuth.authenticated) {
    return (
      <div className="min-h-screen w-screen bg-[#F9FAFB] flex items-center justify-center p-4">
        <form
          onSubmit={handleCloudLogin}
          className="w-full max-w-sm bg-white rounded-2xl border border-neutral-200 shadow-lg p-6 space-y-4"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-neutral-900 text-white flex items-center justify-center text-xs font-bold">
              OG
            </div>
            <div>
              <div className="text-sm font-semibold text-neutral-900">Open Gravity</div>
              <div className="text-[11px] text-neutral-500">Private Cloud Instance</div>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1.5">
              Access Password
            </label>
            <input
              type="password"
              autoFocus
              value={cloudPassword}
              onChange={(e) => setCloudPassword(e.target.value)}
              placeholder="Enter password to unlock"
              className="w-full px-3 py-2 rounded-xl border border-neutral-200 text-sm focus:outline-none focus:border-neutral-400"
            />
          </div>
          {cloudAuthError && (
            <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {cloudAuthError}
            </div>
          )}
          <button
            type="submit"
            disabled={cloudAuthBusy}
            className="w-full py-2.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white text-sm font-medium transition disabled:opacity-60"
          >
            {cloudAuthBusy ? 'Unlocking…' : 'Unlock Open Gravity'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex bg-white text-neutral-900 overflow-hidden select-none">
      {/* ---------- LEFT SIDEBAR (Antigravity Style) ---------- */}
      {sidebarOpen && (
        <aside className="w-[264px] shrink-0 bg-[#F9FAFB] border-r border-neutral-200/80 flex flex-col justify-between">
          <div className="flex flex-col min-h-0 flex-1">
            {/* Top Brand Bar */}
            <div className="h-12 px-3.5 flex items-center justify-between border-b border-neutral-200/60">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-md bg-neutral-900 text-white flex items-center justify-center font-bold text-[10px] tracking-tighter">
                  OG
                </div>
                <span className="font-semibold text-sm tracking-tight text-neutral-900">
                  Open Gravity
                </span>
              </div>
              <button
                onClick={() => setSidebarOpen(false)}
                className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-200/60 transition"
                title="Hide sidebar"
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
                  persistUiState(activeProjectId, null);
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
                onClick={() => setPluginsOpen(true)}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-sm text-neutral-700 hover:bg-neutral-200/60 transition"
              >
                <span className="flex items-center gap-2.5">
                  <Puzzle className="w-4 h-4 text-violet-600" />
                  <span>Plugins</span>
                </span>
                <span className="flex items-center gap-1.5 text-[10px] font-medium text-neutral-500">
                  {pluginsSummary.connectedCount > 0 ? `${pluginsSummary.connectedCount} MCP` : 'GitHub · FB'}
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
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
                onClick={() => {
                  setNewProjError('');
                  setNewProjOpen(true);
                }}
                className="text-neutral-400 hover:text-neutral-700 p-0.5 rounded"
                title="Open or add project workspace"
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
                    <div
                      onClick={() => selectProject(proj.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          selectProject(proj.id);
                        }
                      }}
                      title={proj.path || proj.name}
                      className={`group w-full flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
                        isActiveProj
                          ? 'text-neutral-900 bg-neutral-200/70'
                          : 'text-neutral-600 hover:bg-neutral-200/40'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Folder
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isActiveProj ? 'text-blue-600' : 'text-neutral-500'
                          }`}
                        />
                        <span className="truncate">{proj.name}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {projConvs.length > 0 && (
                          <span className="text-[10px] text-neutral-400 group-hover:hidden">
                            {projConvs.length}
                          </span>
                        )}
                        {proj.id !== 'default-workspace' && (
                          <button
                            type="button"
                            onClick={(e) => handleDeleteProject(proj.id, e)}
                            className="hidden group-hover:block text-neutral-400 hover:text-red-500 p-0.5"
                            title="Remove project from list (keeps files on disk)"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-0.5 pl-4 space-y-0.5">
                      {projConvs.map((c) => (
                        <div
                          key={c.id}
                          onClick={() => selectConversation(c)}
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
                              title="Delete conversation"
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
                  OpenHands {openHandsStatus.online ? 'Connected' : 'Off (Docker)'}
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
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-neutral-100 border border-neutral-200/80 text-[11px] font-medium text-neutral-700 shrink-0">
              <Folder className="w-3 h-3 text-blue-600" />
              {activeProject.name}
            </span>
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
                {formatCost(appState?.usage?.totalCostUsd || 0, appState?.settings?.currency || 'USD', nokRate, eurRate)}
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
                    Open Gravity — Inspect. Build. Ship for pennies.
                  </h2>
                  <p className="text-sm text-neutral-500 max-w-md mx-auto">
                    Auto-routed OpenRouter models, evidence-first REA reverse engineering, 4,500+ Treg
                    data/media tools, and isolated multi-site deploys.
                  </p>
                </div>

                {/* Active Project Workspace Header Card */}
                <div className="max-w-2xl mx-auto text-left p-4 rounded-2xl border border-neutral-200 bg-neutral-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
                      <Folder className="w-4 h-4 text-blue-600 shrink-0" />
                      <span className="truncate">{activeProject.name}</span>
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Active Workspace
                      </span>
                    </div>
                    {activeProject.path && (
                      <div className="text-[11px] text-neutral-500 font-mono truncate mt-0.5">
                        {activeProject.path}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setFilesOpen(true)}
                      className="px-2.5 py-1.5 rounded-lg border border-neutral-200 bg-white hover:bg-neutral-50 text-xs font-medium text-neutral-700"
                    >
                      Files
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenProjectFolder(activeProject.id)}
                      className="px-2.5 py-1.5 rounded-lg border border-neutral-200 bg-white hover:bg-neutral-50 text-xs font-medium text-neutral-700"
                    >
                      Open Folder
                    </button>
                    {activeProjectLiveUrl && (
                      <button
                        type="button"
                        onClick={() => openInPreview(activeProjectLiveUrl)}
                        className="px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-xs font-medium text-blue-800"
                      >
                        Live Site
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDeployFolder('.')}
                      className="px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-xs font-medium text-emerald-800"
                    >
                      Deploy
                    </button>
                  </div>
                </div>

                {/* Quick Actions */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 max-w-2xl mx-auto text-left">
                  <button
                    type="button"
                    onClick={() => {
                      setReaOpen(true);
                      loadReaStatus();
                    }}
                    className="p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/40 hover:bg-indigo-50 transition text-left"
                  >
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-indigo-600 mb-1">
                      Inspect · REA
                    </div>
                    <div className="text-xs font-semibold text-neutral-900 mb-0.5">
                      Reverse-Engineer Site/App
                    </div>
                    <div className="text-[11px] text-neutral-600">
                      Capture live evidence into {activeProject.name}.
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      openInPreview(savedApps.find((a) => a.previewUrl)?.previewUrl || 'https://github.com')
                    }
                    className="p-3.5 rounded-xl border border-neutral-200 bg-white hover:border-neutral-300 hover:bg-neutral-50 transition text-left"
                  >
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-blue-600 mb-1">
                      Browse · Right Pane
                    </div>
                    <div className="text-xs font-semibold text-neutral-900 mb-0.5">
                      Open Preview / Browser
                    </div>
                    <div className="text-[11px] text-neutral-600">
                      Open GitHub, Firebase, or live previews beside chat.
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setNewProjError('');
                      setNewProjOpen(true);
                    }}
                    className="p-3.5 rounded-xl border border-neutral-200 bg-white hover:border-neutral-300 hover:bg-neutral-50 transition text-left"
                  >
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-600 mb-1">
                      Workspaces
                    </div>
                    <div className="text-xs font-semibold text-neutral-900 mb-0.5">
                      Open Another Project
                    </div>
                    <div className="text-[11px] text-neutral-600">
                      Browse for any local repo or create a new folder.
                    </div>
                  </button>
                </div>

                {/* Recent Conversations in Active Project */}
                {activeProjectConvs.length > 0 && (
                  <div className="max-w-2xl mx-auto text-left pt-1 space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400 px-1">
                      Recent Conversations in {activeProject.name}
                    </div>
                    <div className="space-y-1.5">
                      {activeProjectConvs.slice(0, 5).map((conv) => (
                        <button
                          key={conv.id}
                          type="button"
                          onClick={() => selectConversation(conv)}
                          className="w-full p-3 rounded-xl border border-neutral-200 bg-white hover:border-neutral-300 hover:bg-neutral-50 flex items-center justify-between gap-3 text-left transition"
                        >
                          <span className="text-xs font-medium text-neutral-900 truncate">
                            {conv.title}
                          </span>
                          <span className="text-[11px] text-neutral-400 shrink-0">
                            {timeAgo(conv.updatedAt)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Saved Sub-Apps / Exports inside Active Project Only */}
                {savedApps.length > 0 && (
                  <div className="max-w-2xl mx-auto text-left pt-1 space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400 px-1">
                      Sub-Apps &amp; Exports in {activeProject.name}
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
                              <span>{activeProject.name}/{appItem.folder}</span>
                              <span className="text-[10px] font-normal text-neutral-400">
                                {appItem.fileCount} files
                              </span>
                            </div>
                            <div className="text-[11px] text-neutral-500 mt-0.5">
                              {appItem.hasIndexHtml
                                ? 'Ready to preview live and expand into a full app'
                                : 'Saved export ready to inspect or build from'}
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
                                  `Build the full app in ${appItem.folder}-app using the saved files in ${appItem.folder} (do NOT re-inspect the live browser).`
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
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          a: ({ href, children, ...props }) => (
                            <a
                              {...props}
                              href={href}
                              onClick={(e) => {
                                if (href && /^https?:\/\//i.test(href) && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
                                  e.preventDefault();
                                  openInPreview(href);
                                }
                              }}
                              title={href && /^https?:\/\//i.test(href) ? 'Open in right pane (Ctrl+click for external)' : undefined}
                            >
                              {children}
                            </a>
                          ),
                        }}
                      >
                        {m.content}
                      </ReactMarkdown>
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
                                    `/preview/${encodeURIComponent(
                                      act.folder || m.nextStep.folder || 'muse-clone'
                                    )}/index.html`
                                  );
                                else if (act.type === 'preview_live') {
                                  const msgUrlMatch = String(m.content || '').match(
                                    /https:\/\/[^\s)"']+\.(?:web\.app|firebaseapp\.com|vercel\.app|run\.app)[^\s)"']*/i
                                  );
                                  const targetUrl =
                                    act.url ||
                                    m.nextStep?.liveUrl ||
                                    (msgUrlMatch ? msgUrlMatch[0].replace(/[.,;]+$/, '') : '');
                                  if (targetUrl) openInPreview(targetUrl);
                                  else setPreviewOpen(true);
                                }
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
                                    `/preview/${encodeURIComponent(folder)}/index.html`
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
                          {formatCost(m.costUsd, appState?.settings?.currency || 'USD', nokRate, eurRate)} (${m.costUsd.toFixed(5)})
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
                      <span>Working ({activeModelObj.name})...</span>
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
            {attachments.length > 0 && (
              <div className="px-3.5 pt-2.5 flex flex-wrap gap-1.5">
                {attachments.map((att, idx) => (
                  <span
                    key={`${att.relativePath}-${idx}`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-neutral-100 border border-neutral-200 text-[11px] text-neutral-700"
                  >
                    <Paperclip className="w-3 h-3 text-neutral-500" />
                    <span className="max-w-[180px] truncate">{att.filename}</span>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`Remove ${att.filename}`}
                      className="text-neutral-400 hover:text-neutral-700"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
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
              {/* Left: Upload + Auto Router Toggle + Model Dropdown */}
              <div className="relative flex items-center gap-1.5" ref={modelMenuRef}>
                <label
                  className="p-1.5 rounded-xl border border-neutral-200 bg-white hover:bg-neutral-50 text-neutral-600 cursor-pointer transition flex items-center justify-center"
                  title="Upload any file (PDF, DOCX, XLSX, PPTX, ODS, CSV, TXT, code, ZIP, images)"
                  aria-label="Upload file"
                >
                  {uploadingFile ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Paperclip className="w-3.5 h-3.5" />
                  )}
                  <input
                    type="file"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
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
                            ? `${importedCount} saved OpenRouter models`
                            : 'OpenRouter models (price / 1M tokens)'}
                        </span>
                        <button
                          type="button"
                          onClick={handleImportModels}
                          disabled={importingModels}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-neutral-100 hover:bg-neutral-200 text-[11px] font-medium text-neutral-700 disabled:opacity-50"
                          title="Import and save all models from OpenRouter"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${importingModels ? 'animate-spin' : ''}`}
                          />
                          {importingModels ? 'Importing...' : 'Sync models'}
                        </button>
                      </div>
                      <input
                        type="text"
                        value={modelSearch}
                        onChange={(e) => setModelSearch(e.target.value)}
                        placeholder="Search models (e.g. claude, deepseek, gemini, gpt)..."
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
                                  title="Test model live against OpenRouter"
                                >
                                  {testingModelId === m.id ? '...' : 'Test'}
                                </button>
                                {!isDeployed && (
                                  <button
                                    type="button"
                                    onClick={(e) => handleDeployModel(m.id, e)}
                                    disabled={deployingModelId === m.id}
                                    className="px-2 py-1 rounded-lg bg-neutral-900 hover:bg-neutral-700 text-[10px] font-medium text-white"
                                    title="Set as active default model (deploy)"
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
        liveUrl={activeProjectLiveUrl}
        projectName={activeProject.name}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        appState={appState}
        apiKeyInput={apiKeyInput}
        setApiKeyInput={setApiKeyInput}
        testingKey={testingKey}
        onTestKey={handleTestKey}
        keyTestResult={keyTestResult}
        importedCount={importedCount}
        importingModels={importingModels}
        onImportModels={handleImportModels}
        manualModelId={manualModelId}
        setManualModelId={setManualModelId}
        testingModelId={testingModelId}
        deployingModelId={deployingModelId}
        modelTestResults={modelTestResults}
        onTestModel={handleTestModel}
        onDeployModel={handleDeployModel}
        ohUrlInput={ohUrlInput}
        setOhUrlInput={setOhUrlInput}
        saveNotice={saveNotice}
        setSaveNotice={setSaveNotice}
        onSave={handleSaveSettings}
        onRefreshState={loadState}
      />

      <AntigravitySyncModal
        open={syncOpen}
        onClose={() => setSyncOpen(false)}
        syncTab={syncTab}
        setSyncTab={setSyncTab}
        syncData={syncData}
        syncNotice={syncNotice}
        syncLoading={syncLoading}
        syncSearch={syncSearch}
        setSyncSearch={setSyncSearch}
        appState={appState}
        timeAgo={timeAgo}
        onImportConversation={handleImportAgyConv}
        onAttachProject={handleAttachAgyProject}
        onSyncRules={handleSyncAgyRules}
      />

      <AdvisorModal
        open={advisorOpen}
        onClose={() => setAdvisorOpen(false)}
        advisorTask={advisorTask}
        setAdvisorTask={setAdvisorTask}
        advisorPreset={advisorPreset}
        advisorLoading={advisorLoading}
        advisorResult={advisorResult}
        strategyLoading={strategyLoading}
        strategyResult={strategyResult}
        importedCount={importedCount}
        modelsCount={models.length}
        appState={appState}
        modelTestResults={modelTestResults}
        testingModelId={testingModelId}
        deployingModelId={deployingModelId}
        onCheckStrategy={handleCheckStrategy}
        onGetAdvice={handleGetAdvice}
        onStartPlan={(starter) => { setInput(starter); setAdvisorOpen(false); }}
        onTestModel={handleTestModel}
        onUseModel={(id) => { setSelectedModel(id); setAdvisorOpen(false); }}
        onDeployModel={handleDeployModel}
      />

      <UsageModal
        open={usageOpen}
        onClose={() => setUsageOpen(false)}
        appState={appState}
        formatCost={formatCost}
        nokRate={nokRate}
      />

      <CustomizationsModal
        open={customOpen}
        onClose={() => setCustomOpen(false)}
        globalRulesInput={globalRulesInput}
        setGlobalRulesInput={setGlobalRulesInput}
        onSave={handleSaveCustomizations}
      />

      <AddProjectModal
        open={newProjOpen}
        onClose={() => {
          setNewProjOpen(false);
          setNewProjError('');
        }}
        newProjName={newProjName}
        setNewProjName={setNewProjName}
        newProjPath={newProjPath}
        setNewProjPath={setNewProjPath}
        createIfMissing={newProjCreate}
        setCreateIfMissing={setNewProjCreate}
        error={newProjError}
        onSubmit={handleAddProject}
      />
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
      <PluginsModal
        open={pluginsOpen}
        onClose={() => setPluginsOpen(false)}
        onStatusChange={(s) => setPluginsSummary(s)}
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
