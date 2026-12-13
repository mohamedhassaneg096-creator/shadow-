import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { invokeBrainPrompt } from './brains';
import { buildStylePromptText, createBuiltinStyle1Track } from './builtinStyle1';
import { BUILTIN_STYLE_2_ID, createBuiltinStyle2Track } from './builtinStyle2';
import { runExecutable } from './execSafe';
import {
  buildDraftScenesFromScript,
  buildEstimatedWordsFromScript,
  buildSrtSubtitles,
  buildStandaloneHtmlVideoPlayer,
  getStyleAccentPalette,
} from './videoRenderer';
import type {
  ExtractedVideoFrame,
  ReferenceStyleSpec,
  ReferenceVideoAnalysis,
  StudioStoreSnapshot,
  StyleTrack,
  ToolsStoreData,
  VideoProductionProject,
  VideoScenePlanItem,
} from './types';

export { buildStylePromptText, createBuiltinStyle1Track, createBuiltinStyle2Track };

interface StudioStoreFile {
  version: 1;
  tracks: StyleTrack[];
  projects: VideoProductionProject[];
  activeTrackId: string;
  activeProjectId: string | null;
}

function getStudioRoot(): string {
  return path.join(app.getPath('userData'), 'studio');
}

function getStudioFilePath(): string {
  return path.join(getStudioRoot(), 'studio-data.json');
}

function resolveInsideStudio(...segments: string[]): string {
  const root = path.resolve(getStudioRoot());
  const target = path.resolve(root, ...segments);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error('مسار غير صالح خارج مجلد الاستوديو');
  }
  return target;
}

function sanitizeId(raw: string, fallback = 'item'): string {
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '');
  return clean || fallback;
}

function loadStudioStore(): StudioStoreFile {
  const filePath = getStudioFilePath();
  if (!fs.existsSync(filePath)) {
    const style1 = createBuiltinStyle1Track();
    const style2 = createBuiltinStyle2Track();
    const initial: StudioStoreFile = {
      version: 1,
      tracks: [style1, style2],
      projects: [],
      activeTrackId: style2.id,
      activeProjectId: null,
    };
    saveStudioStore(initial);
    return initial;
  }

  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StudioStoreFile>;
    let tracks = Array.isArray(parsed.tracks) ? parsed.tracks : [];
    let modified = false;
    if (tracks.length === 0) {
      tracks = [createBuiltinStyle1Track(), createBuiltinStyle2Track()];
      modified = true;
    } else if (!tracks.some((t) => t.id === BUILTIN_STYLE_2_ID)) {
      tracks.push(createBuiltinStyle2Track());
      modified = true;
    }
    const projects = Array.isArray(parsed.projects) ? parsed.projects : [];
    const activeTrackId =
      typeof parsed.activeTrackId === 'string' && tracks.some((t) => t.id === parsed.activeTrackId)
        ? parsed.activeTrackId
        : tracks[0].id;
    const activeProjectId =
      typeof parsed.activeProjectId === 'string' && projects.some((p) => p.id === parsed.activeProjectId)
        ? parsed.activeProjectId
        : null;

    const result: StudioStoreFile = {
      version: 1,
      tracks,
      projects,
      activeTrackId,
      activeProjectId,
    };
    if (modified) {
      saveStudioStore(result);
    }
    return result;
  } catch {
    const style1 = createBuiltinStyle1Track();
    const style2 = createBuiltinStyle2Track();
    return {
      version: 1,
      tracks: [style1, style2],
      projects: [],
      activeTrackId: style2.id,
      activeProjectId: null,
    };
  }
}

function saveStudioStore(store: StudioStoreFile): void {
  const filePath = getStudioFilePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(store, null, 2), 'utf8');
}

function syncProjectFilesToDisk(project: VideoProductionProject): void {
  const safeId = sanitizeId(project.id, 'project');
  const projectDir = resolveInsideStudio('projects', safeId);
  fs.mkdirSync(projectDir, { recursive: true });

  fs.writeFileSync(
    resolveInsideStudio('projects', safeId, 'brief.json'),
    JSON.stringify(
      {
        projectId: project.id,
        trackId: project.trackId,
        title: project.title,
        ...project.brief,
      },
      null,
      2
    ),
    'utf8'
  );

  if (project.scriptText.trim() || project.titleSuggestions.length > 0) {
    const header = project.titleSuggestions.length
      ? `# العناوين المقترحة:\n${project.titleSuggestions.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\n# السكربت:\n`
      : '';
    fs.writeFileSync(
      resolveInsideStudio('projects', safeId, 'script.txt'),
      `${header}${project.scriptText}`,
      'utf8'
    );
  }

  if (project.words.length > 0) {
    fs.writeFileSync(
      resolveInsideStudio('projects', safeId, 'words.json'),
      JSON.stringify(project.words, null, 2),
      'utf8'
    );
  }

  if (project.scenes.length > 0) {
    fs.writeFileSync(
      resolveInsideStudio('projects', safeId, 'plan.json'),
      JSON.stringify(
        {
          projectId: project.id,
          trackId: project.trackId,
          approved: project.planApproved,
          scenes: project.scenes,
        },
        null,
        2
      ),
      'utf8'
    );
  }
}

export function getStudioSnapshot(): StudioStoreSnapshot {
  const store = loadStudioStore();
  return {
    tracks: store.tracks,
    projects: store.projects,
    activeTrackId: store.activeTrackId,
    activeProjectId: store.activeProjectId,
    studioFolderPath: getStudioRoot(),
  };
}

export function setStudioSelection(selection: {
  activeTrackId?: string;
  activeProjectId?: string | null;
}): StudioStoreSnapshot {
  const store = loadStudioStore();
  if (
    selection.activeTrackId &&
    store.tracks.some((t) => t.id === selection.activeTrackId)
  ) {
    store.activeTrackId = selection.activeTrackId;
  }
  if (selection.activeProjectId !== undefined) {
    store.activeProjectId =
      selection.activeProjectId &&
      store.projects.some((p) => p.id === selection.activeProjectId)
        ? selection.activeProjectId
        : null;
  }
  saveStudioStore(store);
  return getStudioSnapshot();
}

export function upsertStyleTrack(input: {
  id?: string;
  name: string;
  description: string;
  sourceType?: StyleTrack['sourceType'];
  requiredTools?: StyleTrack['requiredTools'];
  codeOnlyNoImageGen?: boolean;
  referenceVideo?: ReferenceVideoAnalysis | null;
  style: ReferenceStyleSpec;
}): StudioStoreSnapshot {
  const store = loadStudioStore();
  const now = new Date().toISOString();
  const cleanName = input.name.trim() || 'مسار أسلوب جديد';
  const existingIdx = input.id
    ? store.tracks.findIndex((t) => t.id === input.id)
    : -1;

  if (existingIdx >= 0) {
    const prev = store.tracks[existingIdx];
    store.tracks[existingIdx] = {
      ...prev,
      name: cleanName,
      description: input.description.trim(),
      sourceType: input.sourceType ?? prev.sourceType,
      requiredTools: input.requiredTools ?? prev.requiredTools,
      codeOnlyNoImageGen: input.codeOnlyNoImageGen ?? prev.codeOnlyNoImageGen,
      referenceVideo:
        input.referenceVideo !== undefined ? input.referenceVideo : prev.referenceVideo,
      style: input.style,
      updatedAt: now,
    };
    store.activeTrackId = prev.id;
  } else {
    const id = `style_${crypto.randomBytes(6).toString('hex')}`;
    const track: StyleTrack = {
      id,
      name: cleanName,
      description: input.description.trim(),
      sourceType: input.sourceType ?? 'manual',
      requiredTools: input.requiredTools,
      codeOnlyNoImageGen: input.codeOnlyNoImageGen,
      createdAt: now,
      updatedAt: now,
      referenceVideo: input.referenceVideo ?? null,
      style: input.style,
    };
    store.tracks.push(track);
    store.activeTrackId = id;
    store.activeProjectId = null;
  }

  saveStudioStore(store);
  return getStudioSnapshot();
}

export function deleteStyleTrack(trackId: string): StudioStoreSnapshot {
  const store = loadStudioStore();
  if (store.tracks.length <= 1) {
    throw new Error('يجب الإبقاء على مسار أسلوب واحد على الأقل');
  }
  store.tracks = store.tracks.filter((t) => t.id !== trackId);
  const removedProjectIds = new Set(
    store.projects.filter((p) => p.trackId === trackId).map((p) => p.id)
  );
  store.projects = store.projects.filter((p) => p.trackId !== trackId);
  if (store.activeTrackId === trackId) {
    store.activeTrackId = store.tracks[0].id;
  }
  if (store.activeProjectId && removedProjectIds.has(store.activeProjectId)) {
    store.activeProjectId = null;
  }
  saveStudioStore(store);
  return getStudioSnapshot();
}

export function createVideoProjectInTrack(input: {
  trackId: string;
  title: string;
  topic: string;
  durationSec?: number;
  aspectRatio?: '16:9' | '9:16';
  writingReference?: string;
}): StudioStoreSnapshot {
  const store = loadStudioStore();
  const track = store.tracks.find((t) => t.id === input.trackId);
  if (!track) {
    throw new Error('مسار الأسلوب غير موجود');
  }

  const now = new Date().toISOString();
  const id = `vid_${crypto.randomBytes(6).toString('hex')}`;
  const cleanTitle = input.title.trim() || input.topic.trim().slice(0, 48) || 'فيديو جديد';

  const project: VideoProductionProject = {
    id,
    trackId: track.id,
    title: cleanTitle,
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

  store.projects.unshift(project);
  store.activeTrackId = track.id;
  store.activeProjectId = id;
  syncProjectFilesToDisk(project);
  saveStudioStore(store);
  return getStudioSnapshot();
}

export function updateVideoProjectInStore(
  projectId: string,
  patch: Partial<VideoProductionProject>
): StudioStoreSnapshot {
  const store = loadStudioStore();
  const idx = store.projects.findIndex((p) => p.id === projectId);
  if (idx < 0) {
    throw new Error('مشروع الفيديو غير موجود');
  }
  const prev = store.projects[idx];
  const updated: VideoProductionProject = {
    ...prev,
    ...patch,
    id: prev.id,
    trackId: prev.trackId,
    brief: patch.brief ? { ...prev.brief, ...patch.brief } : prev.brief,
    updatedAt: new Date().toISOString(),
  };
  store.projects[idx] = updated;
  syncProjectFilesToDisk(updated);
  saveStudioStore(store);
  return getStudioSnapshot();
}

export function deleteVideoProjectFromStore(projectId: string): StudioStoreSnapshot {
  const store = loadStudioStore();
  store.projects = store.projects.filter((p) => p.id !== projectId);
  if (store.activeProjectId === projectId) {
    store.activeProjectId = null;
  }
  saveStudioStore(store);
  return getStudioSnapshot();
}



function parseFpsString(rate: unknown): number | null {
  if (typeof rate !== 'string' || !rate.includes('/')) return null;
  const [n, d] = rate.split('/').map(Number);
  if (!n || !d) return null;
  return Math.round((n / d) * 100) / 100;
}

export async function analyzeReferenceVideoFile(
  videoPath: string,
  toolsData: ToolsStoreData,
  customTrackName?: string
): Promise<{
  ok: boolean;
  analysis?: ReferenceVideoAnalysis;
  suggestedTrack?: StyleTrack;
  snapshot?: StudioStoreSnapshot;
  error?: string;
}> {
  if (!fs.existsSync(videoPath) || !fs.statSync(videoPath).isFile()) {
    return { ok: false, error: 'الملف المختار غير موجود أو لا يمكن قراءته' };
  }

  const ffprobeBin =
    toolsData.tools.ffprobe?.status === 'working' && toolsData.tools.ffprobe.path
      ? toolsData.tools.ffprobe.path
      : 'ffprobe';
  const ffmpegBin =
    toolsData.tools.ffmpeg?.status === 'working' && toolsData.tools.ffmpeg.path
      ? toolsData.tools.ffmpeg.path
      : 'ffmpeg';

  let width: number | null = null;
  let height: number | null = null;
  let fps: number | null = null;
  let durationSec: number | null = null;
  let hasAudio = false;
  let ffprobeError: string | null = null;

  const probeRes = await runExecutable(
    ffprobeBin,
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', videoPath],
    { timeoutMs: 20_000 }
  );

  if (probeRes.ok && probeRes.stdout) {
    try {
      const parsed = JSON.parse(probeRes.stdout) as {
        format?: { duration?: string };
        streams?: Array<{
          codec_type?: string;
          width?: number;
          height?: number;
          avg_frame_rate?: string;
          r_frame_rate?: string;
        }>;
      };
      const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
      const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');
      width = typeof videoStream?.width === 'number' ? videoStream.width : null;
      height = typeof videoStream?.height === 'number' ? videoStream.height : null;
      fps =
        parseFpsString(videoStream?.avg_frame_rate) ||
        parseFpsString(videoStream?.r_frame_rate);
      const rawDur = Number(parsed.format?.duration);
      durationSec = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur * 10) / 10 : null;
      hasAudio = Boolean(audioStream);
    } catch {
      ffprobeError = 'تعذر قراءة مخرجات ffprobe بصيغة JSON';
    }
  } else {
    ffprobeError = probeRes.errorMessage || 'أداة FFprobe غير جاهزة لقراءة أبعاد الفيديو';
  }

  const analysisId = `an_${crypto.randomBytes(5).toString('hex')}`;
  const outDir = resolveInsideStudio('analysis', analysisId);
  fs.mkdirSync(outDir, { recursive: true });

  const frameCount = 5;
  const totalSec = durationSec && durationSec > 1 ? durationSec : 10;
  const frames: ExtractedVideoFrame[] = [];

  for (let i = 0; i < frameCount; i++) {
    const ratio = i / Math.max(1, frameCount - 1);
    const ts = Math.max(0.1, Math.round(totalSec * ratio * 0.92 * 100) / 100);
    const outPath = resolveInsideStudio('analysis', analysisId, `frame_${i + 1}.png`);
    const ffRes = await runExecutable(
      ffmpegBin,
      ['-y', '-ss', String(ts), '-i', videoPath, '-frames:v', '1', '-vf', 'scale=960:-1', outPath],
      { timeoutMs: 20_000 }
    );
    if (ffRes.ok && fs.existsSync(outPath)) {
      const b64 = fs.readFileSync(outPath).toString('base64');
      frames.push({
        index: i + 1,
        timestampSec: ts,
        filePath: outPath,
        dataUrl: `data:image/png;base64,${b64}`,
      });
    }
  }

  const aspectRatio: '16:9' | '9:16' | null =
    width && height ? (height > width ? '9:16' : '16:9') : null;

  let visionBrainUsed: string | null = null;
  let visionStatus: ReferenceVideoAnalysis['visionStatus'] = 'skipped_no_vision_brain';
  let visionError: string | null = null;
  let rawVisionNotes: string | null = null;

  const baseTrack = createBuiltinStyle1Track();
  const resolutionStr = width && height ? `${width}×${height}` : baseTrack.style.videoSpecs.resolution;
  let extractedSpec: ReferenceStyleSpec = {
    ...baseTrack.style,
    videoSpecs: {
      aspectRatio: aspectRatio ?? '16:9',
      resolution: resolutionStr,
      fps: fps ? Math.round(fps) : 30,
      sampleDurationSec: durationSec ? Math.round(durationSec) : 10,
    },
    pendingAndEstimates: [
      ...(hasAudio
        ? ['الملف يحتوي على مسار صوتي — لم يُحلّل الصوت موسيقياً بعد، يتطلب فحصاً سمعياً إضافياً.']
        : ['لم يُكتشف مسار صوتي في الملف أو يحتاج تأكيداً.']),
    ],
  };

  if (frames.length > 0) {
    const visionPrompt = [
      'أنت مخرج فني تحلل لقطات مستخرجة من فيديو مرجعي لإنتاج فيديوهات بنفس الأسلوب تماماً.',
      `المقاسات المكتشفة بـ FFprobe: الدقة ${resolutionStr}، الفريمات ${fps ?? 'غير معروف'}، المدة ${durationSec ?? 'غير معروف'}ث.`,
      'أرجع JSON صالحاً فقط (بدون Markdown حوله) يحتوي على الحقول التالية بالعربية:',
      JSON.stringify({
        styleTitle: 'اسم موجز للأسلوب',
        description: 'وصف من سطرين للأسلوب',
        generalConcept: '0. الفكرة العامة',
        drawingStyle: 'أسلوب الرسم والخطوط والتظليل',
        lightingAndColors: 'الإضاءة والتشبع والظلال',
        depthLayers: 'عدد الطبقات البصرية والتمويه',
        composition: 'التكوين وموقع النصوص',
        characterRules: 'قواعد تصميم الشخصيات وثباتها',
        backgrounds: [{ title: 'عنوان الخلفية', description: 'وصف المكان', elements: 'العناصر' }],
        motionAndPacing: 'نوع الحركة وإيقاع التقطيع',
        transitions: 'نوع الانتقالات بين المشاهد',
        hudSummary: 'وصف طبقة الواجهة والترجمة والبطاقات إن وجدت',
        palette: [{ hex: '#FFFFFF', usage: 'الاستخدام' }],
        forbidden: ['قواعد ممنوعة للحفاظ على الأسلوب'],
      }),
    ].join('\n');

    const b64Images = frames.map((f) => f.dataUrl.replace(/^data:image\/png;base64,/, ''));
    const aiRes = await invokeBrainPrompt({
      role: 'reviewer',
      prompt: visionPrompt,
      imageBase64List: b64Images,
      maxTokens: 2000,
    });

    if (aiRes.ok && aiRes.text) {
      visionStatus = 'completed';
      visionBrainUsed = `${aiRes.brainName} (${aiRes.modelUsed})`;
      rawVisionNotes = aiRes.text;

      const jsonMatch = aiRes.text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          const parsedAi = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
          const str = (k: string, fb: string) =>
            typeof parsedAi[k] === 'string' && parsedAi[k] ? String(parsedAi[k]) : fb;

          extractedSpec = {
            ...extractedSpec,
            generalConcept: str('generalConcept', extractedSpec.generalConcept),
            visualLook: {
              drawingStyle: str('drawingStyle', extractedSpec.visualLook.drawingStyle),
              lightingAndColors: str('lightingAndColors', extractedSpec.visualLook.lightingAndColors),
              depthLayers: str('depthLayers', extractedSpec.visualLook.depthLayers),
              composition: str('composition', extractedSpec.visualLook.composition),
            },
            characters: {
              ...extractedSpec.characters,
              designRules: str('characterRules', extractedSpec.characters.designRules),
            },
            backgrounds: Array.isArray(parsedAi.backgrounds)
              ? parsedAi.backgrounds.map((b: Record<string, unknown>, idx: number) => ({
                  id: `bg_${idx + 1}`,
                  title: String(b.title || `خلفية ${idx + 1}`),
                  description: String(b.description || ''),
                  elements: String(b.elements || ''),
                }))
              : extractedSpec.backgrounds,
            motionAndEditing: {
              ...extractedSpec.motionAndEditing,
              movementType: str('motionAndPacing', extractedSpec.motionAndEditing.movementType),
              transitions: str('transitions', extractedSpec.motionAndEditing.transitions),
            },
            hudOverlay: {
              ...extractedSpec.hudOverlay,
              captionBar: str('hudSummary', extractedSpec.hudOverlay.captionBar),
            },
            palette: Array.isArray(parsedAi.palette)
              ? parsedAi.palette
                  .filter((p: Record<string, unknown>) => typeof p?.hex === 'string')
                  .map((p: Record<string, unknown>) => ({
                    hex: String(p.hex),
                    usage: String(p.usage || ''),
                  }))
              : extractedSpec.palette,
            forbidden: Array.isArray(parsedAi.forbidden)
              ? parsedAi.forbidden.map((x) => String(x))
              : extractedSpec.forbidden,
          };
        } catch {
          // Keep structured defaults plus rawVisionNotes
        }
      }
    } else {
      visionStatus = aiRes.error?.includes('لا يوجد') ? 'skipped_no_vision_brain' : 'error';
      visionError = aiRes.error || 'تعذر تحليل اللقطات عبر عقل الرؤية';
    }
  } else {
    visionStatus = 'error';
    visionError = ffprobeError || 'تعذر استخراج إطارات من الفيديو عبر FFmpeg';
  }

  const analysis: ReferenceVideoAnalysis = {
    analyzedAt: new Date().toISOString(),
    videoPath,
    fileName: path.basename(videoPath),
    width,
    height,
    aspectRatio,
    fps,
    durationSec,
    hasAudio,
    ffprobeError,
    frames,
    visionBrainUsed,
    visionStatus,
    visionError,
    rawVisionNotes,
  };

  const trackName =
    customTrackName?.trim() ||
    `أسلوب مستخرج: ${path.basename(videoPath, path.extname(videoPath))}`;

  const snapshot = upsertStyleTrack({
    name: trackName,
    description:
      visionStatus === 'completed'
        ? `مستخرج تلقائياً من ${path.basename(videoPath)} (${resolutionStr} · ${fps ?? '?'}fps)`
        : `مستخرج تقنياً من ${path.basename(videoPath)} — جاهز لإكمال الوصف البصري بالعقل أو MCP`,
    sourceType: 'analyzed_video',
    referenceVideo: analysis,
    style: extractedSpec,
  });

  const createdTrack = snapshot.tracks.find((t) => t.id === snapshot.activeTrackId);

  return {
    ok: true,
    analysis,
    suggestedTrack: createdTrack,
    snapshot,
  };
}

export async function suggestTopicsForTrackWithBrain(
  trackId: string,
  hint?: string
): Promise<{ ok: boolean; topics: string[]; error?: string }> {
  const store = loadStudioStore();
  const track = store.tracks.find((t) => t.id === trackId) || store.tracks[0];
  if (!track) {
    return { ok: false, topics: [], error: 'مسار الأسلوب غير موجود' };
  }

  const styleBrief = buildStylePromptText(track);
  const forbiddenBlock = track.style.forbidden.length
    ? `\nقواعد وممنوعات الأسلوب:\n${track.style.forbidden.map((f) => `- ${f}`).join('\n')}`
    : '';
  const cleanHint = (hint || '').trim();
  const prompt = [
    'أنت منتج أفكار ومواضيع فيديوهات باللغة العربية.',
    'اقترح 6 مواضيع فيديوهات قوية ومشوقة ومتوافقة تماماً مع الأسلوب التالي (بدون نماذج توليد صور):',
    styleBrief,
    forbiddenBlock,
    cleanHint ? `\nتوجيه أو مجال يريده المستخدم: ${cleanHint}` : '',
    '',
    'أرجع JSON صالحاً فقط بدون أي شرح:',
    '{"topics":["موضوع 1","موضوع 2","موضوع 3","موضوع 4","موضوع 5","موضوع 6"]}',
  ]
    .filter(Boolean)
    .join('\n');

  const res = await invokeBrainPrompt({ role: 'planner', prompt, maxTokens: 1000 });
  if (!res.ok || !res.text) {
    return {
      ok: false,
      topics: [],
      error: res.error || 'فشل اقتراح المواضيع عبر العقل المخطط',
    };
  }

  let topics: string[] = [];
  const match = res.text.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const parsed = JSON.parse(match[0]) as { topics?: unknown; ideas?: unknown };
      const arr = Array.isArray(parsed.topics)
        ? parsed.topics
        : Array.isArray(parsed.ideas)
          ? parsed.ideas
          : null;
      if (arr) {
        topics = arr.map((x) => String(x).trim()).filter(Boolean).slice(0, 6);
      }
    } catch {
      // fallback below
    }
  }
  if (topics.length === 0) {
    topics = res.text
      .split('\n')
      .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
      .filter((l) => l.length > 6)
      .slice(0, 6);
  }

  if (topics.length === 0) {
    return { ok: false, topics: [], error: 'لم يُرجع النموذج قائمة مواضيع واضحة' };
  }

  return { ok: true, topics };
}

export async function generateProjectStageWithBrain(
  projectId: string,
  stage: 'ideas' | 'titles' | 'script' | 'plan'
): Promise<{ ok: boolean; error?: string; snapshot: StudioStoreSnapshot }> {
  const store = loadStudioStore();
  const projectIdx = store.projects.findIndex((p) => p.id === projectId);
  if (projectIdx < 0) {
    return {
      ok: false,
      error: 'مشروع الفيديو غير موجود',
      snapshot: getStudioSnapshot(),
    };
  }

  const project = store.projects[projectIdx];
  const track = store.tracks.find((t) => t.id === project.trackId);
  if (!track) {
    return {
      ok: false,
      error: 'مسار الأسلوب المرتبط بالمشروع غير موجود',
      snapshot: getStudioSnapshot(),
    };
  }

  const styleBrief = buildStylePromptText(track);
  const writingRef = (project.brief.writingReference || '').trim();
  const forbiddenBlock = track.style.forbidden.length
    ? `\nقواعد وممنوعات الأسلوب (التزم بها حرفياً ولا تخالفها):\n${track.style.forbidden.map((f) => `- ${f}`).join('\n')}`
    : '';

  if (stage === 'ideas') {
    const prompt = [
      'أنت منتج أفكار فيديو إبداعي باللغة العربية.',
      'اقترح 5 أفكار فيديوهات قوية ومناسبة تماماً لهذا الأسلوب البصري (بدون أي نموذج توليد صور):',
      styleBrief,
      forbiddenBlock,
      writingRef ? `\nمرجع أسلوب الكتابة:\n${writingRef}` : '',
      project.brief.topic ? `\nمجال أو فكرة مبدئية من المستخدم: ${project.brief.topic}` : '',
      `المقاس: ${project.brief.aspectRatio} | المدة المستهدفة: ${project.brief.durationSec} ثانية`,
      '',
      'أرجع JSON صالحاً فقط بدون Markdown:',
      '{"ideas":["فكرة 1 جذابة مع خطاف","فكرة 2","فكرة 3","فكرة 4","فكرة 5"]}',
    ]
      .filter(Boolean)
      .join('\n');

    const res = await invokeBrainPrompt({ role: 'planner', prompt, maxTokens: 1000 });
    if (!res.ok || !res.text) {
      return {
        ok: false,
        error: res.error || 'فشل اقتراح الأفكار عبر العقل المخطط',
        snapshot: getStudioSnapshot(),
      };
    }

    let ideas: string[] = [];
    const match = res.text.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]) as { ideas?: unknown };
        if (Array.isArray(parsed.ideas)) {
          ideas = parsed.ideas.map((x) => String(x).trim()).filter(Boolean).slice(0, 6);
        }
      } catch {
        // fallback below
      }
    }
    if (ideas.length === 0) {
      ideas = res.text
        .split('\n')
        .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
        .filter((l) => l.length > 8)
        .slice(0, 5);
    }

    const updated = updateVideoProjectInStore(projectId, {
      ideaSuggestions: ideas,
      lastBrainOutputNote: `تم اقتراح ${ideas.length} أفكار بواسطة ${res.brainName} (${res.modelUsed})`,
    });
    return { ok: true, snapshot: updated };
  }

  if (stage === 'titles') {
    const prompt = [
      'اقترح 5 عناوين جذابة ومناسبة تماماً للسكربت والموضوع التاليين مع الالتزام بأسلوب المرجع:',
      `الأسلوب: ${track.name}`,
      `الموضوع: ${project.brief.topic || project.title}`,
      project.scriptText ? `السكربت:\n${project.scriptText.slice(0, 1200)}` : '',
      writingRef ? `مرجع أسلوب الكتابة:\n${writingRef}` : '',
      'أرجع JSON صالحاً فقط:',
      '{"titles":["عنوان 1","عنوان 2","عنوان 3","عنوان 4","عنوان 5"]}',
    ]
      .filter(Boolean)
      .join('\n');

    const res = await invokeBrainPrompt({ role: 'planner', prompt, maxTokens: 700 });
    if (!res.ok || !res.text) {
      return {
        ok: false,
        error: res.error || 'فشل اقتراح العناوين عبر العقل المخطط',
        snapshot: getStudioSnapshot(),
      };
    }

    let titles: string[] = [];
    const match = res.text.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]) as { titles?: unknown };
        if (Array.isArray(parsed.titles)) {
          titles = parsed.titles.map((t) => String(t).trim()).filter(Boolean).slice(0, 5);
        }
      } catch {
        // ignore
      }
    }
    if (titles.length === 0) {
      return {
        ok: false,
        error: `لم يُرجع النموذج قائمة عناوين صالحة:\n${res.text.slice(0, 260)}`,
        snapshot: getStudioSnapshot(),
      };
    }

    const updated = updateVideoProjectInStore(projectId, {
      titleSuggestions: titles,
      selectedTitle: titles[0],
      lastBrainOutputNote: `تم اقتراح ${titles.length} عناوين بواسطة ${res.brainName} (${res.modelUsed})`,
    });
    return { ok: true, snapshot: updated };
  }

  if (stage === 'script') {
    const prompt = [
      'أنت كاتب سيناريو فيديو باللغة العربية تعمل داخل خط إنتاج برمجي (بدون أي نموذج توليد صور).',
      'التزم بدقة بمرجع الأسلوب البصري والمؤثرات والتوقيت والممنوعات التالية:',
      styleBrief,
      forbiddenBlock,
      writingRef ? `\nمرجع أسلوب الكتابة المطلوب تقليده:\n${writingRef}` : '',
      '',
      `الموضوع المطلوب: ${project.brief.topic || project.title}`,
      `المقاس: ${project.brief.aspectRatio} | المدة المستهدفة: ${project.brief.durationSec} ثانية`,
      `ملاحظات إضافية: ${project.brief.styleNotes || 'التزم بالأسلوب المرجعي بدقة'}`,
      '',
      'أرجع JSON صالحاً فقط يحتوي على:',
      '{"titles":["عنوان 1","عنوان 2","عنوان 3","عنوان 4","عنوان 5"],"script":"نص التعليق الصوتي الكامل مناسب للمدة وجاهز للتسجيل الصوتي مباشرة بدون حشو"}',
    ]
      .filter(Boolean)
      .join('\n');

    const res = await invokeBrainPrompt({ role: 'planner', prompt, maxTokens: 1600 });
    if (!res.ok || !res.text) {
      return {
        ok: false,
        error: res.error || 'فشل توليد السكربت بالعقل المخطط',
        snapshot: getStudioSnapshot(),
      };
    }

    let titles = project.titleSuggestions;
    let scriptText = res.text;
    const match = res.text.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]) as { titles?: unknown; script?: unknown };
        if (Array.isArray(parsed.titles)) {
          titles = parsed.titles.map((t) => String(t)).filter(Boolean).slice(0, 5);
        }
        if (typeof parsed.script === 'string' && parsed.script.trim()) {
          scriptText = parsed.script.trim();
        }
      } catch {
        // Fallback to raw text
      }
    }

    const updated = updateVideoProjectInStore(projectId, {
      currentStage: 'script',
      scriptText,
      titleSuggestions: titles,
      selectedTitle: titles[0] || project.selectedTitle || project.title,
      scriptApproved: false,
      lastBrainOutputNote: `توليد السكربت بواسطة ${res.brainName} (${res.modelUsed})`,
    });

    return { ok: true, snapshot: updated };
  }

  // Stage === 'plan'
  const prompt = [
    'أنت مخرج ومخطط مشاهد (Scene Planner) تعمل بالكود فقط بدون نماذج توليد صور.',
    'التزم التزاماً صارماً بمرجع الأسلوب والخلفيات والشخصيات والممنوعات التالية:',
    styleBrief,
    forbiddenBlock,
    writingRef ? `\nمرجع أسلوب الكتابة:\n${writingRef}` : '',
    '',
    `الفيديو: ${project.selectedTitle || project.title}`,
    `الموضوع: ${project.brief.topic}`,
    `المدة: ${project.brief.durationSec} ثانية | المقاس: ${project.brief.aspectRatio}`,
    `عدد الكلمات الموقّتة المتاحة: ${project.words.length}`,
    `السكربت المعتمد:\n${project.scriptText || '(لم يُكتب سكربت بعد — قسّم الفكرة لمشاهد متسلسلة)'}`,
    '',
    'أرجع JSON صالحاً فقط بشكل مصفوفة داخل كائن:',
    '{"scenes":[{"sceneNumber":1,"startSec":0,"endSec":2.5,"backgroundId":"bg_modern_city","backgroundTitle":"اسم الخلفية","characters":["الراوي"],"props":"عناصر المشهد","spokenText":"الجملة المنطوقة","captionText":"سطر الترجمة المختصر","motionAndTransition":"الحركة والانتقال","sfx":"المؤثر الصوتي"}]}',
  ]
    .filter(Boolean)
    .join('\n');

  const res = await invokeBrainPrompt({ role: 'planner', prompt, maxTokens: 2500 });
  if (!res.ok || !res.text) {
    return {
      ok: false,
      error: res.error || 'فشل توليد خطة المشاهد بالعقل المخطط',
      snapshot: getStudioSnapshot(),
    };
  }

  let scenes: VideoScenePlanItem[] = [];
  const match = res.text.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const parsed = JSON.parse(match[0]) as { scenes?: Array<Record<string, unknown>> };
      if (Array.isArray(parsed.scenes)) {
        scenes = parsed.scenes.map((s, idx) => ({
          sceneNumber: Number(s.sceneNumber) || idx + 1,
          startSec: Number(s.startSec) || 0,
          endSec: Number(s.endSec) || 2,
          backgroundId: String(s.backgroundId || ''),
          backgroundTitle: String(s.backgroundTitle || ''),
          characters: Array.isArray(s.characters) ? s.characters.map(String) : [],
          props: String(s.props || ''),
          spokenText: String(s.spokenText || ''),
          captionText: String(s.captionText || ''),
          motionAndTransition: String(s.motionAndTransition || ''),
          sfx: String(s.sfx || ''),
        }));
      }
    } catch {
      // ignore parse failure below
    }
  }

  if (scenes.length === 0) {
    return {
      ok: false,
      error: `أرجع النموذج نصاً غير قابل للقراءة كخطة مشاهد JSON:\n${res.text.slice(0, 350)}`,
      snapshot: getStudioSnapshot(),
    };
  }

  const updated = updateVideoProjectInStore(projectId, {
    currentStage: 'plan',
    scenes,
    planApproved: false,
    lastBrainOutputNote: `توليد خطة المشاهد (${scenes.length} مشهد) بواسطة ${res.brainName} (${res.modelUsed})`,
  });

  return { ok: true, snapshot: updated };
}

export function exportProjectVideoBundleOnDisk(projectId: string): {
  ok: boolean;
  htmlPath?: string;
  srtPath?: string;
  outputDir?: string;
  error?: string;
  snapshot?: StudioStoreSnapshot;
} {
  const store = loadStudioStore();
  const project = store.projects.find((p) => p.id === projectId);
  if (!project) {
    return { ok: false, error: 'مشروع الفيديو غير موجود' };
  }
  const track = store.tracks.find((t) => t.id === project.trackId);
  if (!track) {
    return { ok: false, error: 'مسار الأسلوب المرتبط غير موجود' };
  }

  try {
    const safeId = sanitizeId(project.id, 'project');
    const outputDir = resolveInsideStudio('projects', safeId, 'output');
    fs.mkdirSync(outputDir, { recursive: true });

    const wordsToUse =
      project.words.length > 0
        ? project.words
        : buildEstimatedWordsFromScript(
            project.scriptText || project.brief.topic,
            project.brief.durationSec
          );
    const scenesToUse =
      project.scenes.length > 0 ? project.scenes : buildDraftScenesFromScript(project, track);

    const hydrated: VideoProductionProject = {
      ...project,
      words: wordsToUse,
      scenes: scenesToUse,
    };

    const htmlPath = path.join(outputDir, 'video-player.html');
    const srtPath = path.join(outputDir, 'subtitles.srt');
    const manifestPath = path.join(outputDir, 'render-manifest.json');

    fs.writeFileSync(htmlPath, buildStandaloneHtmlVideoPlayer(hydrated, track), 'utf8');
    fs.writeFileSync(srtPath, buildSrtSubtitles(hydrated), 'utf8');
    fs.writeFileSync(
      manifestPath,
      JSON.stringify(
        {
          projectId: hydrated.id,
          trackId: track.id,
          trackName: track.name,
          codeOnlyNoImageGen: true,
          aspectRatio: hydrated.brief.aspectRatio,
          resolution:
            hydrated.brief.aspectRatio === '9:16' ? '1080x1920' : '1920x1080',
          durationSec: hydrated.brief.durationSec,
          voicePath: hydrated.voicePath,
          scenesCount: scenesToUse.length,
          wordsCount: wordsToUse.length,
          exportedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      'utf8'
    );

    const updated = updateVideoProjectInStore(projectId, {
      words: wordsToUse,
      scenes: scenesToUse,
      outputHtmlPath: htmlPath,
      outputSrtPath: srtPath,
      lastRenderedAt: new Date().toISOString(),
      lastBrainOutputNote: `تم إنشاء حزمة الفيديو التفاعلية (HTML + SRT + JSON) في مجلد output`,
    });

    return { ok: true, htmlPath, srtPath, outputDir, snapshot: updated };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'تعذر تصدير حزمة الفيديو',
    };
  }
}

export async function renderProjectVideoMp4WithFfmpeg(
  projectId: string,
  toolsData: ToolsStoreData
): Promise<{
  ok: boolean;
  mp4Path?: string;
  error?: string;
  snapshot?: StudioStoreSnapshot;
}> {
  const bundle = exportProjectVideoBundleOnDisk(projectId);
  if (!bundle.ok || !bundle.outputDir) {
    return { ok: false, error: bundle.error || 'تعذر تجهيز ملفات المشروع قبل التصيير' };
  }

  const store = loadStudioStore();
  const project = store.projects.find((p) => p.id === projectId);
  const track = project ? store.tracks.find((t) => t.id === project.trackId) : null;
  if (!project || !track) {
    return { ok: false, error: 'تعذر قراءة المشروع أو الأسلوب' };
  }

  if (toolsData.tools.ffmpeg?.status !== 'working' || !toolsData.tools.ffmpeg.path) {
    return {
      ok: false,
      error: 'أداة FFmpeg غير جاهزة أو لم يتم فحصها بعد — افحصها أو ثبّتها من تبويب «فحص الأدوات».',
      snapshot: getStudioSnapshot(),
    };
  }

  if (!project.voicePath || !fs.existsSync(project.voicePath)) {
    return {
      ok: false,
      error: 'أضف ملف التعليق الصوتي الحقيقي في المرحلة 4 (التعليق الصوتي) أولاً لتصدير ملف MP4.',
      snapshot: getStudioSnapshot(),
    };
  }

  const ffmpegBin = toolsData.tools.ffmpeg.path;
  const mp4Path = path.join(bundle.outputDir, 'video.mp4');
  const size = project.brief.aspectRatio === '9:16' ? '1080x1920' : '1280x720';
  const palette = getStyleAccentPalette(track);
  const bgHex = palette.canvas.replace('#', '0x');

  const args = [
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=${bgHex}:s=${size}:r=30`,
    '-i',
    project.voicePath,
    '-shortest',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    mp4Path,
  ];

  const res = await runExecutable(ffmpegBin, args, { timeoutMs: 120_000 });
  if (!res.ok || !fs.existsSync(mp4Path)) {
    return {
      ok: false,
      error: res.errorMessage || res.stderr || 'فشل إنشاء ملف MP4 عبر FFmpeg',
      snapshot: getStudioSnapshot(),
    };
  }

  const updated = updateVideoProjectInStore(projectId, {
    outputMp4Path: mp4Path,
    lastRenderedAt: new Date().toISOString(),
    lastBrainOutputNote: 'تم تصيير ملف MP4 بالصوت الحقيقي وحفظ ملف الترجمة subtitles.srt',
  });

  return { ok: true, mp4Path, snapshot: updated };
}
