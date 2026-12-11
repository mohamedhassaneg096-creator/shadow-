import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  Check,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Gauge,
  HardDrive,
  Loader2,
  MonitorCog,
  Power,
  RefreshCw,
  Save,
} from 'lucide-react';
import type {
  AppSettings,
  DetectedWhisperModel,
  HardwareInfo,
  PerformanceMode,
  UpdateCheckResult,
  UpdateDownloadProgress,
} from '../types/electron';

interface SettingsViewProps {
  hardware: HardwareInfo;
  settings: AppSettings;
  appVersion: string;
  models: DetectedWhisperModel[];
  recommendedModelId: string | null;
  updateCheck: UpdateCheckResult | null;
  updateDownload: UpdateDownloadProgress | null;
  onSaveSettings: (partial: Partial<AppSettings>) => Promise<void>;
  onCheckUpdates: (githubRepo: string) => Promise<void>;
  onDownloadUpdate: (downloadUrl: string, assetName: string) => Promise<void>;
  onInstallUpdate: (filePath: string) => Promise<void>;
  onOpenReleasePage: (releaseUrl: string) => Promise<void>;
}

const PERFORMANCE_MODES: Array<{
  id: PerformanceMode;
  label: string;
  description: string;
}> = [
  {
    id: 'quiet',
    label: 'هادي',
    description: 'استهلاك منخفض للمعالج والذاكرة للحفاظ على هدوء الجهاز واستقراره',
  },
  {
    id: 'balanced',
    label: 'متوازن',
    description: 'توازن عملي بين سرعة المعالجة واستجابة النظام أثناء العمل',
  },
  {
    id: 'max',
    label: 'أقصى سرعة',
    description: 'استغلال كامل قدرات المعالج والذاكرة وكرت الشاشة لإنجاز المهام بأعلى سرعة',
  },
];

function computeModeDefaults(
  mode: PerformanceMode,
  logicalCores: number,
  hasGpu: boolean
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
      useGpu: hasGpu,
    };
  }
  if (mode === 'max') {
    return {
      cpuThreads: safeCores,
      ramLimitPercent: 85,
      gpuLimitPercent: 100,
      parallelJobs: Math.max(1, Math.min(4, Math.floor(safeCores / 2))),
      useGpu: hasGpu,
    };
  }
  return {
    cpuThreads: Math.max(1, Math.ceil(safeCores * 0.65)),
    ramLimitPercent: 65,
    gpuLimitPercent: 80,
    parallelJobs: safeCores >= 8 ? 2 : 1,
    useGpu: hasGpu,
  };
}

function formatRamGB(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function formatBytesMB(bytes: number): string {
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

function formatVram(vramMB: number | null): string {
  if (!vramMB || vramMB <= 0) return 'غير محدد';
  if (vramMB >= 1024) {
    return `${(vramMB / 1024).toFixed(1)} GB`;
  }
  return `${vramMB} MB`;
}

export function SettingsView({
  hardware,
  settings,
  appVersion,
  models,
  recommendedModelId,
  updateCheck,
  updateDownload,
  onSaveSettings,
  onCheckUpdates,
  onDownloadUpdate,
  onInstallUpdate,
  onOpenReleasePage,
}: SettingsViewProps) {
  const [savedFlag, setSavedFlag] = useState(false);
  const [repoInput, setRepoInput] = useState(settings.githubRepo || '');
  const [repoSavedFlag, setRepoSavedFlag] = useState(false);
  const [savingRepo, setSavingRepo] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);

  useEffect(() => {
    setRepoInput(settings.githubRepo || '');
  }, [settings.githubRepo]);

  const whisperModels = models.filter((m) => m.category !== 'tts');
  const ttsModelsCount = models.filter((m) => m.category === 'tts').length;

  const hasDedicatedGpu = hardware.gpus.some(
    (g) => g.vendor === 'NVIDIA' || g.vendor === 'AMD' || (g.vramMB !== null && g.vramMB >= 2048)
  );

  const maxGpuVramMB = hardware.gpus.reduce((max, g) => Math.max(max, g.vramMB ?? 0), 0);

  const allocatedRamBytes = Math.round(
    (hardware.totalRamBytes * settings.ramLimitPercent) / 100
  );
  const cpuUsagePercent = Math.round(
    (settings.cpuThreads / Math.max(1, hardware.logicalCores)) * 100
  );

  const persist = async (partial: Partial<AppSettings>) => {
    await onSaveSettings(partial);
    setSavedFlag(true);
    window.setTimeout(() => setSavedFlag(false), 1800);
  };

  const handleSaveRepo = async () => {
    const cleaned = repoInput.trim();
    setSavingRepo(true);
    try {
      await onSaveSettings({ githubRepo: cleaned });
      setRepoInput(cleaned);
      setRepoSavedFlag(true);
      window.setTimeout(() => setRepoSavedFlag(false), 2200);
    } finally {
      setSavingRepo(false);
    }
  };

  const handleModeChange = (mode: PerformanceMode) => {
    const preset = computeModeDefaults(mode, hardware.logicalCores, hasDedicatedGpu);
    void persist({
      performanceMode: mode,
      cpuThreads: preset.cpuThreads,
      ramLimitPercent: preset.ramLimitPercent,
      gpuLimitPercent: preset.gpuLimitPercent,
      parallelJobs: preset.parallelJobs,
      useGpu: preset.useGpu,
    });
  };

  const handleCheckUpdates = async () => {
    setInstallError(null);
    setCheckingUpdates(true);
    try {
      await onCheckUpdates(repoInput.trim());
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleInstall = async () => {
    if (!updateDownload?.filePath) return;
    setInstallError(null);
    try {
      await onInstallUpdate(updateDownload.filePath);
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : 'تعذر بدء التثبيت');
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-slate-100">إعدادات الأداء والنظام</h1>
          <p className="text-sm text-slate-400">
            مواصفات هذا الجهاز، التحكم في نسبة استهلاك المعالج والرامات وكرت الشاشة، وتحديثات
            البرنامج
          </p>
        </div>

        {savedFlag && (
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
            <Check className="w-4 h-4 shrink-0" />
            <span>تم حفظ الإعدادات</span>
          </div>
        )}
      </div>

      {/* Hardware Specifications & Live Allocation Section */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-200">
          مواصفات الجهاز وحدود الاستهلاك
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* CPU */}
          <div className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-400">
              <span className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-blue-400 shrink-0" />
                <span>المعالج (CPU)</span>
              </span>
              <span className="font-mono text-blue-400 tabular-nums">{cpuUsagePercent}%</span>
            </div>
            <div dir="ltr" className="text-sm font-semibold text-slate-100 text-right break-words">
              {hardware.cpuModel}
            </div>
            <div className="text-xs text-slate-400 tabular-nums">
              {hardware.physicalCores ? `${hardware.physicalCores} أنوية فعلية` : 'الأنوية'} ·{' '}
              {hardware.logicalCores} خيط معالجة
            </div>
            <div className="pt-2 border-t border-slate-800/70 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="cpu-threads-range" className="text-slate-300">
                  خيوط المعالج المسموحة
                </label>
                <span className="font-mono text-slate-200 tabular-nums">
                  {settings.cpuThreads} / {hardware.logicalCores}
                </span>
              </div>
              <input
                id="cpu-threads-range"
                type="range"
                min={1}
                max={Math.max(1, hardware.logicalCores)}
                value={settings.cpuThreads}
                onChange={(e) => {
                  const val = Number.parseInt(e.target.value, 10);
                  void persist({ cpuThreads: val });
                }}
                className="w-full accent-blue-600 cursor-pointer"
              />
            </div>
          </div>

          {/* RAM */}
          <div className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-400">
              <span className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-blue-400 shrink-0" />
                <span>الذاكرة العشوائية (RAM)</span>
              </span>
              <span className="font-mono text-blue-400 tabular-nums">
                {settings.ramLimitPercent}%
              </span>
            </div>
            <div dir="ltr" className="text-xl font-semibold text-slate-100 tabular-nums text-right">
              {formatRamGB(hardware.totalRamBytes)}
            </div>
            <div className="text-xs text-slate-400 tabular-nums">
              المتاح حالياً: {formatRamGB(hardware.freeRamBytes)} · الحد الأقصى للتطبيق:{' '}
              <span className="text-slate-200">{formatRamGB(allocatedRamBytes)}</span>
            </div>
            <div className="pt-2 border-t border-slate-800/70 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="ram-limit-range" className="text-slate-300">
                  نسبة استخدام الرامات
                </label>
                <span className="font-mono text-slate-200 tabular-nums">
                  {settings.ramLimitPercent}% ({formatRamGB(allocatedRamBytes)})
                </span>
              </div>
              <input
                id="ram-limit-range"
                type="range"
                min={20}
                max={95}
                step={5}
                value={settings.ramLimitPercent}
                onChange={(e) => {
                  const val = Number.parseInt(e.target.value, 10);
                  void persist({ ramLimitPercent: val });
                }}
                className="w-full accent-blue-600 cursor-pointer"
              />
            </div>
          </div>

          {/* GPU */}
          <div className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-400">
              <span className="flex items-center gap-2">
                <MonitorCog className="w-4 h-4 text-blue-400 shrink-0" />
                <span>بطاقة الرسوميات (GPU)</span>
              </span>
              <span className="font-mono text-blue-400 tabular-nums">
                {settings.useGpu ? `${settings.gpuLimitPercent}%` : 'معطل'}
              </span>
            </div>
            {hardware.gpus.length > 0 ? (
              <div className="space-y-1">
                {hardware.gpus.map((gpu, idx) => (
                  <div key={`${gpu.name}-${idx}`} className="space-y-0.5">
                    <div
                      dir="ltr"
                      className="text-sm font-semibold text-slate-100 text-right truncate"
                      title={gpu.name}
                    >
                      {gpu.name}
                    </div>
                    <div className="text-xs text-slate-400 tabular-nums">
                      ذاكرة الفيديو: {formatVram(gpu.vramMB)}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-sm text-slate-400">لم يتم رصد بطاقة رسوميات منفصلة</div>
            )}
            <div className="pt-2 border-t border-slate-800/70 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="gpu-limit-range" className="text-slate-300">
                  نسبة استخدام كرت الشاشة
                </label>
                <span className="font-mono text-slate-200 tabular-nums">
                  {settings.useGpu
                    ? maxGpuVramMB > 0
                      ? `${settings.gpuLimitPercent}% (${formatVram(Math.round((maxGpuVramMB * settings.gpuLimitPercent) / 100))})`
                      : `${settings.gpuLimitPercent}%`
                    : 'غير مفعل'}
                </span>
              </div>
              <input
                id="gpu-limit-range"
                type="range"
                min={25}
                max={100}
                step={5}
                disabled={!settings.useGpu}
                value={settings.gpuLimitPercent}
                onChange={(e) => {
                  const val = Number.parseInt(e.target.value, 10);
                  void persist({ gpuLimitPercent: val });
                }}
                className="w-full accent-blue-600 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Performance Mode & Parallelism */}
      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-6">
        <div className="flex items-center gap-2">
          <Gauge className="w-4 h-4 text-blue-400 shrink-0" />
          <h2 className="text-base font-semibold text-slate-100">وضع الأداء العام</h2>
        </div>

        {/* 3 Preset Modes */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {PERFORMANCE_MODES.map((mode) => {
            const active = settings.performanceMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => handleModeChange(mode.id)}
                className={`text-right p-4 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                  active
                    ? 'border-blue-500/60 bg-blue-600/10 text-slate-100'
                    : 'border-slate-800 bg-[#0B0F17] text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{mode.label}</span>
                  {active && <Check className="w-4 h-4 text-blue-400 shrink-0" />}
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">{mode.description}</p>
              </button>
            );
          })}
        </div>

        {/* Parallel Jobs & GPU Toggle */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-slate-800/80">
          <div className="space-y-2.5">
            <label htmlFor="parallel-jobs-select" className="block text-sm font-medium text-slate-200">
              المهام المتوازية
            </label>
            <select
              id="parallel-jobs-select"
              value={settings.parallelJobs}
              onChange={(e) => {
                const val = Number.parseInt(e.target.value, 10);
                void persist({ parallelJobs: val });
              }}
              className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500 tabular-nums"
            >
              {[1, 2, 3, 4, 6, 8].map((n) => (
                <option key={n} value={n}>
                  {n} {n === 1 ? 'مهمة واحدة' : n === 2 ? 'مهمتان' : 'مهام متزامنة'}
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-500">
              عدد العمليات التي يمكن تنفيذها في نفس الوقت
            </p>
          </div>

          <div className="space-y-2.5">
            <div className="text-sm font-medium text-slate-200">تسريع بطاقة الرسوميات (GPU)</div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.useGpu}
              onClick={() => void persist({ useGpu: !settings.useGpu })}
              className={`w-full flex items-center justify-between px-4 py-2 rounded-lg border text-sm font-medium transition-colors cursor-pointer ${
                settings.useGpu
                  ? 'border-blue-500/50 bg-blue-600/15 text-blue-300'
                  : 'border-slate-700/80 bg-[#0B0F17] text-slate-400'
              }`}
            >
              <span>{settings.useGpu ? 'مفعل' : 'معطل'}</span>
              <span
                className={`w-9 h-5 rounded-full relative transition-colors ${
                  settings.useGpu ? 'bg-blue-600' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
                    settings.useGpu ? 'left-0.5' : 'right-0.5'
                  }`}
                />
              </span>
            </button>
            <p className="text-xs text-slate-500">
              استخدام كرت الشاشة لتسريع التفريغ والترميز ضمن النسبة المحددة أعلاه
            </p>
          </div>
        </div>
      </section>

      {/* Whisper Transcription Model & Windows Startup */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-3">
          <h2 className="text-base font-semibold text-slate-100">نموذج التفريغ الصوتي (Whisper)</h2>
          {whisperModels.length > 0 ? (
            <>
              <select
                aria-label="اختيار نموذج التفريغ الصوتي"
                value={settings.selectedWhisperModel || ''}
                onChange={(e) => void persist({ selectedWhisperModel: e.target.value })}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2.5 text-sm text-slate-100 font-mono focus:outline-none focus:border-blue-500"
              >
                {whisperModels.map((model) => (
                  <option key={model.path} value={model.id}>
                    {model.displayName}
                    {recommendedModelId === model.id ? ' — الأنسب لهذا الجهاز' : ''}
                  </option>
                ))}
              </select>
              <p className="text-xs text-slate-400 leading-relaxed">
                يتم الاختيار من نماذج التفريغ المحملة فعلياً على جهازك فقط.
                {recommendedModelId && (
                  <>
                    {' '}
                    النموذج المقترح لمواصفات جهازك:{' '}
                    <span dir="ltr" className="font-mono text-slate-200">
                      {recommendedModelId}
                    </span>
                  </>
                )}
              </p>
            </>
          ) : (
            <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4 text-sm text-slate-400">
              لم يتم العثور على نماذج تفريغ (Whisper) محملة على هذا الجهاز. يمكنك تنزيل نموذج أو
              تحديد مجلد النماذج من تبويب «فحص الأدوات».
            </div>
          )}
          {ttsModelsCount > 0 && (
            <div className="text-xs text-slate-400 pt-1">
              كما تم رصد {ttsModelsCount} نموذج نطق صوتي (Kokoro TTS) في تبويب «فحص الأدوات».
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Power className="w-4 h-4 text-blue-400 shrink-0" />
            <h2 className="text-base font-semibold text-slate-100">التشغيل مع نظام Windows</h2>
          </div>

          <div className="flex items-center justify-between gap-4 pt-1">
            <div className="text-sm text-slate-300">
              تشغيل VideoStudio تلقائياً عند تسجيل الدخول إلى Windows
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.startWithWindows}
              onClick={() => void persist({ startWithWindows: !settings.startWithWindows })}
              className={`px-4 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                settings.startWithWindows
                  ? 'border-blue-500/50 bg-blue-600/15 text-blue-300'
                  : 'border-slate-700/80 bg-[#0B0F17] text-slate-400'
              }`}
            >
              {settings.startWithWindows ? 'مفعل' : 'معطل'}
            </button>
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">
            عند إغلاق النافذة يظل البرنامج نشطاً في شريط النظام (Tray) ويمكن فتحه أو
            إغلاقه نهائياً من هناك.
          </p>
        </div>
      </section>

      {/* GitHub Updates Section */}
      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-100">
              التحديثات عبر GitHub
            </h2>
            <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
              <span>الإصدار المثبت حالياً:</span>
              <span dir="ltr" className="font-mono text-slate-200">
                v{appVersion}
              </span>
              {updateCheck && !updateCheck.error && updateCheck.latestVersion && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>أحدث إصدار على GitHub:</span>
                  <span dir="ltr" className="font-mono text-slate-200">
                    v{updateCheck.latestVersion}
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={checkingUpdates || Boolean(updateDownload?.downloading)}
            onClick={() => void handleCheckUpdates()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`w-4 h-4 shrink-0 ${checkingUpdates ? 'animate-spin' : ''}`}
            />
            <span>فحص التحديثات</span>
          </button>
        </div>

        {/* Repository Input + Save Button */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
          <div className="space-y-1.5">
            <label htmlFor="github-repo-input" className="block text-xs font-medium text-slate-300">
              مستودع GitHub (بصيغة owner/repo)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="github-repo-input"
                type="text"
                dir="ltr"
                value={repoInput}
                onChange={(e) => setRepoInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleSaveRepo();
                  }
                }}
                placeholder="username/VideoStudio"
                className="flex-1 min-w-0 rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
              <button
                type="button"
                disabled={savingRepo}
                onClick={() => void handleSaveRepo()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-700/80 bg-[#0B0F17] text-slate-200 hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {repoSavedFlag ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="text-emerald-300">تم الحفظ</span>
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5 shrink-0" />
                    <span>حفظ المستودع</span>
                  </>
                )}
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            احفظ رابط المستودع أولاً ثم اضغط «فحص التحديثات» لجلب آخر إصدار (GitHub Releases) وملف
            المثبت <code dir="ltr">.exe</code> الرسمي وتنزيله مباشرة.
          </p>
        </div>

        {/* Real Check Results */}
        {updateCheck && (
          <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4 space-y-3">
            {updateCheck.error ? (
              <div className="flex items-start gap-2.5 text-xs text-amber-300">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>{updateCheck.error}</span>
              </div>
            ) : !updateCheck.hasUpdate ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm text-emerald-400 font-medium">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>أنت تستخدم أحدث إصدار متاح (v{updateCheck.currentVersion})</span>
                </div>
                {updateCheck.releaseUrl && (
                  <button
                    type="button"
                    onClick={() => void onOpenReleasePage(updateCheck.releaseUrl!)}
                    className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white cursor-pointer"
                  >
                    <span>عرض صفحة الإصدار</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-blue-300">
                      يتوفر تحديث جديد: v{updateCheck.latestVersion}
                      {updateCheck.releaseName &&
                      updateCheck.releaseName !== `v${updateCheck.latestVersion}`
                        ? ` · ${updateCheck.releaseName}`
                        : ''}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
                      {updateCheck.assetName && (
                        <span dir="ltr" className="font-mono text-slate-300">
                          {updateCheck.assetName}
                        </span>
                      )}
                      {updateCheck.assetSizeBytes && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span dir="ltr">{formatBytesMB(updateCheck.assetSizeBytes)}</span>
                        </>
                      )}
                      {updateCheck.publishedAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            {new Date(updateCheck.publishedAt).toLocaleDateString('ar-EG')}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {updateCheck.releaseUrl && (
                      <button
                        type="button"
                        onClick={() => void onOpenReleasePage(updateCheck.releaseUrl!)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs border border-slate-700/80 bg-[#111827] text-slate-200 hover:bg-slate-800 cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>التفاصيل</span>
                      </button>
                    )}

                    {updateDownload?.filePath ? (
                      <button
                        type="button"
                        onClick={() => void handleInstall()}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-500 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <ArrowDownToLine className="w-4 h-4 shrink-0" />
                        <span>تحديث وتثبيت الآن</span>
                      </button>
                    ) : updateCheck.downloadUrl && updateCheck.assetName ? (
                      <button
                        type="button"
                        disabled={Boolean(updateDownload?.downloading)}
                        onClick={() =>
                          void onDownloadUpdate(
                            updateCheck.downloadUrl!,
                            updateCheck.assetName!
                          )
                        }
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {updateDownload?.downloading ? (
                          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        ) : (
                          <ArrowDownToLine className="w-4 h-4 shrink-0" />
                        )}
                        <span>
                          {updateDownload?.downloading ? 'جاري التنزيل...' : 'تنزيل التحديث'}
                        </span>
                      </button>
                    ) : (
                      <span className="text-xs text-amber-400">
                        لا يوجد ملف مثبت (.exe) مرفق في هذا الإصدار
                      </span>
                    )}
                  </div>
                </div>

                {updateCheck.releaseNotes && (
                  <div className="rounded-lg border border-slate-800/80 bg-[#111827] p-3 text-xs text-slate-300 whitespace-pre-wrap max-h-36 overflow-y-auto">
                    {updateCheck.releaseNotes}
                  </div>
                )}

                {/* Download Progress */}
                {updateDownload?.downloading && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-xs text-slate-300 tabular-nums">
                      <span>جاري تنزيل حزمة التحديث...</span>
                      <span dir="ltr" className="font-mono">
                        {formatBytesMB(updateDownload.downloadedBytes)}
                        {updateDownload.totalBytes
                          ? ` / ${formatBytesMB(updateDownload.totalBytes)}`
                          : ''}
                        {updateDownload.percent !== null ? ` (${updateDownload.percent}%)` : ''}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-blue-500 transition-all duration-150"
                        style={{ width: `${updateDownload.percent ?? 15}%` }}
                      />
                    </div>
                  </div>
                )}

                {updateDownload?.error && (
                  <div className="text-xs text-red-300">{updateDownload.error}</div>
                )}

                {installError && <div className="text-xs text-red-300">{installError}</div>}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
