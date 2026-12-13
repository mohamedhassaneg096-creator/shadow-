import type {
  ReferenceStyleSpec,
  SkillAnalysisReport,
  StyleTrack,
  ToolId,
} from './types';

const IMAGE_GEN_KEYWORDS = [
  'flux',
  'midjourney',
  'dall-e',
  'dalle',
  'stable diffusion',
  'sdxl',
  'imagen',
  'comfyui',
  'nano banana',
  'leonardo.ai',
  'ideogram',
  'recraft',
  'generate_image',
  'توليد صور',
  'مولد صور',
];

const TOOL_KEYWORD_MAP: Array<{ id: ToolId; patterns: RegExp[] }> = [
  { id: 'nodejs', patterns: [/\bnode(\.js|js)?\b/i, /\bnpm\b/i, /\bnpx\b/i] },
  { id: 'ffmpeg', patterns: [/\bffmpeg\b/i, /تصدير الفيديو/, /مونتاج/] },
  { id: 'ffprobe', patterns: [/\bffprobe\b/i, /تحليل الفيديو/] },
  { id: 'hyperframes', patterns: [/\bhyperframes\b/i, /\bhtml\b/i, /\bsvg\b/i, /\bcss\b/i] },
  { id: 'manim', patterns: [/\bmanim\b/i] },
  { id: 'auto_editor', patterns: [/\bauto[-_\s]?editor\b/i, /قص الصمت/] },
  { id: 'faster_whisper', patterns: [/\bfaster[-_\s]?whisper\b/i, /\bwhisper\b/i, /تفريغ/] },
  { id: 'whisperx', patterns: [/\bwhisperx\b/i, /توقيت الكلمات/, /word timestamps/i] },
];

function uniqueStrings(list: string[], max = 20): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const clean = item.replace(/^[-*•\d.)\s]+/, '').trim();
    if (!clean || clean.length < 3) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}

function extractBulletLines(lines: string[], headerRegex: RegExp): string[] {
  const captured: string[] = [];
  let inSection = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^#{1,4}\s+/.test(line)) {
      inSection = headerRegex.test(line);
      continue;
    }
    if (inSection && line) {
      if (/^[-*•]\s+|^\d+[.)]\s+/.test(line) || line.length < 220) {
        captured.push(line);
      }
    }
  }
  return captured;
}

export function analyzeSkillFileContent(
  fileName: string,
  content: string,
  baseStyle?: ReferenceStyleSpec
): SkillAnalysisReport {
  const text = (content || '').trim();
  const lower = text.toLowerCase();
  const lines = text.split(/\r?\n/);

  // 1. Detect image-generation model mentions (warn & exclude image-gen rules)
  const imageGenWarnings: string[] = [];
  for (const kw of IMAGE_GEN_KEYWORDS) {
    if (lower.includes(kw)) {
      imageGenWarnings.push(`تم رصد إشارة لنموذج توليد صور: «${kw}» — سيتم استبعاد أي خطوة تعتمد على توليد الصور.`);
    }
  }
  const requiresImageGenModel = imageGenWarnings.length > 0;

  // 2. Detect required local tools
  const requiredTools: ToolId[] = [];
  for (const entry of TOOL_KEYWORD_MAP) {
    if (entry.patterns.some((rx) => rx.test(text))) {
      requiredTools.push(entry.id);
    }
  }
  if (!requiredTools.includes('ffmpeg')) requiredTools.push('ffmpeg');
  if (!requiredTools.includes('ffprobe')) requiredTools.push('ffprobe');

  // 3. Extract title / skill name
  const headingLine = lines.find((l) => /^#\s+/.test(l.trim()));
  let skillName = headingLine
    ? headingLine.replace(/^#+\s*/, '').trim()
    : fileName.replace(/\.(md|txt|json|yaml|yml)$/i, '').trim();
  if (!skillName) skillName = 'أسلوب مستورد من ملف مهارة';

  // 4. Extract hex palette colors
  const hexMatches = Array.from(new Set(text.match(/#[0-9A-Fa-f]{6}\b/g) || [])).slice(0, 12);
  const extractedPalette = hexMatches.map((hex) => ({
    hex: hex.toUpperCase(),
    usage: 'لون مستخرج من ملف المهارة',
  }));

  // 5. Extract forbidden / negative rules & general rules
  const forbiddenLines = [
    ...extractBulletLines(lines, /(ممنوع|محظور|تحذير|تجنب|قواعد صارمة|forbidden|avoid|do not|never|don't|constraints)/i),
    ...lines.filter((l) => /(ممنوع|لا تستخدم|لا تضع|تجنب|never |do not |don't |avoid |must not)/i.test(l)),
  ].filter((l) => !/generate_image|midjourney|flux/i.test(l) || l.includes('ممنوع'));

  const ruleLines = [
    ...extractBulletLines(lines, /(قواعد|الأسلوب|المؤثرات|الحركة|التوقيت|الألوان|rules|style|motion|effects|pacing|transitions)/i),
    ...lines.filter((l) => /^(?:[-*•]|\d+[.)])\s+/.test(l.trim())),
  ];

  const extractedForbidden = uniqueStrings(forbiddenLines, 16);
  const extractedRules = uniqueStrings(ruleLines, 18);

  // Extract motion / timing snippet if present
  const timingMatch = text.match(/(\d+(?:\.\d+)?\s*(?:ث|ثانية|ثوان|s|sec|fps|إطار))/gi);
  const pacingNote = timingMatch
    ? `إشارات التوقيت في الملف: ${Array.from(new Set(timingMatch)).slice(0, 8).join(' · ')}`
    : 'استخرج التوقيت بدقة من طول الصوت الفعلي (2–3 ثوانٍ لكل مشهد عادةً).';

  // Build JSON fallback if user uploaded a JSON style spec directly
  let parsedJsonStyle: Partial<ReferenceStyleSpec> | null = null;
  if (fileName.toLowerCase().endsWith('.json') || text.startsWith('{')) {
    try {
      const obj = JSON.parse(text) as {
        name?: string;
        style?: Partial<ReferenceStyleSpec>;
      };
      if (obj.name && typeof obj.name === 'string') {
        skillName = obj.name.trim();
      }
      if (obj.style && typeof obj.style === 'object') {
        parsedJsonStyle = obj.style;
      }
    } catch {
      // treat as plain text/markdown
    }
  }

  const aspectRatio: '16:9' | '9:16' = /9\s*:\s*16|vertical|عمودي|shorts|reels|tiktok/i.test(text)
    ? '9:16'
    : baseStyle?.videoSpecs.aspectRatio || '16:9';

  const mergedStyle: ReferenceStyleSpec = {
    videoSpecs: parsedJsonStyle?.videoSpecs || {
      aspectRatio,
      resolution: aspectRatio === '9:16' ? '1080×1920' : '1920×1080',
      fps: 30,
      sampleDurationSec: 30,
    },
    generalConcept:
      parsedJsonStyle?.generalConcept ||
      `أسلوب مستورد من ملف المهارة «${fileName}» (يعمل بالكود بدون نموذج توليد صور). ${
        extractedRules.slice(0, 3).join(' · ') || text.slice(0, 260).replace(/\s+/g, ' ')
      }`,
    visualLook: parsedJsonStyle?.visualLook || {
      drawingStyle:
        extractedRules.find((r) => /رسم|2d|vector|svg|css|canvas|flat|خط|حدود/i.test(r)) ||
        baseStyle?.visualLook.drawingStyle ||
        'رسم برمجي مسطّح (SVG/HTML/CSS) بدون توليد صور.',
      lightingAndColors:
        extractedRules.find((r) => /إضاء|لون|تباين|color|light|glow/i.test(r)) ||
        baseStyle?.visualLook.lightingAndColors ||
        'ألوان واضحة ومتباينة مستخرجة من ملف المهارة.',
      depthLayers:
        extractedRules.find((r) => /طبق|عمق|blur|تمويه|خلفية|layer/i.test(r)) ||
        baseStyle?.visualLook.depthLayers ||
        'خلفية + طبقة وسطى + شخصيات وعناصر في المقدمة.',
      composition:
        baseStyle?.visualLook.composition ||
        `مقاس ${aspectRatio} مع إبقاء النصوص في منطقة آمنة بعيداً عن الوجوه.`,
    },
    characters: parsedJsonStyle?.characters || baseStyle?.characters || {
      designRules: 'شخصيات بسيطة وثابتة مرسومة بالكود (بدون توليد صور).',
      consistencyRule: 'ثبات كامل في الملامح والألوان والملابس عبر كل المشاهد.',
      examples: [],
    },
    backgrounds: parsedJsonStyle?.backgrounds || baseStyle?.backgrounds || [],
    motionAndEditing: parsedJsonStyle?.motionAndEditing || {
      movementType:
        extractedRules.find((r) => /حركة|تحريك|motion|anim|pop|zoom|pan/i.test(r)) ||
        baseStyle?.motionAndEditing.movementType ||
        'تحريك كود سلس (Zoom / Pan / Pop / Cutout).',
      speedAndPacing: pacingNote,
      transitions:
        extractedRules.find((r) => /انتقال|swipe|blur|fade|cut|transition/i.test(r)) ||
        baseStyle?.motionAndEditing.transitions ||
        'انتقالات سريعة متزامنة مع إيقاع الصوت.',
      sceneExamples: baseStyle?.motionAndEditing.sceneExamples || [],
    },
    hudOverlay: parsedJsonStyle?.hudOverlay || baseStyle?.hudOverlay || {
      liveBadge: 'حسب المرجع المستورد',
      narratorWindow: 'اختياري حسب المرجع',
      narratorSmallBadge: '',
      watermark: 'اختياري',
      captionBar: 'سطر واحد واضح أسفل الشاشة مع إبراز الكلمة المنطوقة.',
      nameAndBioCards: 'بطاقات تعريف واضحة عند ظهور الشخصيات.',
      scenePopups: 'عناصر ومؤثرات متزامنة مع نقاط الكلام المهمة.',
    },
    typography: parsedJsonStyle?.typography || baseStyle?.typography || {
      fontEstimate: 'Cairo أو Tajawal عريض',
      direction: 'RTL (من اليمين لليسار)',
      diacritics: 'عند الحاجة فقط لتوضيح النطق',
      maxCaptionLines: 1,
      readabilityNotes: 'تباين عالٍ مع خلفية شبه شفافة للترجمة.',
    },
    palette:
      parsedJsonStyle?.palette && parsedJsonStyle.palette.length > 0
        ? parsedJsonStyle.palette
        : extractedPalette.length > 0
          ? extractedPalette
          : baseStyle?.palette || [],
    forbidden:
      parsedJsonStyle?.forbidden && parsedJsonStyle.forbidden.length > 0
        ? parsedJsonStyle.forbidden
        : uniqueStrings(
            [
              'ممنوع استخدام أي نموذج توليد صور (Image Generation) — الاعتماد على الكود والأصول المتجهة فقط.',
              ...extractedForbidden,
            ],
            16
          ),
    pendingAndEstimates: [
      `تم استيراد المهارة من الملف: ${fileName}`,
      `الأدوات المطلوبة المكتشفة: ${requiredTools.join(', ')}`,
      ...(requiresImageGenModel
        ? ['تم استبعاد الخطوات المعتمدة على توليد الصور لإبقاء الأسلوب قابلاً للتنفيذ بالكود فقط.']
        : ['الأسلوب يعمل بالكود بالكامل بدون حاجة لموديل توليد صور.']),
    ],
  };

  const suggestedTrack: Omit<StyleTrack, 'id' | 'createdAt' | 'updatedAt'> = {
    name: skillName,
    description: requiresImageGenModel
      ? `مستورد من ${fileName} (تم عزل الأجزاء البرمجية فقط واستبعاد توليد الصور)`
      : `مستورد من ${fileName} — جاهز للعمل بالـAPI والكود بدون توليد صور`,
    sourceType: 'manual',
    requiredTools,
    codeOnlyNoImageGen: true,
    referenceVideo: null,
    style: mergedStyle,
  };

  return {
    fileName,
    skillName,
    requiresImageGenModel,
    imageGenWarnings,
    requiredTools,
    extractedRules,
    extractedForbidden,
    extractedPalette,
    rawExcerpt: text.slice(0, 1200),
    suggestedTrack,
  };
}
