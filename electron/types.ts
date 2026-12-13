export type ToolId =
  | 'nodejs'
  | 'ffmpeg'
  | 'ffprobe'
  | 'python'
  | 'hyperframes'
  | 'whisperx'
  | 'faster_whisper'
  | 'auto_editor'
  | 'manim'
  | 'whisper_models';

export type ToolStatus = 'working' | 'broken' | 'missing';

export interface DetectedWhisperModel {
  id: string;
  displayName: string;
  category?: 'whisper' | 'tts';
  source: 'huggingface' | 'whisper' | 'voicestudio' | 'kokoro' | 'custom';
  path: string;
  sizeBytes: number;
}

export interface ToolRecord {
  id: ToolId;
  name: string;
  purpose: string;
  status: ToolStatus;
  path: string | null;
  version: string | null;
  error: string | null;
  checkedAt: string | null;
  source: 'auto' | 'manual' | 'cached';
  models?: DetectedWhisperModel[];
}

export interface ToolsStoreData {
  version: 1;
  lastFullScanAt: string | null;
  tools: Record<ToolId, ToolRecord>;
}

export interface GpuInfo {
  name: string;
  vramMB: number | null;
  vendor: string | null;
}

export interface HardwareInfo {
  cpuModel: string;
  physicalCores: number | null;
  logicalCores: number;
  totalRamBytes: number;
  freeRamBytes: number;
  gpus: GpuInfo[];
  platform: string;
  osRelease: string;
  arch: string;
}

export type PerformanceMode = 'quiet' | 'balanced' | 'max';

export interface AppSettings {
  performanceMode: PerformanceMode;
  cpuThreads: number;
  ramLimitPercent: number;
  gpuLimitPercent: number;
  parallelJobs: number;
  useGpu: boolean;
  selectedWhisperModel: string | null;
  startWithWindows: boolean;
  githubRepo: string;
  githubBranch: string;
  hasGithubToken?: boolean;
  maskedGithubToken?: string | null;
}

export interface UpdateCheckResult {
  checkedAt: string;
  currentVersion: string;
  latestVersion: string | null;
  hasUpdate: boolean;
  releaseName: string | null;
  releaseNotes: string | null;
  publishedAt: string | null;
  releaseUrl: string | null;
  assetName: string | null;
  assetSizeBytes: number | null;
  downloadUrl: string | null;
  error: string | null;
}

export interface UpdateDownloadProgress {
  downloading: boolean;
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  filePath: string | null;
  error: string | null;
}

export type DeltaChangeAction = 'added' | 'modified' | 'removed';

export interface DeltaDiffItem {
  path: string;
  action: DeltaChangeAction;
  remoteSha: string | null;
  localSha: string | null;
  sizeBytes: number;
}

export interface DeltaCheckResult {
  checkedAt: string;
  repo: string;
  branch: string;
  currentVersion: string;
  remoteVersion: string | null;
  commitSha: string | null;
  treeSha: string | null;
  hasChanges: boolean;
  addedCount: number;
  modifiedCount: number;
  removedCount: number;
  estimatedDownloadBytes: number;
  items: DeltaDiffItem[];
  requiresFullInstaller: boolean;
  fullInstallerReasons: string[];
  truncatedTree: boolean;
  error: string | null;
}

export interface DeltaDownloadProgress {
  active: boolean;
  phase: 'downloading' | 'verifying' | 'ready' | 'error';
  completedFiles: number;
  totalFiles: number;
  currentFile: string | null;
  downloadedBytes: number;
  totalBytes: number;
  stagingId: string | null;
  error: string | null;
}

export interface DeltaBackupRecord {
  id: string;
  createdAt: string;
  fromVersion: string;
  toVersion: string;
  commitSha: string | null;
  source: 'github' | 'zip' | 'folder' | 'auto_rollback' | 'manual_rollback';
  modifiedCount: number;
  addedCount: number;
  removedCount: number;
  sizeBytes: number;
}

export interface OfflineUpdateInspectResult {
  sourcePath: string;
  sourceType: 'zip' | 'folder';
  currentVersion: string;
  incomingVersion: string | null;
  addedCount: number;
  modifiedCount: number;
  removedCount: number;
  items: DeltaDiffItem[];
  requiresFullInstaller: boolean;
  fullInstallerReasons: string[];
  stagingId: string | null;
  error: string | null;
}

export interface StartupVersionNotice {
  checkedAt: string;
  currentVersion: string;
  remoteVersion: string | null;
  hasNewVersion: boolean;
  commitSha: string | null;
  autoRolledBackMessage: string | null;
  error: string | null;
}

export interface OneClickUpdateResult {
  ok: boolean;
  status: 'up_to_date' | 'applying' | 'error';
  checkResult?: DeltaCheckResult;
  error?: string;
}

export interface ScanProgressEvent {
  inProgress: boolean;
  currentToolId: ToolId | null;
  currentToolName: string | null;
  completed: number;
  total: number;
}

export type InstallStepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

export interface InstallQueueItem {
  toolId: ToolId;
  name: string;
  order: number;
  layerLabel: string;
  status: InstallStepStatus;
  detail: string | null;
}

export interface InstallProgressEvent {
  active: boolean;
  mode: 'single' | 'ordered_all';
  currentToolId: ToolId | null;
  currentToolName: string | null;
  queue: InstallQueueItem[];
  logLine: string | null;
  finishedOk?: boolean;
  error?: string | null;
}

// --- Phase A: Brains & MCP Types ---

export type BrainProvider =
  | 'gemini'
  | 'openrouter'
  | 'freellmapi'
  | 'openai_compatible';

export interface BrainTestResult {
  testedAt: string;
  ok: boolean;
  error: string | null;
  errorCode?: string | null;
  errorDescription?: string | null;
  rawError?: string | null;
  modelCount?: number | null;
  testedModel?: string | null;
  canSeeImages: boolean;
  imageNote: string | null;
  canSeeVideo: boolean;
  videoNote: string | null;
  latencyMs: number;
}

export interface BrainProfilePublic {
  id: string;
  name: string;
  provider: BrainProvider;
  baseUrl: string;
  model: string;
  hasKey: boolean;
  maskedKey: string | null;
  testResult: BrainTestResult | null;
}

export interface BrainProfileInput {
  id?: string;
  name?: string;
  provider: BrainProvider;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  clearKey?: boolean;
}

export interface BrainRoleSelection {
  planner: string | null;
  reviewer: string | null;
}

export type AgentId = 'manus' | 'claude_code' | 'codex' | 'opencode' | 'other';

export interface AgentStatusRecord {
  id: AgentId;
  name: string;
  connected: boolean;
  supportsVision: boolean;
  lastSeenAt: string | null;
  lastMethod: string | null;
  clientName: string | null;
  callCount: number;
}

export interface McpServerState {
  running: boolean;
  host: '127.0.0.1';
  port: number;
  token: string;
  error: string | null;
  agents: AgentStatusRecord[];
}

export interface BrainsSnapshot {
  profiles: BrainProfilePublic[];
  roles: BrainRoleSelection;
  mcp: McpServerState;
}

// --- Studio: Reference Style Tracks & Video Production Pipeline ---

export interface StylePaletteColor {
  hex: string;
  usage: string;
}

export interface StyleCharacterRef {
  name: string;
  role: string;
  appearance: string;
  expressions: string;
  appearsIn: string;
}

export interface StyleBackgroundRef {
  id: string;
  title: string;
  description: string;
  elements: string;
}

export interface StyleMotionExample {
  sceneNumber: number;
  timeRange: string;
  description: string;
}

export interface ReferenceStyleSpec {
  videoSpecs: {
    aspectRatio: '16:9' | '9:16';
    resolution: string;
    fps: number;
    sampleDurationSec: number;
  };
  generalConcept: string;
  visualLook: {
    drawingStyle: string;
    lightingAndColors: string;
    depthLayers: string;
    composition: string;
  };
  characters: {
    designRules: string;
    consistencyRule: string;
    examples: StyleCharacterRef[];
  };
  backgrounds: StyleBackgroundRef[];
  motionAndEditing: {
    movementType: string;
    speedAndPacing: string;
    transitions: string;
    sceneExamples: StyleMotionExample[];
  };
  hudOverlay: {
    liveBadge: string;
    narratorWindow: string;
    narratorSmallBadge: string;
    watermark: string;
    captionBar: string;
    nameAndBioCards: string;
    scenePopups: string;
  };
  typography: {
    fontEstimate: string;
    direction: string;
    diacritics: string;
    maxCaptionLines: number;
    readabilityNotes: string;
  };
  palette: StylePaletteColor[];
  forbidden: string[];
  pendingAndEstimates: string[];
}

export interface ExtractedVideoFrame {
  index: number;
  timestampSec: number;
  filePath: string;
  dataUrl: string;
}

export interface ReferenceVideoAnalysis {
  analyzedAt: string;
  videoPath: string;
  fileName: string;
  width: number | null;
  height: number | null;
  aspectRatio: '16:9' | '9:16' | null;
  fps: number | null;
  durationSec: number | null;
  hasAudio: boolean;
  ffprobeError: string | null;
  frames: ExtractedVideoFrame[];
  visionBrainUsed: string | null;
  visionStatus: 'completed' | 'skipped_no_vision_brain' | 'error';
  visionError: string | null;
  rawVisionNotes: string | null;
}

export interface StyleTrack {
  id: string;
  name: string;
  description: string;
  sourceType: 'builtin' | 'analyzed_video' | 'manual';
  createdAt: string;
  updatedAt: string;
  requiredTools?: ToolId[];
  codeOnlyNoImageGen?: boolean;
  referenceVideo?: ReferenceVideoAnalysis | null;
  style: ReferenceStyleSpec;
}

export interface SkillAnalysisReport {
  fileName: string;
  skillName: string;
  requiresImageGenModel: boolean;
  imageGenWarnings: string[];
  requiredTools: ToolId[];
  extractedRules: string[];
  extractedForbidden: string[];
  extractedPalette: StylePaletteColor[];
  rawExcerpt: string;
  suggestedTrack: Omit<StyleTrack, 'id' | 'createdAt' | 'updatedAt'>;
}

export type VideoStageId = 'brief' | 'script' | 'voice' | 'words' | 'plan' | 'render';

export interface VideoBriefData {
  topic: string;
  aspectRatio: '16:9' | '9:16';
  durationSec: number;
  styleNotes: string;
  writingReference?: string;
}

export interface VideoWordItem {
  word: string;
  start: number;
  end: number;
}

export interface VideoScenePlanItem {
  sceneNumber: number;
  startSec: number;
  endSec: number;
  backgroundId: string;
  backgroundTitle: string;
  characters: string[];
  props: string;
  spokenText: string;
  captionText: string;
  motionAndTransition: string;
  sfx: string;
}

export interface VideoProductionProject {
  id: string;
  trackId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  currentStage: VideoStageId;
  brief: VideoBriefData;
  ideaSuggestions?: string[];
  scriptText: string;
  titleSuggestions: string[];
  selectedTitle: string;
  scriptApproved: boolean;
  voicePath: string | null;
  voiceMode: 'external_export' | 'local_file' | 'unset';
  words: VideoWordItem[];
  scenes: VideoScenePlanItem[];
  planApproved: boolean;
  outputHtmlPath?: string | null;
  outputMp4Path?: string | null;
  outputSrtPath?: string | null;
  lastRenderedAt?: string | null;
  lastBrainOutputNote: string | null;
}

export interface StudioStoreSnapshot {
  tracks: StyleTrack[];
  projects: VideoProductionProject[];
  activeTrackId: string;
  activeProjectId: string | null;
  studioFolderPath: string;
}

export interface AppStateSnapshot {
  toolsData: ToolsStoreData;
  hardware: HardwareInfo;
  settings: AppSettings;
  recommendedModelId: string | null;
  scanProgress: ScanProgressEvent;
  userDataPath: string;
  appVersion: string;
}

export interface ElectronAPI {
  getInitialState: () => Promise<AppStateSnapshot>;
  rescanAllTools: () => Promise<ToolsStoreData>;
  pickAndVerifyToolPath: (toolId: ToolId) => Promise<ToolRecord | null>;
  saveSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  copyDiagnosticReport: () => Promise<{ ok: boolean; report: string }>;
  onScanProgress: (callback: (event: ScanProgressEvent) => void) => () => void;
  onToolsUpdated: (callback: (toolsData: ToolsStoreData) => void) => () => void;
  onSettingsUpdated: (callback: (settings: AppSettings) => void) => () => void;

  // Phase A: Brains & MCP
  getBrainsState: () => Promise<BrainsSnapshot>;
  saveBrainProfile: (input: BrainProfileInput) => Promise<BrainsSnapshot>;
  deleteBrainProfile: (id: string) => Promise<BrainsSnapshot>;
  testBrainProfile: (id: string) => Promise<{ snapshot: BrainsSnapshot; result: BrainTestResult }>;
  setBrainRoles: (
    roles: BrainRoleSelection
  ) => Promise<{ ok: boolean; error?: string; snapshot: BrainsSnapshot }>;
  regenerateMcpToken: () => Promise<BrainsSnapshot>;
  copyAgentSetup: (agentId: AgentId) => Promise<{ ok: boolean; text: string }>;
  copyMcpToken: () => Promise<{ ok: boolean }>;
  onBrainsUpdated: (callback: (snapshot: BrainsSnapshot) => void) => () => void;
  onMcpUpdated: (callback: (mcp: McpServerState) => void) => () => void;

  // Studio: Reference Style Tracks & Video Production
  getStudioState: () => Promise<StudioStoreSnapshot>;
  setStudioSelection: (selection: {
    activeTrackId?: string;
    activeProjectId?: string | null;
  }) => Promise<StudioStoreSnapshot>;
  saveStyleTrack: (track: {
    id?: string;
    name: string;
    description: string;
    sourceType?: StyleTrack['sourceType'];
    requiredTools?: StyleTrack['requiredTools'];
    codeOnlyNoImageGen?: boolean;
    referenceVideo?: ReferenceVideoAnalysis | null;
    style: ReferenceStyleSpec;
  }) => Promise<StudioStoreSnapshot>;
  deleteStyleTrack: (trackId: string) => Promise<StudioStoreSnapshot>;
  copyStylePrompt: (trackId: string) => Promise<{ ok: boolean; text: string }>;
  pickAndAnalyzeReferenceVideo: (trackName?: string) => Promise<{
    canceled?: boolean;
    ok: boolean;
    analysis?: ReferenceVideoAnalysis;
    suggestedTrack?: StyleTrack;
    snapshot?: StudioStoreSnapshot;
    error?: string;
  }>;
  createVideoProject: (input: {
    trackId: string;
    title: string;
    topic: string;
    durationSec?: number;
    aspectRatio?: '16:9' | '9:16';
    writingReference?: string;
  }) => Promise<StudioStoreSnapshot>;
  updateVideoProject: (
    projectId: string,
    patch: Partial<VideoProductionProject>
  ) => Promise<StudioStoreSnapshot>;
  deleteVideoProject: (projectId: string) => Promise<StudioStoreSnapshot>;
  pickProjectVoiceFile: (projectId: string) => Promise<StudioStoreSnapshot | null>;
  exportProjectScriptText: (projectId: string) => Promise<{ ok: boolean; filePath?: string }>;
  suggestTrackTopics: (
    trackId: string,
    hint?: string
  ) => Promise<{ ok: boolean; topics: string[]; error?: string }>;
  generateProjectStageWithBrain: (
    projectId: string,
    stage: 'ideas' | 'titles' | 'script' | 'plan'
  ) => Promise<{ ok: boolean; error?: string; snapshot: StudioStoreSnapshot }>;
  exportProjectVideoBundle: (
    projectId: string
  ) => Promise<{
    ok: boolean;
    htmlPath?: string;
    srtPath?: string;
    outputDir?: string;
    error?: string;
    snapshot?: StudioStoreSnapshot;
  }>;
  renderProjectVideoMp4: (
    projectId: string
  ) => Promise<{
    ok: boolean;
    mp4Path?: string;
    error?: string;
    snapshot?: StudioStoreSnapshot;
  }>;
  onStudioUpdated: (callback: (snapshot: StudioStoreSnapshot) => void) => () => void;

  // GitHub Release Updates (Full .exe Fallback)
  checkForUpdates: (githubRepo: string) => Promise<UpdateCheckResult>;
  downloadUpdate: (
    downloadUrl: string,
    assetName: string
  ) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
  installUpdate: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
  openReleasePage: (releaseUrl: string) => Promise<{ ok: boolean }>;
  onUpdateDownloadProgress: (callback: (progress: UpdateDownloadProgress) => void) => () => void;

  // Delta Updates & Version Management
  saveGithubToken: (token: string) => Promise<AppSettings>;
  checkDeltaUpdate: (githubRepo: string, branch?: string) => Promise<DeltaCheckResult>;
  runOneClickPatchUpdate: () => Promise<OneClickUpdateResult>;
  stageAndApplyDeltaUpdate: (
    githubRepo: string,
    branch: string,
    checkResult: DeltaCheckResult
  ) => Promise<{ ok: boolean; error?: string }>;
  onDeltaDownloadProgress: (callback: (progress: DeltaDownloadProgress) => void) => () => void;
  getStartupVersionNotice: () => Promise<StartupVersionNotice | null>;
  onStartupVersionNotice: (callback: (notice: StartupVersionNotice) => void) => () => void;
  listDeltaBackups: () => Promise<DeltaBackupRecord[]>;
  rollbackToBackup: (backupId: string) => Promise<{ ok: boolean; error?: string }>;
  pickOfflineUpdateSource: (
    mode: 'zip' | 'folder'
  ) => Promise<OfflineUpdateInspectResult | null>;
  applyOfflineStagedUpdate: (stagingId: string) => Promise<{ ok: boolean; error?: string }>;

  // Deterministic Ordered Tool Install & Live Execution Log
  installAndVerifyTool: (toolId: ToolId) => Promise<{
    ok: boolean;
    toolsData: ToolsStoreData;
    error?: string;
  }>;
  runOrderedAutoSetup: () => Promise<{
    ok: boolean;
    toolsData: ToolsStoreData;
    error?: string;
  }>;
  onInstallProgress: (callback: (event: InstallProgressEvent) => void) => () => void;
}
