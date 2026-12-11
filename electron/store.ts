import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { getPresetSettingsForMode, hasCapableGpu } from './hardware';
import type { AppSettings, HardwareInfo, ToolId, ToolRecord, ToolsStoreData } from './types';

export const TOOL_DEFINITIONS: Record<ToolId, { name: string; purpose: string }> = {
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

export const ORDERED_TOOL_IDS: ToolId[] = [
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

export function createEmptyToolsStore(): ToolsStoreData {
  const tools = {} as Record<ToolId, ToolRecord>;
  for (const id of ORDERED_TOOL_IDS) {
    tools[id] = {
      id,
      name: TOOL_DEFINITIONS[id].name,
      purpose: TOOL_DEFINITIONS[id].purpose,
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

function getToolsFilePath(): string {
  return path.join(app.getPath('userData'), 'tools.json');
}

function getSettingsFilePath(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

export function loadToolsStore(): ToolsStoreData | null {
  const filePath = getToolsFilePath();
  if (!fs.existsSync(filePath)) {
    return null;
  }

  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ToolsStoreData>;
    const base = createEmptyToolsStore();
    if (parsed && parsed.tools) {
      for (const id of ORDERED_TOOL_IDS) {
        const saved = parsed.tools[id];
        if (saved) {
          base.tools[id] = {
            ...base.tools[id],
            ...saved,
            id,
            name: TOOL_DEFINITIONS[id].name,
            purpose: TOOL_DEFINITIONS[id].purpose,
          };
        }
      }
    }
    base.lastFullScanAt = parsed?.lastFullScanAt ?? null;
    return base;
  } catch {
    return null;
  }
}

export function saveToolsStore(data: ToolsStoreData): void {
  const filePath = getToolsFilePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

export function createDefaultSettings(
  hardware: HardwareInfo,
  recommendedModelId: string | null
): AppSettings {
  const gpuCapable = hasCapableGpu(hardware);
  const preset = getPresetSettingsForMode('balanced', hardware.logicalCores, gpuCapable);
  return {
    performanceMode: 'balanced',
    cpuThreads: preset.cpuThreads,
    ramLimitPercent: preset.ramLimitPercent,
    gpuLimitPercent: preset.gpuLimitPercent,
    parallelJobs: preset.parallelJobs,
    useGpu: preset.useGpu,
    selectedWhisperModel: recommendedModelId,
    startWithWindows: false,
    githubRepo: 'mohamedhassaneg096-creator/shadow-',
    githubBranch: 'main',
  };
}

export function loadSettings(
  hardware: HardwareInfo,
  recommendedModelId: string | null
): AppSettings {
  const defaults = createDefaultSettings(hardware, recommendedModelId);
  const filePath = getSettingsFilePath();
  if (!fs.existsSync(filePath)) {
    saveSettings(defaults);
    return defaults;
  }

  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      performanceMode:
        parsed.performanceMode === 'quiet' ||
        parsed.performanceMode === 'balanced' ||
        parsed.performanceMode === 'max'
          ? parsed.performanceMode
          : defaults.performanceMode,
      cpuThreads:
        typeof parsed.cpuThreads === 'number' && parsed.cpuThreads >= 1
          ? Math.min(parsed.cpuThreads, hardware.logicalCores)
          : defaults.cpuThreads,
      ramLimitPercent:
        typeof parsed.ramLimitPercent === 'number' &&
        parsed.ramLimitPercent >= 20 &&
        parsed.ramLimitPercent <= 95
          ? parsed.ramLimitPercent
          : defaults.ramLimitPercent,
      gpuLimitPercent:
        typeof parsed.gpuLimitPercent === 'number' &&
        parsed.gpuLimitPercent >= 25 &&
        parsed.gpuLimitPercent <= 100
          ? parsed.gpuLimitPercent
          : defaults.gpuLimitPercent,
      parallelJobs:
        typeof parsed.parallelJobs === 'number' && parsed.parallelJobs >= 1
          ? Math.min(parsed.parallelJobs, 16)
          : defaults.parallelJobs,
      useGpu: typeof parsed.useGpu === 'boolean' ? parsed.useGpu : defaults.useGpu,
      selectedWhisperModel:
        typeof parsed.selectedWhisperModel === 'string' && parsed.selectedWhisperModel.trim()
          ? parsed.selectedWhisperModel
          : recommendedModelId,
      startWithWindows:
        typeof parsed.startWithWindows === 'boolean'
          ? parsed.startWithWindows
          : defaults.startWithWindows,
      githubRepo:
        typeof parsed.githubRepo === 'string' && parsed.githubRepo.trim()
          ? parsed.githubRepo.trim()
          : defaults.githubRepo,
      githubBranch:
        typeof parsed.githubBranch === 'string' && parsed.githubBranch.trim()
          ? parsed.githubBranch.trim()
          : defaults.githubBranch,
    };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: AppSettings): void {
  const filePath = getSettingsFilePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(settings, null, 2), 'utf8');
}
