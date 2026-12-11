import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDownToLine,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  FileArchive,
  FolderOpen,
  Gauge,
  GitBranch,
  HardDrive,
  History,
  KeyRound,
  Loader2,
  MonitorCog,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type {
  AppSettings,
  DeltaBackupRecord,
  DeltaCheckResult,
  DeltaDiffItem,
  DeltaDownloadProgress,
  DetectedWhisperModel,
  HardwareInfo,
  OfflineUpdateInspectResult,
  OneClickUpdateResult,
  PerformanceMode,
  StartupVersionNotice,
  UpdateCheckResult,
  UpdateDownloadProgress,
} from '../types/electron';

interface SettingsViewProps {
  isDesktop?: boolean;
  previewNotice?: string | null;
  hardware: HardwareInfo;
  settings: AppSettings;
  appVersion: string;
  models: DetectedWhisperModel[];
  recommendedModelId: string | null;
  updateCheck: UpdateCheckResult | null;
  updateDownload: UpdateDownloadProgress | null;
  deltaCheck: DeltaCheckResult | null;
  deltaDownload: DeltaDownloadProgress | null;
  deltaBackups: DeltaBackupRecord[];
  offlineInspect: OfflineUpdateInspectResult | null;
  startupNotice: StartupVersionNotice | null;
  onSaveSettings: (partial: Partial<AppSettings>) => Promise<void>;
  onSaveGithubToken: (token: string) => Promise<void>;
  onCheckUpdates: (githubRepo: string) => Promise<void>;
  onDownloadUpdate: (downloadUrl: string, assetName: string) => Promise<void>;
  onInstallUpdate: (filePath: string) => Promise<void>;
  onOpenReleasePage: (releaseUrl: string) => Promise<void>;
  onCheckDeltaUpdates: (githubRepo: string, branch: string) => Promise<void>;
  onOneClickPatchUpdate: () => Promise<OneClickUpdateResult>;
  onApplyDeltaUpdate: (
    githubRepo: string,
    branch: string,
    checkResult: DeltaCheckResult
  ) => Promise<void>;
  onRefreshBackups: () => Promise<void>;
  onRollbackToBackup: (backupId: string) => Promise<void>;
  onPickOfflineSource: (mode: 'zip' | 'folder') => Promise<void>;
  onApplyOfflineUpdate: (stagingId: string) => Promise<void>;
}

type UpdateTab = 'delta' | 'backups' | 'offline';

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

function formatBytesHuman(bytes: number): string {
  if (bytes >= 1024 ** 2) {
    return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${bytes} B`;
}

function formatVram(vramMB: number | null): string {
  if (!vramMB || vramMB <= 0) return 'غير محدد';
  if (vramMB >= 1024) {
    return `${(vramMB / 1024).toFixed(1)} GB`;
  }
  return `${vramMB} MB`;
}

function diffActionLabel(action: DeltaDiffItem['action']): { text: string; cls: string } {
  if (action === 'added') return { text: 'جديد', cls: 'text-emerald-400' };
  if (action === 'modified') return { text: 'معدّل', cls: 'text-blue-400' };
  return { text: 'محذوف', cls: 'text-amber-400' };
}

function backupSourceLabel(source: DeltaBackupRecord['source']): string {
  if (source === 'github') return 'تحديث GitHub الجزئي';
  if (source === 'zip') return 'تحديث من ملف ZIP';
  if (source === 'folder') return 'تحديث من مجلد';
  if (source === 'auto_rollback') return 'تراجع تلقائي';
  return 'تراجع يدوي';
}

export function SettingsView({
  isDesktop = true,
  previewNotice = null,
  hardware,
  settings,
  appVersion,
  models,
  recommendedModelId,
  updateCheck,
  updateDownload,
  deltaCheck,
  deltaDownload,
  deltaBackups,
  offlineInspect,
  startupNotice,
  onSaveSettings,
  onSaveGithubToken,
  onCheckUpdates,
  onDownloadUpdate,
  onInstallUpdate,
  onOpenReleasePage,
  onCheckDeltaUpdates,
  onOneClickPatchUpdate,
  onApplyDeltaUpdate,
  onRefreshBackups,
  onRollbackToBackup,
  onPickOfflineSource,
  onApplyOfflineUpdate,
}: SettingsViewProps) {
  const [savedFlag, setSavedFlag] = useState(false);
  const [updateTab, setUpdateTab] = useState<UpdateTab>('delta');
  const [repoInput, setRepoInput] = useState(
    settings.githubRepo || 'mohamedhassaneg096-creator/shadow-'
  );
  const [branchInput, setBranchInput] = useState(settings.githubBranch || 'main');
  const [showAdvancedSource, setShowAdvancedSource] = useState(false);
  const [repoSavedFlag, setRepoSavedFlag] = useState(false);
  const [savingRepo, setSavingRepo] = useState(false);

  const [showTokenBox, setShowTokenBox] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [savingToken, setSavingToken] = useState(false);
  const [tokenSavedFlag, setTokenSavedFlag] = useState(false);

  const [oneClickRunning, setOneClickRunning] = useState(false);
  const [oneClickMessage, setOneClickMessage] = useState<string | null>(null);
  const [checkingDelta, setCheckingDelta] = useState(false);
  const [applyingDelta, setApplyingDelta] = useState(false);
  const [showFilesList, setShowFilesList] = useState(false);
  const [deltaError, setDeltaError] = useState<string | null>(null);

  const [showFullInstallerBox, setShowFullInstallerBox] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);

  const [pickingOffline, setPickingOffline] = useState(false);
  const [applyingOffline, setApplyingOffline] = useState(false);
  const [offlineError, setOfflineError] = useState<string | null>(null);

  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [rollbackError, setRollbackError] = useState<string | null>(null);

  useEffect(() => {
    if (settings.githubRepo) setRepoInput(settings.githubRepo);
    if (settings.githubBranch) setBranchInput(settings.githubBranch);
  }, [settings.githubRepo, settings.githubBranch]);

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
    const cleanedRepo = repoInput.trim();
    const cleanedBranch = branchInput.trim() || 'main';
    setSavingRepo(true);
    try {
      await onSaveSettings({ githubRepo: cleanedRepo, githubBranch: cleanedBranch });
      setRepoInput(cleanedRepo);
      setBranchInput(cleanedBranch);
      setRepoSavedFlag(true);
      window.setTimeout(() => setRepoSavedFlag(false), 2200);
    } finally {
      setSavingRepo(false);
    }
  };

  const handleSaveToken = async () => {
    setSavingToken(true);
    try {
      await onSaveGithubToken(tokenInput);
      setTokenInput('');
      setTokenSavedFlag(true);
      window.setTimeout(() => setTokenSavedFlag(false), 2200);
    } finally {
      setSavingToken(false);
    }
  };

  const handleClearToken = async () => {
    setSavingToken(true);
    try {
      await onSaveGithubToken('');
      setTokenInput('');
    } finally {
      setSavingToken(false);
    }
  };

  const handleCheckDelta = async () => {
    setDeltaError(null);
    setOneClickMessage(null);
    setCheckingDelta(true);
    try {
      await onCheckDeltaUpdates(repoInput.trim(), branchInput.trim() || 'main');
    } finally {
      setCheckingDelta(false);
    }
  };

  const handleOneClickPatch = async () => {
    setDeltaError(null);
    setOneClickMessage(null);
    setOneClickRunning(true);
    try {
      const res = await onOneClickPatchUpdate();
      if (!res.ok) {
        setDeltaError(res.error || 'تعذر إتمام التحديث السلس');
      } else if (res.status === 'up_to_date') {
        setOneClickMessage('تطبيقك محدّث بالفعل لأحدث إصدار — لا توجد ملفات متغيرة للتنزيل.');
      } else if (res.status === 'applying') {
        setOneClickMessage('تم تنزيل الملفات المتغيرة والتحقق منها — جاري تطبيق التحديث وإعادة التشغيل...');
      }
    } catch (err) {
      setDeltaError(err instanceof Error ? err.message : 'تعذر بدء التحديث');
      setOneClickRunning(false);
    } finally {
      setOneClickRunning(false);
    }
  };

  const handleApplyDelta = async () => {
    if (!deltaCheck) return;
    setDeltaError(null);
    setApplyingDelta(true);
    try {
      await onApplyDeltaUpdate(repoInput.trim(), branchInput.trim() || 'main', deltaCheck);
    } catch (err) {
      setDeltaError(err instanceof Error ? err.message : 'تعذر تطبيق التحديث الجزئي');
      setApplyingDelta(false);
    }
  };

  const handlePickOffline = async (mode: 'zip' | 'folder') => {
    setOfflineError(null);
    setPickingOffline(true);
    try {
      await onPickOfflineSource(mode);
    } catch (err) {
      setOfflineError(err instanceof Error ? err.message : 'تعذر فحص مصدر التحديث');
    } finally {
      setPickingOffline(false);
    }
  };

  const handleApplyOffline = async () => {
    if (!offlineInspect?.stagingId) return;
    setOfflineError(null);
    setApplyingOffline(true);
    try {
      await onApplyOfflineUpdate(offlineInspect.stagingId);
    } catch (err) {
      setOfflineError(err instanceof Error ? err.message : 'تعذر تطبيق التحديث');
      setApplyingOffline(false);
    }
  };

  const handleRollback = async (backupId: string) => {
    setRollbackError(null);
    setRollingBackId(backupId);
    try {
      await onRollbackToBackup(backupId);
    } catch (err) {
      setRollbackError(err instanceof Error ? err.message : 'تعذر بدء التراجع للنسخة المحددة');
      setRollingBackId(null);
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

  const handleCheckFullUpdates = async () => {
    setInstallError(null);
    setCheckingUpdates(true);
    try {
      await onCheckUpdates(repoInput.trim());
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleInstallFullExe = async () => {
    if (!updateDownload?.filePath) return;
    setInstallError(null);
    try {
      await onInstallUpdate(updateDownload.filePath);
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : 'تعذر بدء التثبيت');
    }
  };

  const deltaProgressPercent =
    deltaDownload && deltaDownload.totalFiles > 0
      ? Math.round((deltaDownload.completedFiles / deltaDownload.totalFiles) * 100)
      : 0;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-slate-100">إعدادات الأداء والنظام</h1>
          <p className="text-sm text-slate-400">
            مواصفات هذا الجهاز، التحكم في نسبة استهلاك المعالج والرامات وكرت الشاشة، والتحديثات
            الجزئية وإدارة الإصدار
          </p>
        </div>

        {savedFlag && (
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
            <Check className="w-4 h-4 shrink-0" />
            <span>تم حفظ الإعدادات</span>
          </div>
        )}
      </div>

      {!isDesktop && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div>
              معاينة المتصفح — قراءة مواصفات المعالج والرامات وكرت الشاشة ونظام التحديث الجزئي من
              GitHub تعمل داخل نسخة Windows المثبتة فقط. تغييرات التفضيلات هنا تُحفظ محلياً في
              المتصفح للمعاينة.
            </div>
            {previewNotice && <div className="text-amber-300 font-medium">{previewNotice}</div>}
          </div>
        </div>
      )}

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
              {hardware.totalRamBytes > 0 ? formatRamGB(hardware.totalRamBytes) : 'غير مقروء في المتصفح'}
            </div>
            <div className="text-xs text-slate-400 tabular-nums">
              {hardware.totalRamBytes > 0 ? (
                <>
                  المتاح حالياً: {formatRamGB(hardware.freeRamBytes)} · الحد الأقصى للتطبيق:{' '}
                  <span className="text-slate-200">{formatRamGB(allocatedRamBytes)}</span>
                </>
              ) : (
                <span>تُقرأ الذاكرة الفعلية داخل نسخة Windows المثبتة</span>
              )}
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

      {/* Updates & Version Management (Delta + Backups + Offline) */}
      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-100">
              التحديثات وإدارة الإصدار
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
              <span>الإصدار المثبت حالياً:</span>
              <span dir="ltr" className="font-mono text-slate-200 font-semibold">
                v{appVersion}
              </span>
              {startupNotice?.hasNewVersion && startupNotice.remoteVersion && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-blue-400 font-medium">
                    يتوفر إصدار أحدث عند الفحص السريع: v{startupNotice.remoteVersion}
                  </span>
                </>
              )}
              {startupNotice?.commitSha && (
                <>
                  <span aria-hidden="true">·</span>
                  <span dir="ltr" className="font-mono text-slate-500">
                    {startupNotice.commitSha.slice(0, 7)}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {deltaBackups.length > 0 && (
              <button
                type="button"
                disabled={rollingBackId !== null}
                onClick={() => void handleRollback(deltaBackups[0].id)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-amber-500/40 bg-amber-950/20 text-amber-200 hover:bg-amber-950/40 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>التراجع للإصدار السابق</span>
              </button>
            )}

            <button
              type="button"
              disabled={checkingDelta || applyingDelta || oneClickRunning || Boolean(deltaDownload?.active)}
              onClick={() => void handleCheckDelta()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-700/80 bg-[#0B0F17] text-slate-200 hover:bg-slate-800 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${checkingDelta ? 'animate-spin' : ''}`} />
              <span>فحص التفاصيل</span>
            </button>

            <button
              type="button"
              disabled={checkingDelta || applyingDelta || oneClickRunning || Boolean(deltaDownload?.active)}
              onClick={() => void handleOneClickPatch()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
            >
              {oneClickRunning || deltaDownload?.active ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <ArrowDownToLine className="w-4 h-4 shrink-0" />
              )}
              <span>تحديث بضغطة واحدة</span>
            </button>
          </div>
        </div>

        {/* Auto-rollback startup banner if triggered */}
        {startupNotice?.autoRolledBackMessage && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-950/25 p-3.5 flex items-start gap-2.5 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>{startupNotice.autoRolledBackMessage}</span>
          </div>
        )}

        {/* Built-in Zero-Config PUBG-Style Patch Promise */}
        <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4 flex items-start gap-3 text-xs text-slate-300 leading-relaxed">
          <ShieldAlert className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div>
              <strong className="text-slate-100">تحديث سلس تلقائي بدون أي إعدادات:</strong> مصدر
              التحديث مضبوط ومربوط مسبقاً داخل البرنامج. عند الضغط على «تحديث بضغطة واحدة»، يفحص
              التطبيق التغييرات وينزّل <strong>الملفات الجديدة أو المعدّلة فقط</strong> مثل حزم
              الألعاب، ثم يعيد التشغيل بسلاسة.
            </div>
            <div className="text-slate-400">
              محمي بالكامل ولا يُمس أبداً: الأدوات المربوطة ومساراتها · نماذج Whisper و Kokoro ·
              مفاتيح العقول · الإعدادات · المشاريع والأسلوب.
            </div>
          </div>
        </div>

        {oneClickMessage && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 px-4 py-3 text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{oneClickMessage}</span>
          </div>
        )}

        {/* Live Download Progress (visible immediately during one-click update) */}
        {deltaDownload?.active && (
          <div className="rounded-lg border border-emerald-500/30 bg-[#0B0F17] p-4 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-200 tabular-nums">
              <span>
                {deltaDownload.phase === 'verifying'
                  ? 'جاري التحقق من سلامة الملفات وتطبيق الحزمة...'
                  : `جاري تنزيل الملف المحدّث: ${deltaDownload.currentFile || ''}`}
              </span>
              <span dir="ltr" className="font-mono text-emerald-300">
                {deltaDownload.completedFiles} / {deltaDownload.totalFiles} ({deltaProgressPercent}%)
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all duration-150"
                style={{ width: `${Math.max(8, deltaProgressPercent)}%` }}
              />
            </div>
          </div>
        )}

        {deltaError && !deltaCheck?.hasChanges && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs text-amber-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>{deltaError}</span>
          </div>
        )}

        {/* Update Management Sub-Tabs */}
        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#0B0F17] border border-slate-800/90">
          <button
            type="button"
            onClick={() => setUpdateTab('delta')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              updateTab === 'delta'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            التحديث السلس ({deltaCheck?.hasChanges ? `${deltaCheck.items.length} تغييرات` : 'جاهز'})
          </button>
          <button
            type="button"
            onClick={() => {
              setUpdateTab('backups');
              void onRefreshBackups();
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              updateTab === 'backups'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            النسخ الاحتياطية والتراجع ({deltaBackups.length}/5)
          </button>
          <button
            type="button"
            onClick={() => setUpdateTab('offline')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              updateTab === 'offline'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            تحديث من ملف (Zip / مجلد)
          </button>
        </div>

        {/* TAB 1: Smooth Delta Updates (Zero-Config + Optional Advanced Source) */}
        {updateTab === 'delta' && (
          <div className="space-y-4">
            {/* Optional Collapsible Advanced Source Settings (Hidden by Default) */}
            <div className="rounded-lg border border-slate-800/80 bg-[#0B0F17] px-4 py-3 space-y-3">
              <button
                type="button"
                onClick={() => setShowAdvancedSource((v) => !v)}
                className="w-full flex items-center justify-between gap-2 text-xs font-medium text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                <span>إعدادات مصدر التحديث المتقدمة (اختياري — المصدر الرسمي مربوط تلقائياً)</span>
                {showAdvancedSource ? (
                  <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                )}
              </button>

              {showAdvancedSource && (
                <div className="space-y-4 pt-2 border-t border-slate-800/80">
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                    <div className="md:col-span-6 space-y-1.5">
                      <label htmlFor="github-repo-input" className="block text-xs font-medium text-slate-300">
                        مستودع التحديث (owner/repo)
                      </label>
                      <input
                        id="github-repo-input"
                        type="text"
                        dir="ltr"
                        value={repoInput}
                        onChange={(e) => setRepoInput(e.target.value)}
                        placeholder="mohamedhassaneg096-creator/shadow-"
                        className="w-full rounded-lg border border-slate-700/80 bg-[#111827] px-3 py-2 text-sm font-mono text-slate-100 focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div className="md:col-span-3 space-y-1.5">
                      <label htmlFor="github-branch-input" className="block text-xs font-medium text-slate-300">
                        الفرع (Branch)
                      </label>
                      <div className="relative">
                        <GitBranch className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                        <input
                          id="github-branch-input"
                          type="text"
                          dir="ltr"
                          value={branchInput}
                          onChange={(e) => setBranchInput(e.target.value)}
                          placeholder="main"
                          className="w-full rounded-lg border border-slate-700/80 bg-[#111827] pl-8 pr-3 py-2 text-sm font-mono text-slate-100 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>

                    <div className="md:col-span-3">
                      <button
                        type="button"
                        disabled={savingRepo}
                        onClick={() => void handleSaveRepo()}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-700/80 bg-[#111827] text-slate-200 hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {repoSavedFlag ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <span className="text-emerald-300">تم الحفظ</span>
                          </>
                        ) : (
                          <>
                            <Save className="w-3.5 h-3.5 shrink-0" />
                            <span>حفظ المصدر</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Optional GitHub Token Toggle */}
                  <div className="rounded-lg border border-slate-800/80 bg-[#111827] px-4 py-3 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setShowTokenBox((v) => !v)}
                        className="inline-flex items-center gap-2 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                        <span>رمز GitHub الاختياري (للمستودعات الخاصة فقط)</span>
                        {settings.hasGithubToken && (
                          <span dir="ltr" className="font-mono text-emerald-400">
                            ({settings.maskedGithubToken})
                          </span>
                        )}
                        {showTokenBox ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {tokenSavedFlag && (
                        <span className="text-xs text-emerald-400 inline-flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" />
                          <span>تم حفظ الرمز مشفراً</span>
                        </span>
                      )}
                    </div>

                    {showTokenBox && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="password"
                          dir="ltr"
                          value={tokenInput}
                          onChange={(e) => setTokenInput(e.target.value)}
                          placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                          className="flex-1 min-w-[220px] rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
                        />
                        <button
                          type="button"
                          disabled={savingToken || !tokenInput.trim()}
                          onClick={() => void handleSaveToken()}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          حفظ الرمز مشفراً
                        </button>
                        {settings.hasGithubToken && (
                          <button
                            type="button"
                            disabled={savingToken}
                            onClick={() => void handleClearToken()}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium border border-red-500/40 text-red-300 hover:bg-red-950/30 cursor-pointer whitespace-nowrap"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>مسح</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Delta Check Result */}
            {deltaCheck && (
              <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4 space-y-3">
                {deltaCheck.error ? (
                  <div className="flex items-start gap-2.5 text-xs text-amber-300">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span>{deltaCheck.error}</span>
                  </div>
                ) : !deltaCheck.hasChanges ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-emerald-400 font-medium">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>
                        جميع ملفات الكود المدارة متطابقة تماماً مع آخر commit على الفرع{' '}
                        <code dir="ltr">{deltaCheck.branch}</code>
                        {deltaCheck.commitSha ? ` (${deltaCheck.commitSha.slice(0, 7)})` : ''}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-blue-300">
                          تتوفر تغييرات جاهزة للتحديث الجزئي
                          {deltaCheck.remoteVersion ? ` (v${deltaCheck.remoteVersion})` : ''}
                          {deltaCheck.commitSha ? ` · ${deltaCheck.commitSha.slice(0, 7)}` : ''}
                        </div>
                        <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-400 tabular-nums">
                          <span className="text-blue-300">{deltaCheck.modifiedCount} معدّل</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-300">{deltaCheck.addedCount} جديد</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-300">{deltaCheck.removedCount} محذوف</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            حجم التنزيل:{' '}
                            <strong dir="ltr" className="text-slate-200 font-mono">
                              {formatBytesHuman(deltaCheck.estimatedDownloadBytes)}
                            </strong>{' '}
                            بدلاً من <span dir="ltr">134 MB</span>
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setShowFilesList((v) => !v)}
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs border border-slate-700/80 bg-[#111827] text-slate-300 hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                        >
                          <span>عرض الملفات ({deltaCheck.items.length})</span>
                          {showFilesList ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={applyingDelta || Boolean(deltaDownload?.active)}
                          onClick={() => void handleApplyDelta()}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          {applyingDelta || deltaDownload?.active ? (
                            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                          ) : (
                            <ArrowDownToLine className="w-4 h-4 shrink-0" />
                          )}
                          <span>تنزيل وتطبيق التحديث وإعادة التشغيل</span>
                        </button>
                      </div>
                    </div>

                    {/* Full-Installer Warning if Electron/Dependencies/Native Changed */}
                    {deltaCheck.requiresFullInstaller && (
                      <div className="rounded-lg border border-amber-500/40 bg-amber-950/25 p-3 space-y-1.5 text-xs text-amber-200">
                        <div className="font-semibold flex items-center gap-1.5 text-amber-300">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          <span>تنبيه: يتطلب هذا التحديث مراجعة أو تحميل المثبت الكامل (.exe)</span>
                        </div>
                        <ul className="list-disc list-inside space-y-0.5 text-amber-200/90">
                          {deltaCheck.fullInstallerReasons.map((reason, idx) => (
                            <li key={idx}>{reason}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Expandable File Diff List */}
                    {showFilesList && (
                      <div className="rounded-lg border border-slate-800 bg-[#111827] max-h-52 overflow-y-auto divide-y divide-slate-800/70">
                        {deltaCheck.items.map((item) => {
                          const badge = diffActionLabel(item.action);
                          return (
                            <div
                              key={item.path}
                              className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                            >
                              <code dir="ltr" className="font-mono text-slate-200 truncate">
                                {item.path}
                              </code>
                              <div className="flex items-center gap-3 shrink-0 tabular-nums">
                                <span dir="ltr" className="font-mono text-slate-500">
                                  {formatBytesHuman(item.sizeBytes)}
                                </span>
                                <span className={`font-medium ${badge.cls}`}>{badge.text}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Live Staging Download Progress */}
                    {deltaDownload?.active && (
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center justify-between text-xs text-slate-300 tabular-nums">
                          <span>
                            {deltaDownload.phase === 'verifying'
                              ? 'جاري التحقق من بصمة SHA-1 لجميع الملفات...'
                              : `جاري التنزيل في مجلد التجهيز: ${deltaDownload.currentFile || ''}`}
                          </span>
                          <span dir="ltr" className="font-mono">
                            {deltaDownload.completedFiles} / {deltaDownload.totalFiles} (
                            {deltaProgressPercent}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-emerald-500 transition-all duration-150"
                            style={{ width: `${Math.max(8, deltaProgressPercent)}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {(deltaDownload?.error || deltaError) && (
                      <div className="text-xs text-red-300">
                        {deltaDownload?.error || deltaError}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Collapsible Full .exe Release Installer (For Major Electron / Native Upgrades) */}
            <div className="border-t border-slate-800/80 pt-3">
              <button
                type="button"
                onClick={() => setShowFullInstallerBox((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                {showFullInstallerBox ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
                <span>خيار بديل: تحميل المثبت الكامل (.exe) من GitHub Releases</span>
              </button>

              {showFullInstallerBox && (
                <div className="mt-3 rounded-lg border border-slate-800 bg-[#0B0F17] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs text-slate-400">
                      استخدم المثبت الكامل فقط عند ترقية نسخة Electron أو إضافة حزم أصلية جديدة في{' '}
                      <code dir="ltr">node_modules</code>.
                    </p>
                    <button
                      type="button"
                      disabled={checkingUpdates || Boolean(updateDownload?.downloading)}
                      onClick={() => void handleCheckFullUpdates()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-700 bg-[#111827] text-slate-200 hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${checkingUpdates ? 'animate-spin' : ''}`}
                      />
                      <span>فحص إصدارات Releases</span>
                    </button>
                  </div>

                  {updateCheck && (
                    <div className="text-xs space-y-2 pt-2 border-t border-slate-800/80">
                      {updateCheck.error ? (
                        <div className="text-amber-300">{updateCheck.error}</div>
                      ) : !updateCheck.hasUpdate ? (
                        <div className="text-emerald-400">
                          أنت تستخدم أحدث إصدار منشور في Releases (v{updateCheck.currentVersion})
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <span className="text-blue-300 font-medium">
                            يتوفر مثبت كامل v{updateCheck.latestVersion}
                            {updateCheck.assetSizeBytes
                              ? ` (${formatBytesHuman(updateCheck.assetSizeBytes)})`
                              : ''}
                          </span>
                          <div className="flex items-center gap-2">
                            {updateCheck.releaseUrl && (
                              <button
                                type="button"
                                onClick={() => void onOpenReleasePage(updateCheck.releaseUrl!)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:text-white cursor-pointer"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>الصفحة</span>
                              </button>
                            )}
                            {updateDownload?.filePath ? (
                              <button
                                type="button"
                                onClick={() => void handleInstallFullExe()}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 cursor-pointer"
                              >
                                تشغيل المثبت الآن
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
                                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-500 cursor-pointer"
                              >
                                {updateDownload?.downloading
                                  ? `جاري التنزيل (${updateDownload.percent ?? 0}%)...`
                                  : 'تنزيل المثبت الكامل'}
                              </button>
                            ) : null}
                          </div>
                        </div>
                      )}
                      {installError && <div className="text-red-300">{installError}</div>}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: Incremental Backups & Manual Rollback */}
        {updateTab === 'backups' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>
                يتم حفظ نسخة احتياطية للملفات المتغيرة فقط قبل كل تحديث (الحد الأقصى 5 نسخ
                تلقائياً).
              </span>
              <button
                type="button"
                onClick={() => void onRefreshBackups()}
                className="inline-flex items-center gap-1 text-slate-300 hover:text-white cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>تحديث القائمة</span>
              </button>
            </div>

            {rollbackError && (
              <div className="rounded-lg border border-red-500/30 bg-red-950/20 p-3 text-xs text-red-200">
                {rollbackError}
              </div>
            )}

            {deltaBackups.length === 0 ? (
              <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-6 text-center text-xs text-slate-400 space-y-2">
                <Archive className="w-5 h-5 text-slate-500 mx-auto" />
                <div>لا توجد نسخ احتياطية محفوظة بعد. ستظهر هنا تلقائياً عند إجراء أول تحديث.</div>
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-[#0B0F17] overflow-hidden">
                {deltaBackups.map((bak) => (
                  <div
                    key={bak.id}
                    className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 font-medium text-slate-200">
                        <History className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                        <span dir="ltr" className="font-mono">
                          v{bak.fromVersion} ← v{bak.toVersion}
                        </span>
                        <span className="text-slate-500">·</span>
                        <span className="text-slate-400">{backupSourceLabel(bak.source)}</span>
                        {bak.commitSha && (
                          <>
                            <span className="text-slate-500">·</span>
                            <span dir="ltr" className="font-mono text-slate-500">
                              {bak.commitSha.slice(0, 7)}
                            </span>
                          </>
                        )}
                      </div>
                      <div className="text-slate-400 tabular-nums">
                        {new Date(bak.createdAt).toLocaleString('ar-EG', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })}{' '}
                        · {bak.modifiedCount} معدّل · {bak.addedCount} مضاف · {bak.removedCount}{' '}
                        محذوف · الحجم: <span dir="ltr">{formatBytesHuman(bak.sizeBytes)}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={rollingBackId !== null}
                      onClick={() => void handleRollback(bak.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-amber-500/40 bg-amber-950/20 text-amber-200 hover:bg-amber-950/40 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      {rollingBackId === bak.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>التراجع لهذه النسخة</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: Offline Zip or Folder Update */}
        {updateTab === 'offline' && (
          <div className="space-y-4">
            <p className="text-xs text-slate-400 leading-relaxed">
              حدّث ملفات الكود أوفلاين من ملف <code dir="ltr">.zip</code> (مثل أرشيف المستودع من
              GitHub) أو من مجلد كود محلي مع حساب بصمة SHA-1، تجاهل{' '}
              <code dir="ltr">node_modules/.git/dist</code>، وأخذ نسخة احتياطية قبل التطبيق.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={pickingOffline || applyingOffline}
                onClick={() => void handlePickOffline('zip')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium border border-slate-700/80 bg-[#0B0F17] text-slate-200 hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <FileArchive className="w-4 h-4 text-blue-400 shrink-0" />
                <span>اختيار ملف تحديث (ZIP)</span>
              </button>

              <button
                type="button"
                disabled={pickingOffline || applyingOffline}
                onClick={() => void handlePickOffline('folder')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium border border-slate-700/80 bg-[#0B0F17] text-slate-200 hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <FolderOpen className="w-4 h-4 text-blue-400 shrink-0" />
                <span>اختيار مجلد تحديث</span>
              </button>
            </div>

            {offlineInspect && (
              <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4 space-y-3">
                {offlineInspect.error ? (
                  <div className="text-xs text-amber-300 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{offlineInspect.error}</span>
                  </div>
                ) : offlineInspect.items.length === 0 ? (
                  <div className="text-xs text-emerald-400 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>الملفات في المصدر المختار مطابقة تماماً للإصدار المثبت حالياً.</span>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-1 text-xs">
                        <div className="text-slate-200 font-semibold">
                          جاهز للتطبيق من{' '}
                          {offlineInspect.sourceType === 'zip' ? 'ملف ZIP' : 'مجلد'}
                          {offlineInspect.incomingVersion
                            ? ` (v${offlineInspect.incomingVersion})`
                            : ''}
                        </div>
                        <div className="text-slate-400 tabular-nums">
                          {offlineInspect.modifiedCount} معدّل · {offlineInspect.addedCount} جديد ·{' '}
                          {offlineInspect.removedCount} محذوف
                        </div>
                      </div>

                      {offlineInspect.stagingId && (
                        <button
                          type="button"
                          disabled={applyingOffline}
                          onClick={() => void handleApplyOffline()}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                        >
                          {applyingOffline ? (
                            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                          ) : (
                            <ArrowDownToLine className="w-4 h-4 shrink-0" />
                          )}
                          <span>تطبيق التحديث وإعادة التشغيل</span>
                        </button>
                      )}
                    </div>

                    {offlineInspect.requiresFullInstaller && (
                      <div className="rounded-lg border border-amber-500/40 bg-amber-950/25 p-3 text-xs text-amber-200 space-y-1">
                        <div className="font-semibold text-amber-300">
                          تنبيه: تغييرات في package.json تتطلب مراجعة الاعتماديات أو المثبت الكامل
                        </div>
                        <ul className="list-disc list-inside space-y-0.5">
                          {offlineInspect.fullInstallerReasons.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
                {offlineError && <div className="text-xs text-red-300">{offlineError}</div>}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
