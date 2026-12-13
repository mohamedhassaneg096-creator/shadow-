import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FileAudio,
  FileText,
  Film,
  FolderOpen,
  Layers,
  Loader2,
  Palette,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { analyzeSkillFileContent } from '../../electron/skillImporter';
import type {
  BrainsSnapshot,
  ReferenceStyleSpec,
  SkillAnalysisReport,
  StudioStoreSnapshot,
  StyleTrack,
  ToolsStoreData,
  VideoProductionProject,
  VideoStageId,
} from '../types/electron';

interface StudioViewProps {
  isDesktop: boolean;
  studio: StudioStoreSnapshot;
  brains: BrainsSnapshot;
  toolsData?: ToolsStoreData;
  onSelectTrack: (trackId: string) => Promise<void>;
  onSelectProject: (projectId: string | null) => Promise<void>;
  onSaveTrack: (track: {
    id?: string;
    name: string;
    description: string;
    sourceType?: StyleTrack['sourceType'];
    requiredTools?: StyleTrack['requiredTools'];
    codeOnlyNoImageGen?: boolean;
    style: ReferenceStyleSpec;
  }) => Promise<void>;
  onDeleteTrack: (trackId: string) => Promise<void>;
  onCopyStylePrompt: (trackId: string) => Promise<boolean>;
  onAnalyzeReferenceVideo: (trackName?: string) => Promise<{
    canceled?: boolean;
    ok: boolean;
    error?: string;
  }>;
  onCreateProject: (input: {
    trackId: string;
    title: string;
    topic: string;
    durationSec?: number;
    aspectRatio?: '16:9' | '9:16';
  }) => Promise<void>;
  onUpdateProject: (projectId: string, patch: Partial<VideoProductionProject>) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onPickVoiceFile: (projectId: string) => Promise<void>;
  onExportScriptText: (projectId: string) => Promise<{ ok: boolean; filePath?: string }>;
  onGenerateStageWithBrain: (
    projectId: string,
    stage: 'script' | 'plan'
  ) => Promise<{ ok: boolean; error?: string }>;
}

const STAGE_LABELS: Array<{ id: VideoStageId; label: string; fileName: string }> = [
  { id: 'brief', label: '1. الفكرة والمقاسات', fileName: 'brief.json' },
  { id: 'script', label: '2. السكربت والعناوين', fileName: 'script.txt' },
  { id: 'voice', label: '3. التعليق الصوتي', fileName: 'voice' },
  { id: 'words', label: '4. الكلمات والتوقيت', fileName: 'words.json' },
  { id: 'plan', label: '5. خطة المشاهد', fileName: 'plan.json' },
];

export function StudioView({
  isDesktop,
  studio,
  brains,
  toolsData,
  onSelectTrack,
  onSelectProject,
  onSaveTrack,
  onDeleteTrack,
  onCopyStylePrompt,
  onAnalyzeReferenceVideo,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  onPickVoiceFile,
  onExportScriptText,
  onGenerateStageWithBrain,
}: StudioViewProps) {
  const activeTrack =
    studio.tracks.find((t) => t.id === studio.activeTrackId) || studio.tracks[0];
  const trackProjects = studio.projects.filter((p) => p.trackId === activeTrack?.id);
  const activeProject =
    trackProjects.find((p) => p.id === studio.activeProjectId) || trackProjects[0] || null;

  const [subTab, setSubTab] = useState<'projects' | 'style'>('projects');
  const [analyzingVideo, setAnalyzingVideo] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedHex, setCopiedHex] = useState<string | null>(null);

  // New Video Project modal/form state
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjTitle, setNewProjTitle] = useState('');
  const [newProjTopic, setNewProjTopic] = useState('');
  const [newProjDuration, setNewProjDuration] = useState(30);
  const [newProjRatio, setNewProjRatio] = useState<'16:9' | '9:16'>(
    activeTrack?.style.videoSpecs.aspectRatio || '16:9'
  );

  // Editable Style draft
  const [trackDraft, setTrackDraft] = useState<StyleTrack | null>(activeTrack || null);
  const [savingTrack, setSavingTrack] = useState(false);
  const [trackSavedNotice, setTrackSavedNotice] = useState(false);

  // Project stage helpers
  const [generatingStage, setGeneratingStage] = useState<'script' | 'plan' | null>(null);
  const [stageError, setStageError] = useState<string | null>(null);
  const [exportedVoicePath, setExportedVoicePath] = useState<string | null>(null);

  // Skill / Reference file importer
  const skillInputRef = useRef<HTMLInputElement | null>(null);
  const [skillReport, setSkillReport] = useState<SkillAnalysisReport | null>(null);

  useEffect(() => {
    setTrackDraft(activeTrack ? JSON.parse(JSON.stringify(activeTrack)) : null);
    if (activeTrack) {
      setNewProjRatio(activeTrack.style.videoSpecs.aspectRatio);
    }
  }, [activeTrack]);

  if (!activeTrack) {
    return null;
  }

  const handleAnalyzeClick = async () => {
    setAnalyzeError(null);
    setAnalyzingVideo(true);
    try {
      const res = await onAnalyzeReferenceVideo();
      if (!res.canceled && !res.ok && res.error) {
        setAnalyzeError(res.error);
      } else if (!res.canceled && res.ok) {
        setSubTab('style');
      }
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : 'تعذر تحليل الفيديو المرجعي');
    } finally {
      setAnalyzingVideo(false);
    }
  };

  const handleCopyPrompt = async () => {
    const ok = await onCopyStylePrompt(activeTrack.id);
    if (ok) {
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 2000);
    }
  };

  const handleCopyHex = (hex: string) => {
    void navigator.clipboard?.writeText(hex);
    setCopiedHex(hex);
    window.setTimeout(() => setCopiedHex(null), 1500);
  };

  const handleCreateNewEmptyTrack = async () => {
    const base = JSON.parse(JSON.stringify(activeTrack.style)) as ReferenceStyleSpec;
    await onSaveTrack({
      name: `مسار أسلوب ${studio.tracks.length + 1}`,
      description: 'مسار إنتاج جديد مخصص — عدّل الدليل أو حلّل فيديو مرجعياً.',
      sourceType: 'manual',
      style: base,
    });
    setSubTab('style');
  };

  const handleSaveTrackEdits = async () => {
    if (!trackDraft) return;
    setSavingTrack(true);
    try {
      await onSaveTrack({
        id: trackDraft.id,
        name: trackDraft.name,
        description: trackDraft.description,
        sourceType: trackDraft.sourceType,
        style: trackDraft.style,
      });
      setTrackSavedNotice(true);
      window.setTimeout(() => setTrackSavedNotice(false), 2000);
    } finally {
      setSavingTrack(false);
    }
  };

  const handleCreateProjectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjTitle.trim() && !newProjTopic.trim()) return;
    await onCreateProject({
      trackId: activeTrack.id,
      title: newProjTitle.trim() || newProjTopic.trim().slice(0, 40),
      topic: newProjTopic.trim(),
      durationSec: newProjDuration,
      aspectRatio: newProjRatio,
    });
    setNewProjTitle('');
    setNewProjTopic('');
    setNewProjectOpen(false);
    setSubTab('projects');
  };

  const handleRunBrainStage = async (projectId: string, stage: 'script' | 'plan') => {
    setStageError(null);
    setGeneratingStage(stage);
    try {
      const res = await onGenerateStageWithBrain(projectId, stage);
      if (!res.ok && res.error) {
        setStageError(res.error);
      }
    } finally {
      setGeneratingStage(null);
    }
  };

  const plannerConfigured = Boolean(brains.roles.planner);
  const draftStyle = trackDraft?.style || activeTrack.style;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-slate-100">إنتاج الفيديوهات</h1>
          <p className="text-sm text-slate-400">
            مسارات أسلوب مرجعية متكاملة — كل مسار يعمل كمشروع أم ينتج بداخله فيديوهات مطابقة تماماً
            لنفس الهوية والخلفيات والحركة
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={skillInputRef}
            type="file"
            accept=".md,.txt,.json,.yaml,.yml"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const reader = new FileReader();
              reader.onload = () => {
                const content = typeof reader.result === 'string' ? reader.result : '';
                const report = analyzeSkillFileContent(file.name, content, activeTrack.style);
                setSkillReport(report);
              };
              reader.readAsText(file, 'utf-8');
              e.target.value = '';
            }}
          />

          <button
            type="button"
            onClick={() => skillInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30 transition-colors cursor-pointer whitespace-nowrap"
          >
            <FileText className="w-4 h-4 shrink-0" />
            <span>استيراد ملف مهارة / مرجع</span>
          </button>

          <button
            type="button"
            disabled={analyzingVideo}
            onClick={() => void handleAnalyzeClick()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
          >
            {analyzingVideo ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <Upload className="w-4 h-4 shrink-0" />
            )}
            <span>تحليل فيديو مرجعي</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCreateNewEmptyTrack()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-700/80 bg-[#111827] text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>مسار أسلوب جديد</span>
          </button>
        </div>
      </div>

      {!isDesktop && (
        <div className="rounded-lg border border-blue-500/30 bg-blue-950/20 px-4 py-3 text-xs text-blue-200 leading-relaxed">
          معاينة تفاعلية للاستوديو في المتصفح: يمكنك استعراض وتعديل «أسلوب 1» وإنشاء خطط
          الفيديوهات محلياً، بينما يعمل تحليل الفيديو بـ FFmpeg وربط العقول وملفات المشروع داخل
          نسخة VideoStudio المثبتة على Windows.
        </div>
      )}

      {analyzeError && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-950/25 px-4 py-3 text-xs text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
          <span>{analyzeError}</span>
        </div>
      )}

      {skillReport && (
        <section className="rounded-xl border border-emerald-500/40 bg-[#111827] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/80 pb-3">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-100">
                تحليل ملف المهارة: {skillReport.skillName}
              </h2>
              <p className="text-xs text-slate-400">
                الملف: <code dir="ltr">{skillReport.fileName}</code> — يُستخرج الأسلوب القابل للتنفيذ
                بالكود فقط بدون نموذج توليد صور.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSkillReport(null)}
              className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              إغلاق
            </button>
          </div>

          {skillReport.requiresImageGenModel && (
            <div className="rounded-lg border border-amber-500/35 bg-amber-950/25 px-4 py-3 text-xs text-amber-200 space-y-1">
              <div className="font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>تم استبعاد أجزاء توليد الصور تلقائياً</span>
              </div>
              {skillReport.imageGenWarnings.map((w, i) => (
                <div key={i} className="text-amber-300">
                  • {w}
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4 space-y-2">
              <div className="font-semibold text-slate-200">الأدوات المطلوبة لتشغيل الأسلوب</div>
              <div className="space-y-1.5">
                {skillReport.requiredTools.map((toolId) => {
                  const rec = toolsData?.tools[toolId];
                  const isWorking = isDesktop && rec?.checkedAt && rec.status === 'working';
                  const statusLabel = !isDesktop || !rec?.checkedAt
                    ? 'لسه متفحصش'
                    : isWorking
                      ? 'شغالة'
                      : rec.status === 'broken'
                        ? 'موجودة ولا تعمل'
                        : 'ناقصة';
                  return (
                    <div key={toolId} className="flex items-center justify-between gap-2">
                      <span className="text-slate-200">{rec?.name || toolId}</span>
                      <span
                        className={
                          isWorking
                            ? 'text-emerald-400 font-medium'
                            : statusLabel === 'ناقصة' || statusLabel === 'موجودة ولا تعمل'
                              ? 'text-amber-400 font-medium'
                              : 'text-slate-400'
                        }
                      >
                        {statusLabel}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4 space-y-2">
              <div className="font-semibold text-slate-200">
                القواعد والممنوعات المستخرجة ({skillReport.extractedForbidden.length})
              </div>
              <ul className="space-y-1 text-slate-300 list-disc list-inside max-h-36 overflow-y-auto">
                {skillReport.suggestedTrack.style.forbidden.slice(0, 6).map((rule, idx) => (
                  <li key={idx}>{rule}</li>
                ))}
              </ul>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-800/80">
            <button
              type="button"
              onClick={async () => {
                await onSaveTrack({
                  name: skillReport.suggestedTrack.name,
                  description: skillReport.suggestedTrack.description,
                  sourceType: 'manual',
                  requiredTools: skillReport.requiredTools,
                  codeOnlyNoImageGen: true,
                  style: skillReport.suggestedTrack.style,
                });
                setSkillReport(null);
                setSubTab('projects');
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة الأسلوب وفتح المشاريع</span>
            </button>
          </div>
        </section>
      )}

      {/* Parent Layer: Style Tracks Strip */}
      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-blue-400 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-100">
              مسارات الأسلوب المرجعي ({studio.tracks.length})
            </h2>
          </div>

          <span className="text-xs text-slate-400 tabular-nums">
            مجلد الاستوديو:{' '}
            <code dir="ltr" className="font-mono text-slate-300">
              {studio.studioFolderPath}
            </code>
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {studio.tracks.map((track) => {
            const isSelected = track.id === activeTrack.id;
            const countInTrack = studio.projects.filter((p) => p.trackId === track.id).length;
            return (
              <div
                key={track.id}
                onClick={() => {
                  setSubTab('projects');
                  void onSelectTrack(track.id);
                }}
                className={`rounded-lg border p-4 cursor-pointer transition-colors space-y-2 ${
                  isSelected
                    ? 'border-blue-500/70 bg-blue-600/10'
                    : 'border-slate-800 bg-[#0B0F17] hover:border-slate-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-100 leading-snug">
                    {track.name}
                  </h3>
                  {studio.tracks.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void onDeleteTrack(track.id);
                      }}
                      className="p-1 text-slate-500 hover:text-red-400 cursor-pointer shrink-0"
                      title="حذف المسار"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <p className="text-xs text-slate-400 line-clamp-2">{track.description}</p>

                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 pt-1 tabular-nums">
                  <span dir="ltr" className="font-mono text-slate-300">
                    {track.style.videoSpecs.aspectRatio}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span dir="ltr" className="font-mono">
                    {track.style.videoSpecs.resolution}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{countInTrack} فيديوهات</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Active Track Toolbar + Sub-Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-slate-800/80">
          <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setSubTab('projects')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                subTab === 'projects'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:text-slate-100'
              }`}
            >
              خط إنتاج ومشاريع ({trackProjects.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('style')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                subTab === 'style'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:text-slate-100'
              }`}
            >
              دليل الأسلوب المرجعي (الأقسام 0–9)
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyPrompt()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border border-slate-700/80 bg-[#0B0F17] text-slate-200 hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              {copiedPrompt ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>تم نسخ مرجع الأسلوب</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>نسخ البرومبت المرجعي للعقل / الوكيل</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('projects');
                setNewProjectOpen((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>إنشاء مشروع</span>
            </button>
          </div>
        </div>
      </section>

      {/* SUB-VIEW 1: Video Projects Queue inside Selected Style Track */}
      {subTab === 'projects' && (
        <div className="space-y-5">
          {newProjectOpen && (
            <form
              onSubmit={(e) => void handleCreateProjectSubmit(e)}
              className="rounded-xl border border-blue-500/40 bg-[#111827] p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-100">
                  إنشاء مشروع فيديو جديد تحت «{activeTrack.name}»
                </h3>
                <button
                  type="button"
                  onClick={() => setNewProjectOpen(false)}
                  className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  إلغاء
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs text-slate-300">اسم المشروع</label>
                  <input
                    type="text"
                    required
                    value={newProjTitle}
                    onChange={(e) => setNewProjTitle(e.target.value)}
                    placeholder="مثال: قصة إغلاق بقالة الحارة"
                    className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs text-slate-300">المقاس (موروث من الأسلوب)</label>
                  <select
                    value={newProjRatio}
                    onChange={(e) => setNewProjRatio(e.target.value as '16:9' | '9:16')}
                    className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="16:9">أفقي 16:9 (يوتيوب / عرض)</option>
                    <option value="9:16">طولي 9:16 (شورتس / ريلز)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs text-slate-300">المدة التقريبية (ثانية)</label>
                  <input
                    type="number"
                    min={5}
                    max={600}
                    value={newProjDuration}
                    onChange={(e) => setNewProjDuration(Number(e.target.value) || 30)}
                    className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs text-slate-300">فكرة / موضوع الفيديو</label>
                <textarea
                  rows={2}
                  required
                  value={newProjTopic}
                  onChange={(e) => setNewProjTopic(e.target.value)}
                  placeholder="اشرح باختصار فكرة الحلقة أو الخبر ليصيغها العقل بنفس أسلوب المرجع..."
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>إنشاء المشروع وفتح خط الإنتاج</span>
                </button>
              </div>
            </form>
          )}

          {trackProjects.length === 0 ? (
            <div className="rounded-xl border border-slate-800/90 bg-[#111827] p-8 text-center space-y-3">
              <Film className="w-8 h-8 text-slate-500 mx-auto" />
              <h3 className="text-base font-medium text-slate-200">
                لا توجد مشاريع فيديوهات في مسار «{activeTrack.name}» بعد
              </h3>
              <p className="text-xs text-slate-400 max-w-xl mx-auto">
                أنشئ مشروع فيديو داخل هذا المسار ليأخذ تلقائياً إعدادات الرسم والشخصيات والخلفيات
                والألوان من المرجع، ويمكن للعقل أو الوكيل عبر MCP تنفيذ مراحله مباشرة.
              </p>
              <button
                type="button"
                onClick={() => setNewProjectOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>إنشاء مشروع</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Projects List Column */}
              <div className="lg:col-span-4 rounded-xl border border-slate-800/90 bg-[#111827] divide-y divide-slate-800/80">
                {trackProjects.map((proj) => {
                  const selected = activeProject?.id === proj.id;
                  return (
                    <div
                      key={proj.id}
                      onClick={() => void onSelectProject(proj.id)}
                      className={`p-4 cursor-pointer transition-colors space-y-1.5 ${
                        selected ? 'bg-blue-600/12' : 'hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-sm font-semibold text-slate-100">{proj.title}</div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void onDeleteProject(proj.id);
                          }}
                          className="p-1 text-slate-500 hover:text-red-400 cursor-pointer shrink-0"
                          title="حذف المشروع"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <p className="text-xs text-slate-400 line-clamp-1">
                        {proj.brief.topic || 'بدون وصف موضوع'}
                      </p>
                      <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                        <span dir="ltr" className="font-mono">
                          {proj.brief.aspectRatio}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{proj.brief.durationSec} ث</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {STAGE_LABELS.find((s) => s.id === proj.currentStage)?.label ||
                            proj.currentStage}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Active Project Pipeline Stages */}
              {activeProject && (
                <div className="lg:col-span-8 rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/80 pb-4">
                    <div className="space-y-1">
                      <h3 className="text-lg font-semibold text-slate-100">
                        {activeProject.selectedTitle || activeProject.title}
                      </h3>
                      <div className="text-xs text-slate-400 tabular-nums">
                        موروث من: {activeTrack.name} ·{' '}
                        <span dir="ltr" className="font-mono">
                          {activeProject.brief.aspectRatio}
                        </span>{' '}
                        · {activeProject.brief.durationSec} ثانية
                      </div>
                    </div>

                    {activeProject.lastBrainOutputNote && (
                      <span className="text-xs text-emerald-400">
                        {activeProject.lastBrainOutputNote}
                      </span>
                    )}
                  </div>

                  {/* Stage Stepper Buttons */}
                  <div className="flex flex-wrap gap-1.5">
                    {STAGE_LABELS.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() =>
                          void onUpdateProject(activeProject.id, { currentStage: st.id })
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                          activeProject.currentStage === st.id
                            ? 'border-blue-500/60 bg-blue-600/20 text-blue-300'
                            : 'border-slate-800 bg-[#0B0F17] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>

                  {stageError && (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-950/25 px-4 py-3 text-xs text-amber-200 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
                      <span className="whitespace-pre-wrap">{stageError}</span>
                    </div>
                  )}

                  {/* Stage 1: Brief */}
                  {activeProject.currentStage === 'brief' && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                          <label className="block text-xs text-slate-300">المقاس</label>
                          <select
                            value={activeProject.brief.aspectRatio}
                            onChange={(e) =>
                              void onUpdateProject(activeProject.id, {
                                brief: {
                                  ...activeProject.brief,
                                  aspectRatio: e.target.value as '16:9' | '9:16',
                                },
                              })
                            }
                            className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100"
                          >
                            <option value="16:9">16:9 أفقي</option>
                            <option value="9:16">9:16 طولي</option>
                          </select>
                        </div>

                        <div className="space-y-1.5">
                          <label className="block text-xs text-slate-300">المدة بالثواني</label>
                          <input
                            type="number"
                            min={5}
                            max={600}
                            value={activeProject.brief.durationSec}
                            onChange={(e) =>
                              void onUpdateProject(activeProject.id, {
                                brief: {
                                  ...activeProject.brief,
                                  durationSec: Number(e.target.value) || 30,
                                },
                              })
                            }
                            className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm tabular-nums text-slate-100"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs text-slate-300">موضوع الفيديو</label>
                        <textarea
                          rows={3}
                          value={activeProject.brief.topic}
                          onChange={(e) =>
                            void onUpdateProject(activeProject.id, {
                              brief: { ...activeProject.brief, topic: e.target.value },
                            })
                          }
                          className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs text-slate-300">
                          ملاحظات إضافية مرتبطة بالمرجع
                        </label>
                        <textarea
                          rows={2}
                          value={activeProject.brief.styleNotes}
                          onChange={(e) =>
                            void onUpdateProject(activeProject.id, {
                              brief: { ...activeProject.brief, styleNotes: e.target.value },
                            })
                          }
                          className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs text-slate-300">
                          مرجع أسلوب الكتابة (اختياري — يتبعه الـAPI عند كتابة السكربت)
                        </label>
                        <textarea
                          rows={3}
                          value={activeProject.brief.writingReference || ''}
                          onChange={(e) =>
                            void onUpdateProject(activeProject.id, {
                              brief: {
                                ...activeProject.brief,
                                writingReference: e.target.value,
                              },
                            })
                          }
                          placeholder="الصق مثالاً أو وصفاً لنبرة الكتابة والجُمل التي يقلّدها الـAPI..."
                          className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100"
                        />
                      </div>
                    </div>
                  )}

                  {/* Stage 2: Script & 5 Titles */}
                  {activeProject.currentStage === 'script' && (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-xs text-slate-400">
                          {plannerConfigured
                            ? 'الـAPI يتولى كتابة السكربت والعناوين وخطة المشاهد بقواعد وممنوعات الأسلوب — خطوتك اليدوية الوحيدة هي ملف الصوت.'
                            : 'لم يتم تعيين عقل API نشط بعد — يمكنك تعيينه من تبويب «العقول والربط (MCP)».'}
                        </p>

                        <button
                          type="button"
                          disabled={generatingStage === 'script'}
                          onClick={() => void handleRunBrainStage(activeProject.id, 'script')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                        >
                          {generatingStage === 'script' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                          <span>توليد السكربت و5 عناوين بالـAPI</span>
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs text-slate-300">
                          مرجع أسلوب الكتابة (اختياري)
                        </label>
                        <textarea
                          rows={2}
                          value={activeProject.brief.writingReference || ''}
                          onChange={(e) =>
                            void onUpdateProject(activeProject.id, {
                              brief: {
                                ...activeProject.brief,
                                writingReference: e.target.value,
                              },
                            })
                          }
                          placeholder="الصق مثالاً أو وصفاً لأسلوب الكتابة المطلوب..."
                          className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-xs text-slate-100"
                        />
                      </div>

                      {activeProject.titleSuggestions.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-xs font-medium text-slate-300">
                            5 اقتراحات عناوين جذابة (اختر عنواناً):
                          </div>
                          <div className="grid grid-cols-1 gap-1.5">
                            {activeProject.titleSuggestions.map((t, idx) => (
                              <label
                                key={idx}
                                className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-xs cursor-pointer ${
                                  activeProject.selectedTitle === t
                                    ? 'border-blue-500/60 bg-blue-600/15 text-slate-100'
                                    : 'border-slate-800 bg-[#0B0F17] text-slate-300'
                                }`}
                              >
                                <input
                                  type="radio"
                                  name={`title-${activeProject.id}`}
                                  checked={activeProject.selectedTitle === t}
                                  onChange={() =>
                                    void onUpdateProject(activeProject.id, { selectedTitle: t })
                                  }
                                />
                                <span>{t}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <label className="block text-xs text-slate-300">
                          نص التعليق الصوتي (`script.txt`)
                        </label>
                        <textarea
                          rows={6}
                          value={activeProject.scriptText}
                          onChange={(e) =>
                            void onUpdateProject(activeProject.id, {
                              scriptText: e.target.value,
                              scriptApproved: false,
                            })
                          }
                          placeholder="اكتب السكربت أو ولّده بالعقل المخطط..."
                          className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 leading-relaxed"
                        />
                      </div>

                      <div className="flex items-center justify-between pt-2">
                        <span className="text-xs text-slate-400">
                          {activeProject.scriptApproved ? 'السكربت معتمد ✓' : 'بانتظار الاعتماد'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void onUpdateProject(activeProject.id, {
                              scriptApproved: !activeProject.scriptApproved,
                            })
                          }
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
                            activeProject.scriptApproved
                              ? 'bg-emerald-600/20 border border-emerald-500/40 text-emerald-300'
                              : 'bg-blue-600 text-white hover:bg-blue-500'
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>
                            {activeProject.scriptApproved ? 'معتمد' : 'اعتماد السكربت والانتقال'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Stage 3: Voice */}
                  {activeProject.currentStage === 'voice' && (
                    <div className="space-y-4">
                      <p className="text-xs text-slate-400">
                        اختر ملف الصوت المُسجل محلياً أو صدّر النص لتسجيله خارجياً (أو أربطه عبر أداة
                        TTS على خادم MCP).
                      </p>

                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() => void onPickVoiceFile(activeProject.id)}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 cursor-pointer whitespace-nowrap"
                        >
                          <FolderOpen className="w-4 h-4" />
                          <span>اختيار ملف صوت جاهز (WAV / MP3)</span>
                        </button>

                        <button
                          type="button"
                          onClick={async () => {
                            const res = await onExportScriptText(activeProject.id);
                            if (res.ok && res.filePath) {
                              setExportedVoicePath(res.filePath);
                            }
                          }}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium border border-slate-700/80 bg-[#0B0F17] text-slate-200 hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                        >
                          <FileText className="w-4 h-4" />
                          <span>تصدير النص فقط للتسجيل الخارجي</span>
                        </button>
                      </div>

                      {activeProject.voicePath && (
                        <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-3 text-xs space-y-1">
                          <div className="flex items-center gap-2 text-emerald-400">
                            <FileAudio className="w-4 h-4 shrink-0" />
                            <span>ملف الصوت المرتبط:</span>
                          </div>
                          <div dir="ltr" className="font-mono text-slate-300 break-all">
                            {activeProject.voicePath}
                          </div>
                        </div>
                      )}

                      {exportedVoicePath && (
                        <div className="text-xs text-slate-300">
                          تم حفظ ملف النص في:{' '}
                          <code dir="ltr" className="font-mono">
                            {exportedVoicePath}
                          </code>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Stage 4: Words JSON */}
                  {activeProject.currentStage === 'words' && (
                    <div className="space-y-3">
                      <p className="text-xs text-slate-400">
                        توقيتات الكلمات (`words.json`) للتفريغ ومطابقة الصندوق البرتقالي المتحرك مع
                        النطق. يمكن تعديلها مباشرة أو إرسالها من أداة WhisperX / الوكيل عبر MCP.
                      </p>
                      <textarea
                        rows={8}
                        dir="ltr"
                        value={JSON.stringify(activeProject.words, null, 2)}
                        onChange={(e) => {
                          try {
                            const parsed = JSON.parse(e.target.value);
                            if (Array.isArray(parsed)) {
                              void onUpdateProject(activeProject.id, { words: parsed });
                            }
                          } catch {
                            // Ignore incomplete JSON while user is typing
                          }
                        }}
                        className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-xs font-mono text-slate-200"
                      />
                    </div>
                  )}

                  {/* Stage 5: Scene Plan */}
                  {activeProject.currentStage === 'plan' && (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-xs text-slate-400">
                          توزيع المشاهد على خلفيات وشخصيات ومقاسات «{activeTrack.name}».
                        </p>

                        <button
                          type="button"
                          disabled={generatingStage === 'plan'}
                          onClick={() => void handleRunBrainStage(activeProject.id, 'plan')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                        >
                          {generatingStage === 'plan' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                          <span>توليد خطة المشاهد وفق الأسلوب</span>
                        </button>
                      </div>

                      {activeProject.scenes.length === 0 ? (
                        <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-6 text-center text-xs text-slate-400">
                          لا توجد مشاهد في `plan.json` بعد. اضغط «توليد خطة المشاهد وفق الأسلوب» أو
                          مرّر التحديث عبر وكيل MCP.
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {activeProject.scenes.map((sc, idx) => (
                            <div
                              key={idx}
                              className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4 space-y-2 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-slate-100">
                                  مشهد {sc.sceneNumber}: {sc.backgroundTitle || sc.backgroundId}
                                </span>
                                <span dir="ltr" className="font-mono text-slate-400 tabular-nums">
                                  {sc.startSec}s – {sc.endSec}s
                                </span>
                              </div>
                              <div className="text-slate-300">
                                <strong className="text-slate-400">النص والترجمة:</strong>{' '}
                                {sc.captionText || sc.spokenText}
                              </div>
                              <div className="flex flex-wrap gap-4 text-slate-400">
                                <span>الشخصيات: {sc.characters.join('، ') || '—'}</span>
                                <span>الحركة/الانتقال: {sc.motionAndTransition || '—'}</span>
                                <span>المؤثر الصوتي: {sc.sfx || '—'}</span>
                              </div>
                            </div>
                          ))}

                          <div className="flex justify-end pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                void onUpdateProject(activeProject.id, {
                                  planApproved: !activeProject.planApproved,
                                })
                              }
                              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
                                activeProject.planApproved
                                  ? 'bg-emerald-600/20 border border-emerald-500/40 text-emerald-300'
                                  : 'bg-blue-600 text-white hover:bg-blue-500'
                              }`}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>
                                {activeProject.planApproved
                                  ? 'الخطة معتمدة ✓'
                                  : 'اعتماد خطة المشاهد'}
                              </span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* SUB-VIEW 2: Complete Reference Style Guide (Sections 0–9 + Palette + Extracted Frames) */}
      {subTab === 'style' && trackDraft && (
        <div className="space-y-6">
          {/* Save & Track Identity Bar */}
          <div className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 flex-1 min-w-0">
                <div className="space-y-1">
                  <label className="block text-xs text-slate-400">اسم مسار الأسلوب</label>
                  <input
                    type="text"
                    value={trackDraft.name}
                    onChange={(e) => setTrackDraft({ ...trackDraft, name: e.target.value })}
                    className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs text-slate-400">ملخص المسار</label>
                  <input
                    type="text"
                    value={trackDraft.description}
                    onChange={(e) =>
                      setTrackDraft({ ...trackDraft, description: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100"
                  />
                </div>
              </div>

              <button
                type="button"
                disabled={savingTrack}
                onClick={() => void handleSaveTrackEdits()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
              >
                {savingTrack ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : trackSavedNotice ? (
                  <Check className="w-4 h-4 text-emerald-300" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>{trackSavedNotice ? 'تم حفظ المرجع' : 'حفظ تعديلات المرجع'}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs pt-2 border-t border-slate-800/80 tabular-nums">
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
                <div className="text-slate-400">المدة المرجعية</div>
                <div className="text-slate-100 font-semibold mt-0.5">
                  {draftStyle.videoSpecs.sampleDurationSec} ثوانٍ
                </div>
              </div>
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
                <div className="text-slate-400">المقاس</div>
                <div dir="ltr" className="text-slate-100 font-mono font-semibold mt-0.5">
                  {draftStyle.videoSpecs.resolution}
                </div>
              </div>
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
                <div className="text-slate-400">سرعة الإطارات</div>
                <div dir="ltr" className="text-slate-100 font-mono font-semibold mt-0.5">
                  {draftStyle.videoSpecs.fps} fps
                </div>
              </div>
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
                <div className="text-slate-400">نسبة العرض</div>
                <div dir="ltr" className="text-slate-100 font-mono font-semibold mt-0.5">
                  {draftStyle.videoSpecs.aspectRatio}
                </div>
              </div>
            </div>
          </div>

          {/* Reference Video Frames & Probe Details if Analyzed */}
          {activeTrack.referenceVideo && (
            <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <h3 className="text-sm font-semibold text-slate-100">
                    نتائج استخراج الفيديو المرجعي ({activeTrack.referenceVideo.fileName})
                  </h3>
                  <p className="text-xs text-slate-400">
                    {activeTrack.referenceVideo.visionStatus === 'completed'
                      ? `تم التحليل البصري عبر: ${activeTrack.referenceVideo.visionBrainUsed}`
                      : activeTrack.referenceVideo.visionError ||
                        'تم استخراج اللقطات والمقاسات؛ يمكنك توصيل عقل رؤية أو وكيل MCP لإكمال الوصف.'}
                  </p>
                </div>
              </div>

              {activeTrack.referenceVideo.frames.length > 0 && (
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                  {activeTrack.referenceVideo.frames.map((frame) => (
                    <div
                      key={frame.index}
                      className="rounded-lg border border-slate-800 bg-[#0B0F17] overflow-hidden"
                    >
                      <img
                        src={frame.dataUrl}
                        alt={`إطار ${frame.index}`}
                        referrerPolicy="no-referrer"
                        className="w-full aspect-video object-cover"
                      />
                      <div className="px-2.5 py-1.5 text-[11px] text-slate-400 font-mono tabular-nums">
                        #{frame.index} · {frame.timestampSec}s
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Section 0 & 1: General Concept + Visual Look */}
          <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-100">
              0 و 1. الفكرة العامة والصورة البصرية
            </h3>

            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">0. الفكرة العامة</label>
              <textarea
                rows={2}
                value={draftStyle.generalConcept}
                onChange={(e) =>
                  setTrackDraft({
                    ...trackDraft,
                    style: { ...draftStyle, generalConcept: e.target.value },
                  })
                }
                className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs text-slate-400">أسلوب الرسم والخطوط</label>
                <textarea
                  rows={3}
                  value={draftStyle.visualLook.drawingStyle}
                  onChange={(e) =>
                    setTrackDraft({
                      ...trackDraft,
                      style: {
                        ...draftStyle,
                        visualLook: { ...draftStyle.visualLook, drawingStyle: e.target.value },
                      },
                    })
                  }
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-xs text-slate-200 leading-relaxed"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs text-slate-400">الإضاءة والألوان والظلال</label>
                <textarea
                  rows={3}
                  value={draftStyle.visualLook.lightingAndColors}
                  onChange={(e) =>
                    setTrackDraft({
                      ...trackDraft,
                      style: {
                        ...draftStyle,
                        visualLook: {
                          ...draftStyle.visualLook,
                          lightingAndColors: e.target.value,
                        },
                      },
                    })
                  }
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-xs text-slate-200 leading-relaxed"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs text-slate-400">العمق والطبقات</label>
                <textarea
                  rows={3}
                  value={draftStyle.visualLook.depthLayers}
                  onChange={(e) =>
                    setTrackDraft({
                      ...trackDraft,
                      style: {
                        ...draftStyle,
                        visualLook: { ...draftStyle.visualLook, depthLayers: e.target.value },
                      },
                    })
                  }
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-xs text-slate-200 leading-relaxed"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs text-slate-400">تكوين الكادر</label>
                <textarea
                  rows={3}
                  value={draftStyle.visualLook.composition}
                  onChange={(e) =>
                    setTrackDraft({
                      ...trackDraft,
                      style: {
                        ...draftStyle,
                        visualLook: { ...draftStyle.visualLook, composition: e.target.value },
                      },
                    })
                  }
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-xs text-slate-200 leading-relaxed"
                />
              </div>
            </div>
          </section>

          {/* Section 2 & 3: Characters & 4 Backgrounds */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-4">
              <h3 className="text-base font-semibold text-slate-100">
                2. الشخصيات (مع قاعدة الثبات)
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                {draftStyle.characters.designRules} ·{' '}
                <span className="text-slate-300">{draftStyle.characters.consistencyRule}</span>
              </p>
              <div className="divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-[#0B0F17]">
                {draftStyle.characters.examples.map((char, idx) => (
                  <div key={idx} className="p-3.5 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">{char.name}</span>
                      <span className="text-slate-400">{char.role}</span>
                    </div>
                    <div className="text-slate-300">{char.appearance}</div>
                    <div className="text-slate-400">
                      الانفعالات: {char.expressions} · الظهور: {char.appearsIn}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-4">
              <h3 className="text-base font-semibold text-slate-100">
                3. الخلفيات المعتمدة ({draftStyle.backgrounds.length})
              </h3>
              <div className="divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-[#0B0F17]">
                {draftStyle.backgrounds.map((bg) => (
                  <div key={bg.id} className="p-3.5 space-y-1 text-xs">
                    <div className="font-semibold text-slate-100">{bg.title}</div>
                    <div className="text-slate-300">{bg.description}</div>
                    <div className="text-slate-400">العناصر: {bg.elements}</div>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* Section 4 & 5: Motion + HUD Spatial Coordinate Map */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-4">
              <h3 className="text-base font-semibold text-slate-100">
                4. الحركة والمونتاج والإيقاع
              </h3>
              <div className="space-y-2 text-xs text-slate-300 leading-relaxed">
                <div>
                  <strong className="text-slate-100">نوع التحريك:</strong>{' '}
                  {draftStyle.motionAndEditing.movementType}
                </div>
                <div>
                  <strong className="text-slate-100">السرعة والتقطيع:</strong>{' '}
                  {draftStyle.motionAndEditing.speedAndPacing}
                </div>
                <div>
                  <strong className="text-slate-100">الانتقالات:</strong>{' '}
                  {draftStyle.motionAndEditing.transitions}
                </div>
              </div>

              {draftStyle.motionAndEditing.sceneExamples.length > 0 && (
                <div className="divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-[#0B0F17]">
                  {draftStyle.motionAndEditing.sceneExamples.map((sc) => (
                    <div key={sc.sceneNumber} className="px-3.5 py-2.5 text-xs flex gap-3">
                      <span dir="ltr" className="font-mono text-blue-300 shrink-0 tabular-nums">
                        {sc.timeRange}
                      </span>
                      <span className="text-slate-300">{sc.description}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Section 5: HUD Overlay Map */}
            <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-4">
              <h3 className="text-base font-semibold text-slate-100">
                5. طبقة الواجهة الثابتة (HUD) والنسب على الشاشة
              </h3>

              {/* Proportional Visual Map (16:9 Wireframe) */}
              <div className="relative aspect-video w-full rounded-lg border border-slate-700 bg-[#0B0F17] overflow-hidden text-[10px]">
                {/* Top-Left Live Bar */}
                <div className="absolute top-[5%] left-[3%] px-2 py-0.5 rounded bg-[#1A1A1A] border border-slate-700 text-white flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#D8353F]" />
                  <span>مباشر · الرياض · 07:04</span>
                </div>

                {/* Top-Right Narrator Circle */}
                <div className="absolute top-[7%] right-[4%] flex flex-col items-center gap-1">
                  <div className="w-11 h-11 rounded-full border-2 border-[#F28C28] bg-[#1E2F5C] flex items-center justify-center text-white font-semibold">
                    الراوي
                  </div>
                  <div className="px-1.5 py-0.5 rounded bg-[#F5C518] text-[#1A1A1A] font-bold">
                    الراوي
                  </div>
                </div>

                {/* Tilted Name & Bio Sample */}
                <div className="absolute bottom-[28%] right-[8%] space-y-1 text-right">
                  <div className="inline-block px-2 py-0.5 rounded bg-[#F5C518] text-[#1A1A1A] font-bold -rotate-3">
                    نورة
                  </div>
                  <div className="px-2 py-0.5 rounded bg-[#1A1A1A] text-white border border-slate-700">
                    صاحبة براند في الرياض
                  </div>
                </div>

                {/* Small Narrator Label at bottom-right */}
                <div className="absolute bottom-[14%] right-[8%] px-1.5 py-0.5 rounded bg-[#1A1A1A] text-slate-300 border border-slate-800">
                  الراوي
                </div>

                {/* Bottom Caption Single Line */}
                <div className="absolute bottom-[5%] left-1/2 -translate-x-1/2 px-3 py-1 rounded bg-[#1A1A1A]/90 border border-slate-700 text-white whitespace-nowrap">
                  <span>... ولهذا </span>
                  <span className="px-1 rounded border border-[#F28C28] text-[#F5C518]">قَفَّل</span>
                  <span> المحل أبوابه</span>
                </div>

                {/* Watermark bottom-left */}
                <div className="absolute bottom-[5%] left-[3%] text-white/80 font-bold">لو</div>
              </div>

              <div className="space-y-1.5 text-xs text-slate-400">
                <div>{draftStyle.hudOverlay.liveBadge}</div>
                <div>{draftStyle.hudOverlay.narratorWindow}</div>
                <div>{draftStyle.hudOverlay.captionBar}</div>
              </div>
            </section>
          </div>

          {/* Section 7: Color Palette Swatches */}
          <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Palette className="w-4 h-4 text-blue-400" />
                <h3 className="text-base font-semibold text-slate-100">
                  7. لوحة الألوان المعتمدة (اضغط لنسخ الكود)
                </h3>
              </div>
              {copiedHex && (
                <span dir="ltr" className="text-xs font-mono text-emerald-400">
                  Copied {copiedHex}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {draftStyle.palette.map((color) => (
                <button
                  key={`${color.hex}-${color.usage}`}
                  type="button"
                  onClick={() => handleCopyHex(color.hex)}
                  className="flex items-center gap-3 rounded-lg border border-slate-800 bg-[#0B0F17] p-2.5 text-right hover:border-slate-700 transition-colors cursor-pointer"
                >
                  <span
                    className="w-8 h-8 rounded-md border border-slate-700/80 shrink-0"
                    style={{ backgroundColor: color.hex }}
                  />
                  <div className="min-w-0 flex-1">
                    <div dir="ltr" className="text-xs font-mono font-semibold text-slate-100">
                      {color.hex}
                    </div>
                    <div className="text-xs text-slate-400 truncate">{color.usage}</div>
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* Section 6, 8 & 9: Typography, Forbidden Rules & Pending Notes */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-3">
              <h3 className="text-base font-semibold text-slate-100">
                8. الممنوعات الصارمة للحفاظ على الأسلوب
              </h3>
              <ul className="space-y-2 text-xs text-slate-300">
                {draftStyle.forbidden.map((rule, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="text-red-400 font-bold shrink-0">✗</span>
                    <span>{rule}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-3">
              <h3 className="text-base font-semibold text-slate-100">
                6 و 9. الخطوط وملاحظات قيد المعايرة
              </h3>
              <div className="text-xs text-slate-300 space-y-1.5">
                <div>
                  <strong className="text-slate-100">الخط التقديري:</strong>{' '}
                  {draftStyle.typography.fontEstimate}
                </div>
                <div>
                  <strong className="text-slate-100">السطور والتشكيل:</strong> سطر أقصى{' '}
                  {draftStyle.typography.maxCaptionLines} · {draftStyle.typography.diacritics}
                </div>
              </div>
              <ul className="space-y-2 text-xs text-amber-200/90 pt-2 border-t border-slate-800/80">
                {draftStyle.pendingAndEstimates.map((note, idx) => (
                  <li key={idx}>• {note}</li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
