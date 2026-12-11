import { buildStylePromptText, createBuiltinStyle1Track } from '../../electron/builtinStyle1';
import type {
  BrainsSnapshot,
  ReferenceStyleSpec,
  StudioStoreSnapshot,
  StyleTrack,
  VideoProductionProject,
} from '../types/electron';

const STORAGE_KEY = 'videostudio_browser_preview_studio_v1';

export const EMPTY_PREVIEW_BRAINS: BrainsSnapshot = {
  profiles: [],
  roles: { planner: null, reviewer: null },
  mcp: {
    running: false,
    host: '127.0.0.1',
    port: 47832,
    token: '',
    error: 'خادم MCP يعمل داخل برنامج سطح المكتب المثبت فقط',
    agents: [],
  },
};

export function loadPreviewStudio(): StudioStoreSnapshot {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StudioStoreSnapshot>;
      const tracks =
        Array.isArray(parsed.tracks) && parsed.tracks.length > 0
          ? parsed.tracks
          : [createBuiltinStyle1Track()];
      const projects = Array.isArray(parsed.projects) ? parsed.projects : [];
      const activeTrackId =
        typeof parsed.activeTrackId === 'string' &&
        tracks.some((t) => t.id === parsed.activeTrackId)
          ? parsed.activeTrackId
          : tracks[0].id;
      const activeProjectId =
        typeof parsed.activeProjectId === 'string' &&
        projects.some((p) => p.id === parsed.activeProjectId)
          ? parsed.activeProjectId
          : null;
      return {
        tracks,
        projects,
        activeTrackId,
        activeProjectId,
        studioFolderPath: 'تخزين معاينة المتصفح المحلي (localStorage)',
      };
    }
  } catch {
    // fallback below
  }

  const style1 = createBuiltinStyle1Track();
  const initial: StudioStoreSnapshot = {
    tracks: [style1],
    projects: [],
    activeTrackId: style1.id,
    activeProjectId: null,
    studioFolderPath: 'تخزين معاينة المتصفح المحلي (localStorage)',
  };
  savePreviewStudio(initial);
  return initial;
}

export function savePreviewStudio(snap: StudioStoreSnapshot): StudioStoreSnapshot {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snap));
  } catch {
    // ignore quota errors in preview
  }
  return snap;
}

export function upsertPreviewStyleTrack(
  current: StudioStoreSnapshot,
  input: {
    id?: string;
    name: string;
    description: string;
    sourceType?: StyleTrack['sourceType'];
    style: ReferenceStyleSpec;
  }
): StudioStoreSnapshot {
  const now = new Date().toISOString();
  const nextTracks = [...current.tracks];
  const idx = input.id ? nextTracks.findIndex((t) => t.id === input.id) : -1;
  let activeTrackId = current.activeTrackId;

  if (idx >= 0) {
    nextTracks[idx] = {
      ...nextTracks[idx],
      name: input.name.trim() || 'مسار أسلوب',
      description: input.description.trim(),
      sourceType: input.sourceType ?? nextTracks[idx].sourceType,
      style: input.style,
      updatedAt: now,
    };
    activeTrackId = nextTracks[idx].id;
  } else {
    const id = `style_${Math.random().toString(36).slice(2, 10)}`;
    nextTracks.push({
      id,
      name: input.name.trim() || 'مسار أسلوب جديد',
      description: input.description.trim(),
      sourceType: input.sourceType ?? 'manual',
      createdAt: now,
      updatedAt: now,
      referenceVideo: null,
      style: input.style,
    });
    activeTrackId = id;
  }

  return savePreviewStudio({
    ...current,
    tracks: nextTracks,
    activeTrackId,
  });
}

export function deletePreviewStyleTrack(
  current: StudioStoreSnapshot,
  trackId: string
): StudioStoreSnapshot {
  if (current.tracks.length <= 1) return current;
  const tracks = current.tracks.filter((t) => t.id !== trackId);
  const projects = current.projects.filter((p) => p.trackId !== trackId);
  const activeTrackId =
    current.activeTrackId === trackId ? tracks[0].id : current.activeTrackId;
  const activeProjectId = projects.some((p) => p.id === current.activeProjectId)
    ? current.activeProjectId
    : null;
  return savePreviewStudio({
    ...current,
    tracks,
    projects,
    activeTrackId,
    activeProjectId,
  });
}

export function createPreviewVideoProject(
  current: StudioStoreSnapshot,
  input: {
    trackId: string;
    title: string;
    topic: string;
    durationSec?: number;
    aspectRatio?: '16:9' | '9:16';
  }
): StudioStoreSnapshot {
  const track = current.tracks.find((t) => t.id === input.trackId) || current.tracks[0];
  const now = new Date().toISOString();
  const id = `vid_${Math.random().toString(36).slice(2, 10)}`;
  const proj: VideoProductionProject = {
    id,
    trackId: track.id,
    title: input.title.trim() || input.topic.trim().slice(0, 48) || 'فيديو جديد',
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
  return savePreviewStudio({
    ...current,
    projects: [proj, ...current.projects],
    activeTrackId: track.id,
    activeProjectId: id,
  });
}

export function updatePreviewVideoProject(
  current: StudioStoreSnapshot,
  projectId: string,
  patch: Partial<VideoProductionProject>
): StudioStoreSnapshot {
  const projects = current.projects.map((p) =>
    p.id === projectId
      ? {
          ...p,
          ...patch,
          id: p.id,
          trackId: p.trackId,
          brief: patch.brief ? { ...p.brief, ...patch.brief } : p.brief,
          updatedAt: new Date().toISOString(),
        }
      : p
  );
  return savePreviewStudio({ ...current, projects });
}

export function deletePreviewVideoProject(
  current: StudioStoreSnapshot,
  projectId: string
): StudioStoreSnapshot {
  const projects = current.projects.filter((p) => p.id !== projectId);
  const activeProjectId =
    current.activeProjectId === projectId ? null : current.activeProjectId;
  return savePreviewStudio({ ...current, projects, activeProjectId });
}

export function copyPreviewStylePrompt(
  current: StudioStoreSnapshot,
  trackId: string
): boolean {
  const track = current.tracks.find((t) => t.id === trackId) || current.tracks[0];
  if (!track) return false;
  const text = buildStylePromptText(track);
  void navigator.clipboard?.writeText(text);
  return true;
}
