import { buildStylePromptText, createBuiltinStyle1Track } from '../../electron/builtinStyle1';
import { BUILTIN_STYLE_2_ID, createBuiltinStyle2Track } from '../../electron/builtinStyle2';
import type {
  BrainsSnapshot,
  ReferenceStyleSpec,
  StudioStoreSnapshot,
  StyleTrack,
  VideoProductionProject,
} from '../types/electron';

const STORAGE_KEY = 'videostudio_browser_preview_studio_v1';

export const EMPTY_PREVIEW_BRAINS: BrainsSnapshot = {
  profiles: [],
  roles: { planner: null, reviewer: null },
  mcp: {
    running: false,
    host: '127.0.0.1',
    port: 47832,
    token: '',
    error: 'خادم MCP يعمل داخل برنامج سطح المكتب المثبت فقط',
    agents: [],
  },
};

export function loadPreviewStudio(): StudioStoreSnapshot {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StudioStoreSnapshot>;
      const tracks =
        Array.isArray(parsed.tracks) && parsed.tracks.length > 0
          ? [...parsed.tracks]
          : [createBuiltinStyle1Track(), createBuiltinStyle2Track()];
      if (!tracks.some((t) => t.id === BUILTIN_STYLE_2_ID)) {
        tracks.push(createBuiltinStyle2Track());
      }
      const projects = Array.isArray(parsed.projects) ? parsed.projects : [];
      const activeTrackId =
        typeof parsed.activeTrackId === 'string' &&
        tracks.some((t) => t.id === parsed.activeTrackId)
          ? parsed.activeTrackId
          : tracks[0].id;
      const activeProjectId =
        typeof parsed.activeProjectId === 'string' &&
        projects.some((p) => p.id === parsed.activeProjectId)
          ? parsed.activeProjectId
          : null;
      return {
        tracks,
        projects,
        activeTrackId,
        activeProjectId,
        studioFolderPath: 'تخزين معاينة المتصفح المحلي (localStorage)',
      };
    }
  } catch {
    // fallback below
  }

  const style1 = createBuiltinStyle1Track();
  const style2 = createBuiltinStyle2Track();
  const initial: StudioStoreSnapshot = {
    tracks: [style1, style2],
    projects: [],
    activeTrackId: style2.id,
    activeProjectId: null,
    studioFolderPath: 'تخزين معاينة المتصفح المحلي (localStorage)',
  };
  savePreviewStudio(initial);
  return initial;
}

export function savePreviewStudio(snap: StudioStoreSnapshot): StudioStoreSnapshot {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snap));
  } catch {
    // ignore quota errors in preview
  }
  return snap;
}

export function upsertPreviewStyleTrack(
  current: StudioStoreSnapshot,
  input: {
    id?: string;
    name: string;
    description: string;
    sourceType?: StyleTrack['sourceType'];
    requiredTools?: StyleTrack['requiredTools'];
    codeOnlyNoImageGen?: boolean;
    style: ReferenceStyleSpec;
  }
): StudioStoreSnapshot {
  const now = new Date().toISOString();
  const nextTracks = [...current.tracks];
  const idx = input.id ? nextTracks.findIndex((t) => t.id === input.id) : -1;
  let activeTrackId = current.activeTrackId;

  if (idx >= 0) {
    nextTracks[idx] = {
      ...nextTracks[idx],
      name: input.name.trim() || 'مسار أسلوب',
      description: input.description.trim(),
      sourceType: input.sourceType ?? nextTracks[idx].sourceType,
      requiredTools: input.requiredTools ?? nextTracks[idx].requiredTools,
      codeOnlyNoImageGen: input.codeOnlyNoImageGen ?? nextTracks[idx].codeOnlyNoImageGen,
      style: input.style,
      updatedAt: now,
    };
    activeTrackId = nextTracks[idx].id;
  } else {
    const id = `style_${Math.random().toString(36).slice(2, 10)}`;
    nextTracks.push({
      id,
      name: input.name.trim() || 'مسار أسلوب جديد',
      description: input.description.trim(),
      sourceType: input.sourceType ?? 'manual',
      requiredTools: input.requiredTools,
      codeOnlyNoImageGen: input.codeOnlyNoImageGen,
      createdAt: now,
      updatedAt: now,
      referenceVideo: null,
      style: input.style,
    });
    activeTrackId = id;
  }

  return savePreviewStudio({
    ...current,
    tracks: nextTracks,
    activeTrackId,
  });
}

export function deletePreviewStyleTrack(
  current: StudioStoreSnapshot,
  trackId: string
): StudioStoreSnapshot {
  if (current.tracks.length <= 1) return current;
  const tracks = current.tracks.filter((t) => t.id !== trackId);
  const projects = current.projects.filter((p) => p.trackId !== trackId);
  const activeTrackId =
    current.activeTrackId === trackId ? tracks[0].id : current.activeTrackId;
  const activeProjectId = projects.some((p) => p.id === current.activeProjectId)
    ? current.activeProjectId
    : null;
  return savePreviewStudio({
    ...current,
    tracks,
    projects,
    activeTrackId,
    activeProjectId,
  });
}

export function createPreviewVideoProject(
  current: StudioStoreSnapshot,
  input: {
    trackId: string;
    title: string;
    topic: string;
    durationSec?: number;
    aspectRatio?: '16:9' | '9:16';
    writingReference?: string;
  }
): StudioStoreSnapshot {
  const track = current.tracks.find((t) => t.id === input.trackId) || current.tracks[0];
  const now = new Date().toISOString();
  const id = `vid_${Math.random().toString(36).slice(2, 10)}`;
  const proj: VideoProductionProject = {
    id,
    trackId: track.id,
    title: input.title.trim() || input.topic.trim().slice(0, 48) || 'فيديو جديد',
    createdAt: now,
    updatedAt: now,
    currentStage: 'brief',
    brief: {
      topic: input.topic.trim(),
      aspectRatio: input.aspectRatio ?? track.style.videoSpecs.aspectRatio,
      durationSec: Math.max(5, Math.min(3600, input.durationSec ?? 30)),
      styleNotes: track.description,
      writingReference: input.writingReference?.trim() || '',
    },
    ideaSuggestions: [],
    scriptText: '',
    titleSuggestions: [],
    selectedTitle: '',
    scriptApproved: false,
    voicePath: null,
    voiceMode: 'unset',
    words: [],
    scenes: [],
    planApproved: false,
    outputHtmlPath: null,
    outputMp4Path: null,
    outputSrtPath: null,
    lastRenderedAt: null,
    lastBrainOutputNote: null,
  };
  return savePreviewStudio({
    ...current,
    projects: [proj, ...current.projects],
    activeTrackId: track.id,
    activeProjectId: id,
  });
}

export function updatePreviewVideoProject(
  current: StudioStoreSnapshot,
  projectId: string,
  patch: Partial<VideoProductionProject>
): StudioStoreSnapshot {
  const projects = current.projects.map((p) =>
    p.id === projectId
      ? {
          ...p,
          ...patch,
          id: p.id,
          trackId: p.trackId,
          brief: patch.brief ? { ...p.brief, ...patch.brief } : p.brief,
          updatedAt: new Date().toISOString(),
        }
      : p
  );
  return savePreviewStudio({ ...current, projects });
}

export function deletePreviewVideoProject(
  current: StudioStoreSnapshot,
  projectId: string
): StudioStoreSnapshot {
  const projects = current.projects.filter((p) => p.id !== projectId);
  const activeProjectId =
    current.activeProjectId === projectId ? null : current.activeProjectId;
  return savePreviewStudio({ ...current, projects, activeProjectId });
}

export function copyPreviewStylePrompt(
  current: StudioStoreSnapshot,
  trackId: string
): boolean {
  const track = current.tracks.find((t) => t.id === trackId) || current.tracks[0];
  if (!track) return false;
  const text = buildStylePromptText(track);
  void navigator.clipboard?.writeText(text);
  return true;
}

// --- Browser Preview Store for Tools, Settings & Brains (No Fake Results) ---

import type {
  AgentId,
  AppSettings,
  AppStateSnapshot,
  BrainProfileInput,
  BrainProfilePublic,
  BrainRoleSelection,
  ToolId,
  ToolRecord,
  ToolsStoreData,
} from '../types/electron';

const SETTINGS_STORAGE_KEY = 'videostudio_browser_preview_settings_v1';
const BRAINS_STORAGE_KEY = 'videostudio_browser_preview_brains_v1';

const PREVIEW_TOOL_DEFS: Record<ToolId, { name: string; purpose: string }> = {
  nodejs: {
    name: 'Node.js',
    purpose: 'بيئة تشغيل JavaScript اللازمة لتشغيل الأدوات البرمجية وحزمة HyperFrames',
  },
  ffmpeg: {
    name: 'FFmpeg',
    purpose: 'المحرك الأساسي لمعالجة الفيديو والصوت والقص والدمج والترميز',
  },
  ffprobe: {
    name: 'FFprobe',
    purpose: 'أداة تحليل وقراءة خصائص ملفات الفيديو والصوت والدقة ومعدل الإطارات',
  },
  python: {
    name: 'Python',
    purpose: 'بيئة تشغيل لغة بايثون اللازمة لأدوات التفريغ الصوتي والمونتاج والرسوم',
  },
  hyperframes: {
    name: 'HyperFrames',
    purpose: 'محرك بناء المشاهد البرمجية وتصيير اللقطات التفاعلية',
  },
  whisperx: {
    name: 'WhisperX',
    purpose: 'أداة التفريغ الصوتي المتقدمة مع محاذاة التوقيت بدقة على مستوى الكلمة',
  },
  faster_whisper: {
    name: 'faster-whisper',
    purpose: 'محرك تفريغ صوتي سريع وعالي الكفاءة يعتمد على CTranslate2',
  },
  auto_editor: {
    name: 'Auto-Editor',
    purpose: 'أداة قص فترات الصمت تلقائياً وتنظيف الإيقاع الزمني للفيديو',
  },
  manim: {
    name: 'Manim',
    purpose: 'مكتبة إنشاء الرسوم المتحركة والشروحات الرياضية والهندسية',
  },
  whisper_models: {
    name: 'نماذج Whisper المحملة',
    purpose: 'نماذج الذكاء الصوتي المخزنة محلياً للتفريغ النصي بدون اتصال بالإنترنت',
  },
};

const PREVIEW_ORDERED_TOOL_IDS: ToolId[] = [
  'nodejs',
  'ffmpeg',
  'ffprobe',
  'python',
  'hyperframes',
  'whisperx',
  'faster_whisper',
  'auto_editor',
  'manim',
  'whisper_models',
];

export function createPreviewToolsData(): ToolsStoreData {
  const tools = {} as Record<ToolId, ToolRecord>;
  for (const id of PREVIEW_ORDERED_TOOL_IDS) {
    tools[id] = {
      id,
      name: PREVIEW_TOOL_DEFS[id].name,
      purpose: PREVIEW_TOOL_DEFS[id].purpose,
      status: 'missing',
      path: null,
      version: null,
      error: null,
      checkedAt: null,
      source: 'auto',
    };
  }
  return {
    version: 1,
    lastFullScanAt: null,
    tools,
  };
}

const DEFAULT_PREVIEW_SETTINGS: AppSettings = {
  performanceMode: 'balanced',
  cpuThreads: 1,
  ramLimitPercent: 65,
  gpuLimitPercent: 80,
  parallelJobs: 1,
  useGpu: false,
  selectedWhisperModel: null,
  startWithWindows: false,
  githubRepo: 'mohamedhassaneg096-creator/shadow-',
  githubBranch: 'main',
};

export function loadPreviewSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return { ...DEFAULT_PREVIEW_SETTINGS, ...parsed };
    }
  } catch {
    // ignore storage read error
  }
  return { ...DEFAULT_PREVIEW_SETTINGS };
}

export function savePreviewSettings(
  current: AppSettings,
  partial: Partial<AppSettings>
): AppSettings {
  const next = { ...current, ...partial };
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage write error
  }
  return next;
}

export function createPreviewAppSnapshot(): AppStateSnapshot {
  return {
    toolsData: createPreviewToolsData(),
    hardware: {
      cpuModel: 'يتطلب نسخة Windows المثبتة لقراءة المعالج الفعلي',
      physicalCores: null,
      logicalCores: 1,
      totalRamBytes: 0,
      freeRamBytes: 0,
      gpus: [],
      platform: 'browser',
      osRelease: 'معاينة المتصفح',
      arch: '-',
    },
    settings: loadPreviewSettings(),
    scanProgress: {
      inProgress: false,
      currentToolId: null,
      currentToolName: null,
      completed: 0,
      total: 0,
    },
    appVersion: '1.7.0',
    recommendedModelId: null,
    userDataPath: 'تخزين معاينة المتصفح (localStorage)',
  };
}

const PREVIEW_AGENTS = [
  { id: 'manus' as const, name: 'Manus' },
  { id: 'claude_code' as const, name: 'Claude Code' },
  { id: 'codex' as const, name: 'Codex' },
  { id: 'opencode' as const, name: 'OpenCode' },
  { id: 'other' as const, name: 'وكيل آخر' },
];

export function loadPreviewBrains(): BrainsSnapshot {
  let profiles: BrainProfilePublic[] = [];
  let roles: BrainRoleSelection = { planner: null, reviewer: null };
  try {
    const raw = window.localStorage.getItem(BRAINS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        profiles?: BrainProfilePublic[];
        roles?: BrainRoleSelection;
      };
      if (Array.isArray(parsed.profiles)) profiles = parsed.profiles;
      if (parsed.roles) roles = parsed.roles;
    }
  } catch {
    // fallback empty
  }

  return {
    profiles,
    roles,
    mcp: {
      running: false,
      host: '127.0.0.1',
      port: 47832,
      token: '',
      error: 'خادم MCP المحلي يعمل داخل نسخة Windows المثبتة فقط',
      agents: PREVIEW_AGENTS.map((a) => ({
        id: a.id,
        name: a.name,
        connected: false,
        supportsVision: false,
        lastSeenAt: null,
        lastMethod: null,
        clientName: null,
        callCount: 0,
      })),
    },
  };
}

function persistPreviewBrains(snap: BrainsSnapshot): BrainsSnapshot {
  try {
    window.localStorage.setItem(
      BRAINS_STORAGE_KEY,
      JSON.stringify({ profiles: snap.profiles, roles: snap.roles })
    );
  } catch {
    // ignore
  }
  return snap;
}

export function savePreviewBrainProfile(
  current: BrainsSnapshot,
  input: BrainProfileInput
): BrainsSnapshot {
  if (input.apiKey && input.apiKey.trim().length > 0) {
    throw new Error(
      'تشفير وحفظ مفاتيح الـ API بأمان يتم داخل برنامج سطح المكتب المثبت على Windows فقط (لا تُخزَّن المفاتيح في المتصفح).'
    );
  }
  const nowId = input.id || `brain_${Math.random().toString(36).slice(2, 10)}`;
  const profile: BrainProfilePublic = {
    id: nowId,
    name: input.name?.trim() || 'اتصال معاينة',
    provider: input.provider,
    baseUrl: input.baseUrl?.trim() || 'https://api.freellmapi.com/v1',
    model: input.model?.trim() || '',
    hasKey: false,
    maskedKey: null,
    testResult: null,
  };
  const existingIdx = current.profiles.findIndex((p) => p.id === nowId);
  const profiles = [...current.profiles];
  if (existingIdx >= 0) {
    profiles[existingIdx] = profile;
  } else {
    profiles.push(profile);
  }
  const roles: BrainRoleSelection = {
    planner:
      current.roles.planner && profiles.some((p) => `api:${p.id}` === current.roles.planner)
        ? current.roles.planner
        : `api:${nowId}`,
    reviewer: current.roles.reviewer,
  };
  return persistPreviewBrains({ ...current, profiles, roles });
}

export function deletePreviewBrainProfile(
  current: BrainsSnapshot,
  id: string
): BrainsSnapshot {
  const profiles = current.profiles.filter((p) => p.id !== id);
  const nextFallbackPlanner = profiles.length > 0 ? `api:${profiles[0].id}` : null;
  const roles: BrainRoleSelection = {
    planner: current.roles.planner === `api:${id}` ? nextFallbackPlanner : current.roles.planner,
    reviewer: current.roles.reviewer === `api:${id}` ? null : current.roles.reviewer,
  };
  return persistPreviewBrains({ ...current, profiles, roles });
}

export function testPreviewBrainProfile(
  current: BrainsSnapshot,
  id: string
): BrainsSnapshot {
  const msg = 'الاختبار ده بيشتغل في النسخة المثبتة بس';
  const profiles = current.profiles.map((p) =>
    p.id === id
      ? {
          ...p,
          testResult: {
            testedAt: new Date().toISOString(),
            ok: false,
            error: msg,
            errorCode: 'UNKNOWN_ERROR',
            errorDescription: msg,
            rawError: msg,
            modelCount: null,
            testedModel: null,
            canSeeImages: false,
            imageNote: null,
            canSeeVideo: false,
            videoNote: null,
            latencyMs: 0,
          },
        }
      : p
  );
  return persistPreviewBrains({ ...current, profiles });
}

export function setPreviewBrainRoles(
  current: BrainsSnapshot,
  roles: BrainRoleSelection
): { ok: boolean; error?: string; snapshot: BrainsSnapshot } {
  if (roles.reviewer) {
    return {
      ok: false,
      error:
        'تعيين عقل المراجعة يتطلب نموذجاً اجتاز اختبار رؤية الصور الفعلي داخل نسخة Windows المثبتة.',
      snapshot: current,
    };
  }
  const next = persistPreviewBrains({ ...current, roles });
  return { ok: true, snapshot: next };
}

export function copyPreviewAgentSetup(agentId: AgentId): boolean {
  const snippet = JSON.stringify(
    {
      mcpServers: {
        videostudio: {
          url: 'http://127.0.0.1:47832/mcp',
          agentHint: agentId,
          headers: {
            Authorization: 'Bearer <انسخ الرمز من نسخة VideoStudio المثبتة على Windows>',
          },
        },
      },
    },
    null,
    2
  );
  void navigator.clipboard?.writeText(snippet);
  return true;
}

