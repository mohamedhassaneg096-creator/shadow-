import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { invokeBrainPrompt } from './brains';
import { runExecutable } from './execSafe';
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

interface StudioStoreFile {
  version: 1;
  tracks: StyleTrack[];
  projects: VideoProductionProject[];
  activeTrackId: string;
  activeProjectId: string | null;
}

const BUILTIN_STYLE_1_ID = 'style_1_news_avatar_cartoon_2d';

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

export function createBuiltinStyle1Track(): StyleTrack {
  const now = new Date().toISOString();
  const style: ReferenceStyleSpec = {
    videoSpecs: {
      aspectRatio: '16:9',
      resolution: '1948×1080',
      fps: 30,
      sampleDurationSec: 10,
    },
    generalConcept:
      'فيديو كرتوني 2D بسيط بأسلوب شخصيات الأفاتار (قريب من Bitmoji)، يدور في شوارع ومكاتب ومولات مدينة عربية ملونة، مع طابع تغطية إخبارية مباشرة عبر نافذة راوٍ في الزاوية وشارة «مباشر».',
    visualLook: {
      drawingStyle:
        'رسم ثنائي الأبعاد مسطّح (Flat 2D Vector). حدود خارجية رفيعة داكنة بنية (#3A2A22) بسمك ~2px على دقة 1080p. تظليل ناعم وبسيط بالوجه والملابس بدون خامات أو تدرجات واقعية.',
      lightingAndColors:
        'إضاءة نهارية مشرقة وألوان مشبعة وحيوية. ظل أرضي ناعم دائري تحت الأقدام فقط. تغير بسيط بدرجة الإضاءة عند غلق المكان («مغلق»).',
      depthLayers:
        '3 طبقات ثابتة: الخلفية البعيدة (سماء وأبراج وغيوم مسطحة) · الطبقة الوسطى (واجهات مبانٍ ومقاعد وديكور) · المقدمة (الشخصيات والأشياء التفاعلية). عزل بسيط للخلفية في اللقطات القريبة بتمويه ~20-25px.',
      composition:
        'أفقي 16:9. الشخصيات تحتل نصف الشاشة إلى ثلثيها، والكتابة تتركز حصراً في الثلث السفلي دون تداخل مع الوجوه.',
    },
    characters: {
      designRules:
        'رأس كبير نسبياً (~ربع طول الجسم) وجسم نحيف وبسيط. أطراف رفيعة وأصابع مرسومة بخطوط مبسطة. عيون كبيرة معبّرة بلمعة بيضاء وحواجب عريضة تتحرك حسب الانفعال.',
      consistencyRule:
        'كل شخصية تحافظ على نفس الشكل والملامح والملابس تماماً في كل المشاهد بدون تبديل عشوائي.',
      examples: [
        {
          name: 'المدير',
          role: 'رجل أعمال / مدير متفاجئ',
          appearance: 'رأس أصلع، لحية خفيفة وشنب، بدلة كحلية وربطة عنق حمراء.',
          expressions: 'عيون واسعة وفم مفتوح للصدمة أو الفرح عند صعود الأرباح.',
          appearsIn: 'مشهد المكتب والمشاهد الإدارية',
        },
        {
          name: 'راعي البقالة',
          role: 'بائع / صاحب محل صغير',
          appearance: 'مريول أخضر فوق تيشيرت أبيض، شعر رمادي قصير.',
          expressions: 'عبوس وخد متورد مع عقد الحاجبين.',
          appearsIn: 'مشهد شارع الحارة وأمام البقالة',
        },
        {
          name: 'نورة',
          role: 'متفاعلة / رائدة أعمال',
          appearance: 'شعر بني مربوط للخلف، توب وردي/عنابي، ملامح معبّرة.',
          expressions: 'ذراع مرفوعة، تفاجؤ أو تحية.',
          appearsIn: 'مشهد المول الفاخر واللقطة التعريفية',
        },
        {
          name: 'الجمهور في الخلفية',
          role: 'عناصر خلفية غير متكلمة',
          appearance: 'شخصيات بملابس كاجوال أو ثوب أبيض وشماغ، بلون أهدأ بدون ملامح معقدة.',
          expressions: 'وقوف أو حركة خفيفة في الخلفية فقط.',
          appearsIn: 'مشهد البداية والشارع',
        },
        {
          name: 'الراوي',
          role: 'معلّق ومقدّم الخبر (ثابت في نافذة الزاوية)',
          appearance: 'قبعة، جاكيت برتقالي وفانلة بيضاء، سماعة/ميكروفون احترافي.',
          expressions: 'حركة فم وحواجب متزامنة مع السرد الصوتي.',
          appearsIn: 'دائرة النافذة العليا يميناً في جميع المشاهد',
        },
      ],
    },
    backgrounds: [
      {
        id: 'bg_modern_city',
        title: '1. مدينة حديثة',
        description:
          'رصيف أمامي بالرمادي الفاتح، واجهات محلات حديثة بالفيروزي والأصفر والأزرق ومكتوب عليها بوضوح (مول / مطعم).',
        elements: 'مقعد خشبي برتقالي، أشجار خضراء مدوّرة، سماء وأبراج زجاجية بعيدة.',
      },
      {
        id: 'bg_office',
        title: '2. مكتب شركة',
        description:
          'جدران بيج فاتح ونافذة كبيرة تطل على ناطحات سحاب. أرضية خشب فاتح متقاطع.',
        elements: 'طاولة كمبيوتر وكرسي مكتب، طاولة قهوة، لوحة جدارية برسم جبال وشمس.',
      },
      {
        id: 'bg_neighborhood',
        title: '3. شارع الحارة',
        description:
          'بقالة خضراء بعنوان «بقالة» ولافتة محل «مغلق» عند الحدث، وحائط طوب برتقالي على اليسار.',
        elements: 'نباتات مزروعة في أصص، صناديق خضروات، واجهات عربية مألوفة.',
      },
      {
        id: 'bg_luxury_mall',
        title: '4. مول فاخر',
        description:
          'متاجر فخمة، أرضية مبلّطة، أعمدة إضاءة، ومحلات بلافتات مثل «مجوهرات» ومطاعم.',
        elements: 'ديكور مول حديث، أبواب زجاجية وعلامات تجارية ملونة.',
      },
    ],
    motionAndEditing: {
      movementType:
        'تحريك بنظام القطع المفصلية (Cutout Animation): حركات رأس وذراع سريعة، وتنفّس مستمر خفيف بتكبير 1.00 ↔ 1.02 كل ~1.5 ثانية.',
      speedAndPacing:
        'كارتون حيوي وسريع الإيقاع؛ تغيير المشهد كل 2 إلى 3 ثوانٍ تقريباً (مثل: قطع عند 1.8ث، 5.6ث، 7.9ث في مقطع 10 ثوانٍ).',
      transitions:
        'انتقال سريع بتمويه حركي أفقي (Swipe Motion Blur 0.2s-0.3s)، مع تحديث الوقت على الساعة من «07:04» إلى «07:07»، وظهور البطاقات بنظام Pop (80% ← 105% ← 100%).',
      sceneExamples: [
        {
          sceneNumber: 1,
          timeRange: '0.0s – 1.8s',
          description: 'المدينة الحديثة: تكبير بطيء للجمهور وتمرير أفقي مع صوت الراوي.',
        },
        {
          sceneNumber: 2,
          timeRange: '1.8s – 3.9s',
          description: 'المكتب: المدير يدور ويصرخ من الصدمة، لافتة خضراء +$1,000,000 تنط للأعلى وتتوهج.',
        },
        {
          sceneNumber: 3,
          timeRange: '3.9s – 5.6s',
          description: 'المكتب (تقريب): ظهور المدير من خلف الجدار مع انزلاق سريع لصورة هاتف.',
        },
        {
          sceneNumber: 4,
          timeRange: '5.6s – 7.9s',
          description: 'الحارة: البقالة واللافتة تنعكس إلى «مغلق» مع تغميق بسيط وتنهد الشخصية.',
        },
        {
          sceneNumber: 5,
          timeRange: '7.9s – 10.0s',
          description: 'المول الفاخر: نورة تحيّي بذراعها وظهور شريط اسم مائل (-3°) وبطاقة تعريف.',
        },
      ],
    },
    hudOverlay: {
      liveBadge:
        'الزاوية العليا يساراً (x: 1.5% إلى 26%, y: 2.5% إلى 7.5%): نقطة حمراء + كلمة «مباشر» + موقع مثل «الرياض» + الساعة «07:04» ثم «07:07».',
      narratorWindow:
        'الزاوية العليا يميناً (قطر ~13% من العرض، مركز cx: 91%, cy: 16%): دائرة بإطار برتقالي ذهبي بداخلها الراوي، تحتها شريط أصفر «الراوي» وأيقونة موجة صوتية خضراء تتحرك.',
      narratorSmallBadge:
        'أعلى الحافة السفلية يميناً (x: 85%, y: 85%): شريط صغير بكلمة «الراوي».',
      watermark: 'الزاوية السفلى يساراً (x: 3%, y: 94%): علامة مائية بيضاء صغيرة «لو».',
      captionBar:
        'أسفل الشاشة بالمنتصف (y: 92%, ارتفاع ~4.5%): سطر واحد أبيض بخلفية داكنة شبه شفافة؛ الكلمة المنطوقة يحيط بها صندوق برتقالي ذهبي متحرك لحظة نطقها.',
      nameAndBioCards:
        'بطاقة الاسم: مستطيل أصفر بزوايا دائرية مائل ~(-3°) مع ظل ناعم (مثال: «نورة»). بطاقة التعريف: خلفية داكنة مستطيلة بنص أبيض (مثال: «صاحبة براند في الرياض»).',
      scenePopups:
        'الأرباح «+$1,000,000»: لوح أخضر متوهج مع لافتة اسم «الراشد» أعلى الشاشة · الترقية/الملاحظات: صندوق أخضر · إغلاق المحل: لافتة حمراء «مغلق».',
    },
    typography: {
      fontEstimate: 'Cairo أو Tajawal عريض بزوايا مدوّرة (تقدير بصري قيد المعايرة)',
      direction: 'RTL (من اليمين لليسار) واضح في كل اللافتات والترجمة',
      diacritics: 'مستخدمة لتوضيح النطق عند الحاجة (مثل: قَفَّل)',
      maxCaptionLines: 1,
      readabilityNotes: 'أقصى عرض للترجمة ~75% من عرض الشاشة؛ حواف واضحة تمنع تداخل النص مع الخلفية.',
    },
    palette: [
      { hex: '#3CC8C0', usage: 'جدار ومبنى المحل الفيروزي' },
      { hex: '#8FD8F0', usage: 'السماء والنافذة الزجاجية' },
      { hex: '#F2C265', usage: 'أصفر/ذهبي مائل لوجوه المباني' },
      { hex: '#F6E3B4', usage: 'جدار المكتب الداخلي' },
      { hex: '#2E9B5F', usage: 'واجهة البقالة والأشجار وبطاقة الربح' },
      { hex: '#1E6B45', usage: 'توهج لوح +$1,000,000 وشارة الترقية' },
      { hex: '#D8353F', usage: 'نقطة «مباشر»، لافتة «مغلق»، ربطة العنق' },
      { hex: '#F5C518', usage: 'بطاقات الأسماء الصفراء وشريط الراوي' },
      { hex: '#2F6FD1', usage: 'الأزرق الفاقع للمتاجر والمباني' },
      { hex: '#E24C8A', usage: 'تفاصيل واجهات المطعم والمول' },
      { hex: '#F28C28', usage: 'مقعد، جاكيت الراوي، وإطار الكلمة المنطوقة' },
      { hex: '#1E2F5C', usage: 'بدلة المدير الكحلية' },
      { hex: '#3A2A22', usage: 'لون الخطوط الخارجية الداكنة (Outlines)' },
      { hex: '#FFFFFF', usage: 'النصوص واللافتات البيضاء' },
      { hex: '#1A1A1A', usage: 'خلفيات شرائط النصوص والترجمة شبه الشفافة' },
    ],
    forbidden: [
      'عدم استخدام أسلوب واقعي أو صور حقيقية أو مجسمات ثلاثية الأبعاد 3D.',
      'عدم تغيير شكل أو ملابس أي شخصية بين المشاهد.',
      'عدم زيادة الترجمة عن سطر واحد أسفل الشاشة أو تغطية المساحة بالألوان الداكنة الكئيبة.',
      'عدم الانتقال المفاجئ بدون تمويه الحركة الأفقي (Motion Blur).',
      'عدم وضع أي عنصر أو نص فوق وجه الشخصية الرئيسية.',
    ],
    pendingAndEstimates: [
      'الصوت والموسيقى والمؤثرات الصوتية: لم يتم تحليل الصوت بعد — يتطلب فحصاً سمعياً للمرجع لإكمال مواصفات الخلفية الموسيقية والـ SFX.',
      'قيم تقريبية بانتظار المعايرة بالرندر: نوع الخط الدقيق، درجات الألوان المسحوبة بصرياً، ومدد الانتقال بالملّي ثانية.',
    ],
  };

  return {
    id: BUILTIN_STYLE_1_ID,
    name: 'أسلوب 1: كرتون أفاتار إخباري 2D',
    description:
      'المرجع الأساسي المستخرج لفيديو مدينة عربية كرتونية 2D بأسلوب البث المباشر ونافذة الراوي (16:9 · 1080p · 30fps).',
    sourceType: 'builtin',
    createdAt: now,
    updatedAt: now,
    referenceVideo: null,
    style,
  };
}

function loadStudioStore(): StudioStoreFile {
  const filePath = getStudioFilePath();
  if (!fs.existsSync(filePath)) {
    const style1 = createBuiltinStyle1Track();
    const initial: StudioStoreFile = {
      version: 1,
      tracks: [style1],
      projects: [],
      activeTrackId: style1.id,
      activeProjectId: null,
    };
    saveStudioStore(initial);
    return initial;
  }

  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StudioStoreFile>;
    let tracks = Array.isArray(parsed.tracks) ? parsed.tracks : [];
    if (tracks.length === 0) {
      tracks = [createBuiltinStyle1Track()];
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

    return {
      version: 1,
      tracks,
      projects,
      activeTrackId,
      activeProjectId,
    };
  } catch {
    const style1 = createBuiltinStyle1Track();
    return {
      version: 1,
      tracks: [style1],
      projects: [],
      activeTrackId: style1.id,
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
    },
    scriptText: '',
    titleSuggestions: [],
    selectedTitle: '',
    scriptApproved: false,
    voicePath: null,
    voiceMode: 'unset',
    words: [],
    scenes: [],
    planApproved: false,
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

export function buildStylePromptText(track: StyleTrack): string {
  const s = track.style;
  return [
    `=== مرجع أسلوب الإنتاج: ${track.name} ===`,
    `المقاسات التقنية: ${s.videoSpecs.aspectRatio} · ${s.videoSpecs.resolution} · ${s.videoSpecs.fps} fps`,
    '',
    `0. الفكرة العامة:\n${s.generalConcept}`,
    '',
    `1. الصورة العامة والطبقات:\n- الرسم: ${s.visualLook.drawingStyle}\n- الإضاءة والألوان: ${s.visualLook.lightingAndColors}\n- العمق: ${s.visualLook.depthLayers}\n- التكوين: ${s.visualLook.composition}`,
    '',
    `2. الشخصيات (مع الثبات التام):\n- القاعدة: ${s.characters.designRules}\n- الثبات: ${s.characters.consistencyRule}\n${s.characters.examples.map((c) => `  • ${c.name} (${c.role}): ${c.appearance} | الانفعالات: ${c.expressions}`).join('\n')}`,
    '',
    `3. الخلفيات:\n${s.backgrounds.map((b) => `  • ${b.title}: ${b.description} (${b.elements})`).join('\n')}`,
    '',
    `4. الحركة والمونتاج:\n- التحريك: ${s.motionAndEditing.movementType}\n- الإيقاع: ${s.motionAndEditing.speedAndPacing}\n- الانتقالات: ${s.motionAndEditing.transitions}`,
    '',
    `5. طبقة الواجهة الثابتة (HUD):\n- مباشر: ${s.hudOverlay.liveBadge}\n- نافذة الراوي: ${s.hudOverlay.narratorWindow}\n- الشريط السفلي: ${s.hudOverlay.captionBar}\n- البطاقات: ${s.hudOverlay.nameAndBioCards}\n- اللافتات: ${s.hudOverlay.scenePopups}`,
    '',
    `6. الخطوط:\n${s.typography.fontEstimate} | ${s.typography.direction} | التشكيل: ${s.typography.diacritics} | سطر أقصى: ${s.typography.maxCaptionLines}`,
    '',
    `7. لوحة الألوان:\n${s.palette.map((c) => `  ${c.hex}: ${c.usage}`).join('\n')}`,
    '',
    `8. الممنوعات:\n${s.forbidden.map((f) => `  ✗ ${f}`).join('\n')}`,
    '',
    `9. ملاحظات قيد المعايرة:\n${s.pendingAndEstimates.map((n) => `  - ${n}`).join('\n')}`,
  ].join('\n');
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

export async function generateProjectStageWithBrain(
  projectId: string,
  stage: 'script' | 'plan'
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

  if (stage === 'script') {
    const prompt = [
      'أنت كاتب سيناريو فيديو قصير/متوسط باللغة العربية وفق المرجع التالي فقط.',
      styleBrief,
      '',
      `الموضوع المطلوب: ${project.brief.topic || project.title}`,
      `المقاس: ${project.brief.aspectRatio} | المدة المستهدفة: ${project.brief.durationSec} ثانية`,
      `ملاحظات إضافية: ${project.brief.styleNotes || 'التزم بالأسلوب المرجعي بدقة'}`,
      '',
      'أرجع JSON صالحاً فقط يحتوي على:',
      '{"titles":["عنوان 1","عنوان 2","عنوان 3","عنوان 4","عنوان 5"],"script":"نص التعليق الصوتي الكامل مناسب للمدة وبدون حشو"}',
    ].join('\n');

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
    'أنت مخرج ومخطط مشاهد (Scene Planner). التزم التزاماً صارماً بمرجع الأسلوب والخلفيات والشخصيات التالية:',
    styleBrief,
    '',
    `الفيديو: ${project.selectedTitle || project.title}`,
    `الموضوع: ${project.brief.topic}`,
    `المدة: ${project.brief.durationSec} ثانية | المقاس: ${project.brief.aspectRatio}`,
    `السكربت المعتمد:\n${project.scriptText || '(لم يُكتب سكربت بعد — قسّم الفكرة لمشاهد متسلسلة)'}`,
    '',
    'أرجع JSON صالحاً فقط بشكل مصفوفة داخل كائن:',
    '{"scenes":[{"sceneNumber":1,"startSec":0,"endSec":2.5,"backgroundId":"bg_modern_city","backgroundTitle":"اسم الخلفية","characters":["الراوي"],"props":"عناصر المشهد","spokenText":"الجملة المنطوقة","captionText":"سطر الترجمة المختصر","motionAndTransition":"الحركة والانتقال","sfx":"المؤثر الصوتي"}]}',
  ].join('\n');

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
