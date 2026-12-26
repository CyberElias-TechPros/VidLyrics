import type { Microseconds } from './time';
import type { EasingName } from './render/easing';

/** Re-exported so callers can brand timings from one place. */
export type { Microseconds };

/* ------------------------------------------------------------------ *
 * IDENTIFIERS
 * ------------------------------------------------------------------ */

export type Id = string;

/* ------------------------------------------------------------------ *
 * LYRICS
 * ------------------------------------------------------------------ */

/** Provenance of a timestamp. Drives confidence heat and undo semantics. */
export type TimingSource = 'human' | 'align' | 'asr' | 'estimate' | 'tap' | 'tts';

export type SceneLayout = 'caption' | 'title' | 'stat' | 'bullets' | 'quote' | 'code' | 'chart';

export type SceneTransition = 'fade' | 'wipe' | 'slide' | 'zoom' | 'none';

export type EnterMotion =
  | 'fade'
  | 'rise'
  | 'clip'
  | 'blur'
  | 'wordCascade'
  | 'zoom'
  | 'spring'
  /** Character-by-character reveal (linear wipe, typewriter cadence). */
  | 'typewriter'
  /** Falls from above with a springy settle. */
  | 'drop'
  /** Words pop in one after another (per-word stagger on top of a fade). */
  | 'wordPop'
  | 'none';

export type ExitMotion = 'fade' | 'sink' | 'blur' | 'none';

export interface ChartDatum {
  label: string;
  value: number;
  color?: string;
}

/**
 * Optional programmatic visual spec for a single scene/line.
 *
 * Lines without `scene` render as standard lyric captions, preserving 100%
 * backwards compatibility with v1/v2 projects while letting code-authored and
 * script-to-video projects drive multi-scene layouts, data charts, code cards,
 * per-scene backgrounds and transitions on the exact same timeline.
 */
export type SpriteMotion = 'none' | 'fade' | 'float' | 'bounce' | 'slide-left' | 'slide-right';

/** Deterministic whole-image action applied over the owning scene's duration. */
export type SpriteAction = 'none' | 'idle' | 'walk' | 'jump';

/** A whole-image character/prop layer. Coordinates and width are normalized to the composition. */
export interface SpritePlacement {
  id: Id;
  assetId: Id;
  /** Local display label only; asset payload remains in IndexedDB. */
  assetName?: string;
  /** Center point in normalized composition coordinates (0..1). */
  x: number;
  y: number;
  /** Rendered width as a fraction of composition width; height follows source aspect ratio. */
  width: number;
  rotation: number;
  opacity: number;
  zIndex: number;
  motion: SpriteMotion;
  /** Optional deterministic whole-image action; older placements default to none. */
  action?: SpriteAction;
}

/**
 * A 3D model placement. Like a sprite, the asset payload (GLB/GLTF) is a
 * local IndexedDB record; only the placement metadata lives in the project.
 * The model is rendered through the WebGL layer (see `modelLayer.ts`) with a
 * Canvas2D placeholder fallback when WebGL2 is unavailable.
 *
 * Position, scale and rotation are normalized so the same placement renders
 * identically in preview and export on any composition size.
 */
export interface ModelPlacement {
  id: Id;
  assetId: Id;
  /** Local display label only; asset payload remains in IndexedDB. */
  assetName?: string;
  /** Center point in normalized composition coordinates (0..1). */
  x: number;
  y: number;
  /** Model size as a fraction of composition width (height follows model aspect). */
  width: number;
  /** Yaw rotation in degrees (0..360). */
  rotation: number;
  opacity: number;
  zIndex: number;
  /**
   * Deterministic orbit motion: the model slowly rotates on its vertical axis
   * across the owning scene's duration. 'none' holds the placement still.
   */
  motion: 'none' | 'orbit';
}

/** Reusable project-local whole-image character/prop preset; placements copy these defaults. */
export interface CharacterDefinition {
  id: Id;
  name: string;
  assetId: Id;
  assetName: string;
  defaultX: number;
  defaultY: number;
  defaultWidth: number;
  defaultMotion: SpriteMotion;
  defaultAction?: SpriteAction;
  /** Optional user-entered provenance/licensing reminder; never interpreted as executable data. */
  provenance?: string;
}

/**
 * A resolved 3D model asset: the raw GLB/GLTF buffer plus source bounds. The
 * WebGL model layer compiles this into a three.js Object3D lazily and caches
 * it by asset id; the Canvas2D fallback uses `width`/`height` to draw a
 * placeholder frame. Buffers are never interpreted as executable data.
 */
export interface ModelAsset {
  /** Raw GLB/GLTF bytes (ArrayBuffer). Held in IndexedDB, copied per scene build. */
  buffer: ArrayBuffer;
  /** Source model width in world units (model bounding box). */
  width: number;
  /** Source model height in world units. */
  height: number;
  /** Source model depth in world units. */
  depth: number;
}

export interface SceneVisual {
  /** Ordered at paint time by zIndex; image assets are local IndexedDB records. */
  sprites?: SpritePlacement[];
  /** 3D model placements, rendered through the WebGL layer (Canvas2D placeholder fallback). */
  models?: ModelPlacement[];
  layout?: SceneLayout;
  /** Eyebrow label above the headline, or filename/language tag for `code`. */
  kicker?: string;
  /** Supporting caption, subtitle, or quote attribution. */
  subtext?: string;
  /** Hero metric for `stat` layout (e.g. "100%", "$0", "10x"). */
  value?: string;
  /** List items for `bullets` layout, or code lines for `code` layout. */
  items?: string[];
  /** Data bars for `chart` layout, animated across the scene duration. */
  chart?: ChartDatum[];
  /** Per-scene background override (solid, gradient, mesh, image, visualizer). */
  background?: Partial<Pick<BackgroundSpec, 'kind' | 'assetId' | 'colors' | 'motion' | 'scrim'>>;
  /** Per-scene entrance motion override. */
  enter?: EnterMotion;
  /** Per-scene exit motion override. */
  exit?: ExitMotion;
  /** Transition applied when switching into this scene's background. */
  transition?: SceneTransition;
  /** Optional explicit spoken narration for local TTS (defaults to derived scene copy). */
  narration?: string;
  /** Optional language label for `code` scenes (e.g. `ts`, `json`, `bash`). */
  language?: string;
  /** Optional accent colour override for badges, dividers, bullets and bars. */
  accent?: string;
}

export interface Word {
  id: Id;
  /** The characters the user sees. Never rewritten destructively. */
  text: string;
  /** Normalised form used for matching/alignment. Never displayed. */
  norm: string;
  start: Microseconds;
  end: Microseconds;
  /** 0..1. 1 === set or confirmed by a human. */
  confidence: number;
  source: TimingSource;
  locked: boolean;
}

export interface Line {
  id: Id;
  /** Original text exactly as imported/typed. The source of truth for display. */
  text: string;
  words: Word[];
  start: Microseconds;
  end: Microseconds;
  sectionId: Id | null;
  /** Timing is authoritative; the user will not accept automatic edits. */
  locked: boolean;
  /** Per-line override, merged over the theme defaults. */
  style: Partial<LineStyle>;
  /** Optional programmatic scene layout, data and background override. */
  scene?: SceneVisual;
  /** Optional second voice (duet / call-and-response). */
  speaker: 'A' | 'B' | null;
  /** Optional translated/romanised companion line, rendered beneath. */
  translation: string | null;
  source: TimingSource;
  /**
   * 0..1 confidence that this line's timing is correct, when a heuristic or an
   * aligner produced it. Absent when the user set the timing themselves.
   */
  confidence?: number;
}

export type SectionKind =
  | 'INTRO'
  | 'VERSE'
  | 'PRE_CHORUS'
  | 'CHORUS'
  | 'HOOK'
  | 'REFRAIN'
  | 'BRIDGE'
  | 'BREAKDOWN'
  | 'INSTRUMENTAL'
  | 'OUTRO'
  | 'UNKNOWN';

export interface Section {
  id: Id;
  kind: SectionKind;
  label: string;
  /** Index among sections of the same kind — drives palette/scene variation. */
  occurrence: number;
}

/* ------------------------------------------------------------------ *
 * DESIGN
 * ------------------------------------------------------------------ */

export type AspectId = '16:9' | '9:16' | '1:1' | '4:5' | '4:3' | 'custom';

export interface Aspect {
  id: AspectId;
  label: string;
  width: number;
  height: number;
  /** Fractional insets that platform UI overlays, per edge. */
  safeArea: { top: number; right: number; bottom: number; left: number };
}

export type BackgroundKind = 'gradient' | 'image' | 'solid' | 'mesh' | 'visualizer' | 'horizon' | 'particles';

export type ParticleFormation = 'sphere' | 'heart' | 'explosion' | 'morph';

export interface BackgroundSpec {
  kind: BackgroundKind;
  /** Theme-supplied default; may reference an asset id for 'image'. */
  assetId: Id | null;
  colors: string[];
  /** Ken Burns / drift amount, 0 disables. */
  motion: number;
  /** Opacity of the darkening scrim behind text (readability floor). */
  scrim: number;
  /** FFT band used to drive the visualizer, 0..1. */
  visualizerBand: number;
  visualizerGain: number;
  /** Seeded particle-world settings used when kind is 'particles'. */
  particles?: { seed: number; formation: ParticleFormation };
}

export interface TypographySpec {
  fontStack: string;
  /** Weight for the active lyric line. */
  weight: number;
  /** Font size as a fraction of composition height. */
  sizeRatio: number;
  lineHeight: number;
  letterSpacing: number;
  align: 'left' | 'center' | 'right';
  /** Vertical anchor within the safe area. */
  anchor: 'top' | 'center' | 'bottom';
  uppercase: boolean;
  color: string;
  activeColor: string;
  shadowBlur: number;
  shadowColor: string;
  shadowOffsetY: number;
  /** Outline/halo width in px at 1080p, scaled with composition. */
  outlineWidth: number;
  outlineColor: string;
  /**
   * How the un-sung portion of each word is painted. `solid` fills with
   * `color` (historical behaviour), `outline` strokes only so words fill in
   * as karaoke activates them, and `gradient` runs `activeColor`→`color`
   * top-to-bottom. Optional so older projects validate unchanged.
   */
  fill?: 'solid' | 'outline' | 'gradient';
}

export type KaraokeMode = 'line' | 'word' | 'progressive' | 'none';

export interface KaraokeSpec {
  mode: KaraokeMode;
  /** Progressive fill sweeps horizontally inside the word box. */
  fillEase: 'linear' | 'smooth';
  glow: number;
  scale: number;
  /** Colour transition on activation. */
  colorShift: boolean;
  /** Snap word activation to the nearest detected beat. */
  beatAware: boolean;
}

export interface MotionSpec {
  enter: EnterMotion;
  exit: ExitMotion;
  /** Duration in microseconds for enter/exit transitions. */
  enterUs: Microseconds;
  exitUs: Microseconds;
  /** Overlap between consecutive lines, microseconds. */
  overlapUs: Microseconds;
  intensity: number;
}

export interface LineStyle {
  sizeRatio: number;
  weight: number;
  color: string;
  uppercase: boolean;
  align: 'left' | 'center' | 'right';
}

/**
 * One animated value on the composition clock.
 *
 * `easing` describes the curve FROM the previous keyframe INTO this one; the
 * first keyframe's easing is never sampled. Sampling is a pure function of
 * (keys, timeUs) — see `render/keyframes.ts` — so scrubbing backwards and the
 * offline exporter always agree.
 */
export interface Keyframe {
  t: Microseconds;
  value: number;
  easing?: EasingName;
}

/** A keyframe track bound to one numeric parameter of an effect instance. */
export interface EffectKeyframeSet {
  /** Parameter key this track animates; ignored unless the effect declares that parameter numeric. */
  param: string;
  keys: Keyframe[];
}

/**
 * One instance in the project's composable effect stack.
 *
 * Instances render in array order inside the shared `renderFrame` pipeline, so
 * preview, frame review and export see the identical stack. Unknown `effectId`
 * values are preserved in project data but never rendered — the same posture
 * as sprites whose artwork is missing.
 */
/**
 * Audio-reactive modulation of one numeric parameter on the owning effect
 * instance. Signals are pure functions of the precomputed spectrum/beat grid
 * and `musicTimeUs`, so preview, scrub and export always resolve identically.
 */
export interface AudioBinding {
  signal: 'bass' | 'mid' | 'treble' | 'volume' | 'beat';
  /** Numeric parameter key on the owning effect instance. */
  param: string;
  /** Added as `(signal - threshold) * gain`, then clamped to the param range. */
  gain: number;
  /** Look-back window for the running average; 0 = instant value. */
  smoothingUs: Microseconds;
  /** Signal level treated as "no modulation". */
  threshold: number;
}

export interface EffectInstance {
  id: Id;
  effectId: string;
  enabled: boolean;
  /** Static values; missing keys fall back to the effect's declared defaults. */
  params: Record<string, number | boolean | string>;
  keyframes?: EffectKeyframeSet[];
  /** Optional audio bindings; only numeric params are modulated. */
  audio?: AudioBinding[];
  /**
   * Layer target: 'frame' (default) paints over the finished frame;
   * 'background' paints behind sprites and captions so text stays sharp
   * (the ContentSkills "effects apply to visual only" rule).
   */
  target?: 'frame' | 'background';
  /** Editing lock: the panel refuses param/order changes while set. */
  locked?: boolean;
}

export interface BrandSpec {
  enabled: boolean;
  text: string;
  logoAssetId: Id | null;
  position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  opacity: number;
}

export interface CardSpec {
  enabled: boolean;
  title: string;
  subtitle: string;
  durationUs: Microseconds;
}

export interface Design {
  themeId: string;
  aspectId: AspectId;
  customSize: { width: number; height: number } | null;
  background: BackgroundSpec;
  typography: TypographySpec;
  karaoke: KaraokeSpec;
  motion: MotionSpec;
  brand: BrandSpec;
  intro: CardSpec;
  outro: CardSpec;
  /** Album-art derived accent colour, if the user extracted a palette. */
  accent: string | null;
  /**
   * Composable whole-frame effect stack, painted in order after the scene.
   * Always present since project format v10; readers treat a missing array
   * (projects restored from storage written by an older build) as empty.
   */
  effects: EffectInstance[];
}

/* ------------------------------------------------------------------ *
 * AUDIO + ASSETS
 * ------------------------------------------------------------------ */

export interface EnergyMarker { start: Microseconds; level: 'quiet' | 'steady' | 'lift' }

export interface AudioMeta {
  /** Accepted section markers in the original track clock, not generated on reload. */
  energyMap?: EnergyMarker[];
  /** Key into the local asset store. Content-hash addressed. */
  assetId: Id;
  fileName: string;
  mimeType: string;
  bytes: number;
  durationUs: Microseconds;
  sampleRate: number;
  channels: number;
  peaksAssetId: Id;
  /** SHA-256 of the file bytes; used for dedupe and for re-linking assets. */
  contentHash: string;
}

export interface AssetRecord {
  id: Id;
  kind: 'audio' | 'peaks' | 'image' | 'video' | 'json';
  fileName: string;
  mimeType: string;
  bytes: number;
  contentHash: string;
  createdAt: number;
}

export type VoiceoverMode = 'timed' | 'sequential';

/** Shared routing roles for independent local audio cues and generated dialogue. */
export type AudioCueRole = 'dialogue' | 'music' | 'ambience' | 'sfx';

export interface AudioDuckingConfig {
  enabled: boolean;
  /** Attenuation amount from 0 (off) to 1 (full duck). */
  amount: number;
  attackUs: Microseconds;
  releaseUs: Microseconds;
}

export interface AudioBusConfig {
  gain: number;
  muted: boolean;
  solo: boolean;
  /** Music-bus sidechain behavior; omitted on other buses. */
  ducking?: AudioDuckingConfig;
}

export type AudioBusMap = Record<AudioCueRole, AudioBusConfig>;

export function createDefaultAudioBuses(): AudioBusMap {
  return {
    dialogue: { gain: 1, muted: false, solo: false },
    music: { gain: 1, muted: false, solo: false, ducking: { enabled: true, amount: 0.35, attackUs: 120_000, releaseUs: 300_000 } },
    ambience: { gain: 1, muted: false, solo: false },
    sfx: { gain: 1, muted: false, solo: false }
  };
}

/** Local PCM source placed on the project composition clock; media bytes remain in IndexedDB. */
export interface AudioCue {
  id: Id;
  assetId: Id;
  fileName: string;
  role: AudioCueRole;
  startUs: Microseconds;
  durationUs: Microseconds;
  sourceInUs: Microseconds;
  sourceOutUs: Microseconds;
  gain: number;
  fadeInUs: Microseconds;
  fadeOutUs: Microseconds;
  loop: boolean;
  enabled: boolean;
  /** Compact normalized peak envelope for fast editor timeline rendering. */
  waveform?: number[];
  waveformDurationUs?: Microseconds;
}

export interface VoiceoverMeta {
  assetId: Id;
  fileName: string;
  mimeType: string;
  bytes: number;
  contentHash: string;
  sampleRate: number;
  durationUs: Microseconds;
  voiceId: string;
  /** Optional second voice used for lines assigned to speaker 'B'. */
  voiceIdB?: string | null;
  /** Whether speech followed existing cue starts ('timed') or timed the script ('sequential'). */
  mode?: VoiceoverMode;
  /** Inter-scene pause in ms used when `mode === 'sequential'`. */
  pauseMs?: number;
  /** Signature of lyric order, text and starts used to synthesize this track. */
  sourceSignature: string;
  enabled: boolean;
  musicGain: number;
  speechGain: number;
  createdAt: number;
}

/* ------------------------------------------------------------------ *
 * EXPORT
 * ------------------------------------------------------------------ */

export type CodecId = 'h264' | 'vp9' | 'av1';

export interface ExportSettings {
  presetId: string;
  width: number;
  height: number;
  fps: number;
  videoBitrate: number;
  codec: CodecId;
  audioBitrate: number;
  /** Applied at render time only — never written back into stored timings. */
  globalOffsetUs: Microseconds;
  /** Trim range, defaults to the full audio duration. */
  rangeStartUs: Microseconds;
  rangeEndUs: Microseconds;
  includeAudio: boolean;
  fileName: string;
}

/* ------------------------------------------------------------------ *
 * PROJECT
 * ------------------------------------------------------------------ */

export type LyricSource = 'user' | 'file' | 'asr' | 'script' | 'spec' | 'empty';

export interface LyricsState {
  source: LyricSource;
  /** Raw text the user supplied, preserved verbatim for re-parsing. */
  originalText: string;
  originalFileName: string | null;
  lines: Line[];
}

/** Scene-director rough-draft review: candidate status from the review loop. */
export type CandidateStatus = 'draft' | 'usable' | 'rejected';
/** Persisted review marks for one line's storyboard candidates. */
export interface StoryboardMark {
  /** Index of the candidate chosen for the cut. */
  pick: number;
  /** Status per candidate, aligned with `Shot.candidates`. */
  status: CandidateStatus[];
}

export interface Project {
  formatVersion: number;
  id: Id;
  createdAt: number;
  updatedAt: number;
  meta: {
    title: string;
    artist: string;
    album: string;
    language: string;
    notes: string;
  };
  audio: AudioMeta | null;
  voiceover: VoiceoverMeta | null;
  /** Independently timed local source clips layered over the composition. */
  audioCues: AudioCue[];
  /** Role-routed bus controls shared by cues and the legacy music/voice tracks. */
  audioBuses: AudioBusMap;
  /** Reusable whole-image character/prop presets owned by this project. */
  characters: CharacterDefinition[];
  lyrics: LyricsState;
  sections: Section[];
  design: Design;
  export: ExportSettings;
  /** Editor-only, persisted so a reload restores the exact working context. */
  ui: {
    /**
     * Interface complexity for this project: `beginner` = guided minimal
     * workflow, `pro` = the full studio, `advanced` = pro plus power tools
     * surfaced (bindings, raw export settings, production detail).
     */
    mode: 'beginner' | 'pro' | 'advanced';
    zoomPxPerSecond: number;
    selection: Id | null;
    lastPlayheadUs: Microseconds;
    /** Scene-director rough-draft review marks, persisted across reloads. */
    storyboard?: Record<Id, StoryboardMark>;
    /** One-time guided tour dismissed for this project (beginner mode). */
    tourCompleted?: boolean;
  };
}

export interface ProjectFile {
  kind: 'vidlyrics.project';
  formatVersion: number;
  /** Written by, for forward-compat refusals. */
  app: { name: string; version: string };
  exportedAt: number;
  project: Project;
  /** Asset manifests without payloads; the file itself carries no binaries. */
  assets: AssetRecord[];
}

/* ------------------------------------------------------------------ *
 * STATE MACHINES (explicit lifecycles — no ambiguous booleans)
 * ------------------------------------------------------------------ */

export type MediaState =
  | 'IDLE'
  | 'IMPORTING'
  | 'VALIDATING'
  | 'DECODING'
  | 'ANALYZING'
  | 'READY'
  | 'FAILED'
  | 'CANCELLED';

export type SyncState = 'IDLE' | 'PARSING' | 'ALIGNING' | 'COMPLETE' | 'FAILED' | 'CANCELLED';

export type RenderState =
  | 'IDLE'
  | 'QUEUED'
  | 'PREPARING'
  | 'RENDERING'
  | 'ENCODING'
  | 'MUXING'
  | 'VALIDATING'
  | 'COMPLETE'
  | 'FAILED'
  | 'CANCELLED';

/** Every failure carries a machine-readable recovery route, never a dead end. */
export type RecoveryRoute =
  | 'retry'
  | 'manual-tap-sync'
  | 'lower-resolution'
  | 'shorter-range'
  | 'smaller-model'
  | 'remove-project'
  | 'close-other-tab'
  | 'update-browser'
  | 'try-different-file'
  | 'documentation';

export interface AppError {
  code: string;
  title: string;
  /** Plain-language explanation of what happened. */
  detail: string;
  /** What the user should do next. */
  recovery: RecoveryRoute[];
  /** Technical detail, shown behind a disclosure, never in a toast. */
  technical?: string;
  retryable: boolean;
  fatal: boolean;
}
