import { ArrowLeft, CheckCircle2, Circle, Loader2, Sparkles, Wrench } from 'lucide-react';
import type {
  StyleTrack,
  ToolsStoreData,
  VideoProductionProject,
  VideoStageId,
} from '../types/electron';

export type PipelineNodeId = 'style' | VideoStageId;

interface PipelineNodeDef {
  id: PipelineNodeId;
  step: string;
  title: string;
  outputLabel: string;
  owner: string;
  status: 'done' | 'active' | 'ready' | 'missing' | 'manual';
  statusText: string;
  actionHint: string;
}

interface PipelineNetworkGridProps {
  isDesktop: boolean;
  track: StyleTrack;
  project: VideoProductionProject;
  toolsData?: ToolsStoreData;
  activeSubTab: 'projects' | 'style';
  autoRunningLabel?: string | null;
  onRunAutoPipeline?: () => void;
  onSelectStyle: () => void;
  onSelectStage: (stage: VideoStageId) => void;
}

export function PipelineNetworkGrid({
  isDesktop,
  track,
  project,
  toolsData,
  activeSubTab,
  autoRunningLabel,
  onRunAutoPipeline,
  onSelectStyle,
  onSelectStage,
}: PipelineNetworkGridProps) {
  const requiredTools = track.requiredTools || [];
  const missingToolsCount = requiredTools.filter((id) => {
    const rec = toolsData?.tools[id];
    if (!isDesktop || !rec?.checkedAt) return false;
    return rec.status !== 'working';
  }).length;
  const uncheckedToolsCount = requiredTools.filter((id) => {
    const rec = toolsData?.tools[id];
    return !isDesktop || !rec?.checkedAt;
  }).length;

  const styleStatus: PipelineNodeDef['status'] =
    missingToolsCount > 0 ? 'missing' : 'done';
  const styleStatusText =
    missingToolsCount > 0
      ? `ناقص ${missingToolsCount} أدوات`
      : requiredTools.length > 0 && uncheckedToolsCount === requiredTools.length
        ? 'لسه متفحصش'
        : 'جاهز ومربوط';

  const hasBrief = Boolean(project.brief.topic.trim());
  const hasScript = Boolean(project.scriptText.trim());
  const hasVoice = Boolean(project.voicePath);
  const hasWords = project.words.length > 0;
  const hasScenes = project.scenes.length > 0;
  const hasRender = Boolean(project.outputHtmlPath || project.outputMp4Path || project.lastRenderedAt);

  const nodes: PipelineNodeDef[] = [
    {
      id: 'style',
      step: '01',
      title: 'أخذ الأسلوب',
      outputLabel: `${track.style.backgrounds.length} خلفيات · ${track.style.forbidden.length} ممنوعات`,
      owner: 'ثابت بالكود',
      status: activeSubTab === 'style' ? 'active' : styleStatus,
      statusText: styleStatusText,
      actionHint: 'فتح الدليل والأدوات',
    },
    {
      id: 'brief',
      step: '02',
      title: 'الفكرة والاقتراح',
      outputLabel: 'brief.json',
      owner: 'اقتراح بالـAPI',
      status:
        activeSubTab === 'projects' && project.currentStage === 'brief'
          ? 'active'
          : hasBrief
            ? 'done'
            : 'ready',
      statusText: hasBrief
        ? project.ideaSuggestions?.length
          ? `${project.ideaSuggestions.length} أفكار · مكتمل`
          : 'مكتمل'
        : 'بانتظار الفكرة',
      actionHint: 'اقتراح أفكار ومقاس',
    },
    {
      id: 'script',
      step: '03',
      title: 'السكربت والعناوين',
      outputLabel: 'script.txt',
      owner: 'API تلقائي',
      status:
        activeSubTab === 'projects' && project.currentStage === 'script'
          ? 'active'
          : project.scriptApproved
            ? 'done'
            : hasScript
              ? 'ready'
              : 'missing',
      statusText: project.scriptApproved
        ? 'معتمد'
        : hasScript
          ? 'جاهز للاعتماد'
          : 'بانتظار التوليد',
      actionHint: 'توليد السكربت و5 عناوين',
    },
    {
      id: 'voice',
      step: '04',
      title: 'التعليق الصوتي',
      outputLabel: 'voice (WAV/MP3)',
      owner: 'خطوتك اليدوية',
      status:
        activeSubTab === 'projects' && project.currentStage === 'voice'
          ? 'active'
          : hasVoice
            ? 'done'
            : 'manual',
      statusText: hasVoice ? 'تم ربط الملف' : 'اختياري للمعاينة',
      actionHint: hasVoice ? 'تغيير ملف الصوت' : 'إرفاق أو تصدير النص',
    },
    {
      id: 'words',
      step: '05',
      title: 'توقيت الكلمات',
      outputLabel: 'words.json',
      owner: 'توقيت آلي / يدوي',
      status:
        activeSubTab === 'projects' && project.currentStage === 'words'
          ? 'active'
          : hasWords
            ? 'done'
            : hasScript
              ? 'ready'
              : 'missing',
      statusText: hasWords ? `${project.words.length} كلمة` : 'لم يُولَّد بعد',
      actionHint: 'توليد التوقيت وتعديله',
    },
    {
      id: 'plan',
      step: '06',
      title: 'خطة المشاهد',
      outputLabel: 'plan.json',
      owner: 'API تلقائي',
      status:
        activeSubTab === 'projects' && project.currentStage === 'plan'
          ? 'active'
          : project.planApproved
            ? 'done'
            : hasScenes
              ? 'ready'
              : hasScript
                ? 'ready'
                : 'missing',
      statusText: project.planApproved
        ? `${project.scenes.length} مشهد · معتمد`
        : hasScenes
          ? `${project.scenes.length} مشهد · مسودة`
          : 'بانتظار الخطة',
      actionHint: 'توزيع المشاهد والحركة',
    },
    {
      id: 'render',
      step: '07',
      title: 'إنشاء الفيديو',
      outputLabel: 'HTML · SRT · MP4',
      owner: 'محرك الكود / FFmpeg',
      status:
        activeSubTab === 'projects' && project.currentStage === 'render'
          ? 'active'
          : hasRender
            ? 'done'
            : hasScript || hasScenes
              ? 'ready'
              : 'missing',
      statusText: project.outputMp4Path
        ? 'تم تصدير MP4'
        : hasRender
          ? 'تم إنشاء المشغل'
          : hasScript || hasScenes
            ? 'جاهز للإنشاء'
            : 'ناقص السكربت',
      actionHint: 'معاينة وإنشاء الفيديو',
    },
  ];

  const getStatusClass = (status: PipelineNodeDef['status']) => {
    switch (status) {
      case 'done':
        return 'text-emerald-400';
      case 'active':
        return 'text-blue-300';
      case 'manual':
        return 'text-amber-300';
      case 'missing':
        return 'text-slate-400';
      default:
        return 'text-slate-300';
    }
  };

  const getCardClass = (status: PipelineNodeDef['status']) => {
    if (status === 'active') {
      return 'border-blue-500/80 bg-blue-600/12';
    }
    if (status === 'done') {
      return 'border-emerald-500/35 bg-[#0B0F17] hover:border-emerald-500/60';
    }
    return 'border-slate-800 bg-[#0B0F17] hover:border-slate-700';
  };

  return (
    <div className="rounded-xl border border-slate-800/90 bg-[#111827] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h3 className="text-sm font-semibold text-slate-100">
            شبكة خط الإنتاج (من الأسلوب إلى إنشاء الفيديو)
          </h3>
          <p className="text-xs text-slate-400">
            اضغط على أي عقدة للانتقال المباشر وتنفيذها · المسار بالكود فقط بدون نماذج توليد صور
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {onRunAutoPipeline && (
            <button
              type="button"
              disabled={Boolean(autoRunningLabel)}
              onClick={onRunAutoPipeline}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              {autoRunningLabel ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{autoRunningLabel || 'تشغيل تلقائي كامل بالـAPI'}</span>
            </button>
          )}
          <div className="text-xs text-slate-400 tabular-nums">
            المكتمل:{' '}
            <span className="text-slate-100 font-semibold">
              {nodes.filter((n) => n.status === 'done').length} / {nodes.length}
            </span>
          </div>
        </div>
      </div>

      {/* Responsive Network Grid with subtle directional connectors */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {nodes.map((node, idx) => {
          const isLast = idx === nodes.length - 1;
          return (
            <button
              key={node.id}
              type="button"
              onClick={() => {
                if (node.id === 'style') {
                  onSelectStyle();
                } else {
                  onSelectStage(node.id);
                }
              }}
              className={`relative rounded-lg border p-3.5 text-right transition-colors cursor-pointer flex flex-col justify-between gap-2 ${getCardClass(
                node.status
              )} ${node.id === 'render' ? 'sm:col-span-2 lg:col-span-2' : ''}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                    {node.step}.
                  </span>
                  <span className="text-xs font-semibold text-slate-100 truncate">
                    {node.title}
                  </span>
                </div>
                {node.status === 'done' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : node.id === 'style' && missingToolsCount > 0 ? (
                  <Wrench className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                ) : (
                  <Circle className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                <span className={getStatusClass(node.status)}>{node.statusText}</span>
                <span aria-hidden="true">·</span>
                <span>{node.owner}</span>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-800/80 text-[11px]">
                <span dir="ltr" className="font-mono text-slate-500 truncate">
                  {node.outputLabel}
                </span>
                {!isLast ? (
                  <span className="inline-flex items-center gap-1 text-slate-400 whitespace-nowrap shrink-0">
                    <span>{node.actionHint}</span>
                    <ArrowLeft className="w-3 h-3" />
                  </span>
                ) : (
                  <span className="text-blue-400 font-medium whitespace-nowrap shrink-0">
                    {node.actionHint}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
