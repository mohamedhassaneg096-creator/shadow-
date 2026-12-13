import { contextBridge, ipcRenderer } from 'electron';
import type {
  AgentId,
  AppSettings,
  AppStateSnapshot,
  BrainProfileInput,
  BrainRoleSelection,
  BrainsSnapshot,
  BrainTestResult,
  DeltaBackupRecord,
  DeltaCheckResult,
  DeltaDownloadProgress,
  ElectronAPI,
  InstallProgressEvent,
  McpServerState,
  OfflineUpdateInspectResult,
  OneClickUpdateResult,
  ReferenceStyleSpec,
  ReferenceVideoAnalysis,
  ScanProgressEvent,
  StartupVersionNotice,
  StudioStoreSnapshot,
  StyleTrack,
  ToolId,
  ToolRecord,
  ToolsStoreData,
  UpdateCheckResult,
  UpdateDownloadProgress,
  VideoProductionProject,
} from './types';

const electronAPI: ElectronAPI = {
  getInitialState: () => ipcRenderer.invoke('app:get-initial-state') as Promise<AppStateSnapshot>,
  rescanAllTools: () => ipcRenderer.invoke('tools:rescan-all') as Promise<ToolsStoreData>,
  pickAndVerifyToolPath: (toolId: ToolId) =>
    ipcRenderer.invoke('tools:pick-manual-path', toolId) as Promise<ToolRecord | null>,
  saveSettings: (partial: Partial<AppSettings>) =>
    ipcRenderer.invoke('settings:save', partial) as Promise<AppSettings>,
  copyDiagnosticReport: () =>
    ipcRenderer.invoke('tools:copy-report') as Promise<{ ok: boolean; report: string }>,

  onScanProgress: (callback: (event: ScanProgressEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: ScanProgressEvent) => {
      callback(payload);
    };
    ipcRenderer.on('tools:scan-progress', listener);
    return () => {
      ipcRenderer.removeListener('tools:scan-progress', listener);
    };
  },

  onToolsUpdated: (callback: (toolsData: ToolsStoreData) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: ToolsStoreData) => {
      callback(payload);
    };
    ipcRenderer.on('tools:updated', listener);
    return () => {
      ipcRenderer.removeListener('tools:updated', listener);
    };
  },

  onSettingsUpdated: (callback: (settings: AppSettings) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: AppSettings) => {
      callback(payload);
    };
    ipcRenderer.on('settings:updated', listener);
    return () => {
      ipcRenderer.removeListener('settings:updated', listener);
    };
  },

  // Phase A: Brains & MCP
  getBrainsState: () => ipcRenderer.invoke('brains:get-state') as Promise<BrainsSnapshot>,
  saveBrainProfile: (input: BrainProfileInput) =>
    ipcRenderer.invoke('brains:save-profile', input) as Promise<BrainsSnapshot>,
  deleteBrainProfile: (id: string) =>
    ipcRenderer.invoke('brains:delete-profile', id) as Promise<BrainsSnapshot>,
  testBrainProfile: (id: string) =>
    ipcRenderer.invoke('brains:test-profile', id) as Promise<{
      snapshot: BrainsSnapshot;
      result: BrainTestResult;
    }>,
  setBrainRoles: (roles: BrainRoleSelection) =>
    ipcRenderer.invoke('brains:set-roles', roles) as Promise<{
      ok: boolean;
      error?: string;
      snapshot: BrainsSnapshot;
    }>,
  regenerateMcpToken: () =>
    ipcRenderer.invoke('mcp:regenerate-token') as Promise<BrainsSnapshot>,
  copyAgentSetup: (agentId: AgentId) =>
    ipcRenderer.invoke('mcp:copy-agent-setup', agentId) as Promise<{
      ok: boolean;
      text: string;
    }>,
  copyMcpToken: () =>
    ipcRenderer.invoke('mcp:copy-token') as Promise<{ ok: boolean }>,

  onBrainsUpdated: (callback: (snapshot: BrainsSnapshot) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: BrainsSnapshot) => {
      callback(payload);
    };
    ipcRenderer.on('brains:updated', listener);
    return () => {
      ipcRenderer.removeListener('brains:updated', listener);
    };
  },

  onMcpUpdated: (callback: (mcp: McpServerState) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: McpServerState) => {
      callback(payload);
    };
    ipcRenderer.on('mcp:updated', listener);
    return () => {
      ipcRenderer.removeListener('mcp:updated', listener);
    };
  },

  // Studio: Reference Style Tracks & Video Production
  getStudioState: () => ipcRenderer.invoke('studio:get-state') as Promise<StudioStoreSnapshot>,
  setStudioSelection: (selection: { activeTrackId?: string; activeProjectId?: string | null }) =>
    ipcRenderer.invoke('studio:set-selection', selection) as Promise<StudioStoreSnapshot>,
  saveStyleTrack: (track: {
    id?: string;
    name: string;
    description: string;
    sourceType?: StyleTrack['sourceType'];
    requiredTools?: StyleTrack['requiredTools'];
    codeOnlyNoImageGen?: boolean;
    referenceVideo?: ReferenceVideoAnalysis | null;
    style: ReferenceStyleSpec;
  }) => ipcRenderer.invoke('studio:save-track', track) as Promise<StudioStoreSnapshot>,
  deleteStyleTrack: (trackId: string) =>
    ipcRenderer.invoke('studio:delete-track', trackId) as Promise<StudioStoreSnapshot>,
  copyStylePrompt: (trackId: string) =>
    ipcRenderer.invoke('studio:copy-style-prompt', trackId) as Promise<{ ok: boolean; text: string }>,
  pickAndAnalyzeReferenceVideo: (trackName?: string) =>
    ipcRenderer.invoke('studio:analyze-reference-video', trackName) as Promise<{
      canceled?: boolean;
      ok: boolean;
      analysis?: ReferenceVideoAnalysis;
      suggestedTrack?: StyleTrack;
      snapshot?: StudioStoreSnapshot;
      error?: string;
    }>,
  createVideoProject: (input: {
    trackId: string;
    title: string;
    topic: string;
    durationSec?: number;
    aspectRatio?: '16:9' | '9:16';
    writingReference?: string;
  }) => ipcRenderer.invoke('studio:create-project', input) as Promise<StudioStoreSnapshot>,
  updateVideoProject: (projectId: string, patch: Partial<VideoProductionProject>) =>
    ipcRenderer.invoke('studio:update-project', projectId, patch) as Promise<StudioStoreSnapshot>,
  deleteVideoProject: (projectId: string) =>
    ipcRenderer.invoke('studio:delete-project', projectId) as Promise<StudioStoreSnapshot>,
  pickProjectVoiceFile: (projectId: string) =>
    ipcRenderer.invoke('studio:pick-voice-file', projectId) as Promise<StudioStoreSnapshot | null>,
  exportProjectScriptText: (projectId: string) =>
    ipcRenderer.invoke('studio:export-script-text', projectId) as Promise<{
      ok: boolean;
      filePath?: string;
    }>,
  suggestTrackTopics: (trackId: string, hint?: string) =>
    ipcRenderer.invoke('studio:suggest-topics', trackId, hint) as Promise<{
      ok: boolean;
      topics: string[];
      error?: string;
    }>,
  generateProjectStageWithBrain: (
    projectId: string,
    stage: 'ideas' | 'titles' | 'script' | 'plan'
  ) =>
    ipcRenderer.invoke('studio:generate-stage', projectId, stage) as Promise<{
      ok: boolean;
      error?: string;
      snapshot: StudioStoreSnapshot;
    }>,
  exportProjectVideoBundle: (projectId: string) =>
    ipcRenderer.invoke('studio:export-video-bundle', projectId) as Promise<{
      ok: boolean;
      htmlPath?: string;
      srtPath?: string;
      outputDir?: string;
      error?: string;
      snapshot?: StudioStoreSnapshot;
    }>,
  renderProjectVideoMp4: (projectId: string) =>
    ipcRenderer.invoke('studio:render-video-mp4', projectId) as Promise<{
      ok: boolean;
      mp4Path?: string;
      error?: string;
      snapshot?: StudioStoreSnapshot;
    }>,
  onStudioUpdated: (callback: (snapshot: StudioStoreSnapshot) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: StudioStoreSnapshot) => {
      callback(payload);
    };
    ipcRenderer.on('studio:updated', listener);
    return () => {
      ipcRenderer.removeListener('studio:updated', listener);
    };
  },

  // GitHub Updates
  checkForUpdates: (githubRepo: string) =>
    ipcRenderer.invoke('updates:check', githubRepo) as Promise<UpdateCheckResult>,
  downloadUpdate: (downloadUrl: string, assetName: string) =>
    ipcRenderer.invoke('updates:download', downloadUrl, assetName) as Promise<{
      ok: boolean;
      filePath?: string;
      error?: string;
    }>,
  installUpdate: (filePath: string) =>
    ipcRenderer.invoke('updates:install', filePath) as Promise<{
      ok: boolean;
      error?: string;
    }>,
  openReleasePage: (releaseUrl: string) =>
    ipcRenderer.invoke('updates:open-release', releaseUrl) as Promise<{ ok: boolean }>,
  onUpdateDownloadProgress: (callback: (progress: UpdateDownloadProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: UpdateDownloadProgress) => {
      callback(payload);
    };
    ipcRenderer.on('updates:download-progress', listener);
    return () => {
      ipcRenderer.removeListener('updates:download-progress', listener);
    };
  },

  // Delta Updates & Version Management
  saveGithubToken: (token: string) =>
    ipcRenderer.invoke('updates:save-token', token) as Promise<AppSettings>,
  checkDeltaUpdate: (githubRepo: string, branch?: string) =>
    ipcRenderer.invoke('updates:delta-check', githubRepo, branch) as Promise<DeltaCheckResult>,
  runOneClickPatchUpdate: () =>
    ipcRenderer.invoke('updates:one-click-patch') as Promise<OneClickUpdateResult>,
  stageAndApplyDeltaUpdate: (
    githubRepo: string,
    branch: string,
    checkResult: DeltaCheckResult
  ) =>
    ipcRenderer.invoke('updates:delta-apply', githubRepo, branch, checkResult) as Promise<{
      ok: boolean;
      error?: string;
    }>,
  onDeltaDownloadProgress: (callback: (progress: DeltaDownloadProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: DeltaDownloadProgress) => {
      callback(payload);
    };
    ipcRenderer.on('updates:delta-progress', listener);
    return () => {
      ipcRenderer.removeListener('updates:delta-progress', listener);
    };
  },
  getStartupVersionNotice: () =>
    ipcRenderer.invoke('updates:get-startup-notice') as Promise<StartupVersionNotice | null>,
  onStartupVersionNotice: (callback: (notice: StartupVersionNotice) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: StartupVersionNotice) => {
      callback(payload);
    };
    ipcRenderer.on('updates:startup-notice', listener);
    return () => {
      ipcRenderer.removeListener('updates:startup-notice', listener);
    };
  },
  listDeltaBackups: () =>
    ipcRenderer.invoke('updates:list-backups') as Promise<DeltaBackupRecord[]>,
  rollbackToBackup: (backupId: string) =>
    ipcRenderer.invoke('updates:rollback', backupId) as Promise<{ ok: boolean; error?: string }>,
  pickOfflineUpdateSource: (mode: 'zip' | 'folder') =>
    ipcRenderer.invoke('updates:pick-offline', mode) as Promise<OfflineUpdateInspectResult | null>,
  applyOfflineStagedUpdate: (stagingId: string) =>
    ipcRenderer.invoke('updates:apply-offline', stagingId) as Promise<{
      ok: boolean;
      error?: string;
    }>,

  // Deterministic Ordered Tool Install & Live Execution Log
  installAndVerifyTool: (toolId: ToolId) =>
    ipcRenderer.invoke('tools:install-one', toolId) as Promise<{
      ok: boolean;
      toolsData: ToolsStoreData;
      error?: string;
    }>,
  runOrderedAutoSetup: () =>
    ipcRenderer.invoke('tools:auto-setup-ordered') as Promise<{
      ok: boolean;
      toolsData: ToolsStoreData;
      error?: string;
    }>,
  onInstallProgress: (callback: (event: InstallProgressEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: InstallProgressEvent) => {
      callback(payload);
    };
    ipcRenderer.on('tools:install-event', listener);
    return () => {
      ipcRenderer.removeListener('tools:install-event', listener);
    };
  },
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);
