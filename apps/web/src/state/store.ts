import { projectTimelineDurationUs } from '../core/project/production';
import { compositionToLyricTime, lyricCompositionTime } from '../core/project/clock';
import type { ProjectCheckpoint } from '../storage/projectRepo';
import { applyShots, planShots } from '../core/director/plan';
import { parseLyrics } from '../core/lyrics/parse';
import { reorderTimedLines } from '../core/lyrics/reorder';
import { getSceneStarter, type SceneStarterId } from '../core/lyrics/sceneStarters';
import { lyricsFromImport, lyricsFromTranscript } from '../core/lyrics/projectLyrics';
import { create } from 'zustand';
import type {
  AppError, AudioBusConfig, AudioCue, AudioCueRole, Design, ExportSettings, Line, Microseconds, Project, RenderState, SceneVisual, StoryboardMark, SyncState, VoiceoverMeta
} from '../core/types';
import type { TranscriptCue } from '../core/lyrics/transcript';
import { splitScriptToTimedScenes, timeScenesSequentially, type ScriptSplitOptions } from '../core/lyrics/script';
import { compileVideoSpec } from '../core/spec/compiler';
import type { VideoSpec } from '../core/spec/schema';
import { createProject, createLine, splitLine, mergeLines, newId, PROJECT_FORMAT_VERSION } from '../core/project/factory';
import {
  applyBatch, applyCommand, createHistory, redo as redoHistory, undo as undoHistory,
  canRedo, canUndo, undoLabel, redoLabel, type Command, type HistoryState
} from '../core/project/history';
import { usFromMs, usFromSeconds } from '../core/time';
import { isTimingAnchor, estimateAroundAnchors } from '../core/timing/anchors';
import { detectSilences } from '../core/timing/silence';
import { interpolateWords, estimateLineTimings } from '../core/timing/distribute';
import { postProcess, sortLines, rebuildWordsForLine } from '../core/timing/postprocess';
import { tapReducer, createTapSession, applyTaps, type TapSession } from '../core/timing/tap';
import { normalizeDisplay } from '../core/lyrics/normalize';
import { highlightTokens } from '../core/lyrics/segment';
import { designFromTheme, getAspect } from '../core/design/tokens';
import type { PeakData } from '../core/audio/peaks';
import type { SpectrumEnvelope } from '../core/audio/spectrum';
import type { BeatGrid } from '../core/audio/beats';
import { translate } from '../core/i18n/i18n';

/**
 * Editor state.
 *
 * Two things are deliberately kept OUT of React state:
 *   - the decoded PCM and the AudioBuffer (huge, and changing them must not
 *     trigger a render)
 *   - the PlaybackEngine instance (it owns an AudioContext)
 *
 * Everything a user can see or undo lives here, and every mutation goes through
 * a command so undo/redo and autosave stay consistent.
 */

export interface MediaStatus {
  state: 'IDLE' | 'IMPORTING' | 'VALIDATING' | 'DECODING' | 'ANALYZING' | 'READY' | 'FAILED';
  stage: 'idle' | 'reading' | 'decoding' | 'peaks' | 'spectrum';
  progress: number;
  error: AppError | null;
}

export interface RenderStatus {
  kind: 'video' | 'proof';
  state: RenderState;
  progress: number;
  framesDone: number;
  framesTotal: number;
  etaSeconds: number;
  error: AppError | null;
  result: { blob: Blob; fileName: string; bytes: number; frames: number; startUs: Microseconds; endUs: Microseconds;
    format: string; storage: 'disk' | 'memory'; release: () => Promise<void>;
    sidecar: { blob: Blob; fileName: string } | null } | null;
}

export interface SyncStatus {
  state: SyncState;
  progress: number;
  message: string;
  error: AppError | null;
}

export type GenerationState = 'IDLE' | 'PREPARING' | 'DOWNLOADING' | 'LOADING' | 'RUNNING' | 'SAVING' | 'COMPLETE' | 'FAILED' | 'CANCELLED';

export interface TranscriptionStatus {
  state: GenerationState;
  progress: number;
  message: string;
  error: string | null;
  result: { cues: TranscriptCue[]; language: string | null } | null;
}

export interface VoiceoverJobStatus {
  state: GenerationState;
  progress: number;
  message: string;
  error: string | null;
  available: boolean;
}

export interface EditorState {
  project: Project;
  history: HistoryState<Project>;
  media: MediaStatus;
  sync: SyncStatus;
  render: RenderStatus;
  transcription: TranscriptionStatus;
  voiceoverJob: VoiceoverJobStatus;
  projectTransfer: { kind: 'import' | 'export'; message: string } | null;
  peaks: PeakData | null;
  spectrum: SpectrumEnvelope | null;
  beatGrid: BeatGrid | null;
  audioMissing: boolean;
  playheadUs: Microseconds;
  playing: boolean;
  tap: TapSession;
  tapActive: boolean;
  selectedIds: string[];
  loop: { startUs: Microseconds; endUs: Microseconds } | null;
  panel: 'lyrics' | 'code' | 'design' | 'export';
  showGuides: boolean;
  showStageGuides: boolean;
  showHeat: boolean;
  reduceMotion: boolean;
  imageAssetsVersion: number;
  dirty: boolean;
  lastSavedAt: number | null;
  projectRevision: string | null;
  saveIssue: { conflict: boolean; detail: string } | null;
  notices: { id: string; kind: 'info' | 'success' | 'warning' | 'error'; title: string; detail?: string; undoCommand?: Command<Project> }[];

  /* commands */
  commit: (label: string, mutate: (project: Project) => Project, options?: { coalesceKey?: string }) => void;
  undo: () => void;
  undoIfCurrentCommand: (command: Command<Project>) => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  undoLabel: () => string | null;
  redoLabel: () => string | null;

  /* project lifecycle */
  newProject: (options?: { title?: string; artist?: string }) => void;
  replaceProject: (project: Project, options?: { audioMissing?: boolean; checkpoint?: ProjectCheckpoint }) => void;
  setMeta: (patch: Partial<Project['meta']>) => void;
  addAudioCue: (cue: AudioCue) => void;
  updateAudioCue: (cueId: string, patch: Partial<Omit<AudioCue, 'id' | 'assetId'>>) => void;
  removeAudioCue: (cueId: string) => void;
  updateAudioBus: (role: AudioCueRole, patch: Partial<AudioBusConfig>) => void;

  /* lyrics & programmatic scenes */
  setLyricsFromText: (text: string, source: Project['lyrics']['source'], fileName?: string | null) => boolean;
  setScenesFromScript: (scriptText: string, options?: ScriptSplitOptions) => boolean;
  addScene: (starterId?: SceneStarterId) => string;
  applyVideoSpec: (spec: VideoSpec, options?: { label?: string; coalesceKey?: string; resetPlayhead?: boolean }) => void;
  setLyricsFromTranscript: (cues: TranscriptCue[], direct?: boolean) => void;
  updateLineText: (lineId: string, text: string) => void;
  setLineScene: (lineId: string, patch: Partial<SceneVisual> | null) => void;
  deleteLines: (lineIds: string[]) => void;
  duplicateLines: (lineIds: string[]) => void;
  insertLine: (afterLineId: string | null, text: string) => void;
  splitLineAt: (lineId: string, wordIndex: number) => void;
  mergeWithNext: (lineId: string) => void;
  moveLine: (lineId: string, deltaIndex: number) => void;
  setLineTime: (lineId: string, field: 'start' | 'end', timeUs: Microseconds) => void;
  nudgeLine: (lineId: string, field: 'start' | 'end', deltaUs: Microseconds) => void;
  moveLineBlock: (lineId: string, deltaUs: Microseconds) => void;
  setLineLock: (lineId: string, locked: boolean) => void;
  setLineSection: (lineId: string, sectionId: string | null) => void;
  setLineTranslation: (lineId: string, translation: string) => void;
  setLineSpeaker: (lineId: string, speaker: 'A' | 'B' | null) => void;
  generateTimings: () => void;

  /* design */
  setTheme: (themeId: string) => void;
  setDesign: (patch: Partial<Design>) => void;
  setAspect: (aspectId: Design['aspectId']) => void;
  setExport: (patch: Partial<ExportSettings>) => void;

  /* runtime */
  setMedia: (patch: Partial<MediaStatus>) => void;
  setSync: (patch: Partial<SyncStatus>) => void;
  setRender: (patch: Partial<RenderStatus>) => void;
  setTranscription: (patch: Partial<TranscriptionStatus>) => void;
  setVoiceoverJob: (patch: Partial<VoiceoverJobStatus>) => void;
  setAudioMissing: (missing: boolean) => void;
  setVoiceoverMix: (patch: Partial<Pick<VoiceoverMeta, 'enabled' | 'musicGain' | 'speechGain'>>) => void;
  setAnalysis: (patch: { peaks?: PeakData | null; spectrum?: SpectrumEnvelope | null; beatGrid?: BeatGrid | null }) => void;
  setPlayhead: (timeUs: Microseconds) => void;
  setPlaying: (playing: boolean) => void;
  setLoop: (loop: { startUs: Microseconds; endUs: Microseconds } | null) => void;
  setSelection: (lineIds: string[]) => void;
  toggleLineSelection: (lineId: string, additive: boolean) => void;
  setPanel: (panel: EditorState['panel']) => void;
  setShowGuides: (show: boolean) => void;
  setShowStageGuides: (show: boolean) => void;
  setShowHeat: (show: boolean) => void;
  bumpImageAssets: () => void;
  setUiMode: (mode: 'beginner' | 'pro' | 'advanced') => void;
  setReduceMotion: (reduce: boolean) => void;
  setZoom: (zoomPxPerSecond: number) => void;
  setStoryboardMark: (lineId: string, mark: StoryboardMark) => void;
  completeTour: () => void;
  markDirty: () => void;
  notify: (notice: Omit<EditorState['notices'][number], 'id'>) => void;
  dismissNotice: (id: string) => void;

  /* tap-sync */
  startTapSync: () => void;
  stopTapSync: () => void;
  tapAt: (timeUs: Microseconds) => void;
  tapUndo: () => void;
  tapRetap: (timeUs: Microseconds) => void;
  tapReset: () => void;
  applyTapTimings: () => void;
  setTapCompensation: (compensationUs: Microseconds) => void;
}

const initialProject = () => createProject();

export const useEditor = create<EditorState>((set, get) => ({
  project: initialProject(),
  history: createHistory<Project>(),
  media: { state: 'IDLE', stage: 'idle', progress: 0, error: null },
  sync: { state: 'IDLE', progress: 0, message: '', error: null },
  render: { kind: 'video', state: 'IDLE', progress: 0, framesDone: 0, framesTotal: 0, etaSeconds: 0, error: null, result: null },
  transcription: { state: 'IDLE', progress: 0, message: '', error: null, result: null },
  voiceoverJob: { state: 'IDLE', progress: 0, message: '', error: null, available: false },
  projectTransfer: null,
  peaks: null,
  spectrum: null,
  beatGrid: null,
  audioMissing: false,
  playheadUs: 0,
  playing: false,
  tap: createTapSession({ lineCount: 0 }),
  tapActive: false,
  selectedIds: [],
  loop: null,
  panel: 'lyrics',
  showGuides: false,
  showStageGuides: false,
  showHeat: true,
  reduceMotion: false,
  imageAssetsVersion: 0,
  dirty: false,
  lastSavedAt: null,
  projectRevision: null,
  saveIssue: null,
  notices: [],

  commit: (label, mutate, options) => {
    const { project, history } = get();
    const command: Command<Project> = {
      label,
      coalesceKey: options?.coalesceKey,
      apply: (p) => ({ ...mutate(p), updatedAt: Date.now() }),
      revert: (p) => p
    };
    // Commands carry an explicit inverse so undo cannot be approximated.
    const inverse: Command<Project> = {
      ...command,
      apply: command.apply,
      revert: () => project
    };
    const result = applyCommand(project, history, inverse);
    set({ project: result.state, history: result.history, dirty: true });
  },

  undo: () => {
    const result = undoHistory(get().project, get().history);
    if (result) set({ project: result.state, history: result.history, dirty: true });
  },
  undoIfCurrentCommand: (command) => {
    const current = get();
    if (current.history.past.at(-1) !== command) return;
    const result = undoHistory(current.project, current.history);
    if (result) set({ project: result.state, history: result.history, dirty: true });
  },
  redo: () => {
    const result = redoHistory(get().project, get().history);
    if (result) set({ project: result.state, history: result.history, dirty: true });
  },
  canUndo: () => canUndo(get().history),
  canRedo: () => canRedo(get().history),
  undoLabel: () => undoLabel(get().history),
  redoLabel: () => redoLabel(get().history),

  newProject: (options) => {
    set({
      project: createProject(options),
      history: createHistory<Project>(),
      media: { state: 'IDLE', stage: 'idle', progress: 0, error: null },
      sync: { state: 'IDLE', progress: 0, message: '', error: null },
      render: { kind: 'video', state: 'IDLE', progress: 0, framesDone: 0, framesTotal: 0, etaSeconds: 0, error: null, result: null },
      transcription: { state: 'IDLE', progress: 0, message: '', error: null, result: null },
      audioMissing: false,
      voiceoverJob: { state: 'IDLE', progress: 0, message: '', error: null, available: false },
      peaks: null,
      spectrum: null,
      beatGrid: null,
      playheadUs: 0,
      playing: false,
      tap: createTapSession({ lineCount: 0 }),
      tapActive: false,
      selectedIds: [],
      loop: null,
      dirty: false,
      lastSavedAt: null,
      projectRevision: null,
      saveIssue: null
    });
  },

  replaceProject: (project, options) => {
    set({
      project: { ...project, formatVersion: PROJECT_FORMAT_VERSION },
      history: createHistory<Project>(),
      media: { state: 'IDLE', stage: 'idle', progress: 0, error: null },
      sync: { state: 'IDLE', progress: 0, message: '', error: null },
      render: { kind: 'video', state: 'IDLE', progress: 0, framesDone: 0, framesTotal: 0, etaSeconds: 0, error: null, result: null },
      transcription: { state: 'IDLE', progress: 0, message: '', error: null, result: null },
      peaks: null,
      spectrum: null,
      beatGrid: null,
      voiceoverJob: { state: 'IDLE', progress: 0, message: '', error: null, available: false },
      audioMissing: options?.audioMissing ?? false,
      playheadUs: project.ui.lastPlayheadUs,
      playing: false,
      tap: createTapSession({ lineCount: project.lyrics.lines.length }),
      tapActive: false,
      selectedIds: [],
      loop: null,
      dirty: !options?.checkpoint,
      lastSavedAt: options?.checkpoint?.savedAt ?? null,
      projectRevision: options?.checkpoint?.revision ?? null,
      saveIssue: null
    });
  },

  setMeta: (patch) => {
    const { project, history } = get();
    const before = project.meta;
    const command: Command<Project> = {
      label: 'Edit project details',
      coalesceKey: 'meta',
      apply: (p) => ({ ...p, meta: { ...p.meta, ...patch } }),
      revert: (p) => ({ ...p, meta: before })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },

  addAudioCue: (cue) => {
    get().commit('Add audio cue', project => ({ ...project, audioCues: [...project.audioCues, cue] }));
  },
  updateAudioCue: (cueId, patch) => {
    get().commit('Edit audio cue', project => ({
      ...project,
      audioCues: project.audioCues.map(cue => cue.id === cueId ? { ...cue, ...patch } : cue)
    }), { coalesceKey: `audio-cue:${cueId}` });
  },
  removeAudioCue: (cueId) => {
    get().commit('Remove audio cue', project => ({ ...project, audioCues: project.audioCues.filter(cue => cue.id !== cueId) }));
  },
  updateAudioBus: (role, patch) => {
    get().commit(`Edit ${role} audio bus`, project => ({
      ...project,
      audioBuses: { ...project.audioBuses, [role]: { ...project.audioBuses[role], ...patch } }
    }), { coalesceKey: `audio-bus:${role}` });
  },

  setLyricsFromText: (text, source, fileName = null) => {
    const { project, history } = get();
    const parsed = parseLyrics(text, fileName ?? 'lyrics.txt');
    if (!parsed.lines.length) {
      get().notify({ kind: 'error', title: translate('notice.noReadableCues'), detail: parsed.warnings[0] ?? translate('notice.checkTheSubtitleFormatAndTryAgain') });
      return false;
    }
    const cut = lyricsFromImport(parsed, text, project.audio?.durationUs ?? null, source, fileName);
    const before = project.lyrics;
    const beforeSections = project.sections;
    const beforeExport = project.export;
    const lastEnd = cut.lyrics.lines.reduce((max, l) => Math.max(max, l.end), 0);
    const command: Command<Project> = {
      label: 'Replace lyrics',
      apply: (p) => ({
        ...p,
        ...cut,
        export: !p.audio && lastEnd > 0
          ? { ...p.export, rangeStartUs: 0, rangeEndUs: lastEnd + usFromMs(250) }
          : p.export
      }),
      revert: (p) => ({ ...p, lyrics: before, sections: beforeSections, export: beforeExport })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
    return true;
  },

  setScenesFromScript: (scriptText, options) => {
    const { project, history } = get();
    const { lines, totalDurationUs } = splitScriptToTimedScenes(scriptText, options);
    if (lines.length === 0) return false;
    const before = project.lyrics;
    const beforeSections = project.sections;
    const beforeExport = project.export;
    const introUs = project.design.intro.enabled ? project.design.intro.durationUs : 0;
    const outroUs = project.design.outro.enabled ? project.design.outro.durationUs : 0;
    const command: Command<Project> = {
      label: 'Build scenes from script',
      apply: (p) => ({
        ...p,
        lyrics: { source: 'script', originalText: scriptText, originalFileName: null, lines },
        sections: [],
        export: {
          ...p.export,
          rangeStartUs: 0,
          rangeEndUs: Math.max(p.audio?.durationUs ?? 0, introUs + totalDurationUs + outroUs)
        }
      }),
      revert: (p) => ({ ...p, lyrics: before, sections: beforeSections, export: beforeExport })
    };
    const result = applyCommand(project, history, command);
    const first = lines[0];
    set({
      project: result.state,
      history: result.history,
      selectedIds: first ? [first.id] : [],
      playheadUs: first ? first.start + introUs : 0,
      dirty: true
    });
    return true;
  },

  addScene: (starterId = 'title') => {
    const { project, history } = get();
    const starter = getSceneStarter(starterId);
    const beforeLines = project.lyrics.lines;
    const start = beforeLines.reduce((latest, line) => Math.max(latest, line.end), 0) + (beforeLines.length ? usFromMs(200) : 0);
    const end = start + starter.durationUs;
    const line = createLine(starter.text, { start, end, source: 'estimate', confidence: 0.75, scene: { ...starter.scene } });
    line.words = interpolateWords(line, start, end);
    const afterLines = [...beforeLines, line];
    const beforeExport = project.export;
    const nextExport = { ...project.export, rangeEndUs: Math.max(project.export.rangeEndUs, end + usFromMs(250)) };
    const command: Command<Project> = {
      label: `Add ${starter.label.toLowerCase()} scene`,
      apply: p => ({ ...p, lyrics: { ...p.lyrics, source: 'script', lines: afterLines }, export: nextExport }),
      revert: p => ({ ...p, lyrics: { ...p.lyrics, lines: beforeLines }, export: beforeExport })
    };
    const result = applyCommand(project, history, command);
    const introUs = project.design.intro.enabled ? project.design.intro.durationUs : 0;
    set({ project: result.state, history: result.history, selectedIds: [line.id], playheadUs: introUs + start, dirty: true });
    return line.id;
  },

  applyVideoSpec: (spec, options) => {
    const { project, history, playheadUs } = get();
    const before = project;
    const compiled = compileVideoSpec(spec, { baseProject: project });
    const command: Command<Project> = {
      label: options?.label ?? 'Apply video spec',
      coalesceKey: options?.coalesceKey,
      apply: () => compiled,
      revert: () => before,
      merge: options?.coalesceKey ? (prev) => ({ ...prev, apply: () => compiled }) : undefined
    };
    const result = applyCommand(project, history, command);
    const maxPlayhead = Math.max(0, compiled.export.rangeEndUs);
    const firstScene = compiled.lyrics.lines[0];
    const nextPlayhead = options?.resetPlayhead
      ? (firstScene ? lyricCompositionTime(compiled, firstScene.start + Math.min(usFromMs(700), Math.round((firstScene.end - firstScene.start) * 0.35))) : 0)
      : Math.min(playheadUs, maxPlayhead);
    set({
      project: result.state,
      history: result.history,
      playheadUs: nextPlayhead,
      selectedIds: options?.resetPlayhead && firstScene ? [firstScene.id] : get().selectedIds.filter((id) => compiled.lyrics.lines.some((l) => l.id === id)),
      dirty: true
    });
  },

  setLyricsFromTranscript: (cues, direct = false) => {
    const { project, history } = get();
    const cut = lyricsFromTranscript(cues, project.audio?.durationUs ?? null);
    if (!cut.lyrics.lines.length) return;
    const before = project.lyrics;
    const beforeSections = project.sections;
    const draft = { ...project, ...cut };
    const lyrics = direct ? applyShots(draft, planShots(draft, get().spectrum, 'afterglow', false)).lyrics : draft.lyrics;
    const command: Command<Project> = {
      label: direct ? 'Create lyric video draft' : 'Apply generated subtitles',
      apply: p => ({ ...p, lyrics, sections: cut.sections }),
      revert: (p) => ({ ...p, lyrics: before, sections: beforeSections })
    };
    const result = applyCommand(project, history, command);
    set({
      project: result.state,
      history: result.history,
      transcription: { ...get().transcription, result: null },
      dirty: true
    });
  },

  updateLineText: (lineId, text) => {
    const { project, history } = get();
    const lines = project.lyrics.lines;
    const before = lines;
    const after = lines.map((l) => (l.id === lineId ? rebuildWordsForLine(l, normalizeDisplay(text)) : l));
    const command: Command<Project> = {
      label: 'Edit lyric text',
      coalesceKey: `text:${lineId}`,
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before } }),
      merge: (previous) => ({ ...previous, apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }) })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },

  setLineScene: (lineId, patch) => {
    const { project, history } = get();
    const before = project.lyrics.lines;
    const after = before.map((line) => {
      if (line.id !== lineId) return line;
      if (patch === null) {
        const next = { ...line };
        delete next.scene;
        return next;
      }
      const merged: SceneVisual = { ...(line.scene ?? {}), ...patch };
      // Prune empty optional fields so specs stay clean.
      if (!merged.layout || merged.layout === 'caption') delete merged.layout;
      if (!merged.kicker) delete merged.kicker;
      if (!merged.subtext) delete merged.subtext;
      if (!merged.value) delete merged.value;
      if (!merged.accent) delete merged.accent;
      if (!merged.enter) delete merged.enter;
      if (!merged.exit) delete merged.exit;
      if (!merged.transition) delete merged.transition;
      if (merged.items && merged.items.length === 0) delete merged.items;
      if (merged.chart && merged.chart.length === 0) delete merged.chart;
      if (merged.background && Object.keys(merged.background).length === 0) delete merged.background;
      const cleanScene = Object.keys(merged).length > 0 ? merged : undefined;
      return { ...line, scene: cleanScene };
    });
    const command: Command<Project> = {
      label: 'Edit scene visuals',
      coalesceKey: `scene:${lineId}`,
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before } }),
      merge: (previous) => ({ ...previous, apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }) })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },

  deleteLines: (lineIds) => {
    const { project, history } = get();
    const set_ = new Set(lineIds);
    const before = project.lyrics.lines;
    const deletedItems = before.filter((line) => set_.has(line.id));
    const after = before.filter((l) => !set_.has(l.id));
    const deletedKind = deletedItems.every((line) => Boolean(line.scene)) ? 'scene' : 'line';
    const command: Command<Project> = {
      label: `Delete ${lineIds.length} line${lineIds.length === 1 ? '' : 's'}`,
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before } })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, selectedIds: [], dirty: true });
    if (after.length !== before.length) {
      get().notify({
        kind: 'info',
        title: translate(deletedItems.length === 1 ? 'notice.itemsDeletedOne' : 'notice.itemsDeletedMany', { n: deletedItems.length, kind: translate(deletedKind === 'scene' ? 'notice.kindScene' : 'notice.kindLine') }),
        detail: translate('notice.undoThisDeletionToRestoreTheRemovedContent'),
        undoCommand: result.history.past.at(-1)
      });
    }
  },

  duplicateLines: (lineIds) => {
    const { project, history } = get();
    const before = project.lyrics.lines;
    const after = [...before];
    const copies: Line[] = [];
    let offset = 0;
    for (const id of lineIds) {
      const index = after.findIndex((l) => l.id === id);
      if (index === -1) continue;
      const source = after[index]!;
      const copy = createLine(source.text, {
        start: source.end + usFromMs(200),
        end: source.end + usFromMs(200) + (source.end - source.start),
        sectionId: source.sectionId,
        style: source.style,
        scene: source.scene,
        speaker: source.speaker,
        translation: source.translation
      });
      after.splice(index + 1 + offset, 0, copy);
      copies.push(copy);
      offset += 1;
    }
    if (copies.length === 0) return;
    const beforeExport = project.export;
    const nextRangeEndUs = Math.max(project.export.rangeEndUs, ...after.map(line => line.end));
    const nextExport = nextRangeEndUs > project.export.rangeEndUs
      ? { ...project.export, rangeEndUs: nextRangeEndUs }
      : beforeExport;
    const command: Command<Project> = {
      label: 'Duplicate lines',
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after }, export: nextExport }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before }, export: beforeExport })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, selectedIds: copies.map(copy => copy.id), dirty: true });
  },

  insertLine: (afterLineId, text) => {
    const { project, history } = get();
    const before = project.lyrics.lines;
    const line = createLine(text);
    const index = afterLineId ? before.findIndex((l) => l.id === afterLineId) : before.length - 1;
    const at = index === -1 ? before.length : index + 1;
    const previous = before[at - 1];
    if (previous) {
      line.start = previous.end + usFromMs(200);
      line.end = line.start + usFromSeconds(2);
    }
    const after = [...before.slice(0, at), line, ...before.slice(at)];
    const command: Command<Project> = {
      label: 'Insert line',
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before } })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, selectedIds: [line.id], dirty: true });
  },

  splitLineAt: (lineId, wordIndex) => {
    const { project, history } = get();
    const before = project.lyrics.lines;
    const index = before.findIndex((l) => l.id === lineId);
    const line = before[index];
    if (!line) return;
    const parts = splitLine(line, wordIndex);
    if (!parts) return;
    const after = [...before.slice(0, index), ...parts, ...before.slice(index + 1)];
    const command: Command<Project> = {
      label: 'Split line',
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before } })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, selectedIds: [parts[1]!.id], dirty: true });
  },

  mergeWithNext: (lineId) => {
    const { project, history } = get();
    const sorted = sortLines(project.lyrics.lines);
    const index = sorted.findIndex((l) => l.id === lineId);
    const current = sorted[index];
    const next = sorted[index + 1];
    if (!current || !next) return;
    const before = project.lyrics.lines;
    const merged = mergeLines(current, next);
    const after = before
      .filter((l) => l.id !== current.id && l.id !== next.id)
      .concat(merged);
    const command: Command<Project> = {
      label: 'Merge lines',
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: sortLines(after) } }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before } })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, selectedIds: [merged.id], dirty: true });
  },

  moveLine: (lineId, deltaIndex) => {
    const { project, history } = get();
    const before = project.lyrics.lines;
    const after = reorderTimedLines(before, lineId, deltaIndex);
    if (after === before) return;
    const command: Command<Project> = {
      label: 'Reorder line',
      coalesceKey: `reorder:${lineId}`,
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before } }),
      merge: (previous) => ({ ...previous, apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }) })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },

  setLineTime: (lineId, field, timeUs) => {
    const { project, history } = get();
    const before = project.lyrics.lines;
    const after = before.map((l) => {
      if (l.id !== lineId) return l;
      const start = field === 'start' ? Math.max(0, timeUs) : l.start;
      const end = field === 'end' ? Math.max(start, timeUs) : l.end;
      return { ...l, start, end, source: 'human' as const, confidence: 1, words: interpolateWords({ ...l, start, end }, start, end) };
    });
    const beforeExport = project.export;
    const nextRangeEndUs = Math.max(project.export.rangeEndUs, ...after.map(line => line.end));
    const nextExport = nextRangeEndUs > project.export.rangeEndUs
      ? { ...project.export, rangeEndUs: nextRangeEndUs }
      : beforeExport;
    const command: Command<Project> = {
      label: `Adjust line ${field}`,
      coalesceKey: `time:${lineId}:${field}`,
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after }, export: nextExport }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before }, export: beforeExport }),
      merge: (previous) => ({ ...previous, apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after }, export: nextExport }) })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },

  nudgeLine: (lineId, field, deltaUs) => {
    const { project, history } = get();
    const before = project.lyrics.lines;
    const after = before.map((l) => {
      if (l.id !== lineId) return l;
      const start = field === 'start' ? Math.max(0, l.start + deltaUs) : l.start;
      const end = field === 'end' ? Math.max(start, l.end + deltaUs) : l.end;
      return { ...l, start, end, words: interpolateWords({ ...l, start, end }, start, end) };
    });
    const command: Command<Project> = {
      label: `Nudge ${field}`,
      coalesceKey: `nudge:${lineId}:${field}`,
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before } }),
      merge: (previous) => ({ ...previous, apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }) })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },

  moveLineBlock: (lineId, deltaUs) => {
    const { project, history } = get();
    const before = project.lyrics.lines;
    const after = before.map((l) => {
      if (l.id !== lineId) return l;
      const start = Math.max(0, l.start + deltaUs);
      const end = start + (l.end - l.start);
      return { ...l, start, end, source: 'human' as const, confidence: 1, words: interpolateWords({ ...l, start, end }, start, end) };
    });
    const command: Command<Project> = {
      label: 'Move line',
      coalesceKey: `move:${lineId}`,
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before } }),
      merge: (previous) => ({ ...previous, apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }) })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },

  setLineLock: (lineId, locked) => {
    const { project, history } = get();
    const before = project.lyrics.lines;
    const after = before.map((l) => (l.id === lineId ? { ...l, locked } : l));
    const command: Command<Project> = {
      label: locked ? 'Lock line timing' : 'Unlock line timing',
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before } })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },

  setLineSection: (lineId, sectionId) => {
    const { project, history } = get();
    const before = project.lyrics.lines;
    const after = before.map((l) => (l.id === lineId ? { ...l, sectionId } : l));
    const command: Command<Project> = {
      label: 'Change section',
      coalesceKey: `section:${lineId}`,
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before } }),
      merge: (previous) => ({ ...previous, apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }) })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },

  setLineTranslation: (lineId, translation) => {
    const { project, history } = get();
    const before = project.lyrics.lines;
    const after = before.map((l) => (l.id === lineId ? { ...l, translation: translation.trim() || null } : l));
    const command: Command<Project> = {
      label: 'Edit translation',
      coalesceKey: `translation:${lineId}`,
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before } }),
      merge: (previous) => ({ ...previous, apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }) })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },

  setLineSpeaker: (lineId, speaker) => {
    const { project, history } = get();
    const before = project.lyrics.lines;
    const after = before.map((l) => (l.id === lineId ? { ...l, speaker } : l));
    const command: Command<Project> = {
      label: 'Set speaker',
      coalesceKey: `speaker:${lineId}`,
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before } }),
      merge: (previous) => ({ ...previous, apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }) })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },

  generateTimings: () => {
    const { project, history, beatGrid } = get();
    const before = project.lyrics.lines;
    const beforeExport = project.export;
    const durationUs = project.audio?.durationUs ?? null;
    if (before.some(isTimingAnchor)) {
      const end = durationUs ?? Math.max(timeScenesSequentially(before).totalDurationUs, ...before.map(l => l.end));
      const lines = estimateAroundAnchors(before, end, { pauses: detectSilences(get().spectrum) });
      if (!lines.some((l,i) => l !== before[i])) return;
      const intro = project.design.intro.enabled ? project.design.intro.durationUs : 0;
      const outro = project.design.outro.enabled ? project.design.outro.durationUs : 0;
      const result = applyCommand(project, history, {
        label: 'Estimate around confirmed timings',
        apply: p => ({ ...p, lyrics: { ...p.lyrics, lines }, export: durationUs === null ? { ...p.export, rangeEndUs: Math.max(p.export.rangeEndUs, end + intro + outro) } : p.export }),
        revert: p => ({ ...p, lyrics: { ...p.lyrics, lines: before }, export: beforeExport })
      });
      set({ project: result.state, history: result.history, dirty: true });
      return;
    }
    if (durationUs === null) {
      const { lines: timed, totalDurationUs } = timeScenesSequentially(before);
      const introUs = project.design.intro.enabled ? project.design.intro.durationUs : 0;
      const outroUs = project.design.outro.enabled ? project.design.outro.durationUs : 0;
      const command: Command<Project> = {
        label: 'Auto-time scenes by reading speed',
        apply: (p) => ({
          ...p,
          lyrics: { ...p.lyrics, lines: timed },
          export: { ...p.export, rangeStartUs: 0, rangeEndUs: Math.max(usFromSeconds(1), introUs + totalDurationUs + outroUs) }
        }),
        revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before }, export: beforeExport })
      };
      const result = applyCommand(project, history, command);
      set({ project: result.state, history: result.history, dirty: true });
      return;
    }
    const estimated = estimateLineTimings(before, { durationUs });
    const processed = postProcess(estimated, {
      durationUs,
      applyLeadIn: true,
      beatGrid: beatGrid?.beats
    });
    const command: Command<Project> = {
      label: 'Generate timings',
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: processed } }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before } })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },

  setTheme: (themeId) => {
    const { project, history } = get();
    const before = project.design;
    const after = designFromTheme(themeId, project.design.aspectId);
    const command: Command<Project> = {
      label: 'Change theme',
      coalesceKey: 'theme',
      apply: (p) => ({ ...p, design: { ...after, customSize: p.design.customSize, accent: p.design.accent } }),
      revert: (p) => ({ ...p, design: before }),
      merge: (previous) => ({ ...previous, apply: (p) => ({ ...p, design: { ...after, customSize: p.design.customSize, accent: p.design.accent } }) })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },

  setDesign: (patch) => {
    const { project, history } = get();
    const before = project.design;
    const beforeExport = project.export;
    const apply = (p: Project) => {
      const next = { ...p, design: { ...p.design, ...patch } };
      if ((patch.intro || patch.outro) && p.export.rangeStartUs === 0 && p.export.rangeEndUs === projectTimelineDurationUs(p)) {
        next.export = { ...p.export, rangeEndUs: projectTimelineDurationUs(next) };
      }
      return next;
    };
    const command: Command<Project> = {
      label: 'Adjust design',
      coalesceKey: 'design',
      apply,
      revert: (p) => ({ ...p, design: before, export: beforeExport }),
      merge: (previous) => ({ ...previous, apply: (p) => apply(previous.apply(p)) })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },

  setAspect: (aspectId) => {
    const { project, history } = get();
    const before = project.design;
    const beforeExport = project.export;
    const aspect = getAspect(aspectId);
    const nextWidth = aspectId === 'custom' && project.design.customSize ? project.design.customSize.width : aspect.width;
    const nextHeight = aspectId === 'custom' && project.design.customSize ? project.design.customSize.height : aspect.height;
    const command: Command<Project> = {
      label: 'Change aspect ratio',
      coalesceKey: 'aspect',
      apply: (p) => ({
        ...p,
        design: { ...p.design, aspectId },
        export: { ...p.export, width: nextWidth, height: nextHeight }
      }),
      revert: (p) => ({ ...p, design: before, export: beforeExport }),
      merge: (previous) => ({
        ...previous,
        apply: (p) => ({
          ...p,
          design: { ...p.design, aspectId },
          export: { ...p.export, width: nextWidth, height: nextHeight }
        })
      })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },

  setExport: (patch) => {
    const { project, history } = get();
    const before = project.export;
    const command: Command<Project> = {
      label: 'Change export settings',
      coalesceKey: 'export',
      apply: (p) => ({ ...p, export: { ...p.export, ...patch } }),
      revert: (p) => ({ ...p, export: before }),
      merge: (previous) => ({ ...previous, apply: (p) => ({ ...p, export: { ...p.export, ...patch } }) })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },

  setMedia: (patch) => set((s) => ({ media: { ...s.media, ...patch } })),
  setSync: (patch) => set((s) => ({ sync: { ...s.sync, ...patch } })),
  setRender: (patch) => set((s) => ({ render: { ...s.render, ...patch } })),
  setTranscription: (patch) => set((s) => ({ transcription: { ...s.transcription, ...patch } })),
  setVoiceoverJob: (patch) => set((s) => ({ voiceoverJob: { ...s.voiceoverJob, ...patch } })),
  setAudioMissing: (audioMissing) => set({ audioMissing }),
  setVoiceoverMix: (patch) => {
    const { project, history } = get();
    if (!project.voiceover) return;
    const before = project.voiceover;
    const after: VoiceoverMeta = { ...before, ...patch };
    const command: Command<Project> = {
      label: 'Adjust voiceover mix',
      coalesceKey: 'voiceover-mix',
      apply: (p) => ({ ...p, voiceover: after }),
      revert: (p) => ({ ...p, voiceover: before }),
      merge: (previous) => ({ ...previous, apply: (p) => ({ ...p, voiceover: after }) })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },
  setAnalysis: (patch) =>
    set((s) => ({
      peaks: patch.peaks !== undefined ? patch.peaks : s.peaks,
      spectrum: patch.spectrum !== undefined ? patch.spectrum : s.spectrum,
      beatGrid: patch.beatGrid !== undefined ? patch.beatGrid : s.beatGrid
    })),
  setPlayhead: (timeUs) => set({ playheadUs: timeUs }),
  setPlaying: (playing) => set({ playing }),
  setLoop: (loop) => set({ loop }),
  setSelection: (lineIds) => set({ selectedIds: lineIds }),
  toggleLineSelection: (lineId, additive) =>
    set((s) => {
      if (!additive) return { selectedIds: [lineId] };
      return {
        selectedIds: s.selectedIds.includes(lineId)
          ? s.selectedIds.filter((id) => id !== lineId)
          : [...s.selectedIds, lineId]
      };
    }),
  setPanel: (panel) => set({ panel }),
  setShowGuides: (show) => set({ showGuides: show }),
  setReduceMotion: (reduce) => set({ reduceMotion: reduce }),
  setShowStageGuides: (show) => set({ showStageGuides: show }),
  setShowHeat: (show) => set({ showHeat: show }),
  bumpImageAssets: () => set((s) => ({ imageAssetsVersion: s.imageAssetsVersion + 1 })),
  setUiMode: (mode) => {
    const { project, history } = get();
    const command: Command<Project> = {
      label: 'Switch mode',
      apply: (p) => ({ ...p, ui: { ...p.ui, mode } }),
      revert: (p) => ({ ...p, ui: { ...p.ui, mode: p.ui.mode } })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, dirty: true });
  },
  setZoom: (zoomPxPerSecond) =>
    set((s) => ({
      project: { ...s.project, ui: { ...s.project.ui, zoomPxPerSecond: Math.max(2, Math.min(4000, zoomPxPerSecond)) } },
      dirty: true
    })),
  setStoryboardMark: (lineId, mark) =>
    set((s) => ({
      project: { ...s.project, ui: { ...s.project.ui, storyboard: { ...s.project.ui.storyboard, [lineId]: mark } } },
      dirty: true
    })),
  // UI-only state: persisted with the project, deliberately not on the undo
  // stack (dismissal is not an edit a user should be able to undo).
  completeTour: () =>
    set((s) => ({
      project: { ...s.project, ui: { ...s.project.ui, tourCompleted: true } },
      dirty: true
    })),
  markDirty: () => set({ dirty: true }),
  notify: (notice) =>
    set((s) => ({ notices: [...s.notices, { ...notice, id: newId('nt') }].slice(-4) })),
  dismissNotice: (id) => set((s) => ({ notices: s.notices.filter((n) => n.id !== id) })),

  startTapSync: () =>
    set((s) => ({
      tapActive: true,
      tap: createTapSession({ lineCount: s.project.lyrics.lines.length }),
      panel: 'lyrics'
    })),
  stopTapSync: () => set({ tapActive: false }),
  tapAt: (timeUs) => set((s) => ({ tap: tapReducer(s.tap, { type: 'TAP', timeUs }, s.project.lyrics.lines.length) })),
  tapUndo: () => set((s) => ({ tap: tapReducer(s.tap, { type: 'UNDO' }, s.project.lyrics.lines.length) })),
  tapRetap: (timeUs) =>
    set((s) => ({ tap: tapReducer(s.tap, { type: 'REDO_LAST_TAP', timeUs }, s.project.lyrics.lines.length) })),
  tapReset: () => set((s) => ({ tap: tapReducer(s.tap, { type: 'RESET' }, s.project.lyrics.lines.length) })),
  setTapCompensation: (compensationUs) =>
    set((s) => ({ tap: tapReducer(s.tap, { type: 'SET_COMPENSATION', compensationUs }, s.project.lyrics.lines.length) })),
  applyTapTimings: () => {
    const { project, history, tap } = get();
    if (tap.taps.length === 0) return;
    const before = project.lyrics.lines;
    const timed = applyTaps(before, tap, { durationUs: project.audio?.durationUs ?? null });
    const processed = postProcess(timed, { durationUs: project.audio?.durationUs ?? null });
    const command: Command<Project> = {
      label: 'Apply tap-sync timings',
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: processed } }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before } })
    };
    const result = applyCommand(project, history, command);
    set({ project: result.state, history: result.history, tapActive: false, dirty: true });
  }
}));

/** Words for a line, rebuilt after a text edit. */
export function wordsForLine(line: Line): Line['words'] {
  return highlightTokens(line.text).map((token, i) => ({
    id: `${line.id}_w${i}`,
    text: token.text.trim(),
    norm: '',
    start: 0,
    end: 0,
    confidence: 0,
    source: 'estimate' as const,
    locked: false
  }));
}

/** Convenience selector: the line the playhead is inside. */
export function selectCurrentLine(state: EditorState): Line | null {
  return (
    state.project.lyrics.lines.find(
      (l) => compositionToLyricTime(state.project, state.playheadUs) >= l.start && compositionToLyricTime(state.project, state.playheadUs) <= l.end
    ) ?? null
  );
}

/** Convenience selector: next line after the playhead, used by tap-sync UX. */
export function selectNextUntimedLine(state: EditorState): Line | null {
  return state.project.lyrics.lines.find((l) => l.end <= l.start) ?? null;
}

void applyBatch;
