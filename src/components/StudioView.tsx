import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Download,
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
import {
  buildDraftScenesFromScript,
  buildEstimatedWordsFromScript,
  buildSrtSubtitles,
  buildStandaloneHtmlVideoPlayer,
} from '../../electron/videoRenderer';
import { PipelineNetworkGrid } from './PipelineNetworkGrid';
import { VideoStagePreview } from './VideoStagePreview';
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
    writingReference?: string;
  }) => Promise<string | null>;
  onUpdateProject: (projectId: string, patch: Partial<VideoProductionProject>) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onPickVoiceFile: (projectId: string) => Promise<void>;
  onExportScriptText: (projectId: string) => Promise<{ ok: boolean; filePath?: string }>;
  onSuggestTopics: (
    trackId: string,
    hint?: string
  ) => Promise<{ ok: boolean; topics: string[]; error?: string }>;
  onGenerateStageWithBrain: (
    projectId: string,
    stage: 'ideas' | 'titles' | 'script' | 'plan'
  ) => Promise<{ ok: boolean; error?: string }>;
  onExportVideoBundle: (
    projectId: string
  ) => Promise<{ ok: boolean; htmlPath?: string; srtPath?: string; error?: string }>;
  onRenderVideoMp4: (
    projectId: string
  ) => Promise<{ ok: boolean; mp4Path?: string; error?: string }>;
}

const STAGE_ORDER: VideoStageId[] = ['brief', 'script', 'voice', 'words', 'plan', 'render'];

function triggerBrowserDownload(fileName: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function sanitizeFileSlug(raw: string): string {
  return (raw || 'video')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .trim()
    .slice(0, 60) || 'video';
}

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
  onSuggestTopics,
  onGenerateStageWithBrain,
  onExportVideoBundle,
  onRenderVideoMp4,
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

  // New Video Project form state
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjTitle, setNewProjTitle] = useState('');
  const [newProjTopic, setNewProjTopic] = useState('');
  const [newProjWritingRef, setNewProjWritingRef] = useState('');
  const [newProjDuration, setNewProjDuration] = useState(30);
  const [newProjRatio, setNewProjRatio] = useState<'16:9' | '9:16'>(
    activeTrack?.style.videoSpecs.aspectRatio || '16:9'
  );

  // Editable Style draft
  const [trackDraft, setTrackDraft] = useState<StyleTrack | null>(activeTrack || null);
  const [savingTrack, setSavingTrack] = useState(false);
  const [trackSavedNotice, setTrackSavedNotice] = useState(false);

  // Project stage helpers
  const [suggestingTopics, setSuggestingTopics] = useState(false);
  const [suggestedTopics, setSuggestedTopics] = useState<string[]>([]);
  const [topicHint, setTopicHint] = useState('');
  const [topicError, setTopicError] = useState<string | null>(null);
  const [autoRunningLabel, setAutoRunningLabel] = useState<string | null>(null);
  const [generatingStage, setGeneratingStage] = useState<
    'ideas' | 'titles' | 'script' | 'plan' | null
  >(null);
  const [renderingAction, setRenderingAction] = useState<'bundle' | 'mp4' | null>(null);
  const [stageError, setStageError] = useState<string | null>(null);
  const [stageNotice, setStageNotice] = useState<string | null>(null);
  const [exportedVoicePath, setExportedVoicePath] = useState<string | null>(null);

  // Local editable draft for words.json (fixes frozen textarea bug)
  const [wordsDraft, setWordsDraft] = useState('[]');
  const [wordsJsonError, setWordsJsonError] = useState<string | null>(null);

  // Skill / Reference file importer
  const skillInputRef = useRef<HTMLInputElement | null>(null);
  const [skillReport, setSkillReport] = useState<SkillAnalysisReport | null>(null);

  useEffect(() => {
    setTrackDraft(activeTrack ? JSON.parse(JSON.stringify(activeTrack)) : null);
    if (activeTrack) {
      setNewProjRatio(activeTrack.style.videoSpecs.aspectRatio);
    }
    setSuggestedTopics([]);
    setTopicError(null);
    setStageError(null);
    setStageNotice(null);
  }, [activeTrack?.id]);

  useEffect(() => {
    if (activeProject) {
      setWordsDraft(JSON.stringify(activeProject.words, null, 2));
      setWordsJsonError(null);
    } else {
      setWordsDraft('[]');
    }
    setExportedVoicePath(null);
    setStageError(null);
    setStageNotice(null);
  }, [activeProject?.id]);

  const scriptWordCount = useMemo(() => {
    if (!activeProject?.scriptText) return 0;
    return activeProject.scriptText.trim().split(/\s+/).filter(Boolean).length;
  }, [activeProject?.scriptText]);

  const estimatedSpeechSec = Math.round(scriptWordCount / 2.2);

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
      description: 'مسار إنتاج جديد مخصص — عدّل الدليل أو استورد ملف مهارة.',
      sourceType: 'manual',
      codeOnlyNoImageGen: true,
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
        requiredTools: trackDraft.requiredTools,
        codeOnlyNoImageGen: trackDraft.codeOnlyNoImageGen,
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
    if (!newProjTitle.trim() && !newProjTopic.trim()) {
      setTopicError('اكتب فكرة أو اضغط «اقترح مواضيع» أولاً.');
      return;
    }
    await onCreateProject({
      trackId: activeTrack.id,
      title: newProjTitle.trim() || newProjTopic.trim().slice(0, 48),
      topic: newProjTopic.trim() || newProjTitle.trim(),
      durationSec: newProjDuration,
      aspectRatio: newProjRatio,
      writingReference: newProjWritingRef.trim() || undefined,
    });
    setNewProjTitle('');
    setNewProjTopic('');
    setNewProjWritingRef('');
    setNewProjectOpen(false);
    setSubTab('projects');
  };

  const handleSuggestTopicsClick = async (hintOverride?: string) => {
    setTopicError(null);
    setSuggestingTopics(true);
    setSubTab('projects');
    try {
      const res = await onSuggestTopics(activeTrack.id, hintOverride ?? topicHint);
      if (!res.ok) {
        setTopicError(res.error || 'تعذر اقتراح المواضيع عبر الـAPI.');
      } else {
        setSuggestedTopics(res.topics);
      }
    } finally {
      setSuggestingTopics(false);
    }
  };

  const handleRunAutoPipelineForProject = async (projectId: string, needsTopic = false) => {
    setStageError(null);
    setStageNotice(null);
    try {
      if (needsTopic) {
        setAutoRunningLabel('1/4 جاري اقتراح الفكرة...');
        const ideasRes = await onGenerateStageWithBrain(projectId, 'ideas');
        if (!ideasRes.ok) {
          setStageError(ideasRes.error || 'توقف التشغيل التلقائي عند مرحلة اقتراح الفكرة.');
          return;
        }
      }

      setAutoRunningLabel('2/4 جاري كتابة السكربت والعناوين...');
      const scriptRes = await onGenerateStageWithBrain(projectId, 'script');
      if (!scriptRes.ok) {
        setStageError(scriptRes.error || 'توقف التشغيل التلقائي عند مرحلة السكربت.');
        return;
      }

      setAutoRunningLabel('3/4 جاري بناء خطة المشاهد...');
      const planRes = await onGenerateStageWithBrain(projectId, 'plan');
      if (!planRes.ok) {
        setStageError(planRes.error || 'توقف التشغيل التلقائي عند مرحلة خطة المشاهد.');
        return;
      }

      setAutoRunningLabel('4/4 جاري تجهيز الفيديو والتوقيت...');
      if (isDesktop) {
        const expRes = await onExportVideoBundle(projectId);
        if (!expRes.ok) {
          setStageError(expRes.error || 'تعذر إنشاء حزمة الفيديو التلقائية.');
          return;
        }
      }
      await onUpdateProject(projectId, {
        scriptApproved: true,
        planApproved: true,
        currentStage: 'render',
      });
      setStageNotice(
        'اكتمل التشغيل التلقائي بالكامل حتى مرحلة إنشاء الفيديو — خطوتك اليدوية الوحيدة الآن هي إضافة الصوت لو رغبت بتصدير MP4.'
      );
    } finally {
      setAutoRunningLabel(null);
    }
  };

  const handleCreateFromSuggestedTopic = async (topic: string, autoRun: boolean) => {
    setTopicError(null);
    const createdId = await onCreateProject({
      trackId: activeTrack.id,
      title: topic.slice(0, 48),
      topic,
      durationSec: newProjDuration,
      aspectRatio: activeTrack.style.videoSpecs.aspectRatio,
      writingReference: newProjWritingRef.trim() || undefined,
    });
    setSubTab('projects');
    setNewProjectOpen(false);
    setSuggestedTopics([]);
    if (autoRun && createdId) {
      await handleRunAutoPipelineForProject(createdId, false);
    }
  };

  const handleRunBrainStage = async (
    projectId: string,
    stage: 'ideas' | 'titles' | 'script' | 'plan'
  ) => {
    setStageError(null);
    setStageNotice(null);
    setGeneratingStage(stage);
    try {
      const res = await onGenerateStageWithBrain(projectId, stage);
      if (!res.ok && res.error) {
        setStageError(res.error);
      } else if (res.ok) {
        setStageNotice(
          stage === 'ideas'
            ? 'تم اقتراح الأفكار — اختر فكرة لتعبئة المشروع مباشرة.'
            : stage === 'titles'
              ? 'تم اقتراح 5 عناوين جديدة.'
              : stage === 'script'
                ? 'تم توليد السكربت والعناوين بنجاح.'
                : 'تم توليد خطة المشاهد بنجاح.'
        );
      }
    } finally {
      setGeneratingStage(null);
    }
  };

  const handleGenerateDraftWords = async (moveToWords = false) => {
    if (!activeProject) return;
    const source = (activeProject.scriptText || activeProject.brief.topic || '').trim();
    if (!source) {
      setStageError('اكتب فكرة المشروع أو السكربت أولاً لتوليد توقيتات الكلمات.');
      return;
    }
    const words = buildEstimatedWordsFromScript(source, activeProject.brief.durationSec);
    setWordsDraft(JSON.stringify(words, null, 2));
    setWordsJsonError(null);
    setStageError(null);
    await onUpdateProject(activeProject.id, {
      words,
      ...(moveToWords ? { currentStage: 'words' as VideoStageId } : {}),
      lastBrainOutputNote: `تم توليد توقيت تقديري (${words.length} كلمة) من النص`,
    });
    setStageNotice(`تم توليد توقيت تقديري لـ ${words.length} كلمة.`);
  };

  const handleSaveWordsDraft = async () => {
    if (!activeProject) return;
    try {
      const parsed = JSON.parse(wordsDraft);
      if (!Array.isArray(parsed)) {
        setWordsJsonError('يجب أن تكون البيانات مصفوفة JSON مثل: [{"word":"مثال","start":0,"end":0.5}]');
        return;
      }
      setWordsJsonError(null);
      await onUpdateProject(activeProject.id, {
        words: parsed,
        lastBrainOutputNote: `تم حفظ توقيت الكلمات (${parsed.length} كلمة)`,
      });
      setStageNotice('تم حفظ ملف words.json بنجاح.');
    } catch (err) {
      setWordsJsonError(
        err instanceof Error ? `صيغة JSON غير صالحة: ${err.message}` : 'صيغة JSON غير صالحة'
      );
    }
  };

  const handleGenerateDraftScenes = async () => {
    if (!activeProject) return;
    const scenes = buildDraftScenesFromScript(activeProject, activeTrack);
    if (scenes.length === 0) {
      setStageError('اكتب فكرة المشروع أو السكربت أولاً لبناء مسودة المشاهد.');
      return;
    }
    setStageError(null);
    await onUpdateProject(activeProject.id, {
      scenes,
      planApproved: false,
      lastBrainOutputNote: `تم إنشاء مسودة مشاهد بالكود (${scenes.length} مشهد)`,
    });
    setStageNotice(`تم توليد ${scenes.length} مشهد كمسودة بالكود — يمكنك التعديل أو الاعتماد والانتقال للإنشاء.`);
  };

  const handleExportHtmlBundle = async () => {
    if (!activeProject) return;
    setStageError(null);
    setStageNotice(null);
    setRenderingAction('bundle');
    try {
      const slug = sanitizeFileSlug(activeProject.selectedTitle || activeProject.title);
      if (isDesktop) {
        const res = await onExportVideoBundle(activeProject.id);
        if (!res.ok) {
          setStageError(res.error || 'تعذر إنشاء حزمة الفيديو.');
        } else {
          setStageNotice(
            `تم إنشاء الفيديو التفاعلي وحزمة الإنتاج في: ${res.htmlPath || 'مجلد output'}`
          );
        }
      } else {
        const wordsToUse =
          activeProject.words.length > 0
            ? activeProject.words
            : buildEstimatedWordsFromScript(
                activeProject.scriptText || activeProject.brief.topic,
                activeProject.brief.durationSec
              );
        const scenesToUse =
          activeProject.scenes.length > 0
            ? activeProject.scenes
            : buildDraftScenesFromScript(activeProject, activeTrack);
        const hydrated: VideoProductionProject = {
          ...activeProject,
          words: wordsToUse,
          scenes: scenesToUse,
        };
        const html = buildStandaloneHtmlVideoPlayer(hydrated, activeTrack);
        triggerBrowserDownload(`${slug}.html`, html, 'text/html;charset=utf-8');
        await onUpdateProject(activeProject.id, {
          words: wordsToUse,
          scenes: scenesToUse,
          lastRenderedAt: new Date().toISOString(),
          lastBrainOutputNote: `تم تنزيل مشغل الفيديو التفاعلي (${slug}.html)`,
        });
        setStageNotice(`تم إنشاء وتنزيل ملف الفيديو التفاعلي: ${slug}.html`);
      }
    } finally {
      setRenderingAction(null);
    }
  };

  const handleDownloadSrt = () => {
    if (!activeProject) return;
    const srt = buildSrtSubtitles(activeProject);
    if (!srt.trim()) {
      setStageError('لا توجد كلمات أو مشاهد لتوليد ملف الترجمة SRT.');
      return;
    }
    const slug = sanitizeFileSlug(activeProject.selectedTitle || activeProject.title);
    triggerBrowserDownload(`${slug}.srt`, srt, 'text/plain;charset=utf-8');
    setStageNotice(`تم تنزيل ملف الترجمة: ${slug}.srt`);
  };

  const handleRenderMp4 = async () => {
    if (!activeProject) return;
    setStageError(null);
    setStageNotice(null);
    setRenderingAction('mp4');
    try {
      const res = await onRenderVideoMp4(activeProject.id);
      if (!res.ok) {
        setStageError(res.error || 'تعذر تصيير ملف MP4 عبر FFmpeg.');
      } else {
        setStageNotice(`تم تصيير الفيديو بنجاح في: ${res.mp4Path}`);
      }
    } finally {
      setRenderingAction(null);
    }
  };

  const plannerConfigured = Boolean(brains.roles.planner);
  const draftStyle = trackDraft?.style || activeTrack.style;
  const activeStageIndex = activeProject ? STAGE_ORDER.indexOf(activeProject.currentStage) : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-slate-100">إنتاج الفيديوهات</h1>
          <p className="text-sm text-slate-400">
            خط إنتاج شبكي متكامل بالكود (من أخذ الأسلوب حتى إنشاء الفيديو) بدون نماذج توليد صور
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
          معاينة تفاعلية كاملة للاستوديو: يمكنك تجربة شبكة خط الإنتاج، كتابة السكربت، بناء توقيت
          الكلمات والمشاهد، ومعاينة وتنزيل ملف الفيديو التفاعلي (HTML + SRT) هنا. أمّا استدعاء
          الـAPI وتصيير MP4 بـFFmpeg فيعملان داخل نسخة VideoStudio المثبتة على Windows.
        </div>
      )}

      {analyzeError && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-950/25 px-4 py-3 text-xs text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
          <span>{analyzeError}</span>
        </div>
      )}

      {/* Skill Import Review Panel */}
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
                  const statusLabel =
                    !isDesktop || !rec?.checkedAt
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

      {/* Layer 1: Style Tracks Strip */}
      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-blue-400 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-100">
              1. اختر مسار الأسلوب المرجعي ({studio.tracks.length})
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
                  <span>{countInTrack} مشاريع</span>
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
              مشاريع وخط الإنتاج ({trackProjects.length})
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
              disabled={suggestingTopics}
              onClick={() => void handleSuggestTopicsClick()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              {suggestingTopics ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>اقترح مواضيع بالـAPI</span>
            </button>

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
                  <span>نسخ برومبت الأسلوب</span>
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

      {/* SUB-VIEW 1: Video Projects Queue + Full 7-Node Pipeline Network */}
      {subTab === 'projects' && (
        <div className="space-y-5">
          {topicError && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-950/25 px-4 py-3 text-xs text-amber-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
              <span>{topicError}</span>
            </div>
          )}

          {suggestedTopics.length > 0 && (
            <section className="rounded-xl border border-blue-500/40 bg-[#111827] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-100">
                  مواضيع مقترحة لـ«{activeTrack.name}» ({suggestedTopics.length})
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={suggestingTopics}
                    onClick={() => void handleSuggestTopicsClick()}
                    className="text-xs text-blue-400 hover:text-blue-300 cursor-pointer"
                  >
                    اقترح غيرها
                  </button>
                  <button
                    type="button"
                    onClick={() => setSuggestedTopics([])}
                    className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    إغلاق
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {suggestedTopics.map((topic, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg border border-slate-800 bg-[#0B0F17] p-3.5 space-y-3 flex flex-col justify-between"
                  >
                    <div className="text-xs text-slate-100 leading-relaxed">
                      <span className="font-mono text-slate-500 ml-1.5">{idx + 1}.</span>
                      {topic}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={Boolean(autoRunningLabel)}
                        onClick={() => void handleCreateFromSuggestedTopic(topic, true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>إنشاء وتشغيل تلقائي كامل</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(autoRunningLabel)}
                        onClick={() => void handleCreateFromSuggestedTopic(topic, false)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs border border-slate-700/80 text-slate-200 hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                      >
                        <span>إنشاء المشروع فقط</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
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

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs text-slate-300">فكرة / موضوع الفيديو</label>
                    <button
                      type="button"
                      disabled={suggestingTopics}
                      onClick={() => void handleSuggestTopicsClick(newProjTopic || topicHint)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-400 hover:text-blue-300 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>{suggestingTopics ? 'جاري الاقتراح...' : 'اقترح مواضيع'}</span>
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={newProjTopic}
                    onChange={(e) => {
                      setNewProjTopic(e.target.value);
                      setTopicHint(e.target.value);
                    }}
                    placeholder="اكتب فكرة أو اضغط «اقترح مواضيع» ليقترح لك الـAPI مواضيع جاهزة..."
                    className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs text-slate-300">
                    مرجع أسلوب الكتابة (اختياري)
                  </label>
                  <textarea
                    rows={2}
                    value={newProjWritingRef}
                    onChange={(e) => setNewProjWritingRef(e.target.value)}
                    placeholder="الصق مثالاً لنبرة السرد والجمل المطلوبة..."
                    className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>إنشاء المشروع وفتح شبكة خط الإنتاج</span>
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
                اضغط «اقترح مواضيع بالـAPI» لتختار فكرة جاهزة ويشغّل البرنامج خط الإنتاج كله
                تلقائياً، أو أنشئ مشروعاً يدوياً.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={suggestingTopics}
                  onClick={() => void handleSuggestTopicsClick()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  {suggestingTopics ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  <span>اقترح مواضيع بالـAPI</span>
                </button>
                <button
                  type="button"
                  onClick={() => setNewProjectOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium border border-slate-700/80 bg-[#0B0F17] text-slate-200 hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>إنشاء مشروع يدوي</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Visual 7-Node Production Network Grid */}
              {activeProject && (
                <PipelineNetworkGrid
                  isDesktop={isDesktop}
                  track={activeTrack}
                  project={activeProject}
                  toolsData={toolsData}
                  activeSubTab={subTab}
                  autoRunningLabel={autoRunningLabel}
                  onRunAutoPipeline={() =>
                    void handleRunAutoPipelineForProject(
                      activeProject.id,
                      !activeProject.brief.topic.trim()
                    )
                  }
                  onSelectStyle={() => setSubTab('style')}
                  onSelectStage={(stage) => {
                    setStageError(null);
                    setStageNotice(null);
                    void onUpdateProject(activeProject.id, { currentStage: stage });
                  }}
                />
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Projects List Column */}
                <div className="lg:col-span-3 rounded-xl border border-slate-800/90 bg-[#111827] divide-y divide-slate-800/80">
                  <div className="px-4 py-3 flex items-center justify-between text-xs font-semibold text-slate-300">
                    <span>مشاريع المسار ({trackProjects.length})</span>
                    <button
                      type="button"
                      onClick={() => setNewProjectOpen(true)}
                      className="text-blue-400 hover:text-blue-300 cursor-pointer whitespace-nowrap"
                    >
                      + مشروع
                    </button>
                  </div>
                  {trackProjects.map((proj) => {
                    const selected = activeProject?.id === proj.id;
                    return (
                      <div
                        key={proj.id}
                        onClick={() => void onSelectProject(proj.id)}
                        className={`p-3.5 cursor-pointer transition-colors space-y-1 ${
                          selected ? 'bg-blue-600/12' : 'hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-xs font-semibold text-slate-100 leading-snug">
                            {proj.title}
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onDeleteProject(proj.id);
                            }}
                            className="p-0.5 text-slate-500 hover:text-red-400 cursor-pointer shrink-0"
                            title="حذف المشروع"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <p className="text-[11px] text-slate-400 line-clamp-1">
                          {proj.brief.topic || 'بدون وصف موضوع'}
                        </p>
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-500 tabular-nums">
                          <span dir="ltr" className="font-mono">
                            {proj.brief.aspectRatio}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{proj.brief.durationSec} ث</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Active Stage Workspace */}
                {activeProject && (
                  <div className="lg:col-span-9 rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-5">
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

                    {stageError && (
                      <div className="rounded-lg border border-amber-500/30 bg-amber-950/25 px-4 py-3 text-xs text-amber-200 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
                        <span className="whitespace-pre-wrap">{stageError}</span>
                      </div>
                    )}

                    {stageNotice && (
                      <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 px-4 py-3 text-xs text-emerald-200 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                        <span>{stageNotice}</span>
                      </div>
                    )}

                    {/* Stage 02: Brief & Suggest Ideas */}
                    {activeProject.currentStage === 'brief' && (
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="space-y-0.5">
                            <h4 className="text-sm font-semibold text-slate-100">
                              02. الفكرة والمقاسات والاقتراحات
                            </h4>
                            <p className="text-xs text-slate-400">
                              استخدم زر «اقتراح أفكار» لتوليد 5 أفكار متوافقة تماماً مع الأسلوب.
                            </p>
                          </div>

                          <button
                            type="button"
                            disabled={generatingStage === 'ideas'}
                            onClick={() => void handleRunBrainStage(activeProject.id, 'ideas')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                          >
                            {generatingStage === 'ideas' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Sparkles className="w-3.5 h-3.5" />
                            )}
                            <span>اقتراح أفكار بالـAPI</span>
                          </button>
                        </div>

                        {activeProject.ideaSuggestions &&
                          activeProject.ideaSuggestions.length > 0 && (
                            <div className="space-y-2 rounded-lg border border-slate-800 bg-[#0B0F17] p-4">
                              <div className="text-xs font-medium text-slate-300">
                                الأفكار المقترحة (اضغط على فكرة لاعتمادها فوراً):
                              </div>
                              <div className="space-y-1.5">
                                {activeProject.ideaSuggestions.map((idea, idx) => (
                                  <button
                                    key={idx}
                                    type="button"
                                    onClick={() => {
                                      void onUpdateProject(activeProject.id, {
                                        title: idea.slice(0, 48),
                                        brief: { ...activeProject.brief, topic: idea },
                                      });
                                      setStageNotice('تم اعتماد الفكرة في المشروع.');
                                    }}
                                    className="w-full text-right rounded-lg border border-slate-800 bg-[#111827] hover:border-blue-500/50 px-3 py-2 text-xs text-slate-200 transition-colors cursor-pointer"
                                  >
                                    {idx + 1}. {idea}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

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
                            مرجع أسلوب الكتابة (اختياري — يتبعه الـAPI عند كتابة السكربت والمشاهد)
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
                            placeholder="الصق مثالاً أو وصفاً لنبرة الكتابة المطلوبة..."
                            className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100"
                          />
                        </div>

                        <div className="flex justify-end pt-2 border-t border-slate-800/80">
                          <button
                            type="button"
                            onClick={() =>
                              void onUpdateProject(activeProject.id, { currentStage: 'script' })
                            }
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 cursor-pointer whitespace-nowrap"
                          >
                            <span>الانتقال إلى السكربت والعناوين</span>
                            <ArrowLeft className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Stage 03: Script & 5 Titles */}
                    {activeProject.currentStage === 'script' && (
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <p className="text-xs text-slate-400">
                            {plannerConfigured
                              ? 'الـAPI يكتب السكربت و5 عناوين بقواعد وممنوعات الأسلوب — خطوتك اليدوية الوحيدة هي الصوت.'
                              : 'لم يتم تعيين عقل API نشط بعد — عيّنه من تبويب «العقول والربط (MCP)» أو اكتب السكربت مباشرة.'}
                          </p>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={generatingStage === 'titles'}
                              onClick={() => void handleRunBrainStage(activeProject.id, 'titles')}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-700/80 bg-[#0B0F17] text-slate-200 hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                            >
                              {generatingStage === 'titles' ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Sparkles className="w-3.5 h-3.5" />
                              )}
                              <span>اقتراح عناوين فقط</span>
                            </button>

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
                              <span>اقتراح السكربت و5 عناوين بالـAPI</span>
                            </button>
                          </div>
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
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <label className="text-slate-300">نص التعليق الصوتي (script.txt)</label>
                            <span className="text-slate-400 tabular-nums">
                              {scriptWordCount} كلمة · تقدير القراءة ≈ {estimatedSpeechSec} ث /{' '}
                              {activeProject.brief.durationSec} ث
                            </span>
                          </div>
                          <textarea
                            rows={7}
                            value={activeProject.scriptText}
                            onChange={(e) =>
                              void onUpdateProject(activeProject.id, {
                                scriptText: e.target.value,
                                scriptApproved: false,
                              })
                            }
                            placeholder="اكتب السكربت أو اضغط «اقتراح السكربت و5 عناوين بالـAPI»..."
                            className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 leading-relaxed"
                          />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
                          <span className="text-xs text-slate-400">
                            {activeProject.scriptApproved ? 'السكربت معتمد ✓' : 'بانتظار الاعتماد'}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void onUpdateProject(activeProject.id, {
                                scriptApproved: true,
                                currentStage: 'voice',
                              })
                            }
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 cursor-pointer whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>اعتماد السكربت والانتقال للصوت</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Stage 04: Voice (Only Manual Step) */}
                    {activeProject.currentStage === 'voice' && (
                      <div className="space-y-4">
                        <p className="text-xs text-slate-400 leading-relaxed">
                          هذه هي خطوتك اليدوية الوحيدة: ارفع ملف التعليق الصوتي الجاهز أو صدّر النص
                          لتسجيله خارجياً. وإذا كنت تريد معاينة الفيديو الآن قبل تسجيل الصوت، اضغط
                          «متابعة بتوقيت تقديري».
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
                            <span>تصدير النص للتسجيل الخارجي</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleGenerateDraftWords(true)}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30 cursor-pointer whitespace-nowrap"
                          >
                            <Sparkles className="w-4 h-4" />
                            <span>متابعة بتوقيت تقديري بدون صوت (مسودة)</span>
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

                        <div className="flex justify-end pt-2 border-t border-slate-800/80">
                          <button
                            type="button"
                            onClick={() =>
                              void onUpdateProject(activeProject.id, { currentStage: 'words' })
                            }
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 cursor-pointer whitespace-nowrap"
                          >
                            <span>الانتقال إلى توقيت الكلمات</span>
                            <ArrowLeft className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Stage 05: Words Timing JSON (Fixed Editable Draft) */}
                    {activeProject.currentStage === 'words' && (
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <p className="text-xs text-slate-400">
                            توقيتات الكلمات (`words.json`) لمطابقة الكلمة المميّزة في سطر الترجمة مع
                            النطق.
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleGenerateDraftWords(false)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-700/80 bg-[#0B0F17] text-slate-200 hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              <span>توليد توقيت تقديري من السكربت</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleSaveWordsDraft()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30 cursor-pointer whitespace-nowrap"
                            >
                              <Save className="w-3.5 h-3.5" />
                              <span>حفظ words.json</span>
                            </button>
                          </div>
                        </div>

                        {wordsJsonError && (
                          <div className="rounded-lg border border-red-500/30 bg-red-950/25 px-3 py-2 text-xs text-red-200">
                            {wordsJsonError}
                          </div>
                        )}

                        <textarea
                          rows={9}
                          dir="ltr"
                          value={wordsDraft}
                          onChange={(e) => {
                            setWordsDraft(e.target.value);
                            setWordsJsonError(null);
                          }}
                          className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-xs font-mono text-slate-200"
                        />

                        <div className="flex justify-end pt-2 border-t border-slate-800/80">
                          <button
                            type="button"
                            onClick={() =>
                              void onUpdateProject(activeProject.id, { currentStage: 'plan' })
                            }
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 cursor-pointer whitespace-nowrap"
                          >
                            <span>الانتقال إلى خطة المشاهد</span>
                            <ArrowLeft className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Stage 06: Scene Plan */}
                    {activeProject.currentStage === 'plan' && (
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <p className="text-xs text-slate-400">
                            توزيع المشاهد على خلفيات وشخصيات ومقاسات «{activeTrack.name}».
                          </p>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleGenerateDraftScenes()}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-700/80 bg-[#0B0F17] text-slate-200 hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                            >
                              <Layers className="w-3.5 h-3.5" />
                              <span>بناء مسودة مشاهد بالكود</span>
                            </button>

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
                              <span>اقتراح خطة المشاهد بالـAPI</span>
                            </button>
                          </div>
                        </div>

                        {activeProject.scenes.length === 0 ? (
                          <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-6 text-center text-xs text-slate-400 space-y-2">
                            <div>لا توجد مشاهد في `plan.json` بعد.</div>
                            <div>
                              اضغط «بناء مسودة مشاهد بالكود» فوراً أو «اقتراح خطة المشاهد بالـAPI».
                            </div>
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
                                  <div className="flex items-center gap-3">
                                    <span
                                      dir="ltr"
                                      className="font-mono text-slate-400 tabular-nums"
                                    >
                                      {sc.startSec}s – {sc.endSec}s
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const next = activeProject.scenes
                                          .filter((_, i) => i !== idx)
                                          .map((item, i) => ({ ...item, sceneNumber: i + 1 }));
                                        void onUpdateProject(activeProject.id, {
                                          scenes: next,
                                          planApproved: false,
                                        });
                                      }}
                                      className="text-slate-500 hover:text-red-400 cursor-pointer"
                                      title="حذف المشهد"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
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

                            <div className="flex justify-end pt-2 border-t border-slate-800/80">
                              <button
                                type="button"
                                onClick={() =>
                                  void onUpdateProject(activeProject.id, {
                                    planApproved: true,
                                    currentStage: 'render',
                                  })
                                }
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 cursor-pointer whitespace-nowrap"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>اعتماد الخطة والانتقال لإنشاء الفيديو</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Stage 07: Render / Create Video */}
                    {activeProject.currentStage === 'render' && (
                      <div className="space-y-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-0.5">
                            <h4 className="text-sm font-semibold text-slate-100">
                              07. معاينة وإنشاء الفيديو النهائي
                            </h4>
                            <p className="text-xs text-slate-400">
                              المعاينة تعمل بالكود مباشرة (SVG + CSS + ترجمة متزامنة بدون نماذج
                              توليد صور)، مع تصدير مشغل HTML مستقل وملف SRT وMP4 عبر FFmpeg.
                            </p>
                          </div>
                        </div>

                        <VideoStagePreview project={activeProject} track={activeTrack} />

                        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-800/80">
                          <button
                            type="button"
                            disabled={renderingAction === 'bundle'}
                            onClick={() => void handleExportHtmlBundle()}
                            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                          >
                            {renderingAction === 'bundle' ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Film className="w-4 h-4" />
                            )}
                            <span>إنشاء الفيديو (مشغل HTML تفاعلي + SRT)</span>
                          </button>

                          <button
                            type="button"
                            disabled={renderingAction === 'mp4'}
                            onClick={() => void handleRenderMp4()}
                            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-medium bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                          >
                            {renderingAction === 'mp4' ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Film className="w-4 h-4" />
                            )}
                            <span>تصيير ملف MP4 عبر FFmpeg</span>
                          </button>

                          <button
                            type="button"
                            onClick={handleDownloadSrt}
                            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-medium border border-slate-700/80 bg-[#0B0F17] text-slate-200 hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                          >
                            <Download className="w-4 h-4" />
                            <span>تنزيل الترجمة (SRT)</span>
                          </button>
                        </div>

                        {(activeProject.outputHtmlPath ||
                          activeProject.outputMp4Path ||
                          activeProject.outputSrtPath) && (
                          <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4 space-y-1.5 text-xs">
                            <div className="font-semibold text-slate-200">الملفات المُنشأة:</div>
                            {activeProject.outputHtmlPath && (
                              <div dir="ltr" className="font-mono text-emerald-300 break-all">
                                HTML: {activeProject.outputHtmlPath}
                              </div>
                            )}
                            {activeProject.outputSrtPath && (
                              <div dir="ltr" className="font-mono text-slate-300 break-all">
                                SRT: {activeProject.outputSrtPath}
                              </div>
                            )}
                            {activeProject.outputMp4Path && (
                              <div dir="ltr" className="font-mono text-blue-300 break-all">
                                MP4: {activeProject.outputMp4Path}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Previous / Next Navigation Bar */}
                    <div className="flex items-center justify-between pt-3 border-t border-slate-800/60 text-xs">
                      <button
                        type="button"
                        disabled={activeStageIndex <= 0}
                        onClick={() => {
                          if (activeStageIndex > 0) {
                            void onUpdateProject(activeProject.id, {
                              currentStage: STAGE_ORDER[activeStageIndex - 1],
                            });
                          }
                        }}
                        className="px-3 py-1.5 rounded-md border border-slate-800 text-slate-300 hover:bg-slate-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                      >
                        المرحلة السابقة
                      </button>

                      <span className="text-slate-500 tabular-nums">
                        خطوة {activeStageIndex + 1} من {STAGE_ORDER.length}
                      </span>

                      <button
                        type="button"
                        disabled={activeStageIndex >= STAGE_ORDER.length - 1}
                        onClick={() => {
                          if (activeStageIndex < STAGE_ORDER.length - 1) {
                            void onUpdateProject(activeProject.id, {
                              currentStage: STAGE_ORDER[activeStageIndex + 1],
                            });
                          }
                        }}
                        className="px-3 py-1.5 rounded-md border border-slate-800 text-slate-300 hover:bg-slate-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                      >
                        المرحلة التالية
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-VIEW 2: Complete Reference Style Guide (Sections 0–9 + Palette + Extracted Frames) */}
      {subTab === 'style' && trackDraft && (
        <div className="space-y-6">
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

          {activeTrack.referenceVideo && (
            <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-4">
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

          {/* Section 0 & 1 */}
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

          {/* Section 2 & 3 */}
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

          {/* Section 7: Palette */}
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

          {/* Section 8 & 9: Forbidden & Notes */}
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
