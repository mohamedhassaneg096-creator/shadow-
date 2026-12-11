import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { BrainsView } from './components/BrainsView';
import { BrowserNotice } from './components/BrowserNotice';
import { SettingsView } from './components/SettingsView';
import { ActiveTab, Sidebar } from './components/Sidebar';
import { StudioView } from './components/StudioView';
import { ToolsView } from './components/ToolsView';
import {
  copyPreviewStylePrompt,
  createPreviewVideoProject,
  deletePreviewStyleTrack,
  deletePreviewVideoProject,
  EMPTY_PREVIEW_BRAINS,
  loadPreviewStudio,
  savePreviewStudio,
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

export default function App() {
  const isElectron = typeof window !== 'undefined' && Boolean(window.electronAPI);
  const [activeTab, setActiveTab] = useState<ActiveTab>('tools');
  const [snapshot, setSnapshot] = useState<AppStateSnapshot | null>(null);
  const [brains, setBrains] = useState<BrainsSnapshot | null>(null);
  const [studio, setStudio] = useState<StudioStoreSnapshot | null>(() =>
    typeof window !== 'undefined' && !window.electronAPI ? loadPreviewStudio() : null
  );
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
      setLoadError(err instanceof Error ? err.message : 'تعذر قراءة حالة النظام');
    }
  }, []);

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

  const handleRescanAll = async () => {
    if (!window.electronAPI) return;
    const updated = await window.electronAPI.rescanAllTools();
    setSnapshot((prev) => (prev ? { ...prev, toolsData: updated } : prev));
    await refreshInitialState();
  };

  const handlePickManualPath = async (toolId: ToolId) => {
    if (!window.electronAPI) return;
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
  };

  const handleSaveSettings = async (partial: Partial<AppSettings>) => {
    if (!window.electronAPI) return;
    const next = await window.electronAPI.saveSettings(partial);
    setSnapshot((prev) => (prev ? { ...prev, settings: next } : prev));
  };

  const handleCopyReport = async (): Promise<boolean> => {
    if (!window.electronAPI) return false;
    const res = await window.electronAPI.copyDiagnosticReport();
    return res.ok;
  };

  const handleInstallTool = async (toolId: ToolId) => {
    if (!window.electronAPI) return;
    setInstallLogs([]);
    const res = await window.electronAPI.installAndVerifyTool(toolId);
    setSnapshot((prev) => (prev ? { ...prev, toolsData: res.toolsData } : prev));
    await refreshInitialState();
  };

  const handleRunOrderedSetup = async () => {
    if (!window.electronAPI) return;
    setInstallLogs([]);
    const res = await window.electronAPI.runOrderedAutoSetup();
    setSnapshot((prev) => (prev ? { ...prev, toolsData: res.toolsData } : prev));
    await refreshInitialState();
  };

  const handleClearInstallLog = () => {
    setInstallProgress(null);
    setInstallLogs([]);
  };

  const handleSaveBrainProfile = async (input: BrainProfileInput) => {
    const next = await window.electronAPI!.saveBrainProfile(input);
    setBrains(next);
    return next;
  };

  const handleDeleteBrainProfile = async (id: string) => {
    const next = await window.electronAPI!.deleteBrainProfile(id);
    setBrains(next);
    return next;
  };

  const handleTestBrainProfile = async (id: string) => {
    if (!window.electronAPI) return;
    const res = await window.electronAPI.testBrainProfile(id);
    setBrains(res.snapshot);
  };

  const handleSetBrainRoles = async (roles: BrainRoleSelection) => {
    if (!window.electronAPI) return { ok: false, error: 'غير متاح' };
    const res = await window.electronAPI.setBrainRoles(roles);
    setBrains(res.snapshot);
    return { ok: res.ok, error: res.error };
  };

  const handleRegenerateMcpToken = async () => {
    if (!window.electronAPI) return;
    const next = await window.electronAPI.regenerateMcpToken();
    setBrains(next);
  };

  const handleCopyAgentSetup = async (agentId: AgentId): Promise<boolean> => {
    if (!window.electronAPI) return false;
    const res = await window.electronAPI.copyAgentSetup(agentId);
    return res.ok;
  };

  const handleCopyMcpToken = async (): Promise<boolean> => {
    if (!window.electronAPI) return false;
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
    const res = await window.electronAPI.pickAndAnalyzeReferenceVideo(trackName);
    if (res.snapshot) {
      setStudio(res.snapshot);
    }
    return { canceled: res.canceled, ok: res.ok, error: res.error };
  };

  const handleCreateVideoProject = async (input: {
    trackId: string;
    title: string;
    topic: string;
    durationSec?: number;
    aspectRatio?: '16:9' | '9:16';
  }) => {
    if (!window.electronAPI) {
      setStudio((prev) => (prev ? createPreviewVideoProject(prev, input) : prev));
      return;
    }
    const next = await window.electronAPI.createVideoProject(input);
    setStudio(next);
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

  const handleGenerateProjectStageWithBrain = async (
    projectId: string,
    stage: 'script' | 'plan'
  ) => {
    if (!window.electronAPI) {
      return {
        ok: false,
        error:
          'توليد السكربت وخطة المشاهد بالعقل يتطلب تشغيل نسخة سطح المكتب المثبتة حيث تُحفظ المفاتيح مشفرة ويعمل خادم MCP.',
      };
    }
    const res = await window.electronAPI.generateProjectStageWithBrain(projectId, stage);
    setStudio(res.snapshot);
    return { ok: res.ok, error: res.error };
  };

  const handleCheckUpdates = async (githubRepo: string) => {
    if (!window.electronAPI) return;
    setUpdateDownload(null);
    const result = await window.electronAPI.checkForUpdates(githubRepo);
    setUpdateCheck(result);
    setSnapshot((prev) =>
      prev ? { ...prev, settings: { ...prev.settings, githubRepo: githubRepo.trim() } } : prev
    );
  };

  const handleDownloadUpdate = async (downloadUrl: string, assetName: string) => {
    if (!window.electronAPI) return;
    const res = await window.electronAPI.downloadUpdate(downloadUrl, assetName);
    if (!res.ok && res.error) {
      setUpdateDownload({
        downloading: false,
        downloadedBytes: 0,
        totalBytes: null,
        percent: null,
        filePath: null,
        error: res.error,
      });
    }
  };

  const handleInstallUpdate = async (filePath: string) => {
    if (!window.electronAPI) return;
    const res = await window.electronAPI.installUpdate(filePath);
    if (!res.ok && res.error) {
      throw new Error(res.error);
    }
  };

  const handleOpenReleasePage = async (releaseUrl: string) => {
    if (!window.electronAPI) return;
    await window.electronAPI.openReleasePage(releaseUrl);
  };

  const handleSaveGithubToken = async (token: string) => {
    if (!window.electronAPI) return;
    const next = await window.electronAPI.saveGithubToken(token);
    setSnapshot((prev) => (prev ? { ...prev, settings: next } : prev));
  };

  const handleCheckDeltaUpdates = async (githubRepo: string, branch: string) => {
    if (!window.electronAPI) return;
    setDeltaDownload(null);
    const result = await window.electronAPI.checkDeltaUpdate(githubRepo, branch);
    setDeltaCheck(result);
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
  };

  const handleApplyDeltaUpdate = async (
    githubRepo: string,
    branch: string,
    checkResult: DeltaCheckResult
  ) => {
    if (!window.electronAPI) return;
    const res = await window.electronAPI.stageAndApplyDeltaUpdate(githubRepo, branch, checkResult);
    if (!res.ok && res.error) {
      throw new Error(res.error);
    }
  };

  const handleRefreshBackups = async () => {
    if (!window.electronAPI) return;
    const list = await window.electronAPI.listDeltaBackups();
    setDeltaBackups(list);
  };

  const handleRollbackToBackup = async (backupId: string) => {
    if (!window.electronAPI) return;
    const res = await window.electronAPI.rollbackToBackup(backupId);
    if (!res.ok && res.error) {
      throw new Error(res.error);
    }
  };

  const handlePickOfflineSource = async (mode: 'zip' | 'folder') => {
    if (!window.electronAPI) return;
    const res = await window.electronAPI.pickOfflineUpdateSource(mode);
    if (res) setOfflineInspect(res);
  };

  const handleApplyOfflineUpdate = async (stagingId: string) => {
    if (!window.electronAPI) return;
    const res = await window.electronAPI.applyOfflineStagedUpdate(stagingId);
    if (!res.ok && res.error) {
      throw new Error(res.error);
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

  return (
    <div className="h-screen w-full flex bg-[#0B0F17] text-slate-100 overflow-hidden">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        isDesktop={isElectron}
        workingCount={workingCount}
        totalCount={totalCount}
        connectedAgentsCount={connectedAgentsCount}
        studioProjectsCount={studioProjectsCount}
      />

      <main className="flex-1 overflow-y-auto px-8 py-7">
        <div className="max-w-5xl mx-auto">
          {!isElectron && activeTab !== 'studio' ? (
            <BrowserNotice activeTab={activeTab} />
          ) : !isElectron && activeTab === 'studio' && studio ? (
            <StudioView
              isDesktop={false}
              studio={studio}
              brains={EMPTY_PREVIEW_BRAINS}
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
              onGenerateStageWithBrain={handleGenerateProjectStageWithBrain}
            />
          ) : loadError ? (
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
              isDesktop={true}
              studio={studio}
              brains={brains}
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
              onGenerateStageWithBrain={handleGenerateProjectStageWithBrain}
            />
          ) : (
            <SettingsView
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
              onApplyDeltaUpdate={handleApplyDeltaUpdate}
              onRefreshBackups={handleRefreshBackups}
              onRollbackToBackup={handleRollbackToBackup}
              onPickOfflineSource={handlePickOfflineSource}
              onApplyOfflineUpdate={handleApplyOfflineUpdate}
            />
          )}
        </div>
      </main>
    </div>
  );
}
