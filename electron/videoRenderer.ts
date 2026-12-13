import type {
  StyleTrack,
  VideoProductionProject,
  VideoScenePlanItem,
  VideoWordItem,
} from './types';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatSrtTimestamp(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  const p = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${p(hours)}:${p(minutes)}:${p(seconds)},${p(Math.min(999, ms), 3)}`;
}

/**
 * Computes deterministic word timings from script text and target duration.
 * Used when the user wants an immediate timing draft before running local Whisper alignment.
 */
export function buildEstimatedWordsFromScript(
  scriptText: string,
  durationSec: number
): VideoWordItem[] {
  const cleaned = scriptText
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return [];
  const tokens = cleaned.split(' ').filter(Boolean);
  const safeDuration = Math.max(3, Number.isFinite(durationSec) ? durationSec : 30);
  const totalWeight = tokens.reduce((acc, w) => acc + Math.max(2, w.length), 0);
  let cursor = 0;

  return tokens.map((word, idx) => {
    const weight = Math.max(2, word.length);
    const slice = (weight / Math.max(1, totalWeight)) * safeDuration;
    const start = Math.round(cursor * 100) / 100;
    const end =
      idx === tokens.length - 1
        ? Math.round(safeDuration * 100) / 100
        : Math.round((cursor + slice) * 100) / 100;
    cursor += slice;
    return { word, start, end: Math.max(start + 0.08, end) };
  });
}

/**
 * Builds a deterministic draft scene plan directly from script sentences, word timings,
 * and the active style track's backgrounds and characters (zero image-generation models).
 */
export function buildDraftScenesFromScript(
  project: VideoProductionProject,
  track: StyleTrack
): VideoScenePlanItem[] {
  const rawScript = (project.scriptText || project.brief.topic || project.title || '').trim();
  if (!rawScript) return [];

  const sentences = rawScript
    .split(/(?<=[.!?؟])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const chunks = sentences.length > 0 ? sentences : [rawScript];
  const targetDuration = Math.max(
    4,
    project.words.length > 0
      ? project.words[project.words.length - 1].end
      : project.brief.durationSec || 30
  );
  const backgrounds =
    track.style.backgrounds.length > 0
      ? track.style.backgrounds
      : [
          {
            id: 'bg_main',
            title: 'المشهد الرئيسي',
            description: track.description,
            elements: '',
          },
        ];
  const characters = track.style.characters.examples.map((c) => c.name);
  const perScene = targetDuration / chunks.length;

  return chunks.map((text, idx) => {
    const bg = backgrounds[idx % backgrounds.length];
    const startSec = Math.round(idx * perScene * 100) / 100;
    const endSec =
      idx === chunks.length - 1
        ? Math.round(targetDuration * 100) / 100
        : Math.round((idx + 1) * perScene * 100) / 100;
    const captionWords = text.split(/\s+/).filter(Boolean);
    const captionText =
      captionWords.length > 7 ? `${captionWords.slice(0, 7).join(' ')}...` : text;
    const activeChar = characters.length > 0 ? [characters[idx % characters.length]] : ['الراوي'];

    return {
      sceneNumber: idx + 1,
      startSec,
      endSec: Math.max(startSec + 0.5, endSec),
      backgroundId: bg.id,
      backgroundTitle: bg.title,
      characters: activeChar,
      props: bg.elements || 'عناصر المشهد الكرتونية بالكود',
      spokenText: text,
      captionText,
      motionAndTransition:
        idx === 0
          ? 'دخول مباشر مع تقريب خفيف للكاميرا'
          : 'انتقال سحب سريع بتمويه حركي (Motion Blur)',
      sfx: idx === 0 ? 'نبضة افتتاحية خفيفة' : 'صوت سحب انتقالي (Whoosh)',
    };
  });
}

/**
 * Generates standard SRT subtitles from words (grouped into concise single-line captions)
 * or falls back to the scene plan timings.
 */
export function buildSrtSubtitles(project: VideoProductionProject): string {
  const blocks: string[] = [];

  if (project.words.length > 0) {
    const maxWordsPerLine = 6;
    for (let i = 0; i < project.words.length; i += maxWordsPerLine) {
      const group = project.words.slice(i, i + maxWordsPerLine);
      const start = group[0].start;
      const end = group[group.length - 1].end;
      const text = group.map((w) => w.word).join(' ');
      blocks.push(
        `${blocks.length + 1}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${text}`
      );
    }
    return `${blocks.join('\n\n')}\n`;
  }

  for (const scene of project.scenes) {
    const text = (scene.captionText || scene.spokenText || '').trim();
    if (!text) continue;
    blocks.push(
      `${blocks.length + 1}\n${formatSrtTimestamp(scene.startSec)} --> ${formatSrtTimestamp(scene.endSec)}\n${text}`
    );
  }
  return blocks.length > 0 ? `${blocks.join('\n\n')}\n` : '';
}

export function getStyleAccentPalette(track: StyleTrack): {
  canvas: string;
  surface: string;
  accent: string;
  highlight: string;
  live: string;
  text: string;
} {
  const hexes = track.style.palette.map((p) => p.hex).filter((h) => /^#[0-9a-fA-F]{3,8}$/.test(h));
  return {
    canvas: hexes[0] || '#0F172A',
    surface: hexes[1] || '#1E293B',
    accent: hexes[2] || '#F28C28',
    highlight: hexes[3] || '#F5C518',
    live: '#D8353F',
    text: '#FFFFFF',
  };
}

/**
 * Generates a complete, standalone, pure-code (HTML + CSS + SVG + JS) animated video player
 * using zero external assets or image-generation models.
 */
export function buildStandaloneHtmlVideoPlayer(
  project: VideoProductionProject,
  track: StyleTrack
): string {
  const scenes =
    project.scenes.length > 0 ? project.scenes : buildDraftScenesFromScript(project, track);
  const words =
    project.words.length > 0
      ? project.words
      : buildEstimatedWordsFromScript(project.scriptText || project.brief.topic, project.brief.durationSec);
  const totalDuration = Math.max(
    4,
    scenes.length > 0 ? scenes[scenes.length - 1].endSec : project.brief.durationSec || 30
  );
  const palette = getStyleAccentPalette(track);
  const isVertical = project.brief.aspectRatio === '9:16';
  const titleText = project.selectedTitle || project.title || 'فيديو جديد';

  const safeDataJson = JSON.stringify({
    title: titleText,
    trackName: track.name,
    aspectRatio: project.brief.aspectRatio,
    totalDuration,
    scenes,
    words,
    palette,
  }).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(titleText)} — VideoStudio</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: #0B0F17;
      color: #F1F5F9;
      font-family: system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 20px;
      gap: 16px;
    }
    .stage-wrap {
      position: relative;
      width: 100%;
      max-width: ${isVertical ? '380px' : '960px'};
      aspect-ratio: ${isVertical ? '9 / 16' : '16 / 9'};
      border-radius: 16px;
      overflow: hidden;
      border: 1px solid rgba(148, 163, 184, 0.25);
      background: ${palette.canvas};
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);
    }
    svg.backdrop {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
    }
    .hud-live {
      position: absolute;
      top: 16px;
      left: 16px;
      background: rgba(15, 23, 42, 0.88);
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 999px;
      padding: 6px 14px;
      font-size: 13px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }
    .live-dot {
      width: 9px;
      height: 9px;
      border-radius: 999px;
      background: ${palette.live};
    }
    .hud-narrator {
      position: absolute;
      top: 16px;
      right: 16px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
    }
    .narrator-ring {
      width: 66px;
      height: 66px;
      border-radius: 999px;
      border: 3px solid ${palette.accent};
      background: ${palette.surface};
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
      font-weight: 700;
      color: #fff;
    }
    .narrator-tag {
      background: ${palette.highlight};
      color: #111827;
      font-size: 11px;
      font-weight: 800;
      padding: 2px 10px;
      border-radius: 6px;
    }
    .scene-card {
      position: absolute;
      inset-inline: 8%;
      top: 30%;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 10px;
      transition: opacity 0.25s ease, transform 0.35s ease;
    }
    .scene-title {
      background: ${palette.highlight};
      color: #111827;
      font-weight: 800;
      font-size: ${isVertical ? '18px' : '24px'};
      padding: 6px 18px;
      border-radius: 10px;
      transform: rotate(-1.5deg);
    }
    .scene-props {
      background: rgba(11, 15, 23, 0.72);
      border: 1px solid rgba(255, 255, 255, 0.14);
      color: #E2E8F0;
      font-size: 13px;
      padding: 8px 16px;
      border-radius: 10px;
      max-width: 85%;
    }
    .caption-bar {
      position: absolute;
      bottom: 18px;
      left: 50%;
      transform: translateX(-50%);
      max-width: 90%;
      background: rgba(11, 15, 23, 0.9);
      border: 1px solid rgba(255, 255, 255, 0.15);
      border-radius: 10px;
      padding: 10px 18px;
      font-size: ${isVertical ? '16px' : '20px'};
      font-weight: 700;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      text-align: center;
    }
    .word-active {
      color: ${palette.highlight};
      border: 2px solid ${palette.accent};
      border-radius: 6px;
      padding: 0 6px;
      margin: 0 2px;
      display: inline-block;
    }
    .watermark {
      position: absolute;
      bottom: 20px;
      left: 18px;
      font-size: 14px;
      font-weight: 800;
      color: rgba(255, 255, 255, 0.8);
    }
    .controls {
      width: 100%;
      max-width: ${isVertical ? '380px' : '960px'};
      background: #111827;
      border: 1px solid #1E293B;
      border-radius: 12px;
      padding: 12px 16px;
      display: flex;
      align-items: center;
      gap: 12px;
    }
    button {
      background: #2563EB;
      color: #fff;
      border: 0;
      border-radius: 8px;
      padding: 8px 16px;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
    }
    input[type="range"] {
      flex: 1;
      accent-color: #2563EB;
    }
    .time {
      font-variant-numeric: tabular-nums;
      font-size: 13px;
      color: #CBD5E1;
      min-width: 96px;
      text-align: left;
      direction: ltr;
    }
  </style>
</head>
<body>
  <div class="stage-wrap" id="stage">
    <svg class="backdrop" viewBox="0 0 1280 720" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="skyGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${palette.canvas}" />
          <stop offset="100%" stop-color="${palette.surface}" />
        </linearGradient>
      </defs>
      <rect width="1280" height="720" fill="url(#skyGrad)" />
      <g opacity="0.2">
        <rect x="60" y="340" width="170" height="380" rx="8" fill="#FFFFFF" />
        <rect x="260" y="250" width="210" height="470" rx="8" fill="#FFFFFF" />
        <rect x="520" y="310" width="190" height="410" rx="8" fill="#FFFFFF" />
        <rect x="760" y="220" width="230" height="500" rx="8" fill="#FFFFFF" />
        <rect x="1030" y="330" width="180" height="390" rx="8" fill="#FFFFFF" />
      </g>
      <rect x="0" y="590" width="1280" height="130" fill="#0B0F17" opacity="0.55" />
    </svg>

    <div class="hud-live">
      <span class="live-dot"></span>
      <span id="liveText">مباشر · ${escapeHtml(track.name)}</span>
    </div>

    <div class="hud-narrator">
      <div class="narrator-ring" id="charLabel">الراوي</div>
      <div class="narrator-tag">الراوي</div>
    </div>

    <div class="scene-card" id="sceneCard">
      <div class="scene-title" id="sceneTitle">${escapeHtml(titleText)}</div>
      <div class="scene-props" id="sceneProps">${escapeHtml(project.brief.topic || '')}</div>
    </div>

    <div class="watermark">لو</div>
    <div class="caption-bar" id="captionBar">${escapeHtml(titleText)}</div>
  </div>

  <div class="controls">
    <button id="playBtn">تشغيل</button>
    <input id="scrubber" type="range" min="0" max="${totalDuration}" step="0.05" value="0" />
    <span class="time" id="timeLabel">0.0 / ${totalDuration.toFixed(1)}s</span>
  </div>

  <script>
    const DATA = ${safeDataJson};
    let t = 0;
    let playing = false;
    let lastTs = null;

    const playBtn = document.getElementById('playBtn');
    const scrubber = document.getElementById('scrubber');
    const timeLabel = document.getElementById('timeLabel');
    const sceneTitle = document.getElementById('sceneTitle');
    const sceneProps = document.getElementById('sceneProps');
    const charLabel = document.getElementById('charLabel');
    const captionBar = document.getElementById('captionBar');
    const liveText = document.getElementById('liveText');

    function renderFrame() {
      const sc = DATA.scenes.find((s) => t >= s.startSec && t <= s.endSec) || DATA.scenes[0];
      if (sc) {
        sceneTitle.textContent = sc.backgroundTitle || ('مشهد ' + sc.sceneNumber);
        sceneProps.textContent = sc.props || sc.motionAndTransition || '';
        charLabel.textContent = (sc.characters && sc.characters[0]) ? sc.characters[0] : 'الراوي';
        liveText.textContent = 'مباشر · مشهد ' + sc.sceneNumber + '/' + DATA.scenes.length;
      }

      if (DATA.words.length > 0) {
        let activeIdx = DATA.words.findIndex((w) => t >= w.start && t <= w.end);
        if (activeIdx < 0) activeIdx = Math.min(DATA.words.length - 1, Math.floor((t / DATA.totalDuration) * DATA.words.length));
        const chunkStart = Math.max(0, Math.floor(activeIdx / 6) * 6);
        const chunk = DATA.words.slice(chunkStart, chunkStart + 6);
        captionBar.innerHTML = chunk.map((w, i) => {
          const isAct = (chunkStart + i) === activeIdx;
          const safe = w.word.replace(/</g, '&lt;').replace(/>/g, '&gt;');
          return isAct ? '<span class="word-active">' + safe + '</span>' : safe;
        }).join(' ');
      } else if (sc) {
        captionBar.textContent = sc.captionText || sc.spokenText || DATA.title;
      }

      scrubber.value = String(t);
      timeLabel.textContent = t.toFixed(1) + ' / ' + DATA.totalDuration.toFixed(1) + 's';
    }

    function tick(ts) {
      if (!playing) { lastTs = null; return; }
      if (lastTs !== null) {
        t += (ts - lastTs) / 1000;
        if (t >= DATA.totalDuration) {
          t = DATA.totalDuration;
          playing = false;
          playBtn.textContent = 'إعادة التشغيل';
        }
        renderFrame();
      }
      lastTs = ts;
      requestAnimationFrame(tick);
    }

    playBtn.addEventListener('click', () => {
      if (t >= DATA.totalDuration) t = 0;
      playing = !playing;
      playBtn.textContent = playing ? 'إيقاف مؤقت' : 'تشغيل';
      if (playing) requestAnimationFrame(tick);
    });

    scrubber.addEventListener('input', () => {
      t = Number(scrubber.value) || 0;
      renderFrame();
    });

    renderFrame();
  </script>
</body>
</html>`;
}
