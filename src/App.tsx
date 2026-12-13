import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  classifyError,
  formatRawError,
  type AppErrorCode,
  type ErrorLogEntry,
} from '../electron/errorClassifier';
import { BrainsView } from './components/BrainsView';
import { ErrorLogDrawer } from './components/ErrorLogDrawer';
import { SettingsView } from './components/SettingsView';
import { ActiveTab, Sidebar } from './components/Sidebar';
import { StudioView } from './components/StudioView';
import { ToolsView } from './components/ToolsView';
import {
  copyPreviewAgentSetup,
  copyPreviewStylePrompt,
  createPreviewAppSnapshot,
  createPreviewVideoProject,
  deletePreviewBrainProfile,
  deletePreviewStyleTrack,
  deletePreviewVideoProject,
  EMPTY_PREVIEW_BRAINS,
  loadPreviewBrains,
  loadPreviewStudio,
  savePreviewBrainProfile,
  savePreviewSettings,
  savePreviewStudio,
  setPreviewBrainRoles,
  testPreviewBrainProfile,
  updatePreviewVideoProject,
  upsertPreviewStyleTrack,
} from './utils/previewStudioStore';
import type {
  AgentId,
  AppSettings,
  AppStateSnapshot,
  BrainProfileInput,
  BrainRoleSelection,
  BrainsSnapshot,
  DeltaBackupRecord,
  DeltaCheckResult,
  DeltaDownloadProgress,
  InstallProgressEvent,
  McpServerState,
  OfflineUpdateInspectResult,
  OneClickUpdateResult,
  ReferenceStyleSpec,
  StartupVersionNotice,
  StudioStoreSnapshot,
  StyleTrack,
  ToolId,
  ToolsStoreData,
  UpdateCheckResult,
  UpdateDownloadProgress,
  VideoProductionProject,
} from './types/electron';

const ERROR_LOG_STORAGE_KEY = 'videostudio_error_log_v1';
const MAX_ERROR_LOG_ENTRIES = 200;

function loadErrorLogs(): ErrorLogEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(ERROR_LOG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ErrorLogEntry[]).slice(0, MAX_ERROR_LOG_ENTRIES) : [];
  } catch {
    return [];
  }
}

function saveErrorLogs(entries: ErrorLogEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      ERROR_LOG_STORAGE_KEY,
      JSON.stringify(entries.slice(0, MAX_ERROR_LOG_ENTRIES))
    );
  } catch {
    // ignore storage quota errors
  }
}

export default function App() {
  const isElectron = typeof window !== 'undefined' && Boolean(window.electronAPI);
  const [activeTab, setActiveTab] = useState<ActiveTab>('tools');
  const [snapshot, setSnapshot] = useState<AppStateSnapshot | null>(() =>
    typeof window !== 'undefined' && !window.electronAPI ? createPreviewAppSnapshot() : null
  );
  const [brains, setBrains] = useState<BrainsSnapshot | null>(() =>
    typeof window !== 'undefined' && !window.electronAPI ? loadPreviewBrains() : null
  );
  const [studio, setStudio] = useState<StudioStoreSnapshot | null>(() =>
    typeof window !== 'undefined' && !window.electronAPI ? loadPreviewStudio() : null
  );
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [updateCheck, setUpdateCheck] = useState<UpdateCheckResult | null>(null);
  const [updateDownload, setUpdateDownload] = useState<UpdateDownloadProgress | null>(null);
  const [deltaCheck, setDeltaCheck] = useState<DeltaCheckResult | null>(null);
  const [deltaDownload, setDeltaDownload] = useState<DeltaDownloadProgress | null>(null);
  const [deltaBackups, setDeltaBackups] = useState<DeltaBackupRecord[]>([]);
  const [offlineInspect, setOfflineInspect] = useState<OfflineUpdateInspectResult | null>(null);
  const [startupNotice, setStartupNotice] = useState<StartupVersionNotice | null>(null);
  const [installProgress, setInstallProgress] = useState<InstallProgressEvent | null>(null);
  const [installLogs, setInstallLogs] = useState<string[]>([]);
  const [errorLogs, setErrorLogs] = useState<ErrorLogEntry[]>(() => loadErrorLogs());
  const loggedSignaturesRef = useRef<Set<string>>(new Set());

  const logError = useCallback(
    (
      section: string,
      error: unknown,
      override?: {
        code?: AppErrorCode;
        description?: string;
        rawError?: string;
        dedupeKey?: string;
      }
    ) => {
      if (override?.dedupeKey) {
        if (loggedSignaturesRef.current.has(override.dedupeKey)) return;
        loggedSignaturesRef.current.add(override.dedupeKey);
      }
      const classified = classifyError(error);
      const entry: ErrorLogEntry = {
        id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        code: override?.code ?? classified.code,
        description: override?.description ?? classified.description,
        section,
        timestamp: new Date().toISOString(),
        rawError: override?.rawError ?? classified.rawError ?? formatRawError(error),
      };
      setErrorLogs((prev) => {
        const next = [entry, ...prev].slice(0, MAX_ERROR_LOG_ENTRIES);
        saveErrorLogs(next);
        return next;
      });
    },
    []
  );

  const handleClearErrorLogs = useCallback(() => {
    loggedSignaturesRef.current.clear();
    setErrorLogs([]);
    saveErrorLogs([]);
  }, []);

  const refreshInitialState = useCallback(async () => {
    if (!window.electronAPI) return;
    try {
      const [state, brainsState, studioState, backupsList, notice] = await Promise.all([
        window.electronAPI.getInitialState(),
        window.electronAPI.getBrainsState(),
        window.electronAPI.getStudioState(),
        window.electronAPI.listDeltaBackups(),
        window.electronAPI.getStartupVersionNotice(),
      ]);
      setSnapshot(state);
      setBrains(brainsState);
      setStudio(studioState);
      setDeltaBackups(backupsList);
      if (notice) setStartupNotice(notice);
    } catch (err) {
      const classified = classifyError(err);
      setLoadError(`${classified.code}: ${classified.description}`);
      logError('النظام', err);
    }
  }, [logError]);

  useEffect(() => {
    if (!window.electronAPI) return;
    void refreshInitialState();

    const unsubProgress = window.electronAPI.onScanProgress((progress) => {
      setSnapshot((prev) => (prev ? { ...prev, scanProgress: progress } : prev));
    });

    const unsubTools = window.electronAPI.onToolsUpdated((toolsData: ToolsStoreData) => {
      setSnapshot((prev) => (prev ? { ...prev, toolsData } : prev));
      void refreshInitialState();
    });

    const unsubSettings = window.electronAPI.onSettingsUpdated((settings: AppSettings) => {
      setSnapshot((prev) => (prev ? { ...prev, settings } : prev));
    });

    const unsubBrains = window.electronAPI.onBrainsUpdated((nextBrains: BrainsSnapshot) => {
      setBrains(nextBrains);
    });

    const unsubMcp = window.electronAPI.onMcpUpdated((nextMcp: McpServerState) => {
      setBrains((prev) => (prev ? { ...prev, mcp: nextMcp } : prev));
    });

    const unsubStudio = window.electronAPI.onStudioUpdated((nextStudio: StudioStoreSnapshot) => {
      setStudio(nextStudio);
    });

    const unsubUpdateProgress = window.electronAPI.onUpdateDownloadProgress((prog) => {
      setUpdateDownload(prog);
    });

    const unsubDeltaProgress = window.electronAPI.onDeltaDownloadProgress((prog) => {
      setDeltaDownload(prog);
    });

    const unsubStartupNotice = window.electronAPI.onStartupVersionNotice((notice) => {
      setStartupNotice(notice);
    });

    const unsubInstallProgress = window.electronAPI.onInstallProgress((evt) => {
      setInstallProgress(evt);
      if (evt.logLine) {
        setInstallLogs((prev) => {
          const next = [...prev, evt.logLine!];
          return next.length > 300 ? next.slice(next.length - 300) : next;
        });
      }
    });

    return () => {
      unsubProgress();
      unsubTools();
      unsubSettings();
      unsubBrains();
      unsubMcp();
      unsubStudio();
      unsubUpdateProgress();
      unsubDeltaProgress();
      unsubStartupNotice();
      unsubInstallProgress();
    };
  }, [refreshInitialState]);

  useEffect(() => {
    const onWindowError = (event: ErrorEvent) => {
      logError('النظام', event.error ?? event.message);
    };
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      logError('النظام', event.reason);
    };
    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    return () => {
      window.removeEventListener('error', onWindowError);
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
    };
  }, [logError]);

  useEffect(() => {
    if (!isElectron || !brains || brains.mcp.running || !brains.mcp.error) return;
    logError('الايجنت', brains.mcp.error, {
      dedupeKey: `mcp:${brains.mcp.error}`,
    });
  }, [isElectron, brains, logError]);

  useEffect(() => {
    if (!isElectron || !snapshot) return;
    for (const tool of Object.values(snapshot.toolsData.tools)) {
      if (tool.status === 'broken' && tool.checkedAt) {
        const raw = tool.error || `${tool.id}: broken`;
        logError('الأدوات', raw, {
          dedupeKey: `tool:${tool.id}:${tool.checkedAt}:${raw}`,
        });
      }
    }
  }, [isElectron, snapshot, logError]);

  const handleRescanAll = async () => {
    if (!window.electronAPI) {
      setPreviewNotice('فحص أدوات الجهاز الفعلي يعمل داخل نسخة Windows المثبتة فقط.');
      return;
    }
    try {
      const updated = await window.electronAPI.rescanAllTools();
      setSnapshot((prev) => (prev ? { ...prev, toolsData: updated } : prev));
      await refreshInitialState();
    } catch (err) {
      logError('الأدوات', err);
    }
  };

  const handlePickManualPath = async (toolId: ToolId) => {
    if (!window.electronAPI) {
      setPreviewNotice('تحديد المسارات من القرص يعمل داخل نسخة Windows المثبتة فقط.');
      return;
    }
    try {
      const updatedRecord = await window.electronAPI.pickAndVerifyToolPath(toolId);
      if (!updatedRecord) return;
      setSnapshot((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          toolsData: {
            ...prev.toolsData,
            tools: {
              ...prev.toolsData.tools,
              [toolId]: updatedRecord,
            },
          },
        };
      });
      await refreshInitialState();
    } catch (err) {
      logError('الأدوات', err);
    }
  };

  const handleSaveSettings = async (partial: Partial<AppSettings>) => {
    if (!window.electronAPI) {
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              settings: savePreviewSettings(prev.settings, partial),
            }
          : prev
      );
      return;
    }
    const next = await window.electronAPI.saveSettings(partial);
    setSnapshot((prev) => (prev ? { ...prev, settings: next } : prev));
  };

  const handleCopyReport = async (): Promise<boolean> => {
    if (!window.electronAPI) {
      setPreviewNotice('تقرير الفحص التفصيلي يتاح بعد إجراء فحص حقيقي داخل نسخة Windows المثبتة.');
      return false;
    }
    const res = await window.electronAPI.copyDiagnosticReport();
    return res.ok;
  };

  const handleInstallTool = async (toolId: ToolId) => {
    if (!window.electronAPI) {
      setPreviewNotice('تنزيل وتثبيت الأدوات على الجهاز يعمل داخل نسخة Windows المثبتة فقط.');
      return;
    }
    setInstallLogs([]);
    try {
      const res = await window.electronAPI.installAndVerifyTool(toolId);
      setSnapshot((prev) => (prev ? { ...prev, toolsData: res.toolsData } : prev));
      if (!res.ok && res.error) {
        logError('الأدوات', res.error);
      }
      await refreshInitialState();
    } catch (err) {
      logError('الأدوات', err);
    }
  };

  const handleRunOrderedSetup = async () => {
    if (!window.electronAPI) {
      setPreviewNotice('التجهيز التلقائي بالترتيب يعمل داخل نسخة Windows المثبتة فقط.');
      return;
    }
    setInstallLogs([]);
    try {
      const res = await window.electronAPI.runOrderedAutoSetup();
      setSnapshot((prev) => (prev ? { ...prev, toolsData: res.toolsData } : prev));
      if (!res.ok && res.error) {
        logError('الأدوات', res.error);
      }
      await refreshInitialState();
    } catch (err) {
      logError('الأدوات', err);
    }
  };

  const handleClearInstallLog = () => {
    setInstallProgress(null);
    setInstallLogs([]);
  };

  const handleSaveBrainProfile = async (input: BrainProfileInput) => {
    if (!window.electronAPI) {
      const next = savePreviewBrainProfile(brains ?? EMPTY_PREVIEW_BRAINS, input);
      setBrains(next);
      return next;
    }
    try {
      const next = await window.electronAPI.saveBrainProfile(input);
      setBrains(next);
      return next;
    } catch (err) {
      logError('مفاتيح API', err);
      throw err;
    }
  };

  const handleDeleteBrainProfile = async (id: string) => {
    if (!window.electronAPI) {
      const next = deletePreviewBrainProfile(brains ?? EMPTY_PREVIEW_BRAINS, id);
      setBrains(next);
      return next;
    }
    const next = await window.electronAPI.deleteBrainProfile(id);
    setBrains(next);
    return next;
  };

  const handleTestBrainProfile = async (id: string) => {
    if (!window.electronAPI) {
      setPreviewNotice('الاختبار ده بيشتغل في النسخة المثبتة بس');
      setBrains((prev) => (prev ? testPreviewBrainProfile(prev, id) : prev));
      return;
    }
    try {
      const res = await window.electronAPI.testBrainProfile(id);
      setBrains(res.snapshot);
      if (!res.result.ok) {
        const rawText = res.result.rawError || res.result.error || 'فشل اختبار الاتصال';
        logError('مفاتيح API', rawText, {
          code: (res.result.errorCode as AppErrorCode | null | undefined) ?? undefined,
          description: res.result.errorDescription || res.result.error || undefined,
          rawError: rawText,
        });
      }
    } catch (err) {
      logError('مفاتيح API', err);
    }
  };

  const handleSetBrainRoles = async (roles: BrainRoleSelection) => {
    if (!window.electronAPI) {
      const res = setPreviewBrainRoles(brains ?? EMPTY_PREVIEW_BRAINS, roles);
      setBrains(res.snapshot);
      return { ok: res.ok, error: res.error };
    }
    try {
      const res = await window.electronAPI.setBrainRoles(roles);
      setBrains(res.snapshot);
      if (!res.ok && res.error) {
        logError('مفاتيح API', res.error);
      }
      return { ok: res.ok, error: res.error };
    } catch (err) {
      logError('مفاتيح API', err);
      const classified = classifyError(err);
      return { ok: false, error: `${classified.code}: ${classified.description}` };
    }
  };

  const handleRegenerateMcpToken = async () => {
    if (!window.electronAPI) {
      setPreviewNotice('تجديد رمز MCP يتم داخل نسخة Windows المثبتة فقط.');
      return;
    }
    const next = await window.electronAPI.regenerateMcpToken();
    setBrains(next);
  };

  const handleCopyAgentSetup = async (agentId: AgentId): Promise<boolean> => {
    if (!window.electronAPI) {
      return copyPreviewAgentSetup(agentId);
    }
    const res = await window.electronAPI.copyAgentSetup(agentId);
    return res.ok;
  };

  const handleCopyMcpToken = async (): Promise<boolean> => {
    if (!window.electronAPI) {
      setPreviewNotice('رمز MCP الفعلي يتوفر عند تشغيل خادم 127.0.0.1 داخل نسخة Windows المثبتة.');
      return false;
    }
    const res = await window.electronAPI.copyMcpToken();
    return res.ok;
  };

  // Studio handlers (work in both Electron desktop and interactive browser preview)
  const handleSelectStudioTrack = async (trackId: string) => {
    if (!window.electronAPI) {
      setStudio((prev) => (prev ? savePreviewStudio({ ...prev, activeTrackId: trackId }) : prev));
      return;
    }
    const next = await window.electronAPI.setStudioSelection({ activeTrackId: trackId });
    setStudio(next);
  };

  const handleSelectStudioProject = async (projectId: string | null) => {
    if (!window.electronAPI) {
      setStudio((prev) =>
        prev ? savePreviewStudio({ ...prev, activeProjectId: projectId }) : prev
      );
      return;
    }
    const next = await window.electronAPI.setStudioSelection({ activeProjectId: projectId });
    setStudio(next);
  };

  const handleSaveStyleTrack = async (track: {
    id?: string;
    name: string;
    description: string;
    sourceType?: StyleTrack['sourceType'];
    requiredTools?: StyleTrack['requiredTools'];
    codeOnlyNoImageGen?: boolean;
    style: ReferenceStyleSpec;
  }) => {
    if (!window.electronAPI) {
      setStudio((prev) => (prev ? upsertPreviewStyleTrack(prev, track) : prev));
      return;
    }
    const next = await window.electronAPI.saveStyleTrack(track);
    setStudio(next);
  };

  const handleDeleteStyleTrack = async (trackId: string) => {
    if (!window.electronAPI) {
      setStudio((prev) => (prev ? deletePreviewStyleTrack(prev, trackId) : prev));
      return;
    }
    const next = await window.electronAPI.deleteStyleTrack(trackId);
    setStudio(next);
  };

  const handleCopyStylePrompt = async (trackId: string) => {
    if (!window.electronAPI) {
      return studio ? copyPreviewStylePrompt(studio, trackId) : false;
    }
    const res = await window.electronAPI.copyStylePrompt(trackId);
    return res.ok;
  };

  const handleAnalyzeReferenceVideo = async (trackName?: string) => {
    if (!window.electronAPI) {
      return {
        ok: false,
        error:
          'تحليل الفيديو المرجعي واستخراج اللقطات عبر FFprobe/FFmpeg يعمل داخل البرنامج المثبت على Windows فقط.',
      };
    }
    try {
      const res = await window.electronAPI.pickAndAnalyzeReferenceVideo(trackName);
      if (res.snapshot) {
        setStudio(res.snapshot);
      }
      if (!res.canceled && !res.ok && res.error) {
        logError('استوديو الفيديو', res.error);
      }
      return { canceled: res.canceled, ok: res.ok, error: res.error };
    } catch (err) {
      logError('استوديو الفيديو', err);
      const classified = classifyError(err);
      return { ok: false, error: `${classified.code}: ${classified.description}` };
    }
  };

  const handleCreateVideoProject = async (input: {
    trackId: string;
    title: string;
    topic: string;
    durationSec?: number;
    aspectRatio?: '16:9' | '9:16';
    writingReference?: string;
  }): Promise<string | null> => {
    if (!window.electronAPI) {
      let createdId: string | null = null;
      setStudio((prev) => {
        if (!prev) return prev;
        const next = createPreviewVideoProject(prev, input);
        createdId = next.activeProjectId;
        return next;
      });
      return createdId;
    }
    const next = await window.electronAPI.createVideoProject(input);
    setStudio(next);
    return next.activeProjectId;
  };

  const handleUpdateVideoProject = async (
    projectId: string,
    patch: Partial<VideoProductionProject>
  ) => {
    if (!window.electronAPI) {
      setStudio((prev) => (prev ? updatePreviewVideoProject(prev, projectId, patch) : prev));
      return;
    }
    const next = await window.electronAPI.updateVideoProject(projectId, patch);
    setStudio(next);
  };

  const handleDeleteVideoProject = async (projectId: string) => {
    if (!window.electronAPI) {
      setStudio((prev) => (prev ? deletePreviewVideoProject(prev, projectId) : prev));
      return;
    }
    const next = await window.electronAPI.deleteVideoProject(projectId);
    setStudio(next);
  };

  const handlePickProjectVoiceFile = async (projectId: string) => {
    if (!window.electronAPI) {
      setStudio((prev) =>
        prev
          ? updatePreviewVideoProject(prev, projectId, {
              lastBrainOutputNote: 'اختيار ملف صوت من القرص يعمل في نسخة Windows المثبتة فقط.',
            })
          : prev
      );
      return;
    }
    const next = await window.electronAPI.pickProjectVoiceFile(projectId);
    if (next) setStudio(next);
  };

  const handleExportProjectScriptText = async (projectId: string) => {
    if (!window.electronAPI) {
      const proj = studio?.projects.find((p) => p.id === projectId);
      if (proj) {
        void navigator.clipboard?.writeText(proj.scriptText || '');
      }
      return { ok: false };
    }
    return window.electronAPI.exportProjectScriptText(projectId);
  };

  const handleSuggestTopics = async (trackId: string, hint?: string) => {
    if (!window.electronAPI) {
      return {
        ok: false,
        topics: [],
        error:
          'اقتراح المواضيع تلقائياً بالـAPI يعمل في نسخة VideoStudio المثبتة حيث يُحفظ مفتاحك بأمان.',
      };
    }
    try {
      const res = await window.electronAPI.suggestTrackTopics(trackId, hint);
      if (!res.ok && res.error) logError('استوديو الفيديو', res.error);
      return res;
    } catch (err) {
      logError('استوديو الفيديو', err);
      const classified = classifyError(err);
      return { ok: false, topics: [], error: `${classified.code}: ${classified.description}` };
    }
  };

  const handleGenerateProjectStageWithBrain = async (
    projectId: string,
    stage: 'ideas' | 'titles' | 'script' | 'plan'
  ) => {
    if (!window.electronAPI) {
      return {
        ok: false,
        error:
          'توليد الأفكار والعناوين والسكربت وخطة المشاهد بالـAPI يعمل في نسخة سطح المكتب المثبتة حيث تُحفظ المفاتيح مشفرة.',
      };
    }
    try {
      const res = await window.electronAPI.generateProjectStageWithBrain(projectId, stage);
      setStudio(res.snapshot);
      if (!res.ok && res.error) {
        logError('استوديو الفيديو', res.error);
      }
      return { ok: res.ok, error: res.error };
    } catch (err) {
      logError('استوديو الفيديو', err);
      const classified = classifyError(err);
      return { ok: false, error: `${classified.code}: ${classified.description}` };
    }
  };

  const handleExportVideoBundle = async (projectId: string) => {
    if (!window.electronAPI) {
      return { ok: false, error: 'التصدير المباشر لمجلد output يعمل في النسخة المثبتة.' };
    }
    try {
      const res = await window.electronAPI.exportProjectVideoBundle(projectId);
      if (res.snapshot) setStudio(res.snapshot);
      if (!res.ok && res.error) logError('استوديو الفيديو', res.error);
      return { ok: res.ok, htmlPath: res.htmlPath, srtPath: res.srtPath, error: res.error };
    } catch (err) {
      logError('استوديو الفيديو', err);
      const classified = classifyError(err);
      return { ok: false, error: `${classified.code}: ${classified.description}` };
    }
  };

  const handleRenderVideoMp4 = async (projectId: string) => {
    if (!window.electronAPI) {
      return {
        ok: false,
        error: 'تصيير ملف MP4 عبر FFmpeg يعمل في نسخة VideoStudio المثبتة على Windows فقط.',
      };
    }
    try {
      const res = await window.electronAPI.renderProjectVideoMp4(projectId);
      if (res.snapshot) setStudio(res.snapshot);
      if (!res.ok && res.error) logError('استوديو الفيديو', res.error);
      return { ok: res.ok, mp4Path: res.mp4Path, error: res.error };
    } catch (err) {
      logError('استوديو الفيديو', err);
      const classified = classifyError(err);
      return { ok: false, error: `${classified.code}: ${classified.description}` };
    }
  };

  const handleCheckUpdates = async (githubRepo: string) => {
    if (!window.electronAPI) {
      setPreviewNotice('فحص إصدارات GitHub Releases يعمل داخل نسخة Windows المثبتة فقط.');
      return;
    }
    setUpdateDownload(null);
    try {
      const result = await window.electronAPI.checkForUpdates(githubRepo);
      setUpdateCheck(result);
      if (result.error) {
        logError('التحديثات', result.error);
      }
      setSnapshot((prev) =>
        prev ? { ...prev, settings: { ...prev.settings, githubRepo: githubRepo.trim() } } : prev
      );
    } catch (err) {
      logError('التحديثات', err);
    }
  };

  const handleDownloadUpdate = async (downloadUrl: string, assetName: string) => {
    if (!window.electronAPI) {
      setPreviewNotice('تنزيل المثبت يعمل داخل نسخة Windows المثبتة فقط.');
      return;
    }
    try {
      const res = await window.electronAPI.downloadUpdate(downloadUrl, assetName);
      if (!res.ok && res.error) {
        logError('التحديثات', res.error);
        setUpdateDownload({
          downloading: false,
          downloadedBytes: 0,
          totalBytes: null,
          percent: null,
          filePath: null,
          error: res.error,
        });
      }
    } catch (err) {
      logError('التحديثات', err);
    }
  };

  const handleInstallUpdate = async (filePath: string) => {
    if (!window.electronAPI) return;
    try {
      const res = await window.electronAPI.installUpdate(filePath);
      if (!res.ok && res.error) {
        logError('التحديثات', res.error);
        throw new Error(res.error);
      }
    } catch (err) {
      logError('التحديثات', err);
      throw err;
    }
  };

  const handleOpenReleasePage = async (releaseUrl: string) => {
    if (!window.electronAPI) return;
    await window.electronAPI.openReleasePage(releaseUrl);
  };

  const handleSaveGithubToken = async (token: string) => {
    if (!window.electronAPI) {
      setPreviewNotice('حفظ رمز GitHub مشفراً يعمل داخل نسخة Windows المثبتة فقط.');
      return;
    }
    const next = await window.electronAPI.saveGithubToken(token);
    setSnapshot((prev) => (prev ? { ...prev, settings: next } : prev));
  };

  const handleCheckDeltaUpdates = async (githubRepo: string, branch: string) => {
    if (!window.electronAPI) {
      setDeltaCheck({
        checkedAt: new Date().toISOString(),
        repo: githubRepo,
        branch,
        currentVersion: '1.8.0',
        remoteVersion: null,
        commitSha: null,
        treeSha: null,
        hasChanges: false,
        addedCount: 0,
        modifiedCount: 0,
        removedCount: 0,
        estimatedDownloadBytes: 0,
        items: [],
        requiresFullInstaller: false,
        fullInstallerReasons: [],
        truncatedTree: false,
        error:
          'فحص التحديثات الجزئية ومقارنة بصمة SHA-1 للملفات المحلية يعمل داخل نسخة Windows المثبتة فقط.',
      });
      return;
    }
    setDeltaDownload(null);
    try {
      const result = await window.electronAPI.checkDeltaUpdate(githubRepo, branch);
      setDeltaCheck(result);
      if (result.error) {
        logError('التحديثات', result.error);
      }
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              settings: {
                ...prev.settings,
                githubRepo: githubRepo.trim(),
                githubBranch: branch.trim() || 'main',
              },
            }
          : prev
      );
    } catch (err) {
      logError('التحديثات', err);
    }
  };

  const handleApplyDeltaUpdate = async (
    githubRepo: string,
    branch: string,
    checkResult: DeltaCheckResult
  ) => {
    if (!window.electronAPI) return;
    try {
      const res = await window.electronAPI.stageAndApplyDeltaUpdate(
        githubRepo,
        branch,
        checkResult
      );
      if (!res.ok && res.error) {
        logError('التحديثات', res.error);
        throw new Error(res.error);
      }
    } catch (err) {
      logError('التحديثات', err);
      throw err;
    }
  };

  const handleOneClickPatchUpdate = async (): Promise<OneClickUpdateResult> => {
    if (!window.electronAPI) {
      return {
        ok: false,
        status: 'error',
        error: 'التحديث السلس بضغطة واحدة وتنزيل الملفات المتغيرة فقط يعمل داخل نسخة Windows المثبتة فقط.',
      };
    }
    setDeltaDownload(null);
    try {
      const res = await window.electronAPI.runOneClickPatchUpdate();
      if (res.checkResult) {
        setDeltaCheck(res.checkResult);
      }
      if (!res.ok && res.error) {
        logError('التحديثات', res.error);
      }
      return res;
    } catch (err) {
      logError('التحديثات', err);
      const classified = classifyError(err);
      return {
        ok: false,
        status: 'error',
        error: `${classified.code}: ${classified.description}`,
      };
    }
  };

  const handleRefreshBackups = async () => {
    if (!window.electronAPI) {
      setPreviewNotice('النسخ الاحتياطية للملفات تُدار داخل نسخة Windows المثبتة فقط.');
      return;
    }
    try {
      const list = await window.electronAPI.listDeltaBackups();
      setDeltaBackups(list);
    } catch (err) {
      logError('التحديثات', err);
    }
  };

  const handleRollbackToBackup = async (backupId: string) => {
    if (!window.electronAPI) return;
    try {
      const res = await window.electronAPI.rollbackToBackup(backupId);
      if (!res.ok && res.error) {
        logError('التحديثات', res.error);
        throw new Error(res.error);
      }
    } catch (err) {
      logError('التحديثات', err);
      throw err;
    }
  };

  const handlePickOfflineSource = async (mode: 'zip' | 'folder') => {
    if (!window.electronAPI) {
      setPreviewNotice('اختيار ملف ZIP أو مجلد محلي للتحديث يعمل داخل نسخة Windows المثبتة فقط.');
      return;
    }
    try {
      const res = await window.electronAPI.pickOfflineUpdateSource(mode);
      if (res) {
        setOfflineInspect(res);
        if (res.error) {
          logError('التحديثات', res.error);
        }
      }
    } catch (err) {
      logError('التحديثات', err);
    }
  };

  const handleApplyOfflineUpdate = async (stagingId: string) => {
    if (!window.electronAPI) return;
    try {
      const res = await window.electronAPI.applyOfflineStagedUpdate(stagingId);
      if (!res.ok && res.error) {
        logError('التحديثات', res.error);
        throw new Error(res.error);
      }
    } catch (err) {
      logError('التحديثات', err);
      throw err;
    }
  };

  const workingCount = snapshot
    ? Object.values(snapshot.toolsData.tools).filter((t) => t.status === 'working').length
    : null;
  const totalCount = snapshot ? Object.keys(snapshot.toolsData.tools).length : null;
  const connectedAgentsCount = brains
    ? brains.mcp.agents.filter((a) => a.connected).length
    : null;
  const studioProjectsCount = studio ? studio.projects.length : null;

  const handleSelectTab = (tab: ActiveTab) => {
    setPreviewNotice(null);
    setActiveTab(tab);
  };

  return (
    <div className="h-screen w-full flex bg-[#0B0F17] text-slate-100 overflow-hidden">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        isDesktop={isElectron}
        workingCount={workingCount}
        totalCount={totalCount}
        connectedAgentsCount={connectedAgentsCount}
        studioProjectsCount={studioProjectsCount}
      />

      <main className="flex-1 overflow-y-auto px-8 py-7">
        <div className="max-w-6xl mx-auto">
          {loadError ? (
            <div className="rounded-xl border border-red-500/30 bg-red-950/20 p-6 text-sm text-red-200">
              {loadError}
            </div>
          ) : !snapshot || !brains || !studio ? (
            <div className="flex items-center justify-center py-24 text-sm text-slate-400 gap-3">
              <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
              <span>جاري تهيئة البيئة وقراءة مواصفات الجهاز...</span>
            </div>
          ) : activeTab === 'tools' ? (
            <ToolsView
              isDesktop={isElectron}
              previewNotice={previewNotice}
              toolsData={snapshot.toolsData}
              scanProgress={snapshot.scanProgress}
              installProgress={installProgress}
              installLogs={installLogs}
              onRescanAll={handleRescanAll}
              onPickManualPath={handlePickManualPath}
              onInstallTool={handleInstallTool}
              onRunOrderedSetup={handleRunOrderedSetup}
              onClearInstallLog={handleClearInstallLog}
              onCopyReport={handleCopyReport}
            />
          ) : activeTab === 'brains' ? (
            <BrainsView
              isDesktop={isElectron}
              previewNotice={previewNotice}
              brains={brains}
              onSaveProfile={handleSaveBrainProfile}
              onDeleteProfile={handleDeleteBrainProfile}
              onTestProfile={handleTestBrainProfile}
              onSetRoles={handleSetBrainRoles}
              onRegenerateMcpToken={handleRegenerateMcpToken}
              onCopyAgentSetup={handleCopyAgentSetup}
              onCopyMcpToken={handleCopyMcpToken}
            />
          ) : activeTab === 'studio' ? (
            <StudioView
              isDesktop={isElectron}
              studio={studio}
              brains={brains}
              toolsData={snapshot.toolsData}
              onSelectTrack={handleSelectStudioTrack}
              onSelectProject={handleSelectStudioProject}
              onSaveTrack={handleSaveStyleTrack}
              onDeleteTrack={handleDeleteStyleTrack}
              onCopyStylePrompt={handleCopyStylePrompt}
              onAnalyzeReferenceVideo={handleAnalyzeReferenceVideo}
              onCreateProject={handleCreateVideoProject}
              onUpdateProject={handleUpdateVideoProject}
              onDeleteProject={handleDeleteVideoProject}
              onPickVoiceFile={handlePickProjectVoiceFile}
              onExportScriptText={handleExportProjectScriptText}
              onSuggestTopics={handleSuggestTopics}
              onGenerateStageWithBrain={handleGenerateProjectStageWithBrain}
              onExportVideoBundle={handleExportVideoBundle}
              onRenderVideoMp4={handleRenderVideoMp4}
            />
          ) : (
            <SettingsView
              isDesktop={isElectron}
              previewNotice={previewNotice}
              hardware={snapshot.hardware}
              settings={snapshot.settings}
              appVersion={snapshot.appVersion}
              models={snapshot.toolsData.tools.whisper_models?.models || []}
              recommendedModelId={snapshot.recommendedModelId}
              updateCheck={updateCheck}
              updateDownload={updateDownload}
              deltaCheck={deltaCheck}
              deltaDownload={deltaDownload}
              deltaBackups={deltaBackups}
              offlineInspect={offlineInspect}
              startupNotice={startupNotice}
              onSaveSettings={handleSaveSettings}
              onSaveGithubToken={handleSaveGithubToken}
              onCheckUpdates={handleCheckUpdates}
              onDownloadUpdate={handleDownloadUpdate}
              onInstallUpdate={handleInstallUpdate}
              onOpenReleasePage={handleOpenReleasePage}
              onCheckDeltaUpdates={handleCheckDeltaUpdates}
              onOneClickPatchUpdate={handleOneClickPatchUpdate}
              onApplyDeltaUpdate={handleApplyDeltaUpdate}
              onRefreshBackups={handleRefreshBackups}
              onRollbackToBackup={handleRollbackToBackup}
              onPickOfflineSource={handlePickOfflineSource}
              onApplyOfflineUpdate={handleApplyOfflineUpdate}
            />
          )}
        </div>
      </main>

      <ErrorLogDrawer entries={errorLogs} onClear={handleClearErrorLogs} />
    </div>
  );
}
