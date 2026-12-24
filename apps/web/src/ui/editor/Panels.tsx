import { EnergyMap } from "./EnergyMap";
import { matchTranscript } from '../../core/timing/transcriptMatch';
import { StyleLibrary } from './StyleLibrary';
import { StoryboardThumbnail } from './StoryboardThumbnail';
import { SceneDirector, TimingReview } from './ProductionTools';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useEditor } from '../../state/store';
import type { AssetRecord, AudioBinding, AudioCueRole, AudioDuckingConfig, BackgroundKind, BackgroundSpec, CharacterDefinition, EffectInstance, ExportSettings, Line, SceneLayout, SceneTransition, SpriteAction, SpriteMotion, SpritePlacement, VoiceoverMode } from '../../core/types';
import { EFFECT_DEFINITIONS, getEffectDefinition } from '../../core/render/effects/registry';
import { isVideoSpecJson } from '../../core/spec/schema';
import { sampleImagePalette } from '../../core/design/artworkPalette';
import { readProjectVoicePrefs } from '../../core/spec/compiler';
import { estimateScriptPace, type ScriptSplitMode } from '../../core/lyrics/script';
import { reviewSceneBoundaries } from '../../core/lyrics/sceneBoundaries';
import { isRenderInProgress, isStoryboardSource, type ProductionRenderBlocker } from '../../core/project/production';
import { appError } from '../../core/errors';
import { isVoiceoverCurrent } from '../../core/audio/voiceover';
import { repairWordCueBounds } from '../../core/lyrics/repairCues';
import { SCENE_STARTERS, type SceneStarterId } from '../../core/lyrics/sceneStarters';
import { THEMES, ASPECTS, EXPORT_PRESETS, getExportPreset, exportSettingsFromPreset, estimateOutputBytes, estimateRender, formatBytes, getTheme } from '../../core/design/tokens';
import { SUBTITLE_FORMATS } from '../../core/export/subtitles';
import { formatClock, formatTimecode, usToSeconds } from '../../core/time';
import { newId } from '../../core/project/factory';
import { sortLines } from '../../core/timing/postprocess';
import { buildScene } from '../../core/render/scene';
import { listAssets } from '../../storage/projectRepo';
import { detectInstrumentalRegions } from '../../core/timing/postprocess';
import {
  importVideoSpecText, timelineDurationUs, exportSubtitle, exportProjectFile, exportPortableProject, exportVideoSpecFile, importImageAsset, runExport, downloadExportResult,
  transcribeAudio, cancelTranscription, applyGeneratedTranscript, dismissGeneratedTranscript,
  generateVoiceover, cancelVoiceoverGeneration, downloadGeneratedVoiceover, removeGeneratedVoiceover,
  seekTo, hydrateImagesFromStorage, getSceneImages
} from '../../media/session';
import { PIPER_VOICES, bundledVoice, DEFAULT_VOICE_B } from '../../core/audio/voices';
import { useDeliveryPlan } from './useDeliveryPlan';
import { exportPreflight } from './exportPreflight';
import { useDebounced } from '../../lib/hooks';
import { deliveryWarnings } from '../../media/export/delivery';
import { translate } from '../../core/i18n/i18n';

/* ------------------------------ Lyrics ------------------------------ */

const TRANSCRIPTION_LANGUAGES = [
  ['auto', 'Auto-detect'], ['en', 'English'], ['yo', 'Yoruba'], ['ig', 'Igbo'], ['ha', 'Hausa'],
  ['fr', 'French'], ['es', 'Spanish'], ['pt', 'Portuguese'], ['ar', 'Arabic'], ['de', 'German'],
  ['it', 'Italian'], ['sw', 'Swahili'], ['zh', 'Chinese']
] as const;

function isGenerationBusy(state: string): boolean {
  return ['PREPARING', 'DOWNLOADING', 'LOADING', 'RUNNING', 'SAVING'].includes(state);
}

const SCENE_LAYOUTS: { id: SceneLayout; label: string }[] = [
  { id: 'caption', label: 'Caption / Lyric' },
  { id: 'title', label: 'Title card' },
  { id: 'stat', label: 'Hero stat' },
  { id: 'bullets', label: 'Bullet list' },
  { id: 'quote', label: 'Pull quote' },
  { id: 'code', label: 'Code window' },
  { id: 'chart', label: 'Bar chart' }
];

const SCENE_TRANSITIONS: SceneTransition[] = ['fade', 'slide', 'wipe', 'zoom', 'none'];
const SCENE_BACKGROUND_OPTIONS: { id: 'inherit' | BackgroundKind; label: string }[] = [
  { id: 'inherit', label: 'Use project background' },
  { id: 'gradient', label: 'Gradient' },
  { id: 'horizon', label: 'Horizon' },
  { id: 'mesh', label: 'Mesh' },
  { id: 'particles', label: 'Particles' },
  { id: 'solid', label: 'Solid colour' },
  { id: 'visualizer', label: 'Visualizer' },
  { id: 'image', label: 'Image…' }
];

/** Insert or replace a keyframe for one numeric param at the given time. */
function upsertEffectKeyframe(instance: EffectInstance, param: string, t: number, value: number) {
  const tracks = instance.keyframes ?? [];
  const existing = tracks.find((track) => track.param === param);
  const keys = [...(existing?.keys ?? [])].filter((key) => key.t !== t);
  keys.push({ t, value });
  keys.sort((a, b) => a.t - b.t);
  return [...tracks.filter((track) => track.param !== param), { param, keys }];
}

/** Remove one keyframe by index; empty tracks drop out entirely. */
function removeEffectKeyframe(instance: EffectInstance, param: string, keyIndex: number) {
  const tracks = instance.keyframes ?? [];
  const next = tracks
    .map((track) =>
      track.param === param
        ? { ...track, keys: track.keys.filter((_key, index) => index !== keyIndex) }
        : track
    )
    .filter((track) => track.keys.length > 0);
  return next;
}

function StoryboardCardControls({ line, onSetEnd, onSetTransition }: {
  line: Line;
  onSetEnd: (lineId: string, endUs: number) => void;
  onSetTransition: (lineId: string, transition: SceneTransition) => void;
}) {
  const durationSeconds = (line.end - line.start) / 1_000_000;
  const [durationDraft, setDurationDraft] = useState(durationSeconds.toFixed(2));
  useEffect(() => setDurationDraft(durationSeconds.toFixed(2)), [line.id, line.start, line.end]);

  const commitDuration = () => {
    const seconds = Number(durationDraft);
    if (durationDraft.trim() === '' || !Number.isFinite(seconds)) {
      setDurationDraft(durationSeconds.toFixed(2));
      return;
    }
    onSetEnd(line.id, line.start + Math.max(250_000, Math.round(seconds * 1_000_000)));
  };

  return (
    <div className="ed-storyboard-controls">
      <label className="ed-storyboard-control">
        <span>Duration</span>
        <span className="ed-storyboard-duration-input">
          <input
            type="number"
            min="0.25"
            step="0.25"
            value={durationDraft}
            aria-label={`Scene duration in seconds: ${line.text}`}
            onChange={(event) => setDurationDraft(event.target.value)}
            onBlur={commitDuration}
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          />
          <span aria-hidden="true">s</span>
        </span>
      </label>
      <label className="ed-storyboard-control">
        <span>Transition</span>
        <select
          value={line.scene?.transition ?? 'fade'}
          aria-label={`Scene transition: ${line.text}`}
          onChange={(event) => onSetTransition(line.id, event.target.value as SceneTransition)}
        >
          {SCENE_TRANSITIONS.map((transition) => <option key={transition} value={transition}>{transition}</option>)}
        </select>
      </label>
    </div>
  );
}

export function LyricsPanel({ draft, onDraftChange, jump }: {
  draft: string;
  onDraftChange: (draft: string) => void;
  jump: { focus?: string } | null;
}) {
  const lines = useEditor((s) => s.project.lyrics.lines);
  const lyricsSource = useEditor((s) => s.project.lyrics.source);
  const projectId = useEditor((s) => s.project.id);
  const sections = useEditor((s) => s.project.sections);
  const playheadUs = useEditor((s) => s.playheadUs);
  const selectedIds = useEditor((s) => s.selectedIds);
  const showHeat = useEditor((s) => s.showHeat);
  const imageAssetsVersion = useEditor((s) => s.imageAssetsVersion);
  const store = useEditor();
  const storyboardScene = useMemo(() => buildScene(store.project, {
    reduceMotion: store.reduceMotion,
    assets: { images: getSceneImages() },
    pixelRatio: 1,
    durationUs: null
  }), [store.project, store.reduceMotion, imageAssetsVersion]);
  const [query, setQuery] = useState('');
  const [pasteOpen, setPasteOpen] = useState(lines.length === 0);
  const [chosenMode, setComposeMode] = useState<'lyrics' | 'script' | null>(null);
  const composeMode = chosenMode ?? (store.project.audio ? 'lyrics' : 'script');
  const [splitMode, setSplitMode] = useState<ScriptSplitMode>('sentences');
  const [scriptWpm, setScriptWpm] = useState(155);
  const isSpec = useMemo(() => isVideoSpecJson(draft), [draft]);
  const [whisperModel, setWhisperModel] = useState<'tiny' | 'base'>('tiny');
  const [centre, setCentre] = useState(false);
  const [transcriptionLanguage, setTranscriptionLanguage] = useState('auto');
  const [voiceChoice, setVoiceChoice] = useState<string | null>(null);
  const [voiceChoiceB, setVoiceChoiceB] = useState<string | null>(null);
  const [voiceModeChoice, setVoiceModeChoice] = useState<VoiceoverMode | null>(null);
  const [pauseChoice, setPauseMs] = useState<number | null>(null);
  const voicePrefs = useMemo(() => readProjectVoicePrefs(store.project), [store.project]);
  const pauseMs = pauseChoice ?? voicePrefs?.pauseMs ?? 300;
  const debouncedDraft = useDebounced(draft, 300);
  const paceEstimate = useMemo(() => {
    if (isSpec || composeMode !== 'script' || !debouncedDraft.trim()) return null;
    return estimateScriptPace(debouncedDraft, {
      mode: splitMode,
      wordsPerMinute: scriptWpm,
      pauseMs,
      audioDurationUs: store.project.audio?.durationUs ?? null
    });
  }, [debouncedDraft, isSpec, composeMode, splitMode, scriptWpm, pauseMs, store.project.audio]);
  const [sceneEditorOpen, setSceneEditorOpen] = useState(false);
  const [sceneView, setSceneView] = useState<'list' | 'storyboard'>('list');
  useLayoutEffect(() => {
    if (jump?.focus === 'ed-composer') setPasteOpen(true);
    if (jump?.focus === 'ed-scene-timing') setSceneView('storyboard');
  }, [jump]);
  const [sceneStarter, setSceneStarter] = useState<SceneStarterId>('title');
  const [replaceSpriteId, setReplaceSpriteId] = useState<string | null>(null);
  const [showSpriteLibrary, setShowSpriteLibrary] = useState(false);
  const [imageLibrary, setImageLibrary] = useState<AssetRecord[]>([]);
  const [characterNameDrafts, setCharacterNameDrafts] = useState<Record<string, string>>({});
  const [characterProvenanceDrafts, setCharacterProvenanceDrafts] = useState<Record<string, string>>({});
  const listRef = useRef<HTMLDivElement | null>(null);
  const sceneImageInputRef = useRef<HTMLInputElement | null>(null);
  const spriteImageInputRef = useRef<HTMLInputElement | null>(null);
  const spriteReplaceInputRef = useRef<HTMLInputElement | null>(null);
  const transcription = store.transcription;
  const voiceoverJob = store.voiceoverJob;
  const voiceoverMeta = store.project.voiceover;
  const timingMatches = useMemo(() => transcription.result ? matchTranscript(lines, transcription.result.cues) : null, [lines, transcription.result]);
  const hasAudioTrack = Boolean(store.project.audio);
  const hasSpeakerB = useMemo(() => lines.some((l) => l.speaker === 'B'), [lines]);
  const selectedVoiceId = bundledVoice(voiceChoice ?? voicePrefs?.voiceId ?? voiceoverMeta?.voiceId);
  const selectedVoiceIdB = bundledVoice(voiceChoiceB ?? voicePrefs?.voiceIdB ?? voiceoverMeta?.voiceIdB, DEFAULT_VOICE_B);
  const effectiveVoiceMode: VoiceoverMode =
    voiceModeChoice ?? voiceoverMeta?.mode ?? (hasAudioTrack ? 'timed' : 'sequential');
  const transcriptionBusy = isGenerationBusy(transcription.state);
  const voiceoverBusy = isGenerationBusy(voiceoverJob.state);
  const voiceoverFresh = isVoiceoverCurrent(store.project);
  const voiceoverAvailable = !!voiceoverMeta && voiceoverFresh && voiceoverJob.available;
  const selectedLine: Line | null = useMemo(
    () => lines.find((l) => l.id === selectedIds[0]) ?? null,
    [lines, selectedIds]
  );

  useEffect(() => {
    if (!showSpriteLibrary) return;
    let cancelled = false;
    void listAssets()
      .then(assets => { if (!cancelled) setImageLibrary(assets.filter(asset => asset.kind === 'image').sort((a, b) => b.createdAt - a.createdAt)); })
      .catch(error => {
        if (!cancelled) useEditor.getState().notify({ kind: 'error', title: translate('notice.couldNotLoadImageLibrary'), detail: error instanceof Error ? error.message : String(error) });
      });
    return () => { cancelled = true; };
  }, [showSpriteLibrary, projectId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return lines;
    return lines.filter(({ text, scene }) => [text, scene?.kicker, scene?.subtext, scene?.narration, scene?.value,
      ...(scene?.items ?? []), ...(scene?.chart ?? []).map(bar => bar.label)
    ].some(field => field?.toLowerCase().includes(q)));
  }, [lines, query]);

  const attachSpriteAsset = (asset: Pick<AssetRecord, 'id' | 'fileName'>) => {
    if (!selectedLine) return;
    const current = useEditor.getState().project.lyrics.lines.find(line => line.id === selectedLine.id);
    if (!current) return;
    const sprites = current.scene?.sprites ?? [];
    if (sprites.length >= 32) {
      store.notify({ kind: 'warning', title: translate('notice.spriteLimitReached'), detail: translate('notice.aSceneCanContainAtMost32SpriteLayers') });
      return;
    }
    store.setLineScene(current.id, {
      sprites: [...sprites, {
        id: newId('spr'), assetId: asset.id, assetName: asset.fileName, x: 0.5, y: 0.72, width: 0.24,
        rotation: 0, opacity: 1, zIndex: Math.min(1000, sprites.reduce((max, sprite) => Math.max(max, sprite.zIndex), -1) + 1), motion: 'float'
      }]
    });
    void hydrateImagesFromStorage();
    store.notify({ kind: 'success', title: translate('notice.characterImageAdded'), detail: translate('notice.characterAdjust', { file: asset.fileName }) });
  };

  const saveCharacterPreset = (sprite: SpritePlacement) => {
    const project = useEditor.getState().project;
    const existing = project.characters.find(character => character.assetId === sprite.assetId);
    const assetName = sprite.assetName ?? 'Character image';
    if (existing) {
      store.commit('Update character preset defaults', current => ({
        ...current,
        characters: current.characters.map(character => character.id === existing.id ? {
          ...character, assetName, defaultX: sprite.x, defaultY: sprite.y,
          defaultWidth: sprite.width, defaultMotion: sprite.motion, defaultAction: sprite.action ?? 'none'
        } : character)
      }));
      store.notify({ kind: 'success', title: translate('notice.presetUpdated'), detail: translate('notice.presetUpdatedDetail', { name: existing.name }) });
      return;
    }
    if (project.characters.length >= 64) {
      store.notify({ kind: 'warning', title: translate('notice.characterLibraryIsFull'), detail: translate('notice.aProjectCanContainUpTo64ReusableCharacterAndPr') });
      return;
    }
    const name = assetName.replace(/\.[^.]+$/, '').slice(0, 120) || 'Character image';
    const character: CharacterDefinition = {
      id: newId('char'), name, assetId: sprite.assetId, assetName,
      defaultX: sprite.x, defaultY: sprite.y, defaultWidth: sprite.width, defaultMotion: sprite.motion,
      defaultAction: sprite.action ?? 'none'
    };
    store.commit('Save character preset', current => ({ ...current, characters: [...current.characters, character] }));
    store.notify({ kind: 'success', title: translate('notice.presetSaved'), detail: translate('notice.presetSavedDetail', { name }) });
  };

  const saveImageAsCharacterPreset = (asset: Pick<AssetRecord, 'id' | 'fileName'>) => {
    const project = useEditor.getState().project;
    if (project.characters.some(character => character.assetId === asset.id)) {
      store.notify({ kind: 'info', title: translate('notice.presetAlreadyExists'), detail: translate('notice.thisImageAlreadyHasAPresetInThisProject') });
      return;
    }
    saveCharacterPreset({
      id: newId('spr'), assetId: asset.id, assetName: asset.fileName,
      x: 0.5, y: 0.72, width: 0.24, rotation: 0, opacity: 1, zIndex: 0, motion: 'float', action: 'none'
    });
  };

  const renameCharacterPreset = (character: CharacterDefinition) => {
    const name = (characterNameDrafts[character.id] ?? character.name).trim().slice(0, 120);
    setCharacterNameDrafts(drafts => ({ ...drafts, [character.id]: name || character.name }));
    if (!name || name === character.name) return;
    store.commit('Rename character preset', project => ({
      ...project, characters: project.characters.map(item => item.id === character.id ? { ...item, name } : item)
    }));
  };

  const saveCharacterProvenance = (character: CharacterDefinition) => {
    const provenance = (characterProvenanceDrafts[character.id] ?? character.provenance ?? '').trim().slice(0, 1000);
    setCharacterProvenanceDrafts(drafts => ({ ...drafts, [character.id]: provenance }));
    if (provenance === (character.provenance ?? '')) return;
    store.commit('Update character preset provenance', project => ({
      ...project, characters: project.characters.map(item => item.id === character.id ? { ...item, provenance: provenance || undefined } : item)
    }));
  };

  const attachCharacterPreset = (character: CharacterDefinition) => {
    if (!selectedLine) return;
    const current = useEditor.getState().project.lyrics.lines.find(line => line.id === selectedLine.id);
    if (!current) return;
    const sprites = current.scene?.sprites ?? [];
    if (sprites.length >= 32) {
      store.notify({ kind: 'warning', title: translate('notice.spriteLimitReached'), detail: translate('notice.aSceneCanContainAtMost32SpriteLayers') });
      return;
    }
    store.setLineScene(current.id, { sprites: [...sprites, {
      id: newId('spr'), assetId: character.assetId, assetName: character.assetName,
      x: character.defaultX, y: character.defaultY, width: character.defaultWidth,
      rotation: 0, opacity: 1,
      zIndex: Math.min(1000, sprites.reduce((max, sprite) => Math.max(max, sprite.zIndex), -1) + 1),
      motion: character.defaultMotion, action: character.defaultAction ?? 'none'
    }] });
    void hydrateImagesFromStorage();
    store.notify({ kind: 'success', title: translate('notice.presetAdded'), detail: translate('notice.presetAddedDetail', { name: character.name }) });
  };

  const removeCharacterPreset = (characterId: string) => {
    const project = useEditor.getState().project;
    const character = project.characters.find(item => item.id === characterId);
    if (!character) return;
    const instances = project.lyrics.lines.reduce((total, line) => total + (line.scene?.sprites ?? []).filter(sprite => sprite.assetId === character.assetId).length, 0);
    const detail = instances > 0
      ? ` ${instances} scene placement${instances === 1 ? ' remains' : 's remain'} and will not be deleted.`
      : '';
    if (!window.confirm(`Remove “${character.name}” from this project’s preset library?${detail}`)) return;
    store.commit('Remove character preset', current => ({
      ...current, characters: current.characters.filter(item => item.id !== characterId)
    }));
    store.notify({ kind: 'info', title: translate('notice.presetRemoved'), detail: instances > 0 ? `${detail.trim()} ${translate('notice.undoToolbar')}` : translate('notice.undoToolbar') });
  };

  const patchSelectedSprite = (spriteId: string, patch: Partial<SpritePlacement>) => {
    if (!selectedLine) return;
    const current = useEditor.getState().project.lyrics.lines.find(line => line.id === selectedLine.id);
    if (!current) return;
    const sprites = (current.scene?.sprites ?? []).map(sprite => sprite.id === spriteId ? { ...sprite, ...patch } : sprite);
    store.setLineScene(current.id, { sprites });
  };

  const removeSelectedSprite = (spriteId: string) => {
    if (!selectedLine) return;
    const current = useEditor.getState().project.lyrics.lines.find(line => line.id === selectedLine.id);
    if (!current) return;
    store.setLineScene(current.id, { sprites: (current.scene?.sprites ?? []).filter(sprite => sprite.id !== spriteId) });
  };

  const orderedScenes = useMemo(() => sortLines(lines), [lines]);
  const boundaryReview = useMemo(() => reviewSceneBoundaries(lines), [lines]);
  const hasInvalidSceneTiming = boundaryReview.invalidSceneTimingLineIds.length > 0;
  const sceneOrder = useMemo(() => new Map(orderedScenes.map((line, index) => [line.id, index])), [orderedScenes]);
  const visibleScenes = useMemo(() => {
    const visibleIds = new Set(filtered.map(line => line.id));
    return orderedScenes.filter(line => visibleIds.has(line.id));
  }, [filtered, orderedScenes]);

  const selectScene = (line: Line) => {
    store.setSelection([line.id]);
    const introUs = store.project.design.intro.enabled ? store.project.design.intro.durationUs : 0;
    seekTo(introUs + store.project.export.globalOffsetUs + line.start + Math.min(350_000, Math.round((line.end - line.start) * 0.25)));
    setSceneEditorOpen(true);
  };

  const bodyTimeUs = playheadUs - (store.project.design.intro.enabled ? store.project.design.intro.durationUs : 0) - store.project.export.globalOffsetUs;
  const currentIndex = useMemo(() => {
    let found = -1;
    for (let i = 0; i < lines.length; i += 1) {
      const l = lines[i];
      if (l && bodyTimeUs >= l.start && bodyTimeUs <= l.end) found = i;
    }
    return found;
  }, [lines, bodyTimeUs]);

  function applyDraft(narrate: boolean) {
    if (isSpec) {
      if (!importVideoSpecText(draft, 'Import video spec', narrate)) return;
      setVoiceChoice(null);
      setVoiceChoiceB(null);
      setPauseMs(null);
    } else if (composeMode === 'script') {
      if (!store.setScenesFromScript(draft, { mode: splitMode, wordsPerMinute: scriptWpm, pauseMs })) {
        store.notify({ kind: 'warning', title: translate('notice.noReadableScenesFound'), detail: translate('notice.addSomeScriptTextAndTryAgain') });
        return;
      }
      if (narrate) void generateVoiceover(selectedVoiceId, { mode: 'sequential', pauseMs, voiceIdB: selectedVoiceIdB });
    } else {
      if (!store.setLyricsFromText(draft, 'user')) return;
    }
    onDraftChange('');
    setPasteOpen(false);
  }

  return (
    <>
      <div className="ed-panel-section">
        <div className="ed-row">
          <span className="ed-panel-label">Script &amp; lyrics</span>
          <div className="ed-row" style={{ gap: 6 }}>
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-faint)' }}>
              {lines.length} {lines.length === 1 ? 'scene' : 'scenes'}
            </span>
            <div role="group" aria-label="Scene view" className="ed-row" style={{ gap: 3 }}>
              {(['list', 'storyboard'] as const).map(view => (
                <button key={view} type="button" className="btn btn-sm btn-ghost" aria-pressed={sceneView === view} onClick={() => setSceneView(view)}>
                  {view === 'list' ? 'List' : 'Storyboard'}
                </button>
              ))}
            </div>
            <select
              className="ed-select"
              style={{ width: 150, padding: '5px 7px' }}
              aria-label="New scene starter"
              value={sceneStarter}
              onChange={(event) => setSceneStarter(event.target.value as SceneStarterId)}
            >
              {SCENE_STARTERS.map((starter) => <option key={starter.id} value={starter.id}>{starter.label}</option>)}
            </select>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => { store.addScene(sceneStarter); setSceneEditorOpen(true); setPasteOpen(false); }}>Add scene</button>
          </div>
        </div>
        <input
          className="ed-input"
          placeholder="Search scenes or lyrics…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search lyrics"
        />
        <div className="ed-row">
          <button className="btn btn-sm btn-ghost" onClick={() => setPasteOpen((v) => !v)} aria-expanded={pasteOpen}>
            {pasteOpen ? 'Hide composer' : 'Paste script / lyrics'}
          </button>
          <button
            className="btn btn-sm btn-ghost"
            onClick={() => store.generateTimings()}
            disabled={lines.length === 0}
            title="Estimate timings from reading weight or song length"
          >
            Auto-timing
          </button>
        </div>
      </div>

      {pasteOpen ? (
        <section id="ed-composer" tabIndex={-1} className="ed-panel-section" aria-label="Script and lyrics composer">
          <div className="ed-seg" role="group" aria-label="Composer mode">
            <button
              type="button"
              className="ed-seg-btn"
              aria-pressed={composeMode === 'script'}
              onClick={() => setComposeMode('script')}
            >
              Script → Scenes
            </button>
            <button
              type="button"
              className="ed-seg-btn"
              aria-pressed={composeMode === 'lyrics'}
              onClick={() => setComposeMode('lyrics')}
            >
              Song Lyrics
            </button>
          </div>
          <label className="ed-panel-label" htmlFor="lyric-paste">
            {composeMode === 'script' ? 'Paste a video script (no audio required)' : 'Paste lyrics or subtitle text'}
          </label>
          <textarea
            id="lyric-paste"
            className="ed-textarea"
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            placeholder={
              composeMode === 'script'
                ? '# Video Title\nOptional subtitle\n\nEach sentence becomes its own timed scene. Supports - bullet lists, > quotes, ```code``` fences, [Stat: 10x] callouts, and A: / B: dialogue.'
                : 'One line per lyric.\nStructural tags like [Chorus] are read as sections.'
            }
          />
          {!isSpec && composeMode === 'script' ? (
            <div className="ed-generation-controls">
              <label className="ed-field">
                <span className="ed-hint">Split by</span>
                <select
                  className="ed-select"
                  value={splitMode}
                  onChange={(e) => setSplitMode(e.target.value as ScriptSplitMode)}
                >
                  <option value="sentences">Sentences</option>
                  <option value="lines">Lines</option>
                  <option value="paragraphs">Paragraphs</option>
                </select>
              </label>
              <label className="ed-field">
                <span className="ed-hint">Pace (WPM)</span>
                <input
                  className="ed-input"
                  type="number"
                  min={80}
                  max={280}
                  step={5}
                  value={scriptWpm}
                  onChange={(e) => setScriptWpm(Number(e.target.value) || 155)}
                />
              </label>
            </div>
          ) : null}
          {paceEstimate ? (
            <p className="ed-pace" role="status" aria-live="polite">
              ≈ {paceEstimate.scenes} scene{paceEstimate.scenes === 1 ? '' : 's'}
              {' · '}≈ {formatClock(paceEstimate.durationUs)} at {scriptWpm} WPM
              {paceEstimate.audioDeltaUs !== null
                ? paceEstimate.audioDeltaUs > 0
                  ? ` · overruns the track by ${formatClock(paceEstimate.audioDeltaUs)}`
                  : ` · fits the track with ${formatClock(-paceEstimate.audioDeltaUs)} to spare`
                : ''}
            </p>
          ) : null}
          <div className="ed-row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <button
              className="btn btn-sm btn-primary"
              onClick={() => applyDraft(false)}
              disabled={draft.trim().length === 0}
            >
              {isSpec ? 'Apply video spec' : composeMode === 'script' ? 'Build scenes' : 'Use these lyrics'}
            </button>
            {isSpec || composeMode === 'script' ? (
              <button className="btn btn-sm btn-ghost" onClick={() => applyDraft(true)}
                disabled={!draft.trim() || voiceoverBusy || transcriptionBusy}>
                {isSpec ? 'Apply & narrate' : 'Build & narrate'}
              </button>
            ) : null}
            <span className="ed-hint">
              {isSpec ? 'Video spec detected. Replaces current scenes; undo with Ctrl/⌘ + Z. Narration is spoken, not displayed.' : composeMode === 'script'
                ? 'Ready to preview, sync local TTS, or export MP4.'
                : 'Undoable with Ctrl/⌘ + Z.'}
            </span>
          </div>
        </section>
      ) : null}

      <TimingReview />
      <section id="ed-transcription" tabIndex={-1} className="ed-panel-section ed-generation-section" aria-labelledby="ed-transcription-label">
        <span className="ed-panel-label" id="ed-transcription-label">Generate subtitles from audio</span>
        <p className="ed-hint">Whisper models ship with this app release. First use caches the selected model locally; audio stays in this browser and is never uploaded.</p>
        <div className="ed-generation-controls">
          <label className="ed-field">
            <span className="ed-hint">Model</span>
            <select className="ed-select" value={whisperModel} onChange={(event) => setWhisperModel(event.target.value as 'tiny' | 'base')}>
              <option value="tiny">Tiny · faster, smaller download</option>
              <option value="base">Base · larger, often more accurate</option>
            </select>
          </label>
          <label className="ed-field">
            <span className="ed-hint">Language</span>
            <select className="ed-select" value={transcriptionLanguage} onChange={(event) => setTranscriptionLanguage(event.target.value)}>
              {TRANSCRIPTION_LANGUAGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
        {store.project.audio?.channels === 2 && <label className="ed-check-row"><input type="checkbox" checked={centre} onChange={e => setCentre(e.target.checked)} />Focus on centred vocals for transcription (does not modify the soundtrack)</label>}
        {hasAudioTrack && !lines.length && <button className="btn btn-sm btn-primary" disabled={store.audioMissing || transcriptionBusy || voiceoverBusy}
          onClick={() => void transcribeAudio(whisperModel, transcriptionLanguage, { centre, draft:true })}>Create lyric video draft</button>}
        <div className="ed-banner-actions">
          <button
            className="btn btn-sm btn-primary"
            disabled={!store.project.audio || store.audioMissing || transcriptionBusy || voiceoverBusy}
            onClick={() => void transcribeAudio(whisperModel, transcriptionLanguage, { centre })}
          >
            {transcriptionBusy ? 'Transcribing…' : 'Transcribe audio'}
          </button>
          {transcriptionBusy ? <button className="btn btn-sm btn-ghost" onClick={cancelTranscription}>Cancel</button> : null}
        </div>
        {!store.project.audio ? <p className="ed-hint">Import a song first to generate timed subtitles.</p> : null}
        {transcriptionBusy ? (
          <div className="ed-job-status" role="status" aria-live="polite">
            <div className="ed-row"><span>{transcription.message || 'Preparing transcription…'}</span><span>{Math.round(transcription.progress * 100)}%</span></div>
            <div className="ed-progress"><i style={{ width: `${Math.max(0, Math.min(100, transcription.progress * 100))}%` }} /></div>
          </div>
        ) : null}
        {transcription.error ? <p className="ed-generation-error" role="alert">{transcription.error}</p> : null}
        {transcription.state === 'CANCELLED' ? <p className="ed-hint" role="status">{transcription.message}</p> : null}
        {transcription.result ? (
          <div className="ed-banner" data-kind="success">
            <h3>Transcript ready · {transcription.result.cues.length} cues</h3>
            <p>Replace lyrics with these cues, or keep your words and match estimated lines to recognized phrases. Matched word times are estimates. Confirmed timings are preserved in keep mode.</p>
            <div className="ed-generated-lines">
              {transcription.result.cues.slice(0, 5).map((cue, index) => (
                <div className="ed-generated-line" key={`${cue.startUs}-${index}`}>
                  <span className="mono">{formatTimecode(cue.startUs)}</span><span>{cue.text}</span>
                </div>
              ))}
              {transcription.result.cues.length > 5 ? <span className="ed-hint">…and {transcription.result.cues.length - 5} more cues</span> : null}
            </div>
            <div className="ed-banner-actions">
              <button className="btn btn-sm btn-primary" onClick={() => void applyGeneratedTranscript()}>
                {lines.length > 0 ? `Replace ${lines.length} lyric lines` : 'Use generated subtitles'}
              </button>
              {lines.length > 0 && timingMatches && <button className="btn btn-sm btn-ghost" disabled={!timingMatches.size} onClick={() => {
                store.commit('Match existing lyrics to transcript', p => ({ ...p, lyrics: { ...p.lyrics, lines: p.lyrics.lines.map(l => timingMatches.get(l.id) ?? l) } }));
                dismissGeneratedTranscript();
              }}>Keep lyrics · match {timingMatches.size} lines</button>}
              <button className="btn btn-sm btn-ghost" onClick={dismissGeneratedTranscript}>Discard transcript</button>
            </div>
          </div>
        ) : null}
      </section>

      <section id="ed-narration" tabIndex={-1} className="ed-panel-section ed-generation-section" aria-labelledby="ed-narration-label">
        <span className="ed-panel-label" id="ed-narration-label">Local TTS voiceover &amp; sync</span>
        <p className="ed-hint">
          Piper voices synthesize locally in your browser. The first generation may download the selected voice model; progress and cancellation are shown, and your script/audio are not uploaded. The creator lists <a href="https://brycebeattie.com/files/tts/" target="_blank" rel="noreferrer">Norman and LJSpeech as public-domain models</a>. In <strong>Auto-time scenes</strong> mode, each scene’s exact duration is set from its synthesized audio.
        </p>
        <label className="ed-field">
          <span className="ed-hint">{hasSpeakerB ? 'Voice A (default / Speaker A)' : 'Voice'}</span>
          <select className="ed-select" value={selectedVoiceId} onChange={(event) => setVoiceChoice(event.target.value)}>
            {PIPER_VOICES.map((voice) => <option key={voice.id} value={voice.id}>{voice.label}</option>)}
          </select>
        </label>
        {hasSpeakerB ? (
          <label className="ed-field">
            <span className="ed-hint">Voice B (Speaker B)</span>
            <select className="ed-select" value={selectedVoiceIdB} onChange={(event) => setVoiceChoiceB(event.target.value)}>
              {PIPER_VOICES.map((voice) => <option key={voice.id} value={voice.id}>{voice.label}</option>)}
            </select>
          </label>
        ) : null}
        <div className="ed-generation-controls">
          <label className="ed-field">
            <span className="ed-hint">Timing mode</span>
            <select
              className="ed-select"
              value={effectiveVoiceMode}
              onChange={(event) => setVoiceModeChoice(event.target.value as VoiceoverMode)}
            >
              <option value="sequential">Auto-time scenes to speech</option>
              <option value="timed">Speak at current cue times</option>
            </select>
          </label>
          {effectiveVoiceMode === 'sequential' ? (
            <label className="ed-field">
              <span className="ed-hint">Pause (ms)</span>
              <input
                className="ed-input"
                type="number"
                min={0}
                max={5000}
                step={50}
                value={pauseMs}
                onChange={(e) => setPauseMs(Math.max(0, Math.min(5000, Number(e.target.value) || 0)))}
              />
            </label>
          ) : null}
        </div>
        <div className="ed-banner-actions">
          <button
            className="btn btn-sm btn-primary"
            disabled={lines.length === 0 || voiceoverBusy || transcriptionBusy}
            onClick={() =>
              void generateVoiceover(selectedVoiceId, {
                mode: effectiveVoiceMode,
                pauseMs,
                voiceIdB: hasSpeakerB ? selectedVoiceIdB : null
              })
            }
          >
            {voiceoverBusy
              ? 'Generating speech…'
              : effectiveVoiceMode === 'sequential'
                ? 'Generate & sync speech'
                : voiceoverMeta
                  ? 'Regenerate voiceover'
                  : 'Generate voiceover'}
          </button>
          {voiceoverBusy ? <button className="btn btn-sm btn-ghost" onClick={cancelVoiceoverGeneration}>Cancel</button> : null}
        </div>
        {voiceoverBusy ? (
          <div className="ed-job-status" role="status" aria-live="polite">
            <div className="ed-row"><span>{voiceoverJob.message || 'Preparing speech…'}</span><span>{Math.round(voiceoverJob.progress * 100)}%</span></div>
            <div className="ed-progress"><i style={{ width: `${Math.max(0, Math.min(100, voiceoverJob.progress * 100))}%` }} /></div>
          </div>
        ) : null}
        {voiceoverJob.error ? <p className="ed-generation-error" role="alert">{voiceoverJob.error}</p> : null}
        {voiceoverJob.state === 'CANCELLED' ? <p className="ed-hint" role="status">{voiceoverJob.message}</p> : null}
        {voiceoverMeta ? (
          <div className="ed-voiceover-settings">
            <div className="ed-banner" data-kind={voiceoverAvailable ? 'success' : 'error'}>
              <h3>{!voiceoverFresh ? 'Voiceover needs updating' : voiceoverJob.available ? 'Voiceover ready' : 'Voiceover audio missing'}</h3>
              <p>{voiceoverFresh
                ? voiceoverJob.available
                  ? `Generated with ${voiceoverMeta.voiceId}${voiceoverMeta.voiceIdB ? ` + ${voiceoverMeta.voiceIdB}` : ''}. Spans ${voiceoverMeta.durationUs ? formatClock(voiceoverMeta.durationUs) : 'the timeline'}.`
                  : 'The voiceover audio is not in this browser. Reopen the project where it was generated or regenerate it.'
                : 'Scene text or timings changed since this voiceover was generated. Regenerate it before playback or export.'}</p>
            </div>
            <label className="ed-check-row">
              <input type="checkbox" checked={voiceoverMeta.enabled} disabled={!voiceoverAvailable && !voiceoverMeta.enabled} onChange={(event) => store.setVoiceoverMix({ enabled: event.target.checked })} />
              <span>Include voiceover in playback and video export</span>
            </label>
            {hasAudioTrack ? (
              <label className="ed-field">
                <span className="ed-row"><span className="ed-hint">Background track</span><span className="mono">{Math.round(voiceoverMeta.musicGain * 100)}%</span></span>
                <input className="ed-range" type="range" min="0" max="1.5" step="0.05" value={voiceoverMeta.musicGain} disabled={!voiceoverAvailable} onChange={(event) => store.setVoiceoverMix({ musicGain: Number(event.target.value) })} />
              </label>
            ) : null}
            <label className="ed-field">
              <span className="ed-row"><span className="ed-hint">Speech volume</span><span className="mono">{Math.round(voiceoverMeta.speechGain * 100)}%</span></span>
              <input className="ed-range" type="range" min="0" max="1.5" step="0.05" value={voiceoverMeta.speechGain} disabled={!voiceoverAvailable} onChange={(event) => store.setVoiceoverMix({ speechGain: Number(event.target.value) })} />
            </label>
            <div className="ed-banner-actions">
              <button className="btn btn-sm btn-ghost" disabled={!voiceoverJob.available} onClick={downloadGeneratedVoiceover}>Download WAV</button>
              <button className="btn btn-sm btn-ghost" onClick={() => void removeGeneratedVoiceover()}>Remove voiceover</button>
            </div>
          </div>
        ) : null}
      </section>

      {selectedLine ? (
        <div className="ed-panel-section">
          <input
            ref={sceneImageInputRef}
            type="file"
            accept="image/*"
            aria-label="Choose scene background image"
            className="sr-only"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.currentTarget.value = '';
              if (!file || !selectedLine) return;
              const asset = await importImageAsset(file);
              if (asset) {
                store.setLineScene(selectedLine.id, {
                  background: {
                    ...(selectedLine.scene?.background ?? {}),
                    kind: 'image',
                    assetId: asset.id,
                    motion: selectedLine.scene?.background?.motion ?? 0.25,
                    scrim: selectedLine.scene?.background?.scrim ?? 0.42
                  }
                });
                store.notify({ kind: 'success', title: translate('notice.sceneImageAttached'), detail: asset.fileName });
              }
            }}
          />
          <input
            ref={spriteImageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/avif,image/gif"
            aria-label="Add character or prop image"
            className="sr-only"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.currentTarget.value = '';
              if (!file) return;
              const asset = await importImageAsset(file);
              if (asset) attachSpriteAsset(asset);
            }}
          />
          <input
            ref={spriteReplaceInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/avif,image/gif"
            aria-label="Replace selected sprite image"
            className="sr-only"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.currentTarget.value = '';
              const targetId = replaceSpriteId;
              setReplaceSpriteId(null);
              if (!file || !targetId) return;
              const asset = await importImageAsset(file);
              if (!asset) return;
              const currentLine = useEditor.getState().project.lyrics.lines.find(line => line.id === selectedLine.id);
              if (!currentLine) return;
              const sprites = (currentLine.scene?.sprites ?? []).map(sprite => sprite.id === targetId
                ? { ...sprite, assetId: asset.id, assetName: asset.fileName }
                : sprite);
              store.setLineScene(currentLine.id, { sprites });
              store.notify({ kind: 'success', title: translate('notice.spriteImageReplaced'), detail: asset.fileName });
            }}
          />
          <div className="ed-row">
            <span className="ed-panel-label">Selected scene</span>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              aria-expanded={sceneEditorOpen}
              onClick={() => setSceneEditorOpen((v) => !v)}
            >
              {sceneEditorOpen ? 'Collapse' : `Layout: ${selectedLine.scene?.layout ?? 'caption'}`}
            </button>
          </div>
          {sceneEditorOpen ? (
            <div className="ed-field">
              <div className="ed-generation-controls">
                <label className="ed-field">
                  <span className="ed-hint">Layout</span>
                  <select
                    className="ed-select"
                    value={selectedLine.scene?.layout ?? 'caption'}
                    onChange={(e) => store.setLineScene(selectedLine.id, { layout: e.target.value as SceneLayout })}
                    aria-label="Scene layout"
                  >
                    {SCENE_LAYOUTS.map((l) => (
                      <option key={l.id} value={l.id}>{l.label}</option>
                    ))}
                  </select>
                </label>
                <label className="ed-field">
                  <span className="ed-hint">Speaker</span>
                  <select
                    className="ed-select"
                    value={selectedLine.speaker ?? ''}
                    onChange={(e) => store.setLineSpeaker(selectedLine.id, (e.target.value || null) as 'A' | 'B' | null)}
                    aria-label="Scene speaker"
                  >
                    <option value="">Default (A)</option>
                    <option value="A">Speaker A</option>
                    <option value="B">Speaker B</option>
                  </select>
                </label>
              </div>
              <div className="ed-generation-controls">
                <label className="ed-field">
                  <span className="ed-hint">Transition</span>
                  <select
                    className="ed-select"
                    value={selectedLine.scene?.transition ?? 'fade'}
                    onChange={(e) => store.setLineScene(selectedLine.id, { transition: e.target.value as SceneTransition })}
                    aria-label="Scene transition"
                  >
                    {SCENE_TRANSITIONS.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </label>
                <label className="ed-field">
                  <span className="ed-hint">Kicker / file</span>
                  <input
                    className="ed-input"
                    value={selectedLine.scene?.kicker ?? ''}
                    placeholder="e.g. STEP 01"
                    onChange={(e) => store.setLineScene(selectedLine.id, { kicker: e.target.value })}
                  />
                </label>
              </div>
              <label className="ed-field">
                <span className="ed-hint">Scene background</span>
                <select
                  className="ed-select"
                  value={selectedLine.scene?.background?.kind ?? 'inherit'}
                  aria-label="Scene background"
                  onChange={(event) => {
                    const kind = event.target.value as 'inherit' | BackgroundKind;
                    if (kind === 'inherit') {
                      store.setLineScene(selectedLine.id, { background: undefined });
                    } else if (kind === 'image') {
                      sceneImageInputRef.current?.click();
                    } else {
                      store.setLineScene(selectedLine.id, {
                        background: {
                          kind,
                          motion: selectedLine.scene?.background?.motion ?? store.project.design.background.motion,
                          scrim: selectedLine.scene?.background?.scrim ?? store.project.design.background.scrim
                        }
                      });
                    }
                  }}
                >
                  {SCENE_BACKGROUND_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                </select>
              </label>
              {selectedLine.scene?.background ? (
                <div className="ed-generation-controls">
                  <label className="ed-field">
                    <span className="ed-hint">Scene background motion</span>
                    <input className="ed-range" type="range" min={0} max={1} step={0.02}
                      value={selectedLine.scene.background.motion ?? store.project.design.background.motion}
                      onChange={(event) => store.setLineScene(selectedLine.id, { background: { ...selectedLine.scene?.background, motion: Number(event.target.value) } })}
                    />
                  </label>
                  <label className="ed-field">
                    <span className="ed-hint">Scene background scrim</span>
                    <input className="ed-range" type="range" min={0} max={0.9} step={0.02}
                      value={selectedLine.scene.background.scrim ?? store.project.design.background.scrim}
                      onChange={(event) => store.setLineScene(selectedLine.id, { background: { ...selectedLine.scene?.background, scrim: Number(event.target.value) } })}
                    />
                  </label>
                </div>
              ) : null}
              {selectedLine.scene?.layout === 'stat' ? (
                <label className="ed-field">
                  <span className="ed-hint">Hero stat value</span>
                  <input
                    className="ed-input"
                    value={selectedLine.scene?.value ?? ''}
                    placeholder="e.g. 100%, $0, 10x"
                    onChange={(e) => store.setLineScene(selectedLine.id, { value: e.target.value })}
                  />
                </label>
              ) : null}
              {selectedLine.scene?.layout === 'bullets' || selectedLine.scene?.layout === 'code' ? (
                <label className="ed-field">
                  <span className="ed-hint">
                    {selectedLine.scene?.layout === 'code' ? 'Code lines (one per line)' : 'Bullet items (one per line)'}
                  </span>
                  <textarea
                    className="ed-textarea mono"
                    style={{ minHeight: 88, fontSize: '0.75rem' }}
                    value={(selectedLine.scene?.items ?? []).join('\n')}
                    onChange={(e) =>
                      store.setLineScene(selectedLine.id, {
                        items: e.target.value.split('\n').filter((l) => (selectedLine.scene?.layout === 'code' ? true : l.trim().length > 0))
                      })
                    }
                  />
                </label>
              ) : null}
              <label className="ed-field">
                <span className="ed-hint">Subtext / attribution</span>
                <input
                  className="ed-input"
                  value={selectedLine.scene?.subtext ?? ''}
                  placeholder="Optional caption below headline"
                  onChange={(e) => store.setLineScene(selectedLine.id, { subtext: e.target.value })}
                />
              </label>
              <label className="ed-field">
                <span className="ed-hint">Narration (spoken, not shown)</span>
                <textarea className="ed-textarea" maxLength={4000}
                  value={selectedLine.scene?.narration ?? ''}
                  placeholder="Optional voiceover script. Leave blank to speak the scene copy."
                  onChange={e => store.setLineScene(selectedLine.id, { narration: e.target.value || undefined })}
                />
              </label>
              <div className="ed-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => sceneImageInputRef.current?.click()}>
                  {selectedLine.scene?.background?.kind === 'image' ? 'Replace scene image' : 'Choose scene image'}
                </button>
                {selectedLine.scene?.background ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => store.setLineScene(selectedLine.id, { background: undefined })}
                  >
                    Use project background
                  </button>
                ) : null}
              </div>
              <div className="ed-field">
                <div className="ed-row">
                  <span className="ed-panel-label">Characters &amp; props</span>
                  <span className="ed-row" style={{ gap: 5 }}>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => spriteImageInputRef.current?.click()}>
                      Add image
                    </button>
                    <button type="button" className="btn btn-sm btn-ghost" aria-expanded={showSpriteLibrary} onClick={() => setShowSpriteLibrary(open => !open)}>
                      {showSpriteLibrary ? 'Hide library' : 'Use existing art'}
                    </button>
                  </span>
                </div>
                <p className="ed-hint">Add transparent PNG or WebP artwork. Placement and simple motion render locally with the scene.</p>
                {showSpriteLibrary ? (
                  <div className="ed-field" role="region" aria-label="Local image library">
                    {imageLibrary.length === 0 ? (
                      <p className="ed-hint">No local images yet. Add artwork to this or another project first.</p>
                    ) : imageLibrary.map(asset => (
                      <div key={asset.id} className="ed-row" style={{ justifyContent: 'space-between', gap: 6 }}>
                        <span className="ed-hint" title={asset.fileName}>{asset.fileName}</span>
                        <span className="ed-row" style={{ gap: 4 }}>
                          <button type="button" className="btn btn-sm btn-ghost" onClick={() => { attachSpriteAsset(asset); setShowSpriteLibrary(false); }}>Use</button>
                          <button type="button" className="btn btn-sm btn-ghost" onClick={() => saveImageAsCharacterPreset(asset)}>Save preset</button>
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
                {store.project.characters.length > 0 ? (
                  <div className="ed-field" role="region" aria-label="Reusable character presets">
                    <span className="ed-panel-label">Project presets</span>
                    {store.project.characters.map(character => (
                      <div key={character.id} className="ed-row" style={{ justifyContent: 'space-between', gap: 6 }}>
                        <input
                          className="ed-input"
                          value={characterNameDrafts[character.id] ?? character.name}
                          maxLength={120}
                          aria-label={`Preset name: ${character.name}`}
                          onChange={event => setCharacterNameDrafts(drafts => ({ ...drafts, [character.id]: event.target.value }))}
                          onBlur={() => renameCharacterPreset(character)}
                        />
                        <span className="ed-row" style={{ gap: 4 }}>
                          <button type="button" className="btn btn-sm btn-ghost" onClick={() => attachCharacterPreset(character)}>Add to scene</button>
                          <button type="button" className="btn btn-sm btn-ghost" aria-label={`Remove ${character.name} preset`} onClick={() => removeCharacterPreset(character.id)}>Remove</button>
                        </span>
                      </div>
                    ))}
                    {store.project.characters.map(character => (
                      <details key={`${character.id}-provenance`} className="ed-field">
                        <summary>License / source · {character.name}</summary>
                        <label className="ed-field">
                          <span className="ed-hint">Provenance / license note</span>
                          <input
                            className="ed-input"
                            maxLength={1000}
                            value={characterProvenanceDrafts[character.id] ?? character.provenance ?? ''}
                            aria-label={`Provenance or license note for ${character.name}`}
                            placeholder="Optional source or license reminder"
                            onChange={event => setCharacterProvenanceDrafts(drafts => ({ ...drafts, [character.id]: event.target.value }))}
                            onBlur={() => saveCharacterProvenance(character)}
                          />
                        </label>
                      </details>
                    ))}
                  </div>
                ) : null}
                {(selectedLine.scene?.sprites ?? []).map((sprite, index) => (
                  <div className="ed-field" key={sprite.id} style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 8 }}>
                    <div className="ed-row">
                      <span className="ed-hint">Sprite {index + 1} · {sprite.assetName ?? 'Image layer'}</span>
                      <span className="ed-row" style={{ gap: 4 }}>
                        <button type="button" className="btn btn-sm btn-ghost" aria-label={`Save ${sprite.assetName ?? `sprite ${index + 1}`} as reusable preset`} onClick={() => saveCharacterPreset(sprite)}>Save preset</button>
                        <button type="button" className="btn btn-sm btn-ghost" aria-label={`Replace sprite ${index + 1} image`} onClick={() => { setReplaceSpriteId(sprite.id); spriteReplaceInputRef.current?.click(); }}>Replace</button>
                        <button type="button" className="btn btn-sm btn-ghost" aria-label={`Remove sprite ${index + 1}`} onClick={() => removeSelectedSprite(sprite.id)}>Remove</button>
                      </span>
                    </div>
                    <label className="ed-row">
                      <span className="ed-hint">Horizontal</span>
                      <input className="ed-range" type="range" min="0" max="1" step="0.01" value={sprite.x} aria-label={`Sprite ${index + 1} horizontal position`} onChange={e => patchSelectedSprite(sprite.id, { x: Number(e.target.value) })} />
                      <span className="mono">{Math.round(sprite.x * 100)}%</span>
                    </label>
                    <label className="ed-row">
                      <span className="ed-hint">Vertical</span>
                      <input className="ed-range" type="range" min="0" max="1" step="0.01" value={sprite.y} aria-label={`Sprite ${index + 1} vertical position`} onChange={e => patchSelectedSprite(sprite.id, { y: Number(e.target.value) })} />
                      <span className="mono">{Math.round(sprite.y * 100)}%</span>
                    </label>
                    <label className="ed-row">
                      <span className="ed-hint">Width</span>
                      <input className="ed-range" type="range" min="0.05" max="1.2" step="0.01" value={sprite.width} aria-label={`Sprite ${index + 1} width`} onChange={e => patchSelectedSprite(sprite.id, { width: Number(e.target.value) })} />
                      <span className="mono">{Math.round(sprite.width * 100)}%</span>
                    </label>
                    <label className="ed-row">
                      <span className="ed-hint">Opacity</span>
                      <input className="ed-range" type="range" min="0" max="1" step="0.05" value={sprite.opacity} aria-label={`Sprite ${index + 1} opacity`} onChange={e => patchSelectedSprite(sprite.id, { opacity: Number(e.target.value) })} />
                      <span className="mono">{Math.round(sprite.opacity * 100)}%</span>
                    </label>
                    <div className="ed-row">
                      <label className="ed-hint" htmlFor={`sprite-rotation-${sprite.id}`}>Rotation</label>
                      <input id={`sprite-rotation-${sprite.id}`} className="ed-input" style={{ maxWidth: 90 }} type="number" min="-360" max="360" step="1" value={sprite.rotation} onChange={e => patchSelectedSprite(sprite.id, { rotation: Number(e.target.value) })} />
                      <label className="ed-hint" htmlFor={`sprite-layer-${sprite.id}`}>Layer</label>
                      <input id={`sprite-layer-${sprite.id}`} className="ed-input" style={{ maxWidth: 72 }} type="number" min="-1000" max="1000" step="1" value={sprite.zIndex} onChange={e => patchSelectedSprite(sprite.id, { zIndex: Math.round(Number(e.target.value)) })} />
                    </div>
                    <label className="ed-row">
                      <span className="ed-hint">Entrance motion</span>
                      <select className="ed-select" value={sprite.motion} aria-label={`Sprite ${index + 1} entrance motion`} onChange={e => patchSelectedSprite(sprite.id, { motion: e.target.value as SpriteMotion })}>
                        {(['none', 'fade', 'float', 'bounce', 'slide-left', 'slide-right'] as const).map(motion => <option key={motion} value={motion}>{motion}</option>)}
                      </select>
                    </label>
                    <label className="ed-row">
                      <span className="ed-hint">Whole-image action</span>
                      <select className="ed-select" value={sprite.action ?? 'none'} aria-label={`Sprite ${index + 1} whole-image action`} onChange={e => patchSelectedSprite(sprite.id, { action: e.target.value as SpriteAction })}>
                        {([
                          ['none', 'None'], ['idle', 'Idle bob'], ['walk', 'Walk in place'], ['jump', 'Jump (single arc)']
                        ] as const).map(([action, label]) => <option key={action} value={action}>{label}</option>)}
                      </select>
                    </label>
                    <p className="ed-hint">Actions move the complete image; they do not bend limbs or animate separate body parts.</p>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {lines.length === 0 ? (
        <div className="ed-banner">
          <h3>No scenes or lyrics yet</h3>
          <p>Paste a script above, load a starter template in the <strong>Code</strong> tab, or import an audio/subtitle file.</p>
        </div>
      ) : null}

      {hasInvalidSceneTiming ? (
        <p className="ed-hint" role="status">Scene reordering is disabled until every scene has a finite start and positive duration. Correct the flagged timing, then try again.</p>
      ) : null}

      {sceneView === 'storyboard' && isStoryboardSource(lyricsSource) ? (
        <section id="ed-scene-timing" tabIndex={-1} className="ed-boundary-review" aria-label="Scene boundary review">
          <div className="ed-row">
            <strong>Boundary review</strong>
            <span className="ed-hint">No timing changes are made automatically.</span>
          </div>
          {boundaryReview.invalidSceneTimingLineIds.map(id => {
            const line = lines.find(item => item.id === id);
            if (!line) return null;
            return (
              <div className="ed-boundary-item" key={`invalid-scene:${id}`} data-kind="error">
                <span>{line.text}: scene start/end must be finite, nonnegative, and have positive duration. Adjust timing manually; no value is guessed.</span>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => selectScene(line)}>Review scene</button>
              </div>
            );
          })}
          {boundaryReview.invalidWordCueLineIds.map(id => {
            const line = lines.find(item => item.id === id);
            if (!line) return null;
            const repairPreview = repairWordCueBounds(line);
            const canRepair = repairPreview.repairedCount > 0;
            return (
              <div className="ed-boundary-item" key={`invalid-cues:${id}`} data-kind="error">
                <span>{line.text}: one or more word cues extend outside the scene. Repair clamps only invalid unlocked cues; valid cue timings stay unchanged.</span>
                <span className="ed-row" style={{ gap: 4 }}>
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => selectScene(line)}>Review scene</button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    aria-label={`Clamp invalid word cues: ${line.text}`}
                    disabled={!canRepair}
                    title={canRepair ? 'Clamp invalid cues; this action is undoable' : 'Unlock the scene or invalid word cues before repairing'}
                    onClick={() => {
                      const currentLine = useEditor.getState().project.lyrics.lines.find(item => item.id === id);
                      if (!currentLine) return;
                      const repair = repairWordCueBounds(currentLine);
                      if (repair.repairedCount === 0) return;
                      store.commit('Clamp out-of-scene word cues', project => ({
                        ...project,
                        lyrics: { ...project.lyrics, lines: project.lyrics.lines.map(item => item.id === id ? repairWordCueBounds(item).line : item) }
                      }));
                      store.notify({
                        kind: 'success',
                        title: translate('notice.wordCueBoundsRepaired'),
                        detail: translate(repair.repairedCount === 1 ? 'notice.cuesRepairedOne' : 'notice.cuesRepairedMany', { n: repair.repairedCount, locked: translate(repair.lockedCount ? (repair.lockedCount === 1 ? 'notice.lockedCuesRemainOne' : 'notice.lockedCuesRemainMany') : 'notice.validCuesKept', repair.lockedCount ? { n: repair.lockedCount } : undefined) })
                      });
                    }}
                  >
                    Clamp cues
                  </button>
                </span>
              </div>
            );
          })}
          {boundaryReview.untransitionedOverlaps.map(pair => (
            <div className="ed-boundary-item" key={`overlap:${pair.before.id}:${pair.after.id}`} data-kind="warning">
              <span>{pair.before.text} → {pair.after.text} overlap by {(pair.durationUs / 1_000_000).toFixed(2)}s without an explicit scene transition.</span>
              <span className="ed-row" style={{ gap: 4 }}>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => selectScene(pair.after)}>Review scene</button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => store.setLineScene(pair.after.id, { transition: 'fade' })}>Mark fade</button>
              </span>
            </div>
          ))}
          {boundaryReview.transitionedOverlaps.map(pair => (
            <div className="ed-boundary-item" key={`transition:${pair.before.id}:${pair.after.id}`} data-kind="info">
              <span>{pair.before.text} → {pair.after.text} overlap by {(pair.durationUs / 1_000_000).toFixed(2)}s; incoming scene declares {pair.after.scene?.transition}. Confirm this is intentional.</span>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => selectScene(pair.after)}>Review scene</button>
            </div>
          ))}
          {boundaryReview.pauses.map(pair => (
            <div className="ed-boundary-item" key={`pause:${pair.before.id}:${pair.after.id}`} data-kind="info">
              <span>Pause of {(pair.durationUs / 1_000_000).toFixed(2)}s before “{pair.after.text}”. Pauses are preserved; review if intentional.</span>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => selectScene(pair.after)}>Review next scene</button>
            </div>
          ))}
          {boundaryReview.invalidSceneTimingLineIds.length === 0 && boundaryReview.invalidWordCueLineIds.length === 0 && boundaryReview.untransitionedOverlaps.length === 0 && boundaryReview.transitionedOverlaps.length === 0 && boundaryReview.pauses.length === 0 ? (
            <p className="ed-hint">No invalid scene cues or untransitioned overlaps detected.</p>
          ) : null}
        </section>
      ) : null}

      <div className={`ed-lines ${sceneView === 'storyboard' ? 'ed-storyboard-grid' : ''}`} ref={listRef}>
        {sceneView === 'storyboard' ? visibleScenes.map((line) => {
          const index = sceneOrder.get(line.id) ?? 0;
          const spriteCount = line.scene?.sprites?.length ?? 0;
          const backgroundKind = line.scene?.background?.kind ?? store.project.design.background.kind;
          return (
            <article className="ed-storyboard-card" key={line.id} data-selected={selectedIds.includes(line.id) ? 'true' : 'false'}>
              <div className="ed-storyboard-meta">
                <span>SHOT {String(index + 1).padStart(2, '0')}</span>
                <span className="mono">{formatClock(line.start)}–{formatClock(line.end)}</span>
              </div>
              <StoryboardThumbnail scene={storyboardScene} lineId={line.id} title={line.text} />
              <button type="button" className="ed-storyboard-preview" aria-pressed={selectedIds.includes(line.id)} aria-label={`Select scene ${index + 1}: ${line.text}`} onClick={() => selectScene(line)}>
                <span className="ed-storyboard-layout">{line.scene?.layout ?? 'caption'}</span>
                {line.scene?.kicker ? <span className="ed-storyboard-kicker">{line.scene.kicker}</span> : null}
                <strong>{line.text}</strong>
                {line.scene?.subtext ? <span className="ed-storyboard-subtext">{line.scene.subtext}</span> : null}
              </button>
              <StoryboardCardControls
                line={line}
                onSetEnd={(lineId, endUs) => store.setLineTime(lineId, 'end', endUs)}
                onSetTransition={(lineId, transition) => store.setLineScene(lineId, { transition })}
              />
              <div className="ed-storyboard-footer">
                <span>{spriteCount} {spriteCount === 1 ? 'sprite' : 'sprites'} · {backgroundKind}</span>
                <span className="ed-row" style={{ gap: 2 }}>
                  <button type="button" className="ed-icon-btn" aria-label={`Move scene earlier: ${line.text}`} disabled={index <= 0 || hasInvalidSceneTiming} title={hasInvalidSceneTiming ? 'Fix invalid scene timing before reordering' : undefined} onClick={() => store.moveLine(line.id, -1)}>↑</button>
                  <button type="button" className="ed-icon-btn" aria-label={`Move scene later: ${line.text}`} disabled={index >= orderedScenes.length - 1 || hasInvalidSceneTiming} title={hasInvalidSceneTiming ? 'Fix invalid scene timing before reordering' : undefined} onClick={() => store.moveLine(line.id, 1)}>↓</button>
                  <button type="button" className="ed-icon-btn" aria-label={`Duplicate scene: ${line.text}`} title="Duplicate scene" onClick={() => store.duplicateLines([line.id])}>⧉</button>
                  <button type="button" className="ed-icon-btn" aria-label={`Delete scene: ${line.text}`} title="Delete scene" onClick={() => store.deleteLines([line.id])}>×</button>
                </span>
              </div>
            </article>
          );
        }) : filtered.map((line) => {
          const sceneIndex = sceneOrder.get(line.id) ?? -1;
          const conf =
            line.words.length === 0
              ? line.source === 'human' || line.source === 'tap' || line.source === 'tts'
                ? 'high'
                : 'low'
              : Math.min(...line.words.map((w) => w.confidence)) > 0.7
                ? 'high'
                : Math.min(...line.words.map((w) => w.confidence)) > 0.35
                  ? 'mid'
                  : 'low';
          const section = sections.find((s) => s.id === line.sectionId);
          const metaTags = [
            line.scene?.layout && line.scene.layout !== 'caption' ? line.scene.layout : null,
            line.speaker ? `voice ${line.speaker}` : null,
            section ? section.label : null
          ].filter(Boolean);
          return (
            <div
              key={line.id}
              className="ed-line"
              data-selected={selectedIds.includes(line.id) ? 'true' : 'false'}
              data-current={lines[currentIndex]?.id === line.id ? 'true' : 'false'}
            >
              <button
                type="button"
                className="ed-line-time ed-line-time-btn"
                title="Jump playhead to scene"
                onClick={() => selectScene(line)}
              >
                {showHeat ? <i className="ed-conf-dot" data-conf={conf} style={{ display: 'inline-block', marginRight: 4 }} /> : null}
                {formatClock(line.start)}
              </button>
              <input
                className="ed-line-text"
                value={line.text}
                onChange={(e) => store.updateLineText(line.id, e.target.value)}
                onFocus={() => store.setSelection([line.id])}
                aria-label={`Scene starting at ${formatClock(line.start)}`}
              />
              <span className="ed-line-tools">
                <button
                  className="ed-icon-btn"
                  title="Lock timing"
                  aria-label={line.locked ? 'Unlock timing' : 'Lock timing'}
                  data-active={line.locked ? 'true' : 'false'}
                  onClick={() => store.setLineLock(line.id, !line.locked)}
                >
                  {line.locked ? '🔒' : '🔓'}
                </button>
                <button className="ed-icon-btn" title="Split at midpoint" aria-label="Split line" onClick={() => store.splitLineAt(line.id, Math.max(1, Math.ceil(line.words.length / 2)))}>
                  ✂
                </button>
                <button className="ed-icon-btn" aria-label={`Move scene earlier: ${line.text}`} disabled={sceneIndex <= 0 || hasInvalidSceneTiming} title={hasInvalidSceneTiming ? 'Fix invalid scene timing before reordering' : 'Move scene earlier'} onClick={() => store.moveLine(line.id, -1)}>
                  ↑
                </button>
                <button className="ed-icon-btn" aria-label={`Move scene later: ${line.text}`} disabled={sceneIndex < 0 || sceneIndex >= orderedScenes.length - 1 || hasInvalidSceneTiming} title={hasInvalidSceneTiming ? 'Fix invalid scene timing before reordering' : 'Move scene later'} onClick={() => store.moveLine(line.id, 1)}>
                  ↓
                </button>
                <button className="ed-icon-btn" title="Duplicate" aria-label="Duplicate line" onClick={() => store.duplicateLines([line.id])}>
                  ⧉
                </button>
                <button className="ed-icon-btn" title="Delete" aria-label="Delete line" onClick={() => store.deleteLines([line.id])}>
                  ✕
                </button>
              </span>
              {metaTags.length > 0 ? (
                <span className="mono" style={{ fontSize: 10, color: 'var(--text-faint)', gridColumn: '2 / 3', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  {metaTags.join(' · ')}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </>
  );
}

/* ------------------------------ Design ------------------------------ */

export function DesignPanel({ onAddAudioCue }: { onAddAudioCue?: () => void } = {}) {
  const design = useEditor((s) => s.project.design);
  const audioCues = useEditor((s) => s.project.audioCues);
  const audioBuses = useEditor((s) => s.project.audioBuses);
  const store = useEditor();
  const theme = getTheme(design.themeId);
  const bgImageInputRef = useRef<HTMLInputElement | null>(null);
  // Beginner mode keeps only the look-defining sections; pro and advanced see
  // everything (advanced additionally gets the audio-binding editor below).
  const isBeginner = store.project.ui.mode === 'beginner';
  const isAdvanced = store.project.ui.mode === 'advanced';

  return (
    <>
      {isBeginner ? null : <EnergyMap />}
      {isBeginner ? null : <SceneDirector />}
      <StyleLibrary />
      <div className="ed-panel-section">
        <span className="ed-panel-label">Theme</span>
        <div className="ed-themes">
          {THEMES.map((t) => (
            <button
              key={t.id}
              className="ed-theme"
              aria-pressed={design.themeId === t.id}
              title={t.blurb}
              onClick={() => store.setTheme(t.id)}
            >
              <span className="ed-theme-swatch" style={{ background: t.background.colors[0] }}>
                {t.swatches.map((c) => (
                  <i key={c} style={{ background: c }} />
                ))}
              </span>
              <span className="ed-theme-name">{t.name}</span>
            </button>
          ))}
        </div>
        <p className="ed-hint">{theme.blurb}</p>
      </div>

      <div className="ed-panel-section">
        <span className="ed-panel-label">Aspect ratio</span>
        <div className="ed-aspects">
          {ASPECTS.map((a) => (
            <button
              key={a.id}
              className="ed-aspect"
              aria-pressed={design.aspectId === a.id}
              onClick={() => {
                store.setAspect(a.id);
                store.setExport(exportSettingsFromPreset(store.project.export.presetId === 'custom' ? 'custom' : EXPORT_PRESETS.find((p) => p.aspectId === a.id)?.id ?? 'custom', timelineDurationUs()));
              }}
            >
              <i style={{ width: Math.round((a.width / a.height) * 24), height: 24 }} />
              <span>{a.id}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="ed-panel-section">
        <span className="ed-panel-label">Karaoke</span>
        <div className="ed-field">
          <select
            className="ed-select"
            value={design.karaoke.mode}
            onChange={(e) => store.setDesign({ karaoke: { ...design.karaoke, mode: e.target.value as typeof design.karaoke.mode } })}
            aria-label="Karaoke mode"
          >
            <option value="progressive">Progressive fill (per word)</option>
            <option value="word">Word highlight</option>
            <option value="line">Whole line highlight</option>
            <option value="none">No highlight</option>
          </select>
          <label className="ed-row">
            <span className="ed-hint">Glow</span>
            <input className="ed-range" type="range" min={0} max={2} step={0.05} value={design.karaoke.glow} onChange={(e) => store.setDesign({ karaoke: { ...design.karaoke, glow: Number(e.target.value) } })} />
          </label>
          <label className="ed-row">
            <span className="ed-hint">Word scale</span>
            <input className="ed-range" type="range" min={1} max={1.2} step={0.01} value={design.karaoke.scale} onChange={(e) => store.setDesign({ karaoke: { ...design.karaoke, scale: Number(e.target.value) } })} />
          </label>
          <label className="ed-row">
            <span className="ed-hint">Beat-aware emphasis</span>
            <input type="checkbox" checked={design.karaoke.beatAware} onChange={(e) => store.setDesign({ karaoke: { ...design.karaoke, beatAware: e.target.checked } })} />
          </label>
        </div>
      </div>

      {isBeginner ? null : <>
      <div className="ed-panel-section">
        <span className="ed-panel-label">Type</span>
        <label className="ed-row">
          <span className="ed-hint">Size</span>
          <input className="ed-range" type="range" min={0.02} max={0.14} step={0.002} value={design.typography.sizeRatio} onChange={(e) => store.setDesign({ typography: { ...design.typography, sizeRatio: Number(e.target.value) } })} />
        </label>
        <label className="ed-row">
          <span className="ed-hint">Weight</span>
          <input className="ed-range" type="range" min={300} max={900} step={100} value={design.typography.weight} onChange={(e) => store.setDesign({ typography: { ...design.typography, weight: Number(e.target.value) } })} />
        </label>
        <label className="ed-row">
          <span className="ed-hint">Uppercase</span>
          <input type="checkbox" checked={design.typography.uppercase} onChange={(e) => store.setDesign({ typography: { ...design.typography, uppercase: e.target.checked } })} />
        </label>
        <label className="ed-row">
          <span className="ed-hint">Fill</span>
          <select
            className="ed-select"
            value={design.typography.fill ?? 'solid'}
            aria-label="Word fill style"
            onChange={(e) => store.setDesign({ typography: { ...design.typography, fill: e.target.value as 'solid' | 'outline' | 'gradient' } })}
          >
            <option value="solid">Solid</option>
            <option value="outline">Outline</option>
            <option value="gradient">Gradient</option>
          </select>
        </label>
        <div className="ed-row">
          <label className="ed-hint" htmlFor="col-inactive">Idle</label>
          <input id="col-inactive" type="color" value={design.typography.color} onChange={(e) => store.setDesign({ typography: { ...design.typography, color: e.target.value } })} />
          <label className="ed-hint" htmlFor="col-active">Sung</label>
          <input id="col-active" type="color" value={design.typography.activeColor} onChange={(e) => store.setDesign({ typography: { ...design.typography, activeColor: e.target.value } })} />
        </div>
        <div className="ed-field">
          <span className="ed-panel-label">Anchor</span>
          <div className="ed-row">
            {(['top', 'center', 'bottom'] as const).map((anchor) => (
              <button key={anchor} className="btn btn-sm btn-ghost" aria-pressed={design.typography.anchor === anchor} onClick={() => store.setDesign({ typography: { ...design.typography, anchor } })}>
                {anchor}
              </button>
            ))}
          </div>
        </div>
      </div>
      </>}

      <div className="ed-panel-section">
        <span className="ed-panel-label">Background</span>
        <input
          ref={bgImageInputRef}
          type="file"
          accept="image/*"
          aria-label="Choose design background image"
          className="sr-only"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.currentTarget.value = '';
            if (!file) return;
            const asset = await importImageAsset(file);
            if (asset) {
              // Palette from artwork: seed the colours from the image itself
              // so text and accents match instead of fighting the photo.
              const palette = await sampleImagePalette(file).catch(() => [] as string[]);
              store.setDesign({
                background: {
                  ...design.background,
                  kind: 'image',
                  assetId: asset.id,
                  scrim: Math.max(0.3, design.background.scrim),
                  ...(palette.length >= 2 ? { colors: palette } : {})
                },
                ...(palette.length >= 1 ? { accent: palette[0] } : {})
              });
              store.notify({
                kind: 'success',
                title: translate('notice.backgroundImageSet'),
                detail:
                  palette.length >= 2
                    ? translate('notice.paletteSampled', { file: asset.fileName, n: palette.length })
                    : asset.fileName
              });
            }
          }}
        />
        <div className="ed-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => bgImageInputRef.current?.click()}>
            {design.background.kind === 'image' && design.background.assetId ? 'Replace image' : 'Choose image'}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-pressed={design.background.kind === 'particles'}
            onClick={() =>
              store.setDesign({
                background: {
                  ...design.background,
                  kind: 'particles',
                  particles: design.background.particles ?? { seed: 104_729, formation: 'sphere' }
                }
              })
            }
          >
            Particles
          </button>
          {design.background.kind === 'image' || design.background.kind === 'particles' ? (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => store.setDesign({ background: { ...theme.background } })}
            >
              Reset to theme
            </button>
          ) : null}
        </div>
        {design.background.kind === 'particles' ? (
          <div className="ed-row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <select
              className="ed-select"
              aria-label="Particle formation"
              value={design.background.particles?.formation ?? 'sphere'}
              onChange={(e) =>
                store.setDesign({
                  background: {
                    ...design.background,
                    particles: {
                      seed: design.background.particles?.seed ?? 104_729,
                      formation: e.target.value as NonNullable<BackgroundSpec['particles']>['formation']
                    }
                  }
                })
              }
            >
              <option value="sphere">Sphere</option>
              <option value="heart">Heart</option>
              <option value="explosion">Explosion</option>
              <option value="morph">Morph</option>
            </select>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() =>
                store.setDesign({
                  background: {
                    ...design.background,
                    particles: {
                      seed: Math.floor(Math.random() * 2_147_483_647),
                      formation: design.background.particles?.formation ?? 'sphere'
                    }
                  }
                })
              }
            >
              Re-seed
            </button>
          </div>
        ) : null}
        <label className="ed-row">
          <span className="ed-hint">Drift / Ken Burns</span>
          <input className="ed-range" type="range" min={0} max={1} step={0.02} value={design.background.motion} onChange={(e) => store.setDesign({ background: { ...design.background, motion: Number(e.target.value) } })} />
        </label>
        <label className="ed-row">
          <span className="ed-hint">Scrim (readability)</span>
          <input className="ed-range" type="range" min={0} max={0.9} step={0.02} value={design.background.scrim} onChange={(e) => store.setDesign({ background: { ...design.background, scrim: Number(e.target.value) } })} />
        </label>
        <label className="ed-row">
          <span className="ed-hint">Visualizer</span>
          <input className="ed-range" type="range" min={0} max={2} step={0.05} value={design.background.visualizerGain} onChange={(e) => store.setDesign({ background: { ...design.background, visualizerGain: Number(e.target.value) } })} />
        </label>
      </div>

      {isBeginner ? null : <>
      <div className="ed-panel-section">
        <span className="ed-panel-label">Motion</span>
        <div className="ed-field">
          <select className="ed-select" value={design.motion.enter} onChange={(e) => store.setDesign({ motion: { ...design.motion, enter: e.target.value as typeof design.motion.enter } })} aria-label="Entrance">
            {['spring', 'rise', 'fade', 'zoom', 'clip', 'blur', 'wordCascade', 'typewriter', 'drop', 'wordPop', 'none'].map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
          <select className="ed-select" value={design.motion.exit} onChange={(e) => store.setDesign({ motion: { ...design.motion, exit: e.target.value as typeof design.motion.exit } })} aria-label="Exit">
            {['fade', 'sink', 'blur', 'none'].map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </div>
      </div>
      </>}

      {isBeginner ? null : <>
      <div className="ed-panel-section" aria-label="Effects">
        <span className="ed-panel-label">Effects</span>
        <p className="ed-hint">Painted over the finished frame in this order — preview, frame review and export run the identical stack.</p>
        {(design.effects ?? []).map((instance) => {
          const definition = getEffectDefinition(instance.effectId);
          if (!definition) return null;
          const commit = (next: EffectInstance[]) => store.setDesign({ effects: next });
          const isLocked = instance.locked === true;
          const patch = (changes: Partial<EffectInstance>) => {
            // A locked layer only accepts lock changes — params, keyframes,
            // bindings and the layer target all flow through here.
            if (isLocked && !('locked' in changes)) return;
            commit((design.effects ?? []).map((item) => (item.id === instance.id ? { ...item, ...changes } : item)));
          };
          const reorder = (delta: number) => {
            if (isLocked) return;
            const list = [...(design.effects ?? [])];
            const index = list.findIndex((item) => item.id === instance.id);
            const next = index + delta;
            if (index < 0 || next < 0 || next >= list.length) return;
            const [moved] = list.splice(index, 1);
            list.splice(next, 0, moved!);
            commit(list);
          };
          return (
            <div className="ed-effect-item" id={`ed-effect-${instance.id}`} key={instance.id}>
              <div className="ed-row">
                <label className="ed-row" style={{ flex: 1, alignItems: 'center', gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={instance.enabled}
                    onChange={(e) => patch({ enabled: e.target.checked })}
                    aria-label={`Enable ${definition.label}`}
                  />
                  <strong>{definition.label}</strong>
                </label>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => reorder(-1)} disabled={isLocked} aria-label={`Move ${definition.label} earlier in the stack`}>
                  ↑
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => reorder(1)} disabled={isLocked} aria-label={`Move ${definition.label} later in the stack`}>
                  ↓
                </button>
                <label className="ed-hint" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <input
                    type="checkbox"
                    checked={isLocked}
                    onChange={(e) => patch({ locked: e.target.checked })}
                    aria-label={`Lock ${definition.label}`}
                  />
                  Lock
                </label>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={isLocked}
                  onClick={() => commit((design.effects ?? []).filter((item) => item.id !== instance.id))}
                  aria-label={`Remove ${definition.label}`}
                >
                  Remove
                </button>
              </div>
              <div className="ed-row">
                <label className="ed-hint" htmlFor={`fx-target-${instance.id}`}>Layer</label>
                <select
                  id={`fx-target-${instance.id}`}
                  className="ed-select"
                  value={instance.target ?? 'frame'}
                  disabled={isLocked}
                  onChange={(e) => patch({ target: e.target.value as 'frame' | 'background' })}
                >
                  <option value="frame">Frame (over everything)</option>
                  <option value="background">Background (under captions)</option>
                </select>
                {isLocked ? <span className="ed-hint">🔒 Locked</span> : null}
              </div>
              <p className="ed-hint">{definition.description}</p>
              {instance.enabled
                ? definition.params.map((param) => {
                    const stored = instance.params?.[param.key];
                    if (param.kind === 'number') {
                      const value = typeof stored === 'number' ? stored : (param.default as number);
                      const track = (instance.keyframes ?? []).find((item) => item.param === param.key);
                      return (
                        <Fragment key={param.key}>
                          <label className="ed-row">
                            <span className="ed-hint">{param.label}</span>
                            <input
                              className="ed-range"
                              type="range"
                              min={param.min}
                              max={param.max}
                              step={param.step}
                              value={value}
                              disabled={isLocked}
                              onChange={(e) => patch({ params: { ...instance.params, [param.key]: Number(e.target.value) } })}
                            />
                          </label>
                          {isAdvanced && !isLocked ? (
                            <span className="ed-fx-keys" aria-label={`Keyframes for ${param.label}`}>
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                title={`Key ${param.label} at the playhead`}
                                onClick={() =>
                                  patch({ keyframes: upsertEffectKeyframe(instance, param.key, store.playheadUs, value) })
                                }
                              >
                                ◆ Key
                              </button>
                              {(track?.keys ?? []).map((key, keyIndex) => (
                                <span className="ed-fx-key" key={`${key.t}-${keyIndex}`}>
                                  <span className="mono">{formatClock(key.t)}</span>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-ghost"
                                    aria-label={`Remove ${param.label} keyframe at ${formatClock(key.t)}`}
                                    onClick={() =>
                                      patch({ keyframes: removeEffectKeyframe(instance, param.key, keyIndex) })
                                    }
                                  >
                                    ✕
                                  </button>
                                </span>
                              ))}
                            </span>
                          ) : null}
                        </Fragment>
                      );
                    }
                    if (param.kind === 'boolean') {
                      const value = typeof stored === 'boolean' ? stored : (param.default as boolean);
                      return (
                        <label className="ed-row" key={param.key}>
                          <span className="ed-hint">{param.label}</span>
                          <input
                            type="checkbox"
                            checked={value}
                            disabled={isLocked}
                            onChange={(e) => patch({ params: { ...instance.params, [param.key]: e.target.checked } })}
                          />
                        </label>
                      );
                    }
                    const value = typeof stored === 'string' ? stored : (param.default as string);
                    return (
                      <div className="ed-row" key={param.key}>
                        <label className="ed-hint" htmlFor={`fx-${instance.id}-${param.key}`}>{param.label}</label>
                        <input
                          id={`fx-${instance.id}-${param.key}`}
                          type="color"
                          value={value}
                          disabled={isLocked}
                          onChange={(e) => patch({ params: { ...instance.params, [param.key]: e.target.value } })}
                        />
                      </div>
                    );
                  })
                : null}
              {isAdvanced && instance.enabled && !isLocked ? (() => {
                const numericParams = definition.params.filter((param) => param.kind === 'number');
                const bindings = instance.audio ?? [];
                const patchBinding = (index: number, changes: Partial<AudioBinding>) =>
                  patch({ audio: bindings.map((binding, i) => (i === index ? { ...binding, ...changes } : binding)) });
                return (
                  <div className="ed-fx-audio" aria-label={`Audio reactions for ${definition.label}`}>
                    <div className="ed-row">
                      <span className="ed-hint">React to audio</span>
                      {numericParams.length > 0 ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => patch({
                            audio: [...bindings, {
                              signal: 'bass',
                              param: numericParams[0]!.key,
                              gain: 1,
                              smoothingUs: 250_000,
                              threshold: 0.5
                            }]
                          })}
                        >
                          Add reaction
                        </button>
                      ) : null}
                    </div>
                    {numericParams.length === 0 ? (
                      <p className="ed-hint">This effect has no numeric parameters to react with.</p>
                    ) : null}
                    {bindings.map((binding, index) => (
                      <div className="ed-fx-binding" key={`${binding.param}-${index}`}>
                        <select
                          className="ed-select"
                          value={binding.signal}
                          aria-label="Audio signal"
                          onChange={(e) => patchBinding(index, { signal: e.target.value as AudioBinding['signal'] })}
                        >
                          <option value="bass">Bass</option>
                          <option value="mid">Mid</option>
                          <option value="treble">Treble</option>
                          <option value="volume">Volume</option>
                          <option value="beat">Beat pulse</option>
                        </select>
                        <select
                          className="ed-select"
                          value={binding.param}
                          aria-label="Target parameter"
                          onChange={(e) => patchBinding(index, { param: e.target.value })}
                        >
                          {numericParams.some((param) => param.key === binding.param) ? null : (
                            <option value={binding.param}>{binding.param}</option>
                          )}
                          {numericParams.map((param) => (
                            <option key={param.key} value={param.key}>{param.label}</option>
                          ))}
                        </select>
                        <label className="ed-hint">
                          Gain
                          <input
                            className="ed-range"
                            type="range"
                            min={-4}
                            max={4}
                            step={0.1}
                            value={binding.gain}
                            aria-label="Gain"
                            onChange={(e) => patchBinding(index, { gain: Number(e.target.value) })}
                          />
                        </label>
                        <label className="ed-hint">
                          Center
                          <input
                            className="ed-range"
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={binding.threshold}
                            aria-label="Threshold"
                            onChange={(e) => patchBinding(index, { threshold: Number(e.target.value) })}
                          />
                        </label>
                        <label className="ed-hint">
                          Smooth
                          <input
                            className="ed-range"
                            type="range"
                            min={0}
                            max={2000}
                            step={50}
                            value={Math.round(binding.smoothingUs / 1000)}
                            aria-label="Smoothing (milliseconds)"
                            onChange={(e) => patchBinding(index, { smoothingUs: Number(e.target.value) * 1000 })}
                          />
                        </label>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          aria-label="Remove audio reaction"
                          onClick={() => patch({ audio: bindings.filter((_, i) => i !== index) })}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                );
              })() : null}
            </div>
          );
        })}
        <label className="ed-field">
          <span className="ed-hint">Add effect</span>
          <select
            className="ed-select"
            value=""
            onChange={(e) => {
              const effectId = e.target.value;
              if (!effectId) return;
              store.setDesign({
                effects: [
                  ...(design.effects ?? []),
                  { id: newId('fx'), effectId, enabled: true, params: {}, keyframes: [] }
                ]
              });
            }}
          >
            <option value="">Choose an effect…</option>
            {EFFECT_DEFINITIONS.map((definition) => (
              <option key={definition.id} value={definition.id}>{definition.label}</option>
            ))}
          </select>
        </label>
      </div>
      </>}

      <div className="ed-panel-section">
        <span className="ed-panel-label">Intro / outro cards</span>
        <label className="ed-row">
          <span className="ed-hint">Intro card</span>
          <input type="checkbox" checked={design.intro.enabled} onChange={(e) => store.setDesign({ intro: { ...design.intro, enabled: e.target.checked } })} />
        </label>
        {design.intro.enabled ? (
          <>
            <input className="ed-input" value={design.intro.title} placeholder="Intro title" onChange={(e) => store.setDesign({ intro: { ...design.intro, title: e.target.value } })} aria-label="Intro title" />
            <input className="ed-input" value={design.intro.subtitle} placeholder="Intro subtitle" onChange={(e) => store.setDesign({ intro: { ...design.intro, subtitle: e.target.value } })} aria-label="Intro subtitle" />
          </>
        ) : null}
        <label className="ed-row">
          <span className="ed-hint">Outro card</span>
          <input type="checkbox" checked={design.outro.enabled} onChange={(e) => store.setDesign({ outro: { ...design.outro, enabled: e.target.checked } })} />
        </label>
        {design.outro.enabled ? (
          <>
            <input className="ed-input" value={design.outro.title} placeholder="Outro title" onChange={(e) => store.setDesign({ outro: { ...design.outro, title: e.target.value } })} aria-label="Outro title" />
            <input className="ed-input" value={design.outro.subtitle} placeholder="Outro subtitle" onChange={(e) => store.setDesign({ outro: { ...design.outro, subtitle: e.target.value } })} aria-label="Outro subtitle" />
          </>
        ) : null}
      </div>

      {isBeginner ? null : <>
      <div className="ed-panel-section" aria-label="Audio buses">
        <span className="ed-panel-label">Audio buses</span>
        <p className="ed-hint">Cue roles route to these shared buses. Solo and mute affect preview and audio export.</p>
        {(['dialogue', 'music', 'ambience', 'sfx'] as const).map(role => (
          <div className="ed-audio-bus" key={role}>
            <strong>{role}</strong>
            <label className="ed-field">Bus gain {audioBuses[role].gain.toFixed(2)}
              <input type="range" min="0" max="2" step="0.05" value={audioBuses[role].gain} onChange={event => store.updateAudioBus(role, { gain: Number(event.target.value) })} aria-label={`${role} bus gain`} />
            </label>
            <div className="ed-row">
              <button className="btn btn-sm btn-ghost" type="button" aria-pressed={audioBuses[role].muted} onClick={() => store.updateAudioBus(role, { muted: !audioBuses[role].muted })} aria-label={`${audioBuses[role].muted ? 'Unmute' : 'Mute'} ${role} bus`}>{audioBuses[role].muted ? 'Unmute' : 'Mute'}</button>
              <button className="btn btn-sm btn-ghost" type="button" aria-pressed={audioBuses[role].solo} onClick={() => store.updateAudioBus(role, { solo: !audioBuses[role].solo })} aria-label={`${audioBuses[role].solo ? 'Unsolo' : 'Solo'} ${role} bus`}>{audioBuses[role].solo ? 'Unsolo' : 'Solo'}</button>
            </div>
          </div>
        ))}
        {(() => {
          const ducking: AudioDuckingConfig = audioBuses.music.ducking ?? { enabled: false, amount: 0.35, attackUs: 120_000, releaseUs: 300_000 };
          const seconds = (value: number) => Number.isFinite(value) ? Math.max(0, Math.round(value * 1_000_000)) : 0;
          return (
            <fieldset className="ed-audio-bus">
              <legend>Music ducking</legend>
              <p className="ed-hint">Dialogue cues lower music and ambience in exports with smoothed attack and release.</p>
              <label className="ed-row"><span className="ed-hint">Enabled</span>
                <input type="checkbox" checked={ducking.enabled} onChange={event => store.updateAudioBus('music', { ducking: { ...ducking, enabled: event.target.checked } })} />
              </label>
              <label className="ed-field">Duck amount {Math.round(ducking.amount * 100)}%
                <input type="range" min="0" max="1" step="0.05" value={ducking.amount} onChange={event => store.updateAudioBus('music', { ducking: { ...ducking, amount: Number(event.target.value) } })} aria-label="Music duck amount" />
              </label>
              <label className="ed-row"><span className="ed-hint">Attack (seconds)</span>
                <input className="ed-input" type="number" min="0" max="5" step="0.05" value={ducking.attackUs / 1_000_000} onChange={event => store.updateAudioBus('music', { ducking: { ...ducking, attackUs: Math.min(5_000_000, seconds(Number(event.target.value))) } })} />
              </label>
              <label className="ed-row"><span className="ed-hint">Release (seconds)</span>
                <input className="ed-input" type="number" min="0" max="10" step="0.05" value={ducking.releaseUs / 1_000_000} onChange={event => store.updateAudioBus('music', { ducking: { ...ducking, releaseUs: Math.min(10_000_000, seconds(Number(event.target.value))) } })} />
              </label>
            </fieldset>
          );
        })()}
      </div>
      </>}

      {isBeginner ? null : <>
      <div className="ed-panel-section" aria-label="Audio layers">
        <span className="ed-panel-label">Audio layers</span>
        <p className="ed-hint">Independent cues are placed at the playhead when imported. They preview locally and are mixed into audio exports.</p>
        {onAddAudioCue ? <button className="btn btn-sm btn-ghost" type="button" onClick={onAddAudioCue}>Add audio layer</button> : null}
        {audioCues.length === 0 ? <p className="ed-hint">No independent audio layers yet.</p> : audioCues.map(cue => {
          const update = (patch: Partial<Omit<typeof cue, 'id' | 'assetId'>>) => store.updateAudioCue(cue.id, patch);
          const seconds = (value: number) => Number.isFinite(value) ? Math.max(0, Math.round(value * 1_000_000)) : 0;
          return (
            <fieldset key={cue.id} className="ed-cue-card">
              <legend>{cue.fileName}</legend>
              <label className="ed-field">Role
                <select className="ed-select" value={cue.role} onChange={event => update({ role: event.target.value as AudioCueRole })}>
                  {(['dialogue', 'music', 'ambience', 'sfx'] as const).map(role => <option key={role} value={role}>{role}</option>)}
                </select>
              </label>
              <label className="ed-field">Start (seconds)
                <input className="ed-input" type="number" min="0" max="3600" step="0.1" value={cue.startUs / 1_000_000} onChange={event => update({ startUs: seconds(Number(event.target.value)) })} />
              </label>
              <label className="ed-field">Duration (seconds)
                <input className="ed-input" type="number" min="0.01" max="1200" step="0.1" value={cue.durationUs / 1_000_000} onChange={event => update({ durationUs: Math.max(10_000, seconds(Number(event.target.value))) })} />
              </label>
              <label className="ed-field">Source in / out (seconds)
                <span className="ed-row">
                  <input className="ed-input" type="number" min="0" max="1200" step="0.1" value={cue.sourceInUs / 1_000_000} onChange={event => update({ sourceInUs: Math.min(seconds(Number(event.target.value)), Math.max(0, cue.sourceOutUs - 10_000)) })} aria-label={`${cue.fileName} source in`} />
                  <input className="ed-input" type="number" min="0.01" max="1200" step="0.1" value={cue.sourceOutUs / 1_000_000} onChange={event => update({ sourceOutUs: Math.max(seconds(Number(event.target.value)), cue.sourceInUs + 10_000) })} aria-label={`${cue.fileName} source out`} />
                </span>
              </label>
              <label className="ed-field">Gain {cue.gain.toFixed(2)}
                <input type="range" min="0" max="2" step="0.05" value={cue.gain} onChange={event => update({ gain: Number(event.target.value) })} aria-label={`${cue.fileName} gain`} />
              </label>
              <label className="ed-row"><span className="ed-hint">Fade in (seconds)</span>
                <input className="ed-input" type="number" min="0" max="1200" step="0.1" value={cue.fadeInUs / 1_000_000} onChange={event => update({ fadeInUs: seconds(Number(event.target.value)) })} />
              </label>
              <label className="ed-row"><span className="ed-hint">Fade out (seconds)</span>
                <input className="ed-input" type="number" min="0" max="1200" step="0.1" value={cue.fadeOutUs / 1_000_000} onChange={event => update({ fadeOutUs: seconds(Number(event.target.value)) })} />
              </label>
              <label className="ed-row"><span className="ed-hint">Loop</span><input type="checkbox" checked={cue.loop} onChange={event => update({ loop: event.target.checked })} /></label>
              <label className="ed-row"><span className="ed-hint">Enabled</span><input type="checkbox" checked={cue.enabled} onChange={event => update({ enabled: event.target.checked })} /></label>
              <button className="btn btn-sm btn-ghost" type="button" onClick={() => store.removeAudioCue(cue.id)}>Remove layer</button>
            </fieldset>
          );
        })}
      </div>
      </>}

      {isBeginner ? null : <>
      <div className="ed-panel-section">
        <span className="ed-panel-label">Watermark</span>
        <label className="ed-row">
          <span className="ed-hint">Enabled</span>
          <input type="checkbox" checked={design.brand.enabled} onChange={(e) => store.setDesign({ brand: { ...design.brand, enabled: e.target.checked } })} />
        </label>
        {design.brand.enabled ? (
          <>
            <input className="ed-input" value={design.brand.text} placeholder="Channel or artist name" onChange={(e) => store.setDesign({ brand: { ...design.brand, text: e.target.value } })} aria-label="Watermark text" />
            <select className="ed-select" value={design.brand.position} onChange={(e) => store.setDesign({ brand: { ...design.brand, position: e.target.value as typeof design.brand.position } })} aria-label="Watermark position">
              {['top-left', 'top-right', 'bottom-left', 'bottom-right'].map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </>
        ) : null}
      </div>
      </>}
    </>
  );
}

/* ------------------------------ Export ------------------------------ */

export function ExportPanel({ blocker, trackLoading, effectiveExport, errors, onFrameReview }: {
  blocker: ProductionRenderBlocker | null;
  trackLoading: boolean;
  effectiveExport: ExportSettings;
  errors: string[];
  onFrameReview: () => void;
}) {
  const project = useEditor((s) => s.project);
  const render = useEditor((s) => s.render);
  const store = useEditor();
  // Advanced mode opens the raw settings; pro and beginner start collapsed.
  // The panel remounts on every visit, so the initial state tracks the mode.
  const [showAdvanced, setShowAdvanced] = useState(project.ui.mode === 'advanced');

  const bytes = estimateOutputBytes(effectiveExport);
  const plan = estimateRender(effectiveExport);
  const { frames, delivery } = useDeliveryPlan(project, effectiveExport, !trackLoading && errors.length === 0);
  const [wavConsent, setWavConsent] = useState<typeof delivery>(null);
  const wantsWav = Boolean(delivery?.plan?.placements.length && !delivery.plan.audio);
  const separateWav = wantsWav && wavConsent === delivery;
  const warnings = deliveryWarnings(effectiveExport, frames);
  const audioModeLabel = !project.export.includeAudio ? 'Muted'
    : blocker && blocker !== 'LYRICS_EMPTY' ? 'Needs attention'
    : delivery?.plan?.placements.map(p => p.kind === 'song' ? 'Imported track' : p.kind === 'narration' ? 'Narration' : p.fileName).join(' + ') || 'None in this range';
  const regions = useMemo(
    () => detectInstrumentalRegions(project.lyrics.lines, project.audio?.durationUs ?? 0),
    [project.lyrics.lines, project.audio?.durationUs]
  );

  const busy = isRenderInProgress(render.state);
  const blockerMessage = blocker && blocker !== 'LYRICS_EMPTY' ? appError(blocker) : null;
  const canRender = !busy && !store.projectTransfer && !blocker && !trackLoading && errors.length === 0 && Boolean(delivery?.plan) && (!wantsWav || separateWav);
  const preflightItems = exportPreflight({
    sceneCount: project.lyrics.lines.length,
    blocker,
    trackLoading,
    settingsErrors: errors,
    encoderError: delivery?.error ?? null,
    encoderProbed: delivery !== null,
    wantsWav,
    separateWav,
    busy
  });

  return (
    <>
      <div className="ed-preflight" role="group" aria-label="Delivery preflight">
        <span className="ed-panel-label">Delivery preflight</span>
        <ul className="ed-preflight-list">
          {preflightItems.map((item) => (
            <li key={item.id} data-state={item.state}>
              <span className="ed-preflight-mark" aria-hidden="true">
                {item.state === 'ok' ? '✓' : item.state === 'blocked' ? '✕' : item.state === 'warn' ? '!' : '…'}
              </span>
              <span className="ed-preflight-text"><strong>{item.label}</strong> · {item.detail}</span>
              <span className="sr-only">{item.state}</span>
            </li>
          ))}
        </ul>
      </div>
      {delivery?.plan ? <p className="ed-hint" role="status">Planned delivery: <strong>{delivery.plan.format}</strong>{delivery.plan.audio?.codec === 'opus' ? ' · Some players require AAC.' : ''}</p>
        : delivery?.error ? <div className="ed-banner" data-kind="warning" role="status">
          <h3>MP4 export unavailable at these settings</h3><p>{delivery.error}</p>
          <p>Choose a smaller preset, save PNG frames or captions, or use the local FFmpeg runner below. See the <a href="/support">live browser support report</a>.</p>
        </div> : errors.length === 0 ? <p className="ed-hint" role="status">Checking the encoder for this cut and preset…</p> : null}
      {wantsWav ? <label className="ed-row">
        <input type="checkbox" checked={separateWav} onChange={e => setWavConsent(e.target.checked ? delivery : null)} />
        <span>Allow a video-only MP4 and a separate WAV</span>
      </label> : null}
      {warnings.length > 0 ? <div className="ed-banner" data-kind="warning">{warnings.map(w => <p key={w}>{w}</p>)}</div> : null}
      <h3 className="ed-group-title">Render</h3>
      <div className="ed-panel-section">
        <button className="btn btn-primary" type="button" onClick={() => { if (delivery?.plan) void runExport(delivery.plan, { separateWav }); }} disabled={!canRender}>
          {busy ? render.kind === 'proof' ? 'Rendering proof…' : 'Rendering…' : 'Render video'}
        </button>
        <button className="btn btn-sm btn-ghost" type="button" onClick={event => { event.currentTarget.focus(); onFrameReview(); }} disabled={busy || trackLoading || blocker === 'LYRICS_EMPTY'}>Review export frames</button>
        <p className="ed-hint">Step through the cut, save stills and a contact sheet, or render a short proof.</p>
        {blocker === 'LYRICS_EMPTY' ? <p className="ed-hint">Add lyrics or scenes before rendering.</p> : null}
        {blockerMessage ? <div className="ed-banner" data-kind="warning">
          <h3>{blockerMessage.title}</h3>
          <p>{blockerMessage.detail}</p>
        </div> : null}
      </div>
      <h3 className="ed-group-title">Video settings</h3>
      <div className="ed-panel-section">
        <span className="ed-panel-label">Preset</span>
        <select
          className="ed-select"
          value={project.export.presetId}
          onChange={(e) => {
            const preset = getExportPreset(e.target.value);
            store.commit('Change export preset', p => ({ ...p,
              design: preset.id === 'custom' ? p.design : { ...p.design, aspectId: preset.aspectId },
              export: preset.id === 'custom' ? { ...p.export, presetId: preset.id } : {
                ...p.export, presetId: preset.id, width: preset.width, height: preset.height,
                fps: preset.fps, videoBitrate: preset.videoBitrate, audioBitrate: preset.audioBitrate
              }
            }));
          }}
          aria-label="Export preset"
        >
          {EXPORT_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label} — {p.width}×{p.height}
            </option>
          ))}
        </select>
        <p className="ed-hint">{getExportPreset(project.export.presetId).note}</p>
      </div>

      <div className="ed-panel-section">
        <span className="ed-panel-label">Summary</span>
        <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 12px', margin: 0, fontSize: '0.78rem' }}>
          <dt style={{ color: 'var(--text-faint)' }}>Resolution</dt>
          <dd className="mono" style={{ margin: 0 }}>{project.export.width}×{project.export.height}</dd>
          <dt style={{ color: 'var(--text-faint)' }}>Frame rate</dt>
          <dd className="mono" style={{ margin: 0 }}>{project.export.fps} fps</dd>
          <dt style={{ color: 'var(--text-faint)' }}>Frames</dt>
          <dd className="mono" style={{ margin: 0 }}>{plan.frames.toLocaleString()}</dd>
          <dt style={{ color: 'var(--text-faint)' }}>Audio</dt>
          <dd className="mono" style={{ margin: 0 }}>{audioModeLabel}</dd>
          <dt style={{ color: 'var(--text-faint)' }}>Est. size</dt>
          <dd className="mono" style={{ margin: 0 }}>{formatBytes(bytes)}</dd>
          <dt style={{ color: 'var(--text-faint)' }}>Est. time</dt>
          <dd className="mono" style={{ margin: 0 }}>~{plan.etaSeconds}s</dd>
        </dl>
      </div>

      {errors.length > 0 ? (
        <div className="ed-banner" data-kind="error">
          <h3>Settings need adjusting</h3>
          <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--text-dim)', fontSize: '0.78rem' }}>
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <button className="btn btn-sm btn-ghost" onClick={() => setShowAdvanced((v) => !v)} aria-expanded={showAdvanced}>
        {showAdvanced ? 'Hide advanced' : 'Advanced settings'}
      </button>

      {showAdvanced ? (
        <div className="ed-panel-section">
          <label className="ed-field">
            <span className="ed-panel-label">Width</span>
            <input className="ed-input" type="number" min={128} max={7680} step={2} value={project.export.width} onChange={(e) => store.setExport({ width: Number(e.target.value) })} />
          </label>
          <label className="ed-field">
            <span className="ed-panel-label">Height</span>
            <input className="ed-input" type="number" min={128} max={4320} step={2} value={project.export.height} onChange={(e) => store.setExport({ height: Number(e.target.value) })} />
          </label>
          <label className="ed-field">
            <span className="ed-panel-label">Frame rate</span>
            <input className="ed-input" type="number" min={12} max={60} value={project.export.fps} onChange={(e) => store.setExport({ fps: Number(e.target.value) })} />
          </label>
          <label className="ed-field">
            <span className="ed-panel-label">Video bitrate (bps)</span>
            <input className="ed-input" type="number" min={500000} max={60000000} step={500000} value={project.export.videoBitrate} onChange={(e) => store.setExport({ videoBitrate: Number(e.target.value) })} />
          </label>
          <label className="ed-field">
            <span className="ed-panel-label">Codec</span>
            <select className="ed-select" value={project.export.codec} onChange={(e) => store.setExport({ codec: e.target.value as typeof project.export.codec })}>
              <option value="h264">H.264 (widest compatibility)</option>
              <option value="vp9">VP9</option>
              <option value="av1">AV1</option>
            </select>
          </label>
          <label className="ed-field">
            <span className="ed-panel-label">Lyric / narration offset (ms)</span>
            <input className="ed-input" type="number" step={10} value={Math.round(project.export.globalOffsetUs / 1000)} onChange={(e) => store.setExport({ globalOffsetUs: Number(e.target.value) * 1000 })} />
          </label>
          <label className="ed-field">
            <span className="ed-panel-label">Range start (s)</span>
            <input className="ed-input" type="number" min={0} step="any" value={usToSeconds(project.export.rangeStartUs)} onChange={(e) => store.setExport({ rangeStartUs: Math.round(Number(e.target.value) * 1_000_000) })} />
          </label>
          <label className="ed-field">
            <span className="ed-panel-label">Range end (s)</span>
            <input className="ed-input" type="number" min={0} step="any" value={usToSeconds(project.export.rangeEndUs)} onChange={(e) => store.setExport({ rangeEndUs: Math.round(Number(e.target.value) * 1_000_000) })} />
          </label>
          <button className="btn btn-sm btn-ghost" type="button" onClick={() => store.setExport({ rangeStartUs: 0, rangeEndUs: timelineDurationUs() })}>
            Full cut
          </button>
          <label className="ed-row">
            <span className="ed-hint">Include audio</span>
            <input type="checkbox" checked={project.export.includeAudio} onChange={(e) => store.setExport({ includeAudio: e.target.checked })} />
          </label>
          <label className="ed-field">
            <span className="ed-panel-label">File name</span>
            <input className="ed-input" value={project.export.fileName} placeholder="leave blank to derive from title" onChange={(e) => store.setExport({ fileName: e.target.value })} />
          </label>
        </div>
      ) : null}

      {regions.length > 0 ? (
        <p className="ed-hint">
          {regions.length} instrumental region{regions.length === 1 ? '' : 's'} detected — lyrics stay hidden during them.
        </p>
      ) : null}

      <h3 className="ed-group-title">Subtitles &amp; lyrics</h3>
      <div className="ed-panel-section">
        <span className="ed-panel-label">Captions for this video cut</span>
        <p className="ed-hint">SRT and VTT include the intro and offset, then clip and reset timestamps to the selected range.</p>
        <details><summary>Need a native H.264 / AAC render?</summary><p className="ed-hint">Export the metadata-only project below. On a computer with the VidLyrics checkout, Chromium and FFmpeg, run <code>npm run render:native -- project.vidlyricsproject video.mp4</code>. Append paths to the original track, downloaded narration WAV and any images. Files are matched by hash, not uploaded.</p></details>
        <div className="ed-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {SUBTITLE_FORMATS.filter(f => f.id === 'srt' || f.id === 'vtt').map(f => (
            <button key={f.id} className="btn btn-sm btn-ghost" onClick={() => exportSubtitle(f.id)}>{f.label}</button>
          ))}
        </div>
        <span className="ed-panel-label">Lyrics for the original track</span>
        <p className="ed-hint">Original timing, without the video intro, trim or delivery offset.</p>
        <div className="ed-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {SUBTITLE_FORMATS.filter(f => f.id !== 'srt' && f.id !== 'vtt').map((f) => (
            <button key={f.id} className="btn btn-sm btn-ghost" title={f.description} onClick={() => exportSubtitle(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <h3 className="ed-group-title">Project files</h3>
      <div className="ed-panel-section">
        <div className="ed-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          <button className="btn btn-sm btn-ghost" onClick={() => exportVideoSpecFile()} disabled={project.lyrics.lines.length === 0}>
            Export spec (.json)
          </button>
          <button className="btn btn-sm btn-primary" onClick={() => void exportPortableProject()} disabled={!!store.projectTransfer}>
            Save portable project
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => void exportProjectFile()}>
            Export project (JSON only)
          </button>
        </div>
        <p className="ed-hint">Portable projects include media. Open them in this browser or in VidLyrics for Android when the cut uses supported features.</p>
      </div>

      {render.error ? (
        <div className="ed-banner" data-kind="error">
          <h3>{render.error.title}</h3>
          <p>{render.error.technical ?? render.error.detail}</p>
        </div>
      ) : null}

      {busy ? (
        <div className="ed-panel-section">
          <div className="ed-progress">
            <i style={{ width: `${Math.round(render.progress * 100)}%` }} />
          </div>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-faint)' }}>
            {render.state} · {render.framesDone}/{render.framesTotal} frames · ETA {render.etaSeconds}s
          </span>
        </div>
      ) : null}

      {render.result && !busy ? (
        <div className="ed-banner" data-kind="success">
          <h3>{render.kind === 'proof' ? 'Proof complete · range unchanged' : 'Export complete'}</h3>
          <p>
            {render.result.fileName} · {formatBytes(render.result.bytes)} · {render.result.frames} frames ·{' '}
            {formatTimecode(render.result.endUs - render.result.startUs)} · {render.result.format}
          </p>
          <p className="ed-hint">Verified tracks and duration · {render.result.storage === 'disk' ? 'temporary disk output' : 'bounded memory output'}</p>
          <button className="btn btn-sm btn-ghost" type="button" onClick={downloadExportResult}>Download again</button>
        </div>
      ) : null}
    </>
  );
}
