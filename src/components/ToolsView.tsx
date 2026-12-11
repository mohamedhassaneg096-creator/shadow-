import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FolderOpen,
  Loader2,
  MinusCircle,
  RefreshCw,
} from 'lucide-react';
import type {
  ScanProgressEvent,
  ToolId,
  ToolRecord,
  ToolsStoreData,
  ToolStatus,
} from '../types/electron';

interface ToolsViewProps {
  toolsData: ToolsStoreData;
  scanProgress: ScanProgressEvent;
  onRescanAll: () => Promise<void>;
  onPickManualPath: (toolId: ToolId) => Promise<void>;
  onCopyReport: () => Promise<boolean>;
}

type FilterMode = 'all' | 'working' | 'attention';

const ORDERED_IDS: ToolId[] = [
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

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) {
    return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

function StatusLabel({ status }: { status: ToolStatus }) {
  if (status === 'working') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap shrink-0">
        <CheckCircle2 className="w-4 h-4 shrink-0" />
        <span>شغالة</span>
      </span>
    );
  }
  if (status === 'broken') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 whitespace-nowrap shrink-0">
        <AlertTriangle className="w-4 h-4 shrink-0" />
        <span>موجودة ولا تعمل</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 whitespace-nowrap shrink-0">
      <MinusCircle className="w-4 h-4 shrink-0" />
      <span>ناقصة</span>
    </span>
  );
}

export function ToolsView({
  toolsData,
  scanProgress,
  onRescanAll,
  onPickManualPath,
  onCopyReport,
}: ToolsViewProps) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [pickingToolId, setPickingToolId] = useState<ToolId | null>(null);
  const [copied, setCopied] = useState(false);

  const toolsList = useMemo(
    () => ORDERED_IDS.map((id) => toolsData.tools[id]).filter(Boolean),
    [toolsData]
  );

  const counts = useMemo(() => {
    let working = 0;
    let broken = 0;
    let missing = 0;
    for (const tool of toolsList) {
      if (tool.status === 'working') working++;
      else if (tool.status === 'broken') broken++;
      else missing++;
    }
    return { working, broken, missing, total: toolsList.length };
  }, [toolsList]);

  const filteredTools = useMemo(() => {
    if (filter === 'working') {
      return toolsList.filter((t) => t.status === 'working');
    }
    if (filter === 'attention') {
      return toolsList.filter((t) => t.status !== 'working');
    }
    return toolsList;
  }, [toolsList, filter]);

  const handleCopy = async () => {
    const ok = await onCopyReport();
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    }
  };

  const handleManualPick = async (toolId: ToolId) => {
    setPickingToolId(toolId);
    try {
      await onPickManualPath(toolId);
    } finally {
      setPickingToolId(null);
    }
  };

  const progressPercent =
    scanProgress.total > 0
      ? Math.round((scanProgress.completed / scanProgress.total) * 100)
      : 0;

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-slate-100">فحص أدوات البيئة</h1>
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-400 tabular-nums">
            <span>{counts.working} شغالة</span>
            <span aria-hidden="true">·</span>
            <span>{counts.broken} موجودة ولا تعمل</span>
            <span aria-hidden="true">·</span>
            <span>{counts.missing} ناقصة</span>
            {toolsData.lastFullScanAt && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  آخر فحص شامل:{' '}
                  {new Date(toolsData.lastFullScanAt).toLocaleString('ar-EG', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium border border-slate-700/80 bg-[#111827] text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>تم نسخ التقرير</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 shrink-0" />
                <span>نسخ تقرير الفحص</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={scanProgress.inProgress}
            onClick={() => void onRescanAll()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`w-4 h-4 shrink-0 ${scanProgress.inProgress ? 'animate-spin' : ''}`}
            />
            <span>إعادة الفحص</span>
          </button>
        </div>
      </div>

      {/* Active Background Scan Progress */}
      {scanProgress.inProgress && (
        <div className="rounded-xl border border-blue-500/30 bg-blue-950/20 px-5 py-4 space-y-2.5">
          <div className="flex items-center justify-between gap-4 text-sm">
            <div className="flex items-center gap-2.5 text-slate-200">
              <Loader2 className="w-4 h-4 text-blue-400 animate-spin shrink-0" />
              <span>
                جاري الفحص في الخلفية:{' '}
                <strong className="font-semibold text-white">
                  {scanProgress.currentToolName || '...'}
                </strong>
              </span>
            </div>
            <span className="text-xs text-slate-400 tabular-nums">
              {scanProgress.completed} / {scanProgress.total} ({progressPercent}%)
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-blue-500 transition-transform duration-200 origin-right"
              style={{ width: `${Math.max(6, progressPercent)}%` }}
            />
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#111827] border border-slate-800/90">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              filter === 'all'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            الكل ({counts.total})
          </button>
          <button
            type="button"
            onClick={() => setFilter('working')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              filter === 'working'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            الشغالة ({counts.working})
          </button>
          <button
            type="button"
            onClick={() => setFilter('attention')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              filter === 'attention'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            الناقصة أو المعطلة ({counts.broken + counts.missing})
          </button>
        </div>
      </div>

      {/* Tools Table / List */}
      <div className="rounded-xl border border-slate-800/90 bg-[#111827] divide-y divide-slate-800/80 overflow-hidden">
        {filteredTools.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            لا توجد أدوات مطابقة للتصفية الحالية.
          </div>
        ) : (
          filteredTools.map((tool: ToolRecord) => {
            const isPicking = pickingToolId === tool.id;
            const isCheckingNow =
              scanProgress.inProgress && scanProgress.currentToolId === tool.id;

            return (
              <div key={tool.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-3">
                      <h2 className="text-base font-semibold text-slate-100">
                        {tool.name}
                      </h2>
                      <StatusLabel status={tool.status} />
                      {tool.status !== 'missing' && tool.version && (
                        <>
                          <span className="text-slate-600" aria-hidden="true">
                            ·
                          </span>
                          <span
                            dir="ltr"
                            className="text-xs font-mono text-slate-300 tabular-nums"
                          >
                            {tool.version}
                          </span>
                        </>
                      )}
                      {isCheckingNow && (
                        <span className="inline-flex items-center gap-1 text-xs text-blue-400">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>جاري التحقق</span>
                        </span>
                      )}
                    </div>

                    {/* For missing tools: ONLY show name and what it is for */}
                    <p className="text-sm text-slate-400">{tool.purpose}</p>
                  </div>

                  <button
                    type="button"
                    disabled={isPicking || scanProgress.inProgress}
                    onClick={() => void handleManualPick(tool.id)}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-700/80 bg-[#0B0F17] text-slate-200 hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {isPicking ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>اختيار المسار يدويا</span>
                  </button>
                </div>

                {/* Linked Path (only when found/broken, never for missing) */}
                {tool.status !== 'missing' && tool.path && (
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <span className="shrink-0 text-slate-500">المسار:</span>
                    <code
                      dir="ltr"
                      title={tool.path}
                      className="font-mono text-slate-300 truncate block max-w-full"
                    >
                      {tool.path}
                    </code>
                  </div>
                )}

                {/* Real Error for broken tools */}
                {tool.status === 'broken' && tool.error && (
                  <div className="rounded-lg border border-amber-500/25 bg-amber-950/20 px-4 py-3 text-xs text-amber-200 font-mono whitespace-pre-wrap break-words" dir="ltr">
                    {tool.error}
                  </div>
                )}

                {/* Downloaded Whisper Models List */}
                {tool.id === 'whisper_models' &&
                  tool.status === 'working' &&
                  tool.models &&
                  tool.models.length > 0 && (
                    <div className="pt-2 border-t border-slate-800/70 space-y-2">
                      <div className="text-xs font-medium text-slate-400">
                        النماذج المكتشفة على الجهاز:
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {tool.models.map((model) => (
                          <div
                            key={model.path}
                            className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800/80 text-xs"
                          >
                            <div className="min-w-0">
                              <div
                                dir="ltr"
                                className="font-mono text-slate-200 truncate text-right"
                                title={model.displayName}
                              >
                                {model.displayName}
                              </div>
                              <div className="text-slate-500 mt-0.5">
                                {model.source === 'huggingface'
                                  ? 'ذاكرة Hugging Face'
                                  : model.source === 'whisper'
                                    ? 'ذاكرة Whisper'
                                    : 'مجلد مخصص'}
                              </div>
                            </div>
                            <span
                              dir="ltr"
                              className="font-mono text-slate-300 tabular-nums shrink-0"
                            >
                              {formatBytes(model.sizeBytes)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
