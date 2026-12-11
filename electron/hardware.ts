import os from 'node:os';
import { runExecutable } from './execSafe';
import type {
  AppSettings,
  DetectedWhisperModel,
  GpuInfo,
  HardwareInfo,
  PerformanceMode,
} from './types';

function detectGpuVendor(name: string, compatibility?: string | null): string | null {
  const source = `${name} ${compatibility ?? ''}`.toLowerCase();
  if (source.includes('nvidia') || source.includes('geforce') || source.includes('rtx') || source.includes('gtx') || source.includes('quadro')) {
    return 'NVIDIA';
  }
  if (source.includes('amd') || source.includes('radeon')) {
    return 'AMD';
  }
  if (source.includes('intel') || source.includes('uhd') || source.includes('iris') || source.includes('arc')) {
    return 'Intel';
  }
  return compatibility?.trim() || null;
}

async function detectWindowsGpus(): Promise<GpuInfo[]> {
  const gpus: GpuInfo[] = [];
  const nvidiaVramMap = new Map<string, number>();

  const nvidiaRes = await runExecutable(
    'nvidia-smi',
    ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'],
    { timeoutMs: 5000 }
  );

  if (nvidiaRes.ok && nvidiaRes.stdout) {
    for (const line of nvidiaRes.stdout.split(/\r?\n/)) {
      const parts = line.split(',').map((s) => s.trim());
      if (parts.length >= 2) {
        const name = parts[0];
        const vram = Number.parseInt(parts[1], 10);
        if (name && Number.isFinite(vram) && vram > 0) {
          nvidiaVramMap.set(name.toLowerCase(), vram);
        }
      }
    }
  }

  const psRes = await runExecutable(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Get-CimInstance Win32_VideoController | Select-Object Name, AdapterRAM, AdapterCompatibility | ConvertTo-Json -Compress',
    ],
    { timeoutMs: 7000 }
  );

  if (psRes.ok && psRes.stdout) {
    try {
      const parsed = JSON.parse(psRes.stdout);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of list) {
        if (!item || typeof item.Name !== 'string' || !item.Name.trim()) continue;
        const name = item.Name.trim();
        const lower = name.toLowerCase();
        // Skip generic virtual display adapters when real GPUs are present
        if (lower.includes('microsoft basic display')) continue;

        let vramMB: number | null = null;
        for (const [nvName, nvVram] of nvidiaVramMap.entries()) {
          if (lower.includes(nvName) || nvName.includes(lower)) {
            vramMB = nvVram;
            break;
          }
        }
        if (vramMB === null && typeof item.AdapterRAM === 'number' && item.AdapterRAM > 0) {
          vramMB = Math.round(item.AdapterRAM / (1024 * 1024));
        }

        gpus.push({
          name,
          vramMB,
          vendor: detectGpuVendor(name, typeof item.AdapterCompatibility === 'string' ? item.AdapterCompatibility : null),
        });
      }
    } catch {
      // Fall through to nvidia-smi fallback if JSON parse failed
    }
  }

  if (gpus.length === 0 && nvidiaVramMap.size > 0) {
    for (const [name, vramMB] of nvidiaVramMap.entries()) {
      gpus.push({ name, vramMB, vendor: 'NVIDIA' });
    }
  }

  return gpus;
}

async function detectWindowsPhysicalCores(logicalCores: number): Promise<number | null> {
  const res = await runExecutable(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '(Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfCores -Sum).Sum',
    ],
    { timeoutMs: 6000 }
  );

  if (res.ok && res.stdout) {
    const num = Number.parseInt(res.stdout.trim(), 10);
    if (Number.isFinite(num) && num > 0) {
      return num;
    }
  }
  return Math.max(1, Math.floor(logicalCores / 2));
}

export async function detectHardwareInfo(): Promise<HardwareInfo> {
  const cpus = os.cpus();
  const logicalCores = cpus.length || 1;
  const cpuModel = cpus[0]?.model?.trim() || 'معالج غير معروف';

  let physicalCores: number | null = null;
  let gpus: GpuInfo[] = [];

  if (process.platform === 'win32') {
    const [cores, winGpus] = await Promise.all([
      detectWindowsPhysicalCores(logicalCores),
      detectWindowsGpus(),
    ]);
    physicalCores = cores;
    gpus = winGpus;
  }

  return {
    cpuModel,
    physicalCores,
    logicalCores,
    totalRamBytes: os.totalmem(),
    freeRamBytes: os.freemem(),
    gpus,
    platform: os.platform(),
    osRelease: os.release(),
    arch: os.arch(),
  };
}

export function getPresetSettingsForMode(
  mode: PerformanceMode,
  logicalCores: number,
  hasDedicatedGpu: boolean
): Pick<
  AppSettings,
  'cpuThreads' | 'ramLimitPercent' | 'gpuLimitPercent' | 'parallelJobs' | 'useGpu'
> {
  const safeCores = Math.max(1, logicalCores);
  if (mode === 'quiet') {
    return {
      cpuThreads: Math.max(1, Math.floor(safeCores * 0.4)),
      ramLimitPercent: 40,
      gpuLimitPercent: 50,
      parallelJobs: 1,
      useGpu: hasDedicatedGpu,
    };
  }
  if (mode === 'max') {
    return {
      cpuThreads: safeCores,
      ramLimitPercent: 85,
      gpuLimitPercent: 100,
      parallelJobs: Math.max(1, Math.min(4, Math.floor(safeCores / 2))),
      useGpu: hasDedicatedGpu,
    };
  }
  // balanced
  return {
    cpuThreads: Math.max(1, Math.ceil(safeCores * 0.65)),
    ramLimitPercent: 65,
    gpuLimitPercent: 80,
    parallelJobs: safeCores >= 8 ? 2 : 1,
    useGpu: hasDedicatedGpu,
  };
}

export function hasCapableGpu(hardware: HardwareInfo): boolean {
  return hardware.gpus.some(
    (g) => g.vendor === 'NVIDIA' || g.vendor === 'AMD' || (g.vramMB !== null && g.vramMB >= 2048)
  );
}

function scoreWhisperModelTier(modelId: string): { tier: number; minRamGB: number; minVramMB: number } {
  const lower = modelId.toLowerCase();
  if (lower.includes('large-v3-turbo') || lower.includes('turbo')) {
    return { tier: 5, minRamGB: 10, minVramMB: 4000 };
  }
  if (lower.includes('large')) {
    return { tier: 6, minRamGB: 16, minVramMB: 6000 };
  }
  if (lower.includes('medium')) {
    return { tier: 4, minRamGB: 8, minVramMB: 3500 };
  }
  if (lower.includes('small')) {
    return { tier: 3, minRamGB: 6, minVramMB: 1800 };
  }
  if (lower.includes('base')) {
    return { tier: 2, minRamGB: 4, minVramMB: 1000 };
  }
  if (lower.includes('tiny')) {
    return { tier: 1, minRamGB: 2, minVramMB: 512 };
  }
  return { tier: 2, minRamGB: 4, minVramMB: 1500 };
}

export function recommendWhisperModel(
  models: DetectedWhisperModel[],
  hardware: HardwareInfo
): string | null {
  const whisperOnly = (models || []).filter((m) => m.category !== 'tts');
  if (whisperOnly.length === 0) {
    return null;
  }

  const totalRamGB = hardware.totalRamBytes / (1024 ** 3);
  const maxVramMB = hardware.gpus.reduce((max, g) => Math.max(max, g.vramMB ?? 0), 0);
  const hasNvidia = hardware.gpus.some((g) => g.vendor === 'NVIDIA');

  const scored = whisperOnly.map((model) => {
    const spec = scoreWhisperModelTier(model.id + ' ' + model.displayName);
    const fitsVram = hasNvidia && maxVramMB >= spec.minVramMB;
    const fitsRam = totalRamGB >= spec.minRamGB;
    const suitable = fitsVram || fitsRam;
    return { model, spec, suitable };
  });

  const suitableModels = scored.filter((item) => item.suitable);
  if (suitableModels.length > 0) {
    suitableModels.sort((a, b) => b.spec.tier - a.spec.tier);
    return suitableModels[0].model.id;
  }

  // Fallback to lightest available model if hardware is below recommended thresholds
  scored.sort((a, b) => a.spec.tier - b.spec.tier);
  return scored[0].model.id;
}
