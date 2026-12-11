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
  DetectedWhisperModel,
  ElectronAPI,
  GpuInfo,
  HardwareInfo,
  McpServerState,
  PerformanceMode,
  ScanProgressEvent,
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
