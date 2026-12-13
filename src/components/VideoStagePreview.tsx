import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import {
  buildDraftScenesFromScript,
  buildEstimatedWordsFromScript,
  getStyleAccentPalette,
} from '../../electron/videoRenderer';
import type { StyleTrack, VideoProductionProject } from '../types/electron';

interface VideoStagePreviewProps {
  project: VideoProductionProject;
  track: StyleTrack;
}

export function VideoStagePreview({ project, track }: VideoStagePreviewProps) {
  const scenes = useMemo(
    () =>
      project.scenes.length > 0 ? project.scenes : buildDraftScenesFromScript(project, track),
    [project, track]
  );
  const words = useMemo(
    () =>
      project.words.length > 0
        ? project.words
        : buildEstimatedWordsFromScript(
            project.scriptText || project.brief.topic || project.title,
            project.brief.durationSec
          ),
    [project]
  );
  const totalDuration = useMemo(() => {
    const lastSceneEnd = scenes.length > 0 ? scenes[scenes.length - 1].endSec : 0;
    const lastWordEnd = words.length > 0 ? words[words.length - 1].end : 0;
    return Math.max(4, lastSceneEnd, lastWordEnd, project.brief.durationSec || 12);
  }, [scenes, words, project.brief.durationSec]);

  const palette = useMemo(() => getStyleAccentPalette(track), [track]);
  const isVertical = project.brief.aspectRatio === '9:16';

  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const lastFrameRef = useRef<number | null>(null);

  useEffect(() => {
    setCurrentTime(0);
    setPlaying(false);
    lastFrameRef.current = null;
  }, [project.id]);

  useEffect(() => {
    if (!playing) {
      lastFrameRef.current = null;
      return;
    }
    let rafId = 0;
    const tick = (now: number) => {
      if (lastFrameRef.current !== null) {
        const delta = (now - lastFrameRef.current) / 1000;
        setCurrentTime((prev) => {
          const next = prev + delta;
          if (next >= totalDuration) {
            setPlaying(false);
            return totalDuration;
          }
          return next;
        });
      }
      lastFrameRef.current = now;
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, totalDuration]);

  const activeScene =
    scenes.find((s) => currentTime >= s.startSec && currentTime <= s.endSec) || scenes[0] || null;

  const activeWordIdx = useMemo(() => {
    if (words.length === 0) return -1;
    const found = words.findIndex((w) => currentTime >= w.start && currentTime <= w.end);
    if (found >= 0) return found;
    return Math.min(
      words.length - 1,
      Math.max(0, Math.floor((currentTime / totalDuration) * words.length))
    );
  }, [words, currentTime, totalDuration]);

  const captionChunkStart = activeWordIdx >= 0 ? Math.floor(activeWordIdx / 6) * 6 : 0;
  const captionWords = words.slice(captionChunkStart, captionChunkStart + 6);
  const activeCharName = activeScene?.characters?.[0] || 'الراوي';

  const handleTogglePlay = () => {
    if (currentTime >= totalDuration) {
      setCurrentTime(0);
    }
    setPlaying((v) => !v);
  };

  return (
    <div className="space-y-3">
      {/* Live Animated Pure-Code Stage (SVG + CSS, zero image-generation models) */}
      <div className="flex justify-center">
        <div
          className={`relative w-full overflow-hidden rounded-xl border border-slate-700/80 ${
            isVertical ? 'max-w-[300px] aspect-[9/16]' : 'max-w-3xl aspect-video'
          }`}
          style={{ backgroundColor: palette.canvas }}
        >
          {/* Procedural vector backdrop matching style palette */}
          <svg
            viewBox="0 0 1280 720"
            preserveAspectRatio="xMidYMid slice"
            className="absolute inset-0 w-full h-full"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={`bg-${project.id}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={palette.canvas} />
                <stop offset="100%" stopColor={palette.surface} />
              </linearGradient>
            </defs>
            <rect width="1280" height="720" fill={`url(#bg-${project.id})`} />
            <g opacity="0.22">
              <rect x="60" y="340" width="160" height="380" rx="8" fill="#FFFFFF" />
              <rect x="260" y="250" width="210" height="470" rx="8" fill="#FFFFFF" />
              <rect x="520" y="310" width="190" height="410" rx="8" fill="#FFFFFF" />
              <rect x="760" y="220" width="230" height="500" rx="8" fill="#FFFFFF" />
              <rect x="1030" y="330" width="180" height="390" rx="8" fill="#FFFFFF" />
            </g>
            <rect x="0" y="590" width="1280" height="130" fill="#0B0F17" opacity="0.55" />
          </svg>

          {/* Top-Left Live Header */}
          <div className="absolute top-3 left-3 px-2.5 py-1 rounded-md bg-slate-950/85 border border-white/15 text-[11px] font-semibold text-white flex items-center gap-1.5">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: palette.live }}
            />
            <span className="tabular-nums">
              {activeScene
                ? `مباشر · مشهد ${activeScene.sceneNumber} / ${scenes.length}`
                : `مباشر · ${track.name}`}
            </span>
          </div>

          {/* Top-Right Narrator Ring */}
          <div className="absolute top-3 right-3 flex flex-col items-center gap-1">
            <div
              className="w-12 h-12 rounded-full border-2 flex items-center justify-center text-[10px] font-bold text-white text-center px-1"
              style={{
                borderColor: palette.accent,
                backgroundColor: palette.surface,
              }}
            >
              {activeCharName}
            </div>
            <span
              className="px-2 py-0.5 rounded text-[10px] font-bold text-slate-950"
              style={{ backgroundColor: palette.highlight }}
            >
              الراوي
            </span>
          </div>

          {/* Center Scene Content */}
          <div className="absolute inset-x-[7%] top-[28%] flex flex-col items-center text-center gap-2">
            <div
              className="px-4 py-1.5 rounded-lg font-bold text-slate-950 text-sm md:text-base -rotate-1"
              style={{ backgroundColor: palette.highlight }}
            >
              {activeScene?.backgroundTitle || project.selectedTitle || project.title}
            </div>
            <div className="px-3 py-1.5 rounded-lg bg-slate-950/75 border border-white/15 text-xs text-slate-100 max-w-md line-clamp-2">
              {activeScene?.props ||
                activeScene?.motionAndTransition ||
                project.brief.topic ||
                'معاينة مباشرة للمشاهد المبنية بالكود'}
            </div>
            {activeScene?.sfx && (
              <div className="text-[11px] text-slate-200/85 bg-slate-950/60 px-2 py-0.5 rounded">
                مؤثر صوتي: {activeScene.sfx}
              </div>
            )}
          </div>

          {/* Bottom-Left Watermark */}
          <div className="absolute bottom-3 left-3 text-xs font-bold text-white/80">لو</div>

          {/* Single-line Caption with Active Word Highlight */}
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 max-w-[88%] px-3.5 py-1.5 rounded-lg bg-slate-950/90 border border-white/15 text-white text-xs md:text-sm font-semibold whitespace-nowrap overflow-hidden text-ellipsis">
            {captionWords.length > 0 ? (
              captionWords.map((w, i) => {
                const isActive = captionChunkStart + i === activeWordIdx;
                return (
                  <span
                    key={`${captionChunkStart + i}-${w.word}`}
                    className={`inline-block mx-1 ${
                      isActive ? 'px-1.5 rounded border' : ''
                    }`}
                    style={
                      isActive
                        ? { color: palette.highlight, borderColor: palette.accent }
                        : undefined
                    }
                  >
                    {w.word}
                  </span>
                );
              })
            ) : (
              <span>{activeScene?.captionText || project.selectedTitle || project.title}</span>
            )}
          </div>
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-800 bg-[#0B0F17] px-4 py-2.5">
        <button
          type="button"
          onClick={handleTogglePlay}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          <span>{playing ? 'إيقاف مؤقت' : currentTime >= totalDuration ? 'إعادة التشغيل' : 'تشغيل المعاينة'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setPlaying(false);
            setCurrentTime(0);
          }}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs border border-slate-700/80 text-slate-300 hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          title="العودة للبداية"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>البداية</span>
        </button>

        <input
          type="range"
          min={0}
          max={totalDuration}
          step={0.05}
          value={currentTime}
          onChange={(e) => setCurrentTime(Number(e.target.value) || 0)}
          className="flex-1 min-w-[140px] accent-blue-500 cursor-pointer"
          aria-label="شريط زمن المعاينة"
        />

        <span dir="ltr" className="text-xs font-mono text-slate-300 tabular-nums shrink-0">
          {currentTime.toFixed(1)}s / {totalDuration.toFixed(1)}s
        </span>
      </div>
    </div>
  );
}
