import { contextBridge, ipcRenderer } from 'electron';
import type {
  AgentId,
  AppSettings,
  AppStateSnapshot,
  BrainProfileInput,
  BrainRoleSelection,
  BrainsSnapshot,
  BrainTestResult,
  ElectronAPI,
  InstallProgressEvent,
  McpServerState,
  ScanProgressEvent,
  ToolId,
  ToolRecord,
  ToolsStoreData,
  UpdateCheckResult,
  UpdateDownloadProgress,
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
