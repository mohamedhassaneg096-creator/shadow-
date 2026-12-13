import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, Tray } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {
  assignBrainRoles,
  getBrainsSnapshot,
  getMcpCredentials,
  regenerateMcpTokenInStore,
  removeBrainProfile,
  syncAutoBoundBrainRoles,
  testBrainProfileById,
  upsertBrainProfile,
} from './brains';
import {
  buildDiagnosticReport,
  runFullToolScan,
  runIncrementalToolScan,
  verifyManualPath,
} from './detector';
import {
  applyStagedUpdateAndRestart,
  checkGitHubDeltaUpdate,
  checkPendingBootRecovery,
  DEFAULT_UPDATE_BRANCH,
  DEFAULT_UPDATE_REPO,
  downloadAndStageGitHubDelta,
  getGithubTokenPublicInfo,
  inspectAndStageOfflineUpdate,
  listDeltaBackups,
  markBootHealthy,
  rollbackToBackupAndRestart,
  runQuickStartupVersionCheck,
  saveGithubTokenSecret,
} from './deltaUpdater';
import { detectHardwareInfo, recommendWhisperModel } from './hardware';
import { runInstallSingleTool, runOrderedAutoSetupAll } from './installer';
import { buildAgentSetupText, LocalMcpServer } from './mcpServer';
import {
  createEmptyToolsStore,
  loadSettings,
  loadToolsStore,
  saveSettings,
  saveToolsStore,
  TOOL_DEFINITIONS,
} from './store';
import {
  analyzeReferenceVideoFile,
  buildStylePromptText,
  createVideoProjectInTrack,
  deleteStyleTrack,
  deleteVideoProjectFromStore,
  exportProjectVideoBundleOnDisk,
  generateProjectStageWithBrain,
  getStudioSnapshot,
  renderProjectVideoMp4WithFfmpeg,
  setStudioSelection,
  suggestTopicsForTrackWithBrain,
  updateVideoProjectInStore,
  upsertStyleTrack,
} from './studio';
import {
  checkGitHubUpdate,
  downloadGitHubUpdate,
  launchDownloadedInstaller,
  openSafeReleaseUrl,
} from './updater';
import type {
  AgentId,
  AppSettings,
  AppStateSnapshot,
  BrainProfileInput,
  BrainRoleSelection,
  BrainsSnapshot,
  DeltaCheckResult,
  DeltaDownloadProgress,
  HardwareInfo,
  InstallProgressEvent,
  McpServerState,
  OneClickUpdateResult,
  ReferenceStyleSpec,
  ReferenceVideoAnalysis,
  ScanProgressEvent,
  StartupVersionNotice,
  StudioStoreSnapshot,
  StyleTrack,
  ToolId,
  ToolsStoreData,
  UpdateDownloadProgress,
  VideoProductionProject,
} from './types';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let mcpServer: LocalMcpServer | null = null;

let cachedHardware: HardwareInfo | null = null;
let cachedTools: ToolsStoreData = createEmptyToolsStore();
let cachedSettings: AppSettings | null = null;
let latestStartupNotice: StartupVersionNotice | null = null;
let startupRollbackNotice: string | null = null;
let currentScanProgress: ScanProgressEvent = {
  inProgress: false,
  currentToolId: null,
  currentToolName: null,
  completed: 0,
  total: 0,
};
let activeScanPromise: Promise<ToolsStoreData> | null = null;

function resolveIconPath(): string {
  const appPath = app.getAppPath();
  const preferred = process.platform === 'win32' ? ['icon.ico', 'icon.png'] : ['icon.png'];
  const baseDirs = [
    path.join(appPath, 'assets'),
    path.join(__dirname, '..', 'assets'),
    path.join(process.resourcesPath || '', 'assets'),
  ];
  for (const fileName of preferred) {
    for (const dir of baseDirs) {
      const candidate = path.join(dir, fileName);
      if (dir && fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return path.join(baseDirs[0], preferred[0]);
}

function getAppNativeIcon(): Electron.NativeImage {
  const iconPath = resolveIconPath();
  return nativeImage.createFromPath(iconPath);
}

function showMainWindow(): void {
  if (!mainWindow) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
}

function broadcastScanProgress(event: ScanProgressEvent): void {
  currentScanProgress = event;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('tools:scan-progress', event);
  }
}

function broadcastToolsUpdated(toolsData: ToolsStoreData): void {
  cachedTools = toolsData;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('tools:updated', toolsData);
  }
}

function withTokenMeta(settings: AppSettings): AppSettings {
  const tokenInfo = getGithubTokenPublicInfo();
  return {
    ...settings,
    hasGithubToken: tokenInfo.hasGithubToken,
    maskedGithubToken: tokenInfo.maskedGithubToken,
  };
}

function broadcastSettingsUpdated(settings: AppSettings): void {
  cachedSettings = settings;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('settings:updated', withTokenMeta(settings));
  }
}

function broadcastBrainsUpdated(snapshot: BrainsSnapshot): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('brains:updated', snapshot);
  }
}

function broadcastMcpUpdated(mcpState: McpServerState): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('mcp:updated', mcpState);
  }
}

function broadcastStudioUpdated(studioSnapshot: StudioStoreSnapshot): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('studio:updated', studioSnapshot);
  }
}

function broadcastInstallProgress(event: InstallProgressEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('tools:install-event', event);
  }
}

function broadcastDeltaProgress(progress: DeltaDownloadProgress): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('updates:delta-progress', progress);
  }
}

function broadcastStartupNotice(notice: StartupVersionNotice): void {
  latestStartupNotice = notice;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('updates:startup-notice', notice);
  }
}

function getCurrentMcpState(): McpServerState {
  if (mcpServer) {
    return mcpServer.getState();
  }
  const creds = getMcpCredentials();
  return {
    running: false,
    host: '127.0.0.1',
    port: creds.port,
    token: creds.token,
    error: null,
    agents: [
      { id: 'manus', name: 'Manus', connected: false, supportsVision: false, lastSeenAt: null, lastMethod: null, clientName: null, callCount: 0 },
      { id: 'claude_code', name: 'Claude Code', connected: false, supportsVision: false, lastSeenAt: null, lastMethod: null, clientName: null, callCount: 0 },
      { id: 'codex', name: 'Codex', connected: false, supportsVision: false, lastSeenAt: null, lastMethod: null, clientName: null, callCount: 0 },
      { id: 'opencode', name: 'OpenCode', connected: false, supportsVision: false, lastSeenAt: null, lastMethod: null, clientName: null, callCount: 0 },
      { id: 'other', name: 'وكيل آخر', connected: false, supportsVision: false, lastSeenAt: null, lastMethod: null, clientName: null, callCount: 0 },
    ],
  };
}

async function ensureHardwareLoaded(): Promise<HardwareInfo> {
  if (!cachedHardware) {
    cachedHardware = await detectHardwareInfo();
  }
  return cachedHardware;
}

async function ensureSettingsLoaded(): Promise<AppSettings> {
  const hardware = await ensureHardwareLoaded();
  const models = cachedTools.tools.whisper_models?.models || [];
  const recommended = recommendWhisperModel(models, hardware);

  if (!cachedSettings) {
    cachedSettings = loadSettings(hardware, recommended);
  } else if (
    recommended &&
    (!cachedSettings.selectedWhisperModel ||
      !models.some((m) => m.id === cachedSettings!.selectedWhisperModel))
  ) {
    cachedSettings = { ...cachedSettings, selectedWhisperModel: recommended };
    saveSettings(cachedSettings);
    broadcastSettingsUpdated(cachedSettings);
  }

  return withTokenMeta(cachedSettings);
}

async function startStartupScanIfNeeded(): Promise<void> {
  if (activeScanPromise) return;

  const existing = loadToolsStore();
  if (existing) {
    cachedTools = existing;
    broadcastToolsUpdated(existing);
    activeScanPromise = runIncrementalToolScan(existing, broadcastScanProgress)
      .then(async (updated) => {
        saveToolsStore(updated);
        broadcastToolsUpdated(updated);
        await ensureSettingsLoaded();
        return updated;
      })
      .finally(() => {
        activeScanPromise = null;
      });
  } else {
    activeScanPromise = runFullToolScan(broadcastScanProgress)
      .then(async (fresh) => {
        saveToolsStore(fresh);
        broadcastToolsUpdated(fresh);
        await ensureSettingsLoaded();
        return fresh;
      })
      .finally(() => {
        activeScanPromise = null;
      });
  }
}

async function startMcpServer(): Promise<void> {
  if (mcpServer) return;
  const creds = getMcpCredentials();
  mcpServer = new LocalMcpServer(creds.token, creds.port, {
    getToolsData: () => cachedTools,
    getHardware: ensureHardwareLoaded,
    getSettings: ensureSettingsLoaded,
    getStudioSnapshot,
    upsertStyleTrackFromAgent: (input) => {
      const next = upsertStyleTrack({ ...input, sourceType: 'manual' });
      broadcastStudioUpdated(next);
      return next;
    },
    updateVideoProjectFromAgent: (projectId, patch) => {
      const next = updateVideoProjectInStore(projectId, patch);
      broadcastStudioUpdated(next);
      return next;
    },
    onStateChanged: (state) => {
      broadcastMcpUpdated(state);
      const { changed, snapshot } = syncAutoBoundBrainRoles(state);
      if (changed) {
        broadcastBrainsUpdated(snapshot);
      }
    },
  });
  await mcpServer.start();
}

function createTray(): void {
  if (tray) return;
  const icon = getAppNativeIcon();
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip('VideoStudio');

  const menu = Menu.buildFromTemplate([
    {
      label: 'فتح',
      click: () => showMainWindow(),
    },
    { type: 'separator' },
    {
      label: 'خروج',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(menu);
  tray.on('click', () => showMainWindow());
  tray.on('double-click', () => showMainWindow());
}

function createMainWindow(): void {
  const icon = getAppNativeIcon();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    title: 'VideoStudio',
    backgroundColor: '#0B0F17',
    icon: icon.isEmpty() ? undefined : icon,
    autoHideMenuBar: true,
    show: !process.argv.includes('--hidden'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const shouldShowOnStart = !process.argv.includes('--hidden');
  mainWindow.once('ready-to-show', () => {
    if (shouldShowOnStart && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    if (errorCode === -3) return; // ERR_ABORTED
    dialog.showErrorBox(
      'VideoStudio - تعذر تحميل الواجهة',
      `فشل تحميل واجهة التطبيق:\n${errorDescription} (${errorCode})\n${validatedURL}\n\nجرّب تشغيل run.bat --rebuild لإعادة بناء الملفات.`
    );
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (isQuitting) return;
    dialog.showErrorBox(
      'VideoStudio - توقفت الواجهة',
      `توقفت عملية الواجهة بشكل غير متوقع: ${details.reason} (code ${details.exitCode})`
    );
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    const indexHtml = path.join(__dirname, '..', 'dist', 'index.html');
    if (!fs.existsSync(indexHtml)) {
      dialog.showErrorBox(
        'VideoStudio - ملف الواجهة مفقود',
        `لم يتم العثور على الملف:\n${indexHtml}\n\nشغّل run.bat --rebuild لبناء الواجهة ثم أعد فتح التطبيق.`
      );
      return;
    }
    void mainWindow.loadFile(indexHtml);
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('app:get-initial-state', async (): Promise<AppStateSnapshot> => {
    markBootHealthy();

    const existing = loadToolsStore();
    if (existing && !activeScanPromise) {
      cachedTools = existing;
    }

    const hardware = await ensureHardwareLoaded();
    const settings = await ensureSettingsLoaded();
    const models = cachedTools.tools.whisper_models?.models || [];
    const recommendedModelId = recommendWhisperModel(models, hardware);

    return {
      toolsData: cachedTools,
      hardware,
      settings,
      recommendedModelId,
      scanProgress: currentScanProgress,
      userDataPath: app.getPath('userData'),
      appVersion: app.getVersion(),
    };
  });

  ipcMain.handle('tools:rescan-all', async (): Promise<ToolsStoreData> => {
    if (activeScanPromise) {
      return activeScanPromise;
    }
    activeScanPromise = runFullToolScan(broadcastScanProgress)
      .then(async (fresh) => {
        saveToolsStore(fresh);
        broadcastToolsUpdated(fresh);
        await ensureSettingsLoaded();
        return fresh;
      })
      .finally(() => {
        activeScanPromise = null;
      });
    return activeScanPromise;
  });

  ipcMain.handle('tools:pick-manual-path', async (_event, toolId: ToolId) => {
    if (!mainWindow) return null;
    const isFolderPicker = toolId === 'whisper_models';
    const def = TOOL_DEFINITIONS[toolId];

    const result = await dialog.showOpenDialog(mainWindow, {
      title: isFolderPicker
        ? `اختر مجلد ${def.name}`
        : `اختر المسار التنفيذي لأداة ${def.name}`,
      properties: isFolderPicker ? ['openDirectory'] : ['openFile'],
      filters: isFolderPicker
        ? undefined
        : process.platform === 'win32'
          ? [
              { name: 'البرامج والملفات التنفيذية', extensions: ['exe', 'cmd', 'bat', 'js', 'mjs', 'cjs'] },
              { name: 'جميع الملفات', extensions: ['*'] },
            ]
          : [{ name: 'جميع الملفات', extensions: ['*'] }],
    });

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    const chosenPath = result.filePaths[0];
    const verified = await verifyManualPath(toolId, chosenPath);

    const nextStore: ToolsStoreData = {
      ...cachedTools,
      tools: {
        ...cachedTools.tools,
        [toolId]: verified,
      },
    };
    saveToolsStore(nextStore);
    broadcastToolsUpdated(nextStore);
    await ensureSettingsLoaded();
    return verified;
  });

  ipcMain.handle('tools:install-one', async (_event, toolId: ToolId) => {
    const res = await runInstallSingleTool(
      toolId,
      cachedTools,
      broadcastInstallProgress,
      (nextStore) => {
        broadcastToolsUpdated(nextStore);
      }
    );
    await ensureSettingsLoaded();
    return res;
  });

  ipcMain.handle('tools:auto-setup-ordered', async () => {
    const res = await runOrderedAutoSetupAll(
      cachedTools,
      broadcastInstallProgress,
      (nextStore) => {
        broadcastToolsUpdated(nextStore);
      }
    );
    await ensureSettingsLoaded();
    return res;
  });

  ipcMain.handle('settings:save', async (_event, partial: Partial<AppSettings>): Promise<AppSettings> => {
    const current = await ensureSettingsLoaded();
    const hardware = await ensureHardwareLoaded();

    const next: AppSettings = {
      performanceMode: partial.performanceMode ?? current.performanceMode,
      cpuThreads: Math.max(1, Math.min(hardware.logicalCores, partial.cpuThreads ?? current.cpuThreads)),
      ramLimitPercent: Math.max(20, Math.min(95, partial.ramLimitPercent ?? current.ramLimitPercent)),
      gpuLimitPercent: Math.max(25, Math.min(100, partial.gpuLimitPercent ?? current.gpuLimitPercent)),
      parallelJobs: Math.max(1, Math.min(16, partial.parallelJobs ?? current.parallelJobs)),
      useGpu: typeof partial.useGpu === 'boolean' ? partial.useGpu : current.useGpu,
      selectedWhisperModel:
        partial.selectedWhisperModel !== undefined
          ? partial.selectedWhisperModel
          : current.selectedWhisperModel,
      startWithWindows:
        typeof partial.startWithWindows === 'boolean'
          ? partial.startWithWindows
          : current.startWithWindows,
      githubRepo:
        typeof partial.githubRepo === 'string'
          ? partial.githubRepo.trim()
          : current.githubRepo,
      githubBranch:
        typeof partial.githubBranch === 'string' && partial.githubBranch.trim()
          ? partial.githubBranch.trim()
          : current.githubBranch,
    };

    if (typeof partial.startWithWindows === 'boolean') {
      try {
        app.setLoginItemSettings({
          openAtLogin: partial.startWithWindows,
          path: process.execPath,
          args: partial.startWithWindows ? ['--hidden'] : [],
        });
      } catch {
        // Login item registration may fail in unpackaged dev mode
      }
    }

    saveSettings(next);
    cachedSettings = next;
    return withTokenMeta(next);
  });

  ipcMain.handle('tools:copy-report', async () => {
    const hardware = await ensureHardwareLoaded();
    const settings = await ensureSettingsLoaded();
    const report = buildDiagnosticReport(cachedTools, hardware, settings);
    clipboard.writeText(report);
    return { ok: true, report };
  });

  // --- Phase A: Brains & MCP IPC Handlers ---

  ipcMain.handle('brains:get-state', async () => {
    const mcpState = getCurrentMcpState();
    const { snapshot } = syncAutoBoundBrainRoles(mcpState);
    return snapshot;
  });

  ipcMain.handle('brains:save-profile', async (_event, input: BrainProfileInput) => {
    const snapshot = upsertBrainProfile(input, getCurrentMcpState());
    broadcastBrainsUpdated(snapshot);
    return snapshot;
  });

  ipcMain.handle('brains:delete-profile', async (_event, id: string) => {
    const snapshot = removeBrainProfile(id, getCurrentMcpState());
    broadcastBrainsUpdated(snapshot);
    return snapshot;
  });

  ipcMain.handle('brains:test-profile', async (_event, id: string) => {
    const res = await testBrainProfileById(id, getCurrentMcpState());
    broadcastBrainsUpdated(res.snapshot);
    return res;
  });

  ipcMain.handle('brains:set-roles', async (_event, roles: BrainRoleSelection) => {
    const mcpState = getCurrentMcpState();
    const res = assignBrainRoles(roles, mcpState, mcpState.agents);
    if (res.ok) {
      broadcastBrainsUpdated(res.snapshot);
    }
    return res;
  });

  ipcMain.handle('mcp:regenerate-token', async () => {
    const nextToken = regenerateMcpTokenInStore();
    if (mcpServer) {
      mcpServer.setToken(nextToken);
    }
    const snapshot = getBrainsSnapshot(getCurrentMcpState());
    broadcastBrainsUpdated(snapshot);
    return snapshot;
  });

  ipcMain.handle('mcp:copy-agent-setup', async (_event, agentId: AgentId) => {
    const text = buildAgentSetupText(agentId, getCurrentMcpState());
    clipboard.writeText(text);
    return { ok: true, text };
  });

  ipcMain.handle('mcp:copy-token', async () => {
    clipboard.writeText(getCurrentMcpState().token);
    return { ok: true };
  });

  // --- Studio: Reference Style Tracks & Video Production ---

  ipcMain.handle('studio:get-state', async () => {
    return getStudioSnapshot();
  });

  ipcMain.handle(
    'studio:set-selection',
    async (_event, selection: { activeTrackId?: string; activeProjectId?: string | null }) => {
      const next = setStudioSelection(selection);
      broadcastStudioUpdated(next);
      return next;
    }
  );

  ipcMain.handle(
    'studio:save-track',
    async (
      _event,
      track: {
        id?: string;
        name: string;
        description: string;
        sourceType?: StyleTrack['sourceType'];
        requiredTools?: StyleTrack['requiredTools'];
        codeOnlyNoImageGen?: boolean;
        referenceVideo?: ReferenceVideoAnalysis | null;
        style: ReferenceStyleSpec;
      }
    ) => {
      const next = upsertStyleTrack(track);
      broadcastStudioUpdated(next);
      return next;
    }
  );

  ipcMain.handle('studio:delete-track', async (_event, trackId: string) => {
    const next = deleteStyleTrack(trackId);
    broadcastStudioUpdated(next);
    return next;
  });

  ipcMain.handle('studio:copy-style-prompt', async (_event, trackId: string) => {
    const snap = getStudioSnapshot();
    const track = snap.tracks.find((t) => t.id === trackId) || snap.tracks[0];
    if (!track) return { ok: false, text: '' };
    const text = buildStylePromptText(track);
    clipboard.writeText(text);
    return { ok: true, text };
  });

  ipcMain.handle('studio:analyze-reference-video', async (_event, trackName?: string) => {
    if (!mainWindow) return { canceled: true, ok: false };
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: 'اختر فيديو مرجعي لاستخراج الأسلوب',
      properties: ['openFile'],
      filters: [
        { name: 'ملفات الفيديو', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi'] },
        { name: 'جميع الملفات', extensions: ['*'] },
      ],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { canceled: true, ok: false };
    }
    const res = await analyzeReferenceVideoFile(picked.filePaths[0], cachedTools, trackName);
    if (res.snapshot) {
      broadcastStudioUpdated(res.snapshot);
    }
    return res;
  });

  ipcMain.handle(
    'studio:create-project',
    async (
      _event,
      input: {
        trackId: string;
        title: string;
        topic: string;
        durationSec?: number;
        aspectRatio?: '16:9' | '9:16';
        writingReference?: string;
      }
    ) => {
      const next = createVideoProjectInTrack(input);
      broadcastStudioUpdated(next);
      return next;
    }
  );

  ipcMain.handle(
    'studio:update-project',
    async (_event, projectId: string, patch: Partial<VideoProductionProject>) => {
      const next = updateVideoProjectInStore(projectId, patch);
      broadcastStudioUpdated(next);
      return next;
    }
  );

  ipcMain.handle('studio:delete-project', async (_event, projectId: string) => {
    const next = deleteVideoProjectFromStore(projectId);
    broadcastStudioUpdated(next);
    return next;
  });

  ipcMain.handle('studio:pick-voice-file', async (_event, projectId: string) => {
    if (!mainWindow) return null;
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: 'اختر ملف التعليق الصوتي',
      properties: ['openFile'],
      filters: [
        { name: 'ملفات الصوت', extensions: ['wav', 'mp3', 'm4a', 'ogg', 'flac'] },
        { name: 'جميع الملفات', extensions: ['*'] },
      ],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return null;
    }
    const next = updateVideoProjectInStore(projectId, {
      voicePath: picked.filePaths[0],
      voiceMode: 'local_file',
    });
    broadcastStudioUpdated(next);
    return next;
  });

  ipcMain.handle('studio:export-script-text', async (_event, projectId: string) => {
    if (!mainWindow) return { ok: false };
    const snap = getStudioSnapshot();
    const project = snap.projects.find((p) => p.id === projectId);
    if (!project) return { ok: false };
    const saved = await dialog.showSaveDialog(mainWindow, {
      title: 'تصدير نص السكربت للتسجيل الخارجي',
      defaultPath: `${project.title.replace(/[\\/:*?"<>|]/g, '_')}.txt`,
      filters: [{ name: 'ملفات نصية', extensions: ['txt'] }],
    });
    if (saved.canceled || !saved.filePath) {
      return { ok: false };
    }
    fs.writeFileSync(saved.filePath, project.scriptText || '', 'utf8');
    const next = updateVideoProjectInStore(projectId, { voiceMode: 'external_export' });
    broadcastStudioUpdated(next);
    return { ok: true, filePath: saved.filePath };
  });

  ipcMain.handle(
    'studio:suggest-topics',
    async (_event, trackId: string, hint?: string) => {
      return suggestTopicsForTrackWithBrain(trackId, hint);
    }
  );

  ipcMain.handle(
    'studio:generate-stage',
    async (_event, projectId: string, stage: 'ideas' | 'titles' | 'script' | 'plan') => {
      const res = await generateProjectStageWithBrain(projectId, stage);
      if (res.ok) {
        broadcastStudioUpdated(res.snapshot);
      }
      return res;
    }
  );

  ipcMain.handle('studio:export-video-bundle', async (_event, projectId: string) => {
    const res = exportProjectVideoBundleOnDisk(projectId);
    if (res.ok && res.snapshot) {
      broadcastStudioUpdated(res.snapshot);
    }
    return res;
  });

  ipcMain.handle('studio:render-video-mp4', async (_event, projectId: string) => {
    const res = await renderProjectVideoMp4WithFfmpeg(projectId, cachedTools);
    if (res.snapshot) {
      broadcastStudioUpdated(res.snapshot);
    }
    return res;
  });

  // --- GitHub Updates ---

  ipcMain.handle('updates:check', async (_event, githubRepo: string) => {
    const repo = (githubRepo || '').trim();
    const current = await ensureSettingsLoaded();
    if (repo !== current.githubRepo) {
      const next: AppSettings = { ...current, githubRepo: repo };
      delete next.hasGithubToken;
      delete next.maskedGithubToken;
      saveSettings(next);
      cachedSettings = next;
    }
    return checkGitHubUpdate(repo);
  });

  ipcMain.handle(
    'updates:download',
    async (_event, downloadUrl: string, assetName: string) => {
      return downloadGitHubUpdate(
        downloadUrl,
        assetName,
        (progress: UpdateDownloadProgress) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('updates:download-progress', progress);
          }
        }
      );
    }
  );

  ipcMain.handle('updates:install', async (_event, filePath: string) => {
    return launchDownloadedInstaller(filePath, () => {
      isQuitting = true;
      mcpServer?.stop();
    });
  });

  ipcMain.handle('updates:open-release', async (_event, releaseUrl: string) => {
    const ok = await openSafeReleaseUrl(releaseUrl);
    return { ok };
  });

  // --- Delta Updates, Token Vault, Backups/Rollback & Offline Updates ---

  ipcMain.handle('updates:save-token', async (_event, token: string): Promise<AppSettings> => {
    saveGithubTokenSecret(token || '');
    const current = await ensureSettingsLoaded();
    broadcastSettingsUpdated(current);
    return withTokenMeta(current);
  });

  ipcMain.handle('updates:delta-check', async (_event, githubRepo: string, branch?: string) => {
    const repo = (githubRepo || '').trim() || DEFAULT_UPDATE_REPO;
    const nextBranch = (branch || DEFAULT_UPDATE_BRANCH).trim() || DEFAULT_UPDATE_BRANCH;
    const current = await ensureSettingsLoaded();
    if (repo !== current.githubRepo || nextBranch !== current.githubBranch) {
      const next = { ...current, githubRepo: repo, githubBranch: nextBranch };
      delete next.hasGithubToken;
      delete next.maskedGithubToken;
      saveSettings(next);
      cachedSettings = next;
    }
    return checkGitHubDeltaUpdate(repo, nextBranch);
  });

  ipcMain.handle('updates:one-click-patch', async (): Promise<OneClickUpdateResult> => {
    const current = await ensureSettingsLoaded();
    const repo = (current.githubRepo || '').trim() || DEFAULT_UPDATE_REPO;
    const branch = (current.githubBranch || '').trim() || DEFAULT_UPDATE_BRANCH;
    const checkResult = await checkGitHubDeltaUpdate(repo, branch);

    if (checkResult.error) {
      return {
        ok: false,
        status: 'error',
        checkResult,
        error: checkResult.error,
      };
    }

    if (!checkResult.hasChanges) {
      return {
        ok: true,
        status: 'up_to_date',
        checkResult,
      };
    }

    const staged = await downloadAndStageGitHubDelta(
      repo,
      branch,
      checkResult,
      broadcastDeltaProgress
    );
    if (!staged.ok || !staged.stagingId) {
      return {
        ok: false,
        status: 'error',
        checkResult,
        error: staged.error || 'فشل تنزيل التحديث الجزئي',
      };
    }

    const applied = applyStagedUpdateAndRestart(staged.stagingId, () => {
      isQuitting = true;
      mcpServer?.stop();
    });
    if (!applied.ok) {
      return {
        ok: false,
        status: 'error',
        checkResult,
        error: applied.error || 'تعذر تطبيق التحديث وإعادة التشغيل',
      };
    }

    return {
      ok: true,
      status: 'applying',
      checkResult,
    };
  });

  ipcMain.handle(
    'updates:delta-apply',
    async (_event, githubRepo: string, branch: string, checkResult: DeltaCheckResult) => {
      const repo = (githubRepo || '').trim() || DEFAULT_UPDATE_REPO;
      const nextBranch = (branch || DEFAULT_UPDATE_BRANCH).trim() || DEFAULT_UPDATE_BRANCH;
      const staged = await downloadAndStageGitHubDelta(
        repo,
        nextBranch,
        checkResult,
        broadcastDeltaProgress
      );
      if (!staged.ok || !staged.stagingId) {
        return { ok: false, error: staged.error || 'فشل تجهيز التحديث الجزئي' };
      }
      return applyStagedUpdateAndRestart(staged.stagingId, () => {
        isQuitting = true;
        mcpServer?.stop();
      });
    }
  );

  ipcMain.handle('updates:get-startup-notice', async () => {
    return latestStartupNotice;
  });

  ipcMain.handle('updates:list-backups', async () => {
    return listDeltaBackups();
  });

  ipcMain.handle('updates:rollback', async (_event, backupId: string) => {
    return rollbackToBackupAndRestart(backupId, 'manual_rollback', () => {
      isQuitting = true;
      mcpServer?.stop();
    });
  });

  ipcMain.handle('updates:pick-offline', async (_event, mode: 'zip' | 'folder') => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: mode === 'zip' ? 'اختر ملف التحديث (.zip)' : 'اختر مجلد التحديث',
      properties: [mode === 'zip' ? 'openFile' : 'openDirectory'],
      filters:
        mode === 'zip'
          ? [{ name: 'ملفات ZIP المضغوطة', extensions: ['zip'] }]
          : undefined,
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return inspectAndStageOfflineUpdate(result.filePaths[0], mode);
  });

  ipcMain.handle('updates:apply-offline', async (_event, stagingId: string) => {
    return applyStagedUpdateAndRestart(stagingId, () => {
      isQuitting = true;
      mcpServer?.stop();
    });
  });
}

// Single instance lock
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });

  app.on('before-quit', () => {
    isQuitting = true;
    mcpServer?.stop();
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.videostudio.app');

    const bootRecovery = checkPendingBootRecovery(() => {
      isQuitting = true;
      mcpServer?.stop();
    });
    if (bootRecovery.triggeredAutoRollback) {
      return;
    }
    startupRollbackNotice = bootRecovery.rollbackNotice;

    registerIpcHandlers();
    createTray();
    createMainWindow();

    void startMcpServer();
    void ensureHardwareLoaded().then(() => startStartupScanIfNeeded());

    // Quick startup version check in background (version comparison only, zero download)
    void ensureSettingsLoaded().then(async (settings) => {
      const notice = await runQuickStartupVersionCheck(
        settings.githubRepo,
        settings.githubBranch,
        startupRollbackNotice
      );
      broadcastStartupNotice(notice);
    });
  });

  app.on('window-all-closed', () => {
    // Keep running in tray until user explicitly clicks "خروج"
  });

  app.on('activate', () => {
    showMainWindow();
  });
}
