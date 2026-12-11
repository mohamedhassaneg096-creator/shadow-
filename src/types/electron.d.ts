import type { ElectronAPI } from '../../electron/types';

export type {
  AgentId,
  AgentStatusRecord,
  AppSettings,
  AppStateSnapshot,
  BrainProfileInput,
  BrainProfilePublic,
  BrainProvider,
  BrainRoleSelection,
  BrainsSnapshot,
  BrainTestResult,
  DeltaBackupRecord,
  DeltaChangeAction,
  DeltaCheckResult,
  DeltaDiffItem,
  DeltaDownloadProgress,
  DetectedWhisperModel,
  ElectronAPI,
  GpuInfo,
  HardwareInfo,
  InstallProgressEvent,
  InstallQueueItem,
  InstallStepStatus,
  McpServerState,
  OfflineUpdateInspectResult,
  PerformanceMode,
  ScanProgressEvent,
  StartupVersionNotice,
  ToolId,
  ToolRecord,
  ToolsStoreData,
  ToolStatus,
  UpdateCheckResult,
  UpdateDownloadProgress,
} from '../../electron/types';

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}
