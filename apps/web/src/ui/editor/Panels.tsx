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
import { translate, type MessageKey } from '../../core/i18n/i18n';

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
        <span>{translate('panels.lyrics.duration')}</span>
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
        <span>{translate('panels.lyrics.transition')}</span>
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
          <span className="ed-panel-label">{translate('panels.lyrics.scriptLyrics')}</span>
          <div className="ed-row" style={{ gap: 6 }}>
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-faint)' }}>
              {lines.length} {lines.length === 1 ? 'scene' : 'scenes'}
            </span>
            <div role="group" aria-label={translate('panels.lyrics.sceneView')} className="ed-row" style={{ gap: 3 }}>
              {(['list', 'storyboard'] as const).map(view => (
                <button key={view} type="button" className="btn btn-sm btn-ghost" aria-pressed={sceneView === view} onClick={() => setSceneView(view)}>
                  {view === 'list' ? translate('panels.lyrics.list') : translate('panels.lyrics.storyboard')}
                </button>
              ))}
            </div>
            <select
              className="ed-select"
              style={{ width: 150, padding: '5px 7px' }}
              aria-label={translate('panels.lyrics.newSceneStarter')}
              value={sceneStarter}
              onChange={(event) => setSceneStarter(event.target.value as SceneStarterId)}
            >
              {SCENE_STARTERS.map((starter) => <option key={starter.id} value={starter.id}>{starter.label}</option>)}
            </select>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => { store.addScene(sceneStarter); setSceneEditorOpen(true); setPasteOpen(false); }}>{translate('panels.lyrics.addScene')}</button>
          </div>
        </div>
        <input
          className="ed-input"
          placeholder={translate('panels.lyrics.searchPlaceholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label={translate('panels.lyrics.searchLabel')}
        />
        <div className="ed-row">
          <button className="btn btn-sm btn-ghost" onClick={() => setPasteOpen((v) => !v)} aria-expanded={pasteOpen}>
            {pasteOpen ? translate('panels.lyrics.hideComposer') : translate('panels.lyrics.pasteScript')}
          </button>
          <button
            className="btn btn-sm btn-ghost"
            onClick={() => store.generateTimings()}
            disabled={lines.length === 0}
            title={translate('panels.lyrics.autoTimingTitle')}
          >
            {translate('panels.lyrics.autoTiming')}
          </button>
        </div>
      </div>

      {pasteOpen ? (
        <section id="ed-composer" tabIndex={-1} className="ed-panel-section" aria-label={translate('panels.lyrics.composer')}>
          <div className="ed-seg" role="group" aria-label={translate('panels.lyrics.composerMode')}>
            <button
              type="button"
              className="ed-seg-btn"
              aria-pressed={composeMode === 'script'}
              onClick={() => setComposeMode('script')}
            >
              {translate('panels.lyrics.scriptToScenes')}
            </button>
            <button
              type="button"
              className="ed-seg-btn"
              aria-pressed={composeMode === 'lyrics'}
              onClick={() => setComposeMode('lyrics')}
            >
              {translate('panels.lyrics.songLyrics')}
            </button>
          </div>
          <label className="ed-panel-label" htmlFor="lyric-paste">
            {composeMode === 'script' ? translate('panels.lyrics.pasteScriptLabel') : translate('panels.lyrics.pasteLyricsLabel')}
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
                <span className="ed-hint">{translate('panels.lyrics.splitBy')}</span>
                <select
                  className="ed-select"
                  value={splitMode}
                  onChange={(e) => setSplitMode(e.target.value as ScriptSplitMode)}
                >
                  <option value="sentences">{translate('panels.lyrics.sentences')}</option>
                  <option value="lines">{translate('panels.lyrics.lines')}</option>
                  <option value="paragraphs">{translate('panels.lyrics.paragraphs')}</option>
                </select>
              </label>
              <label className="ed-field">
                <span className="ed-hint">{translate('panels.lyrics.paceWpm')}</span>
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
              {isSpec ? translate('panels.lyrics.applySpec') : composeMode === 'script' ? translate('panels.lyrics.buildScenes') : translate('panels.lyrics.useLyrics')}
            </button>
            {isSpec || composeMode === 'script' ? (
              <button className="btn btn-sm btn-ghost" onClick={() => applyDraft(true)}
                disabled={!draft.trim() || voiceoverBusy || transcriptionBusy}>
                {isSpec ? translate('panels.lyrics.applyNarrate') : translate('panels.lyrics.buildNarrate')}
              </button>
            ) : null}
            <span className="ed-hint">
              {isSpec ? translate('panels.lyrics.specHint') : composeMode === 'script'
                ? translate('panels.lyrics.scriptHint')
                : translate('panels.lyrics.lyricsHint')}
            </span>
          </div>
        </section>
      ) : null}

      <TimingReview />
      <section id="ed-transcription" tabIndex={-1} className="ed-panel-section ed-generation-section" aria-labelledby="ed-transcription-label">
        <span className="ed-panel-label" id="ed-transcription-label">{translate('panels.lyrics.generateSubtitles')}</span>
        <p className="ed-hint">{translate('panels.lyrics.whisperHint')}</p>
        <div className="ed-generation-controls">
          <label className="ed-field">
            <span className="ed-hint">{translate('panels.lyrics.model')}</span>
            <select className="ed-select" value={whisperModel} onChange={(event) => setWhisperModel(event.target.value as 'tiny' | 'base')}>
              <option value="tiny">{translate('panels.lyrics.modelTiny')}</option>
              <option value="base">{translate('panels.lyrics.modelBase')}</option>
            </select>
          </label>
          <label className="ed-field">
            <span className="ed-hint">{translate('panels.lyrics.language')}</span>
            <select className="ed-select" value={transcriptionLanguage} onChange={(event) => setTranscriptionLanguage(event.target.value)}>
              {TRANSCRIPTION_LANGUAGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
        {store.project.audio?.channels === 2 && <label className="ed-check-row"><input type="checkbox" checked={centre} onChange={e => setCentre(e.target.checked)} />{translate('panels.lyrics.centreVocals')}</label>}
        {hasAudioTrack && !lines.length && <button className="btn btn-sm btn-primary" disabled={store.audioMissing || transcriptionBusy || voiceoverBusy}
          onClick={() => void transcribeAudio(whisperModel, transcriptionLanguage, { centre, draft:true })}>{translate('panels.lyrics.createDraft')}</button>}
        <div className="ed-banner-actions">
          <button
            className="btn btn-sm btn-primary"
            disabled={!store.project.audio || store.audioMissing || transcriptionBusy || voiceoverBusy}
            onClick={() => void transcribeAudio(whisperModel, transcriptionLanguage, { centre })}
          >
            {transcriptionBusy ? translate('panels.lyrics.transcribing') : translate('panels.lyrics.transcribeAudio')}
          </button>
          {transcriptionBusy ? <button className="btn btn-sm btn-ghost" onClick={cancelTranscription}>{translate('panels.lyrics.cancel')}</button> : null}
        </div>
        {!store.project.audio ? <p className="ed-hint">{translate('panels.lyrics.importSongFirst')}</p> : null}
        {transcriptionBusy ? (
          <div className="ed-job-status" role="status" aria-live="polite">
            <div className="ed-row"><span>{transcription.message || translate('panels.lyrics.preparingTranscription')}</span><span>{Math.round(transcription.progress * 100)}%</span></div>
            <div className="ed-progress"><i style={{ width: `${Math.max(0, Math.min(100, transcription.progress * 100))}%` }} /></div>
          </div>
        ) : null}
        {transcription.error ? <p className="ed-generation-error" role="alert">{transcription.error}</p> : null}
        {transcription.state === 'CANCELLED' ? <p className="ed-hint" role="status">{transcription.message}</p> : null}
        {transcription.result ? (
          <div className="ed-banner" data-kind="success">
            <h3>{translate('panels.lyrics.transcriptReady', { n: transcription.result.cues.length })}</h3>
            <p>{translate('panels.lyrics.transcriptHint')}</p>
            <div className="ed-generated-lines">
              {transcription.result.cues.slice(0, 5).map((cue, index) => (
                <div className="ed-generated-line" key={`${cue.startUs}-${index}`}>
                  <span className="mono">{formatTimecode(cue.startUs)}</span><span>{cue.text}</span>
                </div>
              ))}
              {transcription.result.cues.length > 5 ? <span className="ed-hint">{translate('panels.lyrics.moreCues', { n: transcription.result.cues.length - 5 })}</span> : null}
            </div>
            <div className="ed-banner-actions">
              <button className="btn btn-sm btn-primary" onClick={() => void applyGeneratedTranscript()}>
                {lines.length > 0 ? translate('panels.lyrics.replaceLines', { n: lines.length }) : translate('panels.lyrics.useSubtitles')}
              </button>
              {lines.length > 0 && timingMatches && <button className="btn btn-sm btn-ghost" disabled={!timingMatches.size} onClick={() => {
                store.commit('Match existing lyrics to transcript', p => ({ ...p, lyrics: { ...p.lyrics, lines: p.lyrics.lines.map(l => timingMatches.get(l.id) ?? l) } }));
                dismissGeneratedTranscript();
              }}>{translate('panels.lyrics.keepLyrics', { n: timingMatches.size })}</button>}
              <button className="btn btn-sm btn-ghost" onClick={dismissGeneratedTranscript}>{translate('panels.lyrics.discardTranscript')}</button>
            </div>
          </div>
        ) : null}
      </section>

      <section id="ed-narration" tabIndex={-1} className="ed-panel-section ed-generation-section" aria-labelledby="ed-narration-label">
        <span className="ed-panel-label" id="ed-narration-label">{translate('panels.lyrics.localTts')}</span>
        <p className="ed-hint">
          {translate('panels.lyrics.piperHint1')} <a href="https://brycebeattie.com/files/tts/" target="_blank" rel="noreferrer">{translate('panels.lyrics.piperModels')}</a>. In <strong>{translate('panels.lyrics.autoTimeScenes')}</strong> {translate('panels.lyrics.piperHint2')}
        </p>
        <label className="ed-field">
          <span className="ed-hint">{hasSpeakerB ? translate('panels.lyrics.voiceA') : translate('panels.lyrics.voice')}</span>
          <select className="ed-select" value={selectedVoiceId} onChange={(event) => setVoiceChoice(event.target.value)}>
            {PIPER_VOICES.map((voice) => <option key={voice.id} value={voice.id}>{voice.label}</option>)}
          </select>
        </label>
        {hasSpeakerB ? (
          <label className="ed-field">
            <span className="ed-hint">{translate('panels.lyrics.voiceB')}</span>
            <select className="ed-select" value={selectedVoiceIdB} onChange={(event) => setVoiceChoiceB(event.target.value)}>
              {PIPER_VOICES.map((voice) => <option key={voice.id} value={voice.id}>{voice.label}</option>)}
            </select>
          </label>
        ) : null}
        <div className="ed-generation-controls">
          <label className="ed-field">
            <span className="ed-hint">{translate('panels.lyrics.timingMode')}</span>
            <select
              className="ed-select"
              value={effectiveVoiceMode}
              onChange={(event) => setVoiceModeChoice(event.target.value as VoiceoverMode)}
            >
              <option value="sequential">{translate('panels.lyrics.autoTimeSpeech')}</option>
              <option value="timed">{translate('panels.lyrics.speakAtCue')}</option>
            </select>
          </label>
          {effectiveVoiceMode === 'sequential' ? (
            <label className="ed-field">
              <span className="ed-hint">{translate('panels.lyrics.pauseMs')}</span>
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
              ? translate('panels.lyrics.generatingSpeech')
              : effectiveVoiceMode === 'sequential'
                ? translate('panels.lyrics.generateSync')
                : voiceoverMeta
                  ? translate('panels.lyrics.regenerateVoiceover')
                  : translate('panels.lyrics.generateVoiceover')}
          </button>
          {voiceoverBusy ? <button className="btn btn-sm btn-ghost" onClick={cancelVoiceoverGeneration}>{translate('panels.lyrics.cancel')}</button> : null}
        </div>
        {voiceoverBusy ? (
          <div className="ed-job-status" role="status" aria-live="polite">
            <div className="ed-row"><span>{voiceoverJob.message || translate('panels.lyrics.preparingSpeech')}</span><span>{Math.round(voiceoverJob.progress * 100)}%</span></div>
            <div className="ed-progress"><i style={{ width: `${Math.max(0, Math.min(100, voiceoverJob.progress * 100))}%` }} /></div>
          </div>
        ) : null}
        {voiceoverJob.error ? <p className="ed-generation-error" role="alert">{voiceoverJob.error}</p> : null}
        {voiceoverJob.state === 'CANCELLED' ? <p className="ed-hint" role="status">{voiceoverJob.message}</p> : null}
        {voiceoverMeta ? (
          <div className="ed-voiceover-settings">
            <div className="ed-banner" data-kind={voiceoverAvailable ? 'success' : 'error'}>
              <h3>{!voiceoverFresh ? translate('panels.lyrics.voiceoverNeedsUpdate') : voiceoverJob.available ? translate('panels.lyrics.voiceoverReady') : translate('panels.lyrics.voiceoverMissing')}</h3>
              <p>{voiceoverFresh
                ? voiceoverJob.available
                  ? `${translate('panels.lyrics.voiceoverGeneratedWith', { voice: voiceoverMeta.voiceId })}${voiceoverMeta.voiceIdB ? translate('panels.lyrics.voiceoverPlus', { voice: voiceoverMeta.voiceIdB }) : ''}. ${translate('panels.lyrics.voiceoverSpans', { span: voiceoverMeta.durationUs ? formatClock(voiceoverMeta.durationUs) : translate('panels.lyrics.timeline') })}`
                  : translate('panels.lyrics.voiceoverMissingDetail')
                : translate('panels.lyrics.voiceoverStale')}</p>
            </div>
            <label className="ed-check-row">
              <input type="checkbox" checked={voiceoverMeta.enabled} disabled={!voiceoverAvailable && !voiceoverMeta.enabled} onChange={(event) => store.setVoiceoverMix({ enabled: event.target.checked })} />
              <span>{translate('panels.lyrics.includeVoiceover')}</span>
            </label>
            {hasAudioTrack ? (
              <label className="ed-field">
                <span className="ed-row"><span className="ed-hint">{translate('panels.lyrics.backgroundTrack')}</span><span className="mono">{Math.round(voiceoverMeta.musicGain * 100)}%</span></span>
                <input className="ed-range" type="range" min="0" max="1.5" step="0.05" value={voiceoverMeta.musicGain} disabled={!voiceoverAvailable} onChange={(event) => store.setVoiceoverMix({ musicGain: Number(event.target.value) })} />
              </label>
            ) : null}
            <label className="ed-field">
              <span className="ed-row"><span className="ed-hint">{translate('panels.lyrics.speechVolume')}</span><span className="mono">{Math.round(voiceoverMeta.speechGain * 100)}%</span></span>
              <input className="ed-range" type="range" min="0" max="1.5" step="0.05" value={voiceoverMeta.speechGain} disabled={!voiceoverAvailable} onChange={(event) => store.setVoiceoverMix({ speechGain: Number(event.target.value) })} />
            </label>
            <div className="ed-banner-actions">
              <button className="btn btn-sm btn-ghost" disabled={!voiceoverJob.available} onClick={downloadGeneratedVoiceover}>{translate('panels.lyrics.downloadWav')}</button>
              <button className="btn btn-sm btn-ghost" onClick={() => void removeGeneratedVoiceover()}>{translate('panels.lyrics.removeVoiceover')}</button>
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
            aria-label={translate('panels.lyrics.chooseSceneImage')}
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
            aria-label={translate('panels.lyrics.addSpriteImage')}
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
            aria-label={translate('panels.lyrics.replaceSpriteImage')}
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
            <span className="ed-panel-label">{translate('panels.lyrics.selectedScene')}</span>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              aria-expanded={sceneEditorOpen}
              onClick={() => setSceneEditorOpen((v) => !v)}
            >
              {sceneEditorOpen ? translate('panels.lyrics.collapse') : `${translate('panels.lyrics.layout')}: ${selectedLine.scene?.layout ?? 'caption'}`}
            </button>
          </div>
          {sceneEditorOpen ? (
            <div className="ed-field">
              <div className="ed-generation-controls">
                <label className="ed-field">
                  <span className="ed-hint">{translate('panels.lyrics.layout')}</span>
                  <select
                    className="ed-select"
                    value={selectedLine.scene?.layout ?? 'caption'}
                    onChange={(e) => store.setLineScene(selectedLine.id, { layout: e.target.value as SceneLayout })}
                    aria-label={translate('panels.lyrics.sceneLayout')}
                  >
                    {SCENE_LAYOUTS.map((l) => (
                      <option key={l.id} value={l.id}>{l.label}</option>
                    ))}
                  </select>
                </label>
                <label className="ed-field">
                  <span className="ed-hint">{translate('panels.lyrics.speaker')}</span>
                  <select
                    className="ed-select"
                    value={selectedLine.speaker ?? ''}
                    onChange={(e) => store.setLineSpeaker(selectedLine.id, (e.target.value || null) as 'A' | 'B' | null)}
                    aria-label={translate('panels.lyrics.sceneSpeaker')}
                  >
                    <option value="">{translate('panels.lyrics.defaultA')}</option>
                    <option value="A">{translate('panels.lyrics.speakerA')}</option>
                    <option value="B">{translate('panels.lyrics.speakerB')}</option>
                  </select>
                </label>
              </div>
              <div className="ed-generation-controls">
                <label className="ed-field">
                  <span className="ed-hint">{translate('panels.lyrics.transition')}</span>
                  <select
                    className="ed-select"
                    value={selectedLine.scene?.transition ?? 'fade'}
                    onChange={(e) => store.setLineScene(selectedLine.id, { transition: e.target.value as SceneTransition })}
                    aria-label={translate('panels.lyrics.sceneTransition')}
                  >
                    {SCENE_TRANSITIONS.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </label>
                <label className="ed-field">
                  <span className="ed-hint">{translate('panels.lyrics.kickerFile')}</span>
                  <input
                    className="ed-input"
                    value={selectedLine.scene?.kicker ?? ''}
                    placeholder={translate('panels.lyrics.kickerPlaceholder')}
                    onChange={(e) => store.setLineScene(selectedLine.id, { kicker: e.target.value })}
                  />
                </label>
              </div>
              <label className="ed-field">
                <span className="ed-hint">{translate('panels.lyrics.sceneBackground')}</span>
                <select
                  className="ed-select"
                  value={selectedLine.scene?.background?.kind ?? 'inherit'}
                  aria-label={translate('panels.lyrics.sceneBackground')}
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
                    <span className="ed-hint">{translate('panels.lyrics.sceneBgMotion')}</span>
                    <input className="ed-range" type="range" min={0} max={1} step={0.02}
                      value={selectedLine.scene.background.motion ?? store.project.design.background.motion}
                      onChange={(event) => store.setLineScene(selectedLine.id, { background: { ...selectedLine.scene?.background, motion: Number(event.target.value) } })}
                    />
                  </label>
                  <label className="ed-field">
                    <span className="ed-hint">{translate('panels.lyrics.sceneBgScrim')}</span>
                    <input className="ed-range" type="range" min={0} max={0.9} step={0.02}
                      value={selectedLine.scene.background.scrim ?? store.project.design.background.scrim}
                      onChange={(event) => store.setLineScene(selectedLine.id, { background: { ...selectedLine.scene?.background, scrim: Number(event.target.value) } })}
                    />
                  </label>
                </div>
              ) : null}
              {selectedLine.scene?.layout === 'stat' ? (
                <label className="ed-field">
                  <span className="ed-hint">{translate('panels.lyrics.heroStatValue')}</span>
                  <input
                    className="ed-input"
                    value={selectedLine.scene?.value ?? ''}
                    placeholder={translate('panels.lyrics.heroStatPlaceholder')}
                    onChange={(e) => store.setLineScene(selectedLine.id, { value: e.target.value })}
                  />
                </label>
              ) : null}
              {selectedLine.scene?.layout === 'bullets' || selectedLine.scene?.layout === 'code' ? (
                <label className="ed-field">
                  <span className="ed-hint">
                    {selectedLine.scene?.layout === 'code' ? translate('panels.lyrics.codeLines') : translate('panels.lyrics.bulletItems')}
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
                <span className="ed-hint">{translate('panels.lyrics.subtext')}</span>
                <input
                  className="ed-input"
                  value={selectedLine.scene?.subtext ?? ''}
                  placeholder={translate('panels.lyrics.subtextPlaceholder')}
                  onChange={(e) => store.setLineScene(selectedLine.id, { subtext: e.target.value })}
                />
              </label>
              <label className="ed-field">
                <span className="ed-hint">{translate('panels.lyrics.narration')}</span>
                <textarea className="ed-textarea" maxLength={4000}
                  value={selectedLine.scene?.narration ?? ''}
                  placeholder={translate('panels.lyrics.narrationPlaceholder')}
                  onChange={e => store.setLineScene(selectedLine.id, { narration: e.target.value || undefined })}
                />
              </label>
              <div className="ed-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => sceneImageInputRef.current?.click()}>
                  {selectedLine.scene?.background?.kind === 'image' ? translate('panels.lyrics.replaceSceneImage') : translate('panels.lyrics.chooseSceneImageBtn')}
                </button>
                {selectedLine.scene?.background ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => store.setLineScene(selectedLine.id, { background: undefined })}
                  >
                    {translate('panels.lyrics.bgInherit')}
                  </button>
                ) : null}
              </div>
              <div className="ed-field">
                <div className="ed-row">
                  <span className="ed-panel-label">{translate('panels.lyrics.charactersProps')}</span>
                  <span className="ed-row" style={{ gap: 5 }}>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => spriteImageInputRef.current?.click()}>
                      {translate('panels.lyrics.addImage')}
                    </button>
                    <button type="button" className="btn btn-sm btn-ghost" aria-expanded={showSpriteLibrary} onClick={() => setShowSpriteLibrary(open => !open)}>
                      {showSpriteLibrary ? translate('panels.lyrics.hideLibrary') : translate('panels.lyrics.useExistingArt')}
                    </button>
                  </span>
                </div>
                <p className="ed-hint">{translate('panels.lyrics.spriteHint')}</p>
                {showSpriteLibrary ? (
                  <div className="ed-field" role="region" aria-label={translate('panels.lyrics.localImageLibrary')}>
                    {imageLibrary.length === 0 ? (
                      <p className="ed-hint">{translate('panels.lyrics.noLocalImages')}</p>
                    ) : imageLibrary.map(asset => (
                      <div key={asset.id} className="ed-row" style={{ justifyContent: 'space-between', gap: 6 }}>
                        <span className="ed-hint" title={asset.fileName}>{asset.fileName}</span>
                        <span className="ed-row" style={{ gap: 4 }}>
                          <button type="button" className="btn btn-sm btn-ghost" onClick={() => { attachSpriteAsset(asset); setShowSpriteLibrary(false); }}>{translate('panels.lyrics.use')}</button>
                          <button type="button" className="btn btn-sm btn-ghost" onClick={() => saveImageAsCharacterPreset(asset)}>{translate('panels.lyrics.savePreset')}</button>
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
                {store.project.characters.length > 0 ? (
                  <div className="ed-field" role="region" aria-label="Reusable character presets">
                    <span className="ed-panel-label">{translate('panels.lyrics.projectPresets')}</span>
                    {store.project.characters.map(character => (
                      <div key={character.id} className="ed-row" style={{ justifyContent: 'space-between', gap: 6 }}>
                        <input
                          className="ed-input"
                          value={characterNameDrafts[character.id] ?? character.name}
                          maxLength={120}
                          aria-label={translate('panels.lyrics.presetName', { name: character.name })}
                          onChange={event => setCharacterNameDrafts(drafts => ({ ...drafts, [character.id]: event.target.value }))}
                          onBlur={() => renameCharacterPreset(character)}
                        />
                        <span className="ed-row" style={{ gap: 4 }}>
                          <button type="button" className="btn btn-sm btn-ghost" onClick={() => attachCharacterPreset(character)}>{translate('panels.lyrics.addToScene')}</button>
                          <button type="button" className="btn btn-sm btn-ghost" aria-label={translate('panels.lyrics.removePreset', { name: character.name })} onClick={() => removeCharacterPreset(character.id)}>{translate('panels.lyrics.remove')}</button>
                        </span>
                      </div>
                    ))}
                    {store.project.characters.map(character => (
                      <details key={`${character.id}-provenance`} className="ed-field">
                        <summary>{translate('panels.lyrics.licenseSource', { name: character.name })}</summary>
                        <label className="ed-field">
                          <span className="ed-hint">{translate('panels.lyrics.provenance')}</span>
                          <input
                            className="ed-input"
                            maxLength={1000}
                            value={characterProvenanceDrafts[character.id] ?? character.provenance ?? ''}
                            aria-label={translate('panels.lyrics.provenanceAria', { name: character.name })}
                            placeholder={translate('panels.lyrics.provenancePlaceholder')}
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
                      <span className="ed-hint">{translate('panels.lyrics.spriteLabel', { n: index + 1, name: sprite.assetName ?? translate('panels.lyrics.imageLayer') })}</span>
                      <span className="ed-row" style={{ gap: 4 }}>
                        <button type="button" className="btn btn-sm btn-ghost" aria-label={translate('panels.lyrics.savePresetAria', { name: sprite.assetName ?? `${translate('panels.lyrics.sprite')} ${index + 1}` })} onClick={() => saveCharacterPreset(sprite)}>{translate('panels.lyrics.savePreset')}</button>
                        <button type="button" className="btn btn-sm btn-ghost" aria-label={translate('panels.lyrics.replaceSpriteAria', { n: index + 1 })} onClick={() => { setReplaceSpriteId(sprite.id); spriteReplaceInputRef.current?.click(); }}>{translate('panels.lyrics.replaceSprite')}</button>
                        <button type="button" className="btn btn-sm btn-ghost" aria-label={translate('panels.lyrics.removeSpriteAria', { n: index + 1 })} onClick={() => removeSelectedSprite(sprite.id)}>{translate('panels.lyrics.remove')}</button>
                      </span>
                    </div>
                    <label className="ed-row">
                      <span className="ed-hint">{translate('panels.lyrics.horizontal')}</span>
                      <input className="ed-range" type="range" min="0" max="1" step="0.01" value={sprite.x} aria-label={`Sprite ${index + 1} horizontal position`} onChange={e => patchSelectedSprite(sprite.id, { x: Number(e.target.value) })} />
                      <span className="mono">{Math.round(sprite.x * 100)}%</span>
                    </label>
                    <label className="ed-row">
                      <span className="ed-hint">{translate('panels.lyrics.vertical')}</span>
                      <input className="ed-range" type="range" min="0" max="1" step="0.01" value={sprite.y} aria-label={`Sprite ${index + 1} vertical position`} onChange={e => patchSelectedSprite(sprite.id, { y: Number(e.target.value) })} />
                      <span className="mono">{Math.round(sprite.y * 100)}%</span>
                    </label>
                    <label className="ed-row">
                      <span className="ed-hint">{translate('panels.lyrics.width')}</span>
                      <input className="ed-range" type="range" min="0.05" max="1.2" step="0.01" value={sprite.width} aria-label={`Sprite ${index + 1} width`} onChange={e => patchSelectedSprite(sprite.id, { width: Number(e.target.value) })} />
                      <span className="mono">{Math.round(sprite.width * 100)}%</span>
                    </label>
                    <label className="ed-row">
                      <span className="ed-hint">{translate('panels.lyrics.opacity')}</span>
                      <input className="ed-range" type="range" min="0" max="1" step="0.05" value={sprite.opacity} aria-label={`Sprite ${index + 1} opacity`} onChange={e => patchSelectedSprite(sprite.id, { opacity: Number(e.target.value) })} />
                      <span className="mono">{Math.round(sprite.opacity * 100)}%</span>
                    </label>
                    <div className="ed-row">
                      <label className="ed-hint" htmlFor={`sprite-rotation-${sprite.id}`}>{translate('panels.lyrics.rotation')}</label>
                      <input id={`sprite-rotation-${sprite.id}`} className="ed-input" style={{ maxWidth: 90 }} type="number" min="-360" max="360" step="1" value={sprite.rotation} onChange={e => patchSelectedSprite(sprite.id, { rotation: Number(e.target.value) })} />
                      <label className="ed-hint" htmlFor={`sprite-layer-${sprite.id}`}>{translate('panels.lyrics.layer')}</label>
                      <input id={`sprite-layer-${sprite.id}`} className="ed-input" style={{ maxWidth: 72 }} type="number" min="-1000" max="1000" step="1" value={sprite.zIndex} onChange={e => patchSelectedSprite(sprite.id, { zIndex: Math.round(Number(e.target.value)) })} />
                    </div>
                    <label className="ed-row">
                      <span className="ed-hint">{translate('panels.lyrics.entranceMotion')}</span>
                      <select className="ed-select" value={sprite.motion} aria-label={`Sprite ${index + 1} entrance motion`} onChange={e => patchSelectedSprite(sprite.id, { motion: e.target.value as SpriteMotion })}>
                        {(['none', 'fade', 'float', 'bounce', 'slide-left', 'slide-right'] as const).map(motion => <option key={motion} value={motion}>{translate(`panels.lyrics.motion.${motion}`)}</option>)}
                      </select>
                    </label>
                    <label className="ed-row">
                      <span className="ed-hint">{translate('panels.lyrics.wholeImageAction')}</span>
                      <select className="ed-select" value={sprite.action ?? 'none'} aria-label={`Sprite ${index + 1} whole-image action`} onChange={e => patchSelectedSprite(sprite.id, { action: e.target.value as SpriteAction })}>
                        {([
                          ['none', 'panels.lyrics.actionNone'], ['idle', 'panels.lyrics.actionIdle'], ['walk', 'panels.lyrics.actionWalk'], ['jump', 'panels.lyrics.actionJump']
                        ] as const).map(([action, key]) => <option key={action} value={action}>{translate(key)}</option>)}
                      </select>
                    </label>
                    <p className="ed-hint">{translate('panels.lyrics.actionHint')}</p>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {lines.length === 0 ? (
        <div className="ed-banner">
          <h3>{translate('panels.lyrics.noScenes')}</h3>
          <p>{translate('panels.lyrics.noScenesHint1')} <strong>{translate('panels.lyrics.codeTab')}</strong> {translate('panels.lyrics.noScenesHint2')}</p>
        </div>
      ) : null}

      {hasInvalidSceneTiming ? (
        <p className="ed-hint" role="status">{translate('panels.lyrics.reorderDisabled')}</p>
      ) : null}

      {sceneView === 'storyboard' && isStoryboardSource(lyricsSource) ? (
        <section id="ed-scene-timing" tabIndex={-1} className="ed-boundary-review" aria-label={translate('panels.lyrics.boundaryReview')}>
          <div className="ed-row">
            <strong>{translate('panels.lyrics.boundaryTitle')}</strong>
            <span className="ed-hint">{translate('panels.lyrics.noAutoChanges')}</span>
          </div>
          {boundaryReview.invalidSceneTimingLineIds.map(id => {
            const line = lines.find(item => item.id === id);
            if (!line) return null;
            return (
              <div className="ed-boundary-item" key={`invalid-scene:${id}`} data-kind="error">
                <span>{translate('panels.lyrics.sceneTimingError', { text: line.text })}</span>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => selectScene(line)}>{translate('panels.lyrics.reviewScene')}</button>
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
                <span>{translate('panels.lyrics.wordCueError', { text: line.text })}</span>
                <span className="ed-row" style={{ gap: 4 }}>
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => selectScene(line)}>{translate('panels.lyrics.reviewScene')}</button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    aria-label={translate('panels.lyrics.clampAria', { text: line.text })}
                    disabled={!canRepair}
                    title={canRepair ? translate('panels.lyrics.clampTitle') : translate('panels.lyrics.clampLockedTitle')}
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
                    {translate('panels.lyrics.clampCues')}
                  </button>
                </span>
              </div>
            );
          })}
          {boundaryReview.untransitionedOverlaps.map(pair => (
            <div className="ed-boundary-item" key={`overlap:${pair.before.id}:${pair.after.id}`} data-kind="warning">
              <span>{translate('panels.lyrics.overlap', { before: pair.before.text, after: pair.after.text, sec: (pair.durationUs / 1_000_000).toFixed(2) })}</span>
              <span className="ed-row" style={{ gap: 4 }}>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => selectScene(pair.after)}>{translate('panels.lyrics.reviewScene')}</button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => store.setLineScene(pair.after.id, { transition: 'fade' })}>{translate('panels.lyrics.markFade')}</button>
              </span>
            </div>
          ))}
          {boundaryReview.transitionedOverlaps.map(pair => (
            <div className="ed-boundary-item" key={`transition:${pair.before.id}:${pair.after.id}`} data-kind="info">
              <span>{translate('panels.lyrics.transitionedOverlap', { before: pair.before.text, after: pair.after.text, sec: (pair.durationUs / 1_000_000).toFixed(2), trans: pair.after.scene?.transition ?? '' })}</span>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => selectScene(pair.after)}>{translate('panels.lyrics.reviewScene')}</button>
            </div>
          ))}
          {boundaryReview.pauses.map(pair => (
            <div className="ed-boundary-item" key={`pause:${pair.before.id}:${pair.after.id}`} data-kind="info">
              <span>{translate('panels.lyrics.pause', { sec: (pair.durationUs / 1_000_000).toFixed(2), text: pair.after.text })}</span>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => selectScene(pair.after)}>{translate('panels.lyrics.reviewNext')}</button>
            </div>
          ))}
          {boundaryReview.invalidSceneTimingLineIds.length === 0 && boundaryReview.invalidWordCueLineIds.length === 0 && boundaryReview.untransitionedOverlaps.length === 0 && boundaryReview.transitionedOverlaps.length === 0 && boundaryReview.pauses.length === 0 ? (
            <p className="ed-hint">{translate('panels.lyrics.noIssues')}</p>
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
                <span>{translate('panels.lyrics.shot', { n: String(index + 1).padStart(2, '0') })}</span>
                <span className="mono">{formatClock(line.start)}–{formatClock(line.end)}</span>
              </div>
              <StoryboardThumbnail scene={storyboardScene} lineId={line.id} title={line.text} />
              <button type="button" className="ed-storyboard-preview" aria-pressed={selectedIds.includes(line.id)} aria-label={translate('panels.lyrics.selectScene', { n: index + 1, text: line.text })} onClick={() => selectScene(line)}>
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
                <span>{translate('panels.lyrics.spriteCount', { n: spriteCount, s: spriteCount === 1 ? '' : 's' })} · {backgroundKind}</span>
                <span className="ed-row" style={{ gap: 2 }}>
                  <button type="button" className="ed-icon-btn" aria-label={translate('panels.lyrics.moveEarlier', { text: line.text })} disabled={index <= 0 || hasInvalidSceneTiming} title={hasInvalidSceneTiming ? 'Fix invalid scene timing before reordering' : undefined} onClick={() => store.moveLine(line.id, -1)}>↑</button>
                  <button type="button" className="ed-icon-btn" aria-label={translate('panels.lyrics.moveLater', { text: line.text })} disabled={index >= orderedScenes.length - 1 || hasInvalidSceneTiming} title={hasInvalidSceneTiming ? 'Fix invalid scene timing before reordering' : undefined} onClick={() => store.moveLine(line.id, 1)}>↓</button>
                  <button type="button" className="ed-icon-btn" aria-label={`Duplicate scene: ${line.text}`} title={translate('panels.lyrics.duplicateScene')} onClick={() => store.duplicateLines([line.id])}>⧉</button>
                  <button type="button" className="ed-icon-btn" aria-label={`Delete scene: ${line.text}`} title={translate('panels.lyrics.deleteScene')} onClick={() => store.deleteLines([line.id])}>×</button>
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
                title={translate('panels.lyrics.jumpPlayhead')}
                onClick={() => selectScene(line)}
              >
                {showHeat ? <i className="ed-conf-dot" data-conf={conf} style={{ display: 'inline-block', marginInlineEnd: 4 }} /> : null}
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
                  title={translate('panels.lyrics.lockTimingTitle')}
                  aria-label={line.locked ? translate('panels.lyrics.unlockTiming') : translate('panels.lyrics.lockTiming')}
                  data-active={line.locked ? 'true' : 'false'}
                  onClick={() => store.setLineLock(line.id, !line.locked)}
                >
                  {line.locked ? '🔒' : '🔓'}
                </button>
                <button className="ed-icon-btn" title={translate('panels.lyrics.splitMidpoint')} aria-label={translate('panels.lyrics.splitLine')} onClick={() => store.splitLineAt(line.id, Math.max(1, Math.ceil(line.words.length / 2)))}>
                  ✂
                </button>
                <button className="ed-icon-btn" aria-label={translate('panels.lyrics.moveEarlier', { text: line.text })} disabled={sceneIndex <= 0 || hasInvalidSceneTiming} title={hasInvalidSceneTiming ? translate('panels.lyrics.fixTiming') : translate('panels.lyrics.moveEarlierTitle')} onClick={() => store.moveLine(line.id, -1)}>
                  ↑
                </button>
                <button className="ed-icon-btn" aria-label={translate('panels.lyrics.moveLater', { text: line.text })} disabled={sceneIndex < 0 || sceneIndex >= orderedScenes.length - 1 || hasInvalidSceneTiming} title={hasInvalidSceneTiming ? translate('panels.lyrics.fixTiming') : translate('panels.lyrics.moveLaterTitle')} onClick={() => store.moveLine(line.id, 1)}>
                  ↓
                </button>
                <button className="ed-icon-btn" title={translate('panels.lyrics.duplicate')} aria-label={translate('panels.lyrics.duplicateLine')} onClick={() => store.duplicateLines([line.id])}>
                  ⧉
                </button>
                <button className="ed-icon-btn" title={translate('panels.lyrics.delete')} aria-label={translate('panels.lyrics.deleteLine')} onClick={() => store.deleteLines([line.id])}>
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
        <span className="ed-panel-label">{translate('panels.design.theme')}</span>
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
        <span className="ed-panel-label">{translate('panels.design.aspectRatio')}</span>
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
        <span className="ed-panel-label">{translate('panels.design.karaoke')}</span>
        <div className="ed-field">
          <select
            className="ed-select"
            value={design.karaoke.mode}
            onChange={(e) => store.setDesign({ karaoke: { ...design.karaoke, mode: e.target.value as typeof design.karaoke.mode } })}
            aria-label={translate('panels.design.karaokeMode')}
          >
            <option value="progressive">{translate('panels.design.progressiveFill')}</option>
            <option value="word">{translate('panels.design.wordHighlight')}</option>
            <option value="line">{translate('panels.design.lineHighlight')}</option>
            <option value="none">{translate('panels.design.noHighlight')}</option>
          </select>
          <label className="ed-row">
            <span className="ed-hint">{translate('panels.design.glow')}</span>
            <input className="ed-range" type="range" min={0} max={2} step={0.05} value={design.karaoke.glow} onChange={(e) => store.setDesign({ karaoke: { ...design.karaoke, glow: Number(e.target.value) } })} />
          </label>
          <label className="ed-row">
            <span className="ed-hint">{translate('panels.design.wordScale')}</span>
            <input className="ed-range" type="range" min={1} max={1.2} step={0.01} value={design.karaoke.scale} onChange={(e) => store.setDesign({ karaoke: { ...design.karaoke, scale: Number(e.target.value) } })} />
          </label>
          <label className="ed-row">
            <span className="ed-hint">{translate('panels.design.beatAware')}</span>
            <input type="checkbox" checked={design.karaoke.beatAware} onChange={(e) => store.setDesign({ karaoke: { ...design.karaoke, beatAware: e.target.checked } })} />
          </label>
        </div>
      </div>

      {isBeginner ? null : <>
      <div className="ed-panel-section">
        <span className="ed-panel-label">{translate('panels.design.type')}</span>
        <label className="ed-row">
          <span className="ed-hint">{translate('panels.design.size')}</span>
          <input className="ed-range" type="range" min={0.02} max={0.14} step={0.002} value={design.typography.sizeRatio} onChange={(e) => store.setDesign({ typography: { ...design.typography, sizeRatio: Number(e.target.value) } })} />
        </label>
        <label className="ed-row">
          <span className="ed-hint">{translate('panels.design.weight')}</span>
          <input className="ed-range" type="range" min={300} max={900} step={100} value={design.typography.weight} onChange={(e) => store.setDesign({ typography: { ...design.typography, weight: Number(e.target.value) } })} />
        </label>
        <label className="ed-row">
          <span className="ed-hint">{translate('panels.design.uppercase')}</span>
          <input type="checkbox" checked={design.typography.uppercase} onChange={(e) => store.setDesign({ typography: { ...design.typography, uppercase: e.target.checked } })} />
        </label>
        <label className="ed-row">
          <span className="ed-hint">{translate('panels.design.fill')}</span>
          <select
            className="ed-select"
            value={design.typography.fill ?? 'solid'}
            aria-label={translate('panels.design.wordFill')}
            onChange={(e) => store.setDesign({ typography: { ...design.typography, fill: e.target.value as 'solid' | 'outline' | 'gradient' } })}
          >
            <option value="solid">{translate('panels.design.solid')}</option>
            <option value="outline">{translate('panels.design.outline')}</option>
            <option value="gradient">{translate('panels.design.gradient')}</option>
          </select>
        </label>
        <div className="ed-row">
          <label className="ed-hint" htmlFor="col-inactive">{translate('panels.design.idle')}</label>
          <input id="col-inactive" type="color" value={design.typography.color} onChange={(e) => store.setDesign({ typography: { ...design.typography, color: e.target.value } })} />
          <label className="ed-hint" htmlFor="col-active">{translate('panels.design.sung')}</label>
          <input id="col-active" type="color" value={design.typography.activeColor} onChange={(e) => store.setDesign({ typography: { ...design.typography, activeColor: e.target.value } })} />
        </div>
        <div className="ed-field">
          <span className="ed-panel-label">{translate('panels.design.anchor')}</span>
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
        <span className="ed-panel-label">{translate('panels.design.background')}</span>
        <input
          ref={bgImageInputRef}
          type="file"
          accept="image/*"
          aria-label={translate('panels.design.chooseBgImage')}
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
            {design.background.kind === 'image' && design.background.assetId ? translate('panels.design.replaceImage') : translate('panels.design.chooseImage')}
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
            {translate('panels.design.particles')}
          </button>
          {design.background.kind === 'image' || design.background.kind === 'particles' ? (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => store.setDesign({ background: { ...theme.background } })}
            >
              {translate('panels.design.resetTheme')}
            </button>
          ) : null}
        </div>
        {design.background.kind === 'particles' ? (
          <div className="ed-row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <select
              className="ed-select"
              aria-label={translate('panels.design.particleFormation')}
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
              <option value="sphere">{translate('panels.design.sphere')}</option>
              <option value="heart">{translate('panels.design.heart')}</option>
              <option value="explosion">{translate('panels.design.explosion')}</option>
              <option value="morph">{translate('panels.design.morph')}</option>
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
              {translate('panels.design.reseed')}
            </button>
          </div>
        ) : null}
        <label className="ed-row">
          <span className="ed-hint">{translate('panels.design.drift')}</span>
          <input className="ed-range" type="range" min={0} max={1} step={0.02} value={design.background.motion} onChange={(e) => store.setDesign({ background: { ...design.background, motion: Number(e.target.value) } })} />
        </label>
        <label className="ed-row">
          <span className="ed-hint">{translate('panels.design.scrim')}</span>
          <input className="ed-range" type="range" min={0} max={0.9} step={0.02} value={design.background.scrim} onChange={(e) => store.setDesign({ background: { ...design.background, scrim: Number(e.target.value) } })} />
        </label>
        <label className="ed-row">
          <span className="ed-hint">{translate('panels.design.visualizer')}</span>
          <input className="ed-range" type="range" min={0} max={2} step={0.05} value={design.background.visualizerGain} onChange={(e) => store.setDesign({ background: { ...design.background, visualizerGain: Number(e.target.value) } })} />
        </label>
      </div>

      {isBeginner ? null : <>
      <div className="ed-panel-section">
        <span className="ed-panel-label">{translate('panels.design.motion')}</span>
        <div className="ed-field">
          <select className="ed-select" value={design.motion.enter} onChange={(e) => store.setDesign({ motion: { ...design.motion, enter: e.target.value as typeof design.motion.enter } })} aria-label={translate('panels.design.entrance')}>
            {['spring', 'rise', 'fade', 'zoom', 'clip', 'blur', 'wordCascade', 'typewriter', 'drop', 'wordPop', 'none'].map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
          <select className="ed-select" value={design.motion.exit} onChange={(e) => store.setDesign({ motion: { ...design.motion, exit: e.target.value as typeof design.motion.exit } })} aria-label={translate('panels.design.exit')}>
            {['fade', 'sink', 'blur', 'none'].map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </div>
      </div>
      </>}

      {isBeginner ? null : <>
      <div className="ed-panel-section" aria-label={translate('panels.design.effects')}>
        <span className="ed-panel-label">{translate('panels.design.effects')}</span>
        <p className="ed-hint">{translate('panels.design.effectsHint')}</p>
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
                    aria-label={translate('panels.design.enable', { label: definition.label })}
                  />
                  <strong>{definition.label}</strong>
                </label>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => reorder(-1)} disabled={isLocked} aria-label={translate('panels.design.moveEarlier', { label: definition.label })}>
                  ↑
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => reorder(1)} disabled={isLocked} aria-label={translate('panels.design.moveLater', { label: definition.label })}>
                  ↓
                </button>
                <label className="ed-hint" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <input
                    type="checkbox"
                    checked={isLocked}
                    onChange={(e) => patch({ locked: e.target.checked })}
                    aria-label={translate('panels.design.lockFx', { label: definition.label })}
                  />
                  {translate('panels.design.lock')}
                </label>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={isLocked}
                  onClick={() => commit((design.effects ?? []).filter((item) => item.id !== instance.id))}
                  aria-label={translate('panels.design.removeFx', { label: definition.label })}
                >
                  {translate('panels.lyrics.remove')}
                </button>
              </div>
              <div className="ed-row">
                <label className="ed-hint" htmlFor={`fx-target-${instance.id}`}>{translate('panels.design.layer')}</label>
                <select
                  id={`fx-target-${instance.id}`}
                  className="ed-select"
                  value={instance.target ?? 'frame'}
                  disabled={isLocked}
                  onChange={(e) => patch({ target: e.target.value as 'frame' | 'background' })}
                >
                  <option value="frame">{translate('panels.design.frameLayer')}</option>
                  <option value="background">{translate('panels.design.backgroundLayer')}</option>
                </select>
                {isLocked ? <span className="ed-hint">{translate('panels.design.locked')}</span> : null}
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
                            <span className="ed-fx-keys" aria-label={translate('panels.design.keyframes', { label: param.label })}>
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                title={translate('panels.design.keyTitle', { label: param.label })}
                                onClick={() =>
                                  patch({ keyframes: upsertEffectKeyframe(instance, param.key, store.playheadUs, value) })
                                }
                              >
                                {translate('panels.design.key')}
                              </button>
                              {(track?.keys ?? []).map((key, keyIndex) => (
                                <span className="ed-fx-key" key={`${key.t}-${keyIndex}`}>
                                  <span className="mono">{formatClock(key.t)}</span>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-ghost"
                                    aria-label={translate('panels.design.removeKeyframe', { label: param.label, time: formatClock(key.t) })}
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
                  <div className="ed-fx-audio" aria-label={translate('panels.design.audioReactions', { label: definition.label })}>
                    <div className="ed-row">
                      <span className="ed-hint">{translate('panels.design.reactAudio')}</span>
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
                          {translate('panels.design.addReaction')}
                        </button>
                      ) : null}
                    </div>
                    {numericParams.length === 0 ? (
                      <p className="ed-hint">{translate('panels.design.noNumericParams')}</p>
                    ) : null}
                    {bindings.map((binding, index) => (
                      <div className="ed-fx-binding" key={`${binding.param}-${index}`}>
                        <select
                          className="ed-select"
                          value={binding.signal}
                          aria-label={translate('panels.design.audioSignal')}
                          onChange={(e) => patchBinding(index, { signal: e.target.value as AudioBinding['signal'] })}
                        >
                          <option value="bass">{translate('panels.design.bass')}</option>
                          <option value="mid">{translate('panels.design.mid')}</option>
                          <option value="treble">{translate('panels.design.treble')}</option>
                          <option value="volume">{translate('panels.design.volume')}</option>
                          <option value="beat">{translate('panels.design.beatPulse')}</option>
                        </select>
                        <select
                          className="ed-select"
                          value={binding.param}
                          aria-label={translate('panels.design.targetParam')}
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
                          {translate('panels.design.gain')}
                          <input
                            className="ed-range"
                            type="range"
                            min={-4}
                            max={4}
                            step={0.1}
                            value={binding.gain}
                            aria-label={translate('panels.design.gain')}
                            onChange={(e) => patchBinding(index, { gain: Number(e.target.value) })}
                          />
                        </label>
                        <label className="ed-hint">
                          {translate('panels.design.center')}
                          <input
                            className="ed-range"
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={binding.threshold}
                            aria-label={translate('panels.design.threshold')}
                            onChange={(e) => patchBinding(index, { threshold: Number(e.target.value) })}
                          />
                        </label>
                        <label className="ed-hint">
                          {translate('panels.design.smooth')}
                          <input
                            className="ed-range"
                            type="range"
                            min={0}
                            max={2000}
                            step={50}
                            value={Math.round(binding.smoothingUs / 1000)}
                            aria-label={translate('panels.design.smoothing')}
                            onChange={(e) => patchBinding(index, { smoothingUs: Number(e.target.value) * 1000 })}
                          />
                        </label>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          aria-label={translate('panels.design.removeReaction')}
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
          <span className="ed-hint">{translate('panels.design.addEffect')}</span>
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
            <option value="">{translate('panels.design.chooseEffect')}</option>
            {EFFECT_DEFINITIONS.map((definition) => (
              <option key={definition.id} value={definition.id}>{definition.label}</option>
            ))}
          </select>
        </label>
      </div>
      </>}

      <div className="ed-panel-section">
        <span className="ed-panel-label">{translate('panels.design.introOutro')}</span>
        <label className="ed-row">
          <span className="ed-hint">{translate('panels.design.introCard')}</span>
          <input type="checkbox" checked={design.intro.enabled} onChange={(e) => store.setDesign({ intro: { ...design.intro, enabled: e.target.checked } })} />
        </label>
        {design.intro.enabled ? (
          <>
            <input className="ed-input" value={design.intro.title} placeholder={translate('panels.design.introTitle')} onChange={(e) => store.setDesign({ intro: { ...design.intro, title: e.target.value } })} aria-label={translate('panels.design.introTitle')} />
            <input className="ed-input" value={design.intro.subtitle} placeholder={translate('panels.design.introSubtitle')} onChange={(e) => store.setDesign({ intro: { ...design.intro, subtitle: e.target.value } })} aria-label={translate('panels.design.introSubtitle')} />
          </>
        ) : null}
        <label className="ed-row">
          <span className="ed-hint">{translate('panels.design.outroCard')}</span>
          <input type="checkbox" checked={design.outro.enabled} onChange={(e) => store.setDesign({ outro: { ...design.outro, enabled: e.target.checked } })} />
        </label>
        {design.outro.enabled ? (
          <>
            <input className="ed-input" value={design.outro.title} placeholder={translate('panels.design.outroTitle')} onChange={(e) => store.setDesign({ outro: { ...design.outro, title: e.target.value } })} aria-label={translate('panels.design.outroTitle')} />
            <input className="ed-input" value={design.outro.subtitle} placeholder={translate('panels.design.outroSubtitle')} onChange={(e) => store.setDesign({ outro: { ...design.outro, subtitle: e.target.value } })} aria-label={translate('panels.design.outroSubtitle')} />
          </>
        ) : null}
      </div>

      {isBeginner ? null : <>
      <div className="ed-panel-section" aria-label={translate('panels.export.audioBuses')}>
        <span className="ed-panel-label">{translate('panels.export.audioBuses')}</span>
        <p className="ed-hint">{translate('panels.export.audioBusesHint')}</p>
        {(['dialogue', 'music', 'ambience', 'sfx'] as const).map(role => (
          <div className="ed-audio-bus" key={role}>
            <strong>{translate('panels.export.busRole', { role })}</strong>
            <label className="ed-field">{translate('panels.export.busGainLabel')} {audioBuses[role].gain.toFixed(2)}
              <input type="range" min="0" max="2" step="0.05" value={audioBuses[role].gain} onChange={event => store.updateAudioBus(role, { gain: Number(event.target.value) })} aria-label={translate('panels.export.busGain', { role })} />
            </label>
            <div className="ed-row">
              <button className="btn btn-sm btn-ghost" type="button" aria-pressed={audioBuses[role].muted} onClick={() => store.updateAudioBus(role, { muted: !audioBuses[role].muted })} aria-label={`${translate(audioBuses[role].muted ? 'panels.export.unmute' : 'panels.export.mute', { role })} ${role} bus`}>{translate(audioBuses[role].muted ? 'panels.export.unmute' : 'panels.export.mute', { role })}</button>
              <button className="btn btn-sm btn-ghost" type="button" aria-pressed={audioBuses[role].solo} onClick={() => store.updateAudioBus(role, { solo: !audioBuses[role].solo })} aria-label={`${translate(audioBuses[role].solo ? 'panels.export.unsolo' : 'panels.export.solo', { role })} ${role} bus`}>{translate(audioBuses[role].solo ? 'panels.export.unsolo' : 'panels.export.solo', { role })}</button>
            </div>
          </div>
        ))}
        {(() => {
          const ducking: AudioDuckingConfig = audioBuses.music.ducking ?? { enabled: false, amount: 0.35, attackUs: 120_000, releaseUs: 300_000 };
          const seconds = (value: number) => Number.isFinite(value) ? Math.max(0, Math.round(value * 1_000_000)) : 0;
          return (
            <fieldset className="ed-audio-bus">
              <legend>{translate('panels.export.musicDucking')}</legend>
              <p className="ed-hint">{translate('panels.export.musicDuckingHint')}</p>
              <label className="ed-row"><span className="ed-hint">{translate('panels.design.enabled')}</span>
                <input type="checkbox" checked={ducking.enabled} onChange={event => store.updateAudioBus('music', { ducking: { ...ducking, enabled: event.target.checked } })} />
              </label>
              <label className="ed-field">{translate('panels.export.duckAmount')} {Math.round(ducking.amount * 100)}%
                <input type="range" min="0" max="1" step="0.05" value={ducking.amount} onChange={event => store.updateAudioBus('music', { ducking: { ...ducking, amount: Number(event.target.value) } })} aria-label={translate('panels.export.musicDuckAmount')} />
              </label>
              <label className="ed-row"><span className="ed-hint">{translate('panels.export.attack')}</span>
                <input className="ed-input" type="number" min="0" max="5" step="0.05" value={ducking.attackUs / 1_000_000} onChange={event => store.updateAudioBus('music', { ducking: { ...ducking, attackUs: Math.min(5_000_000, seconds(Number(event.target.value))) } })} />
              </label>
              <label className="ed-row"><span className="ed-hint">{translate('panels.export.release')}</span>
                <input className="ed-input" type="number" min="0" max="10" step="0.05" value={ducking.releaseUs / 1_000_000} onChange={event => store.updateAudioBus('music', { ducking: { ...ducking, releaseUs: Math.min(10_000_000, seconds(Number(event.target.value))) } })} />
              </label>
            </fieldset>
          );
        })()}
      </div>
      </>}

      {isBeginner ? null : <>
      <div className="ed-panel-section" aria-label={translate('panels.export.audioLayers')}>
        <span className="ed-panel-label">{translate('panels.export.audioLayers')}</span>
        <p className="ed-hint">{translate('panels.export.audioLayersHint')}</p>
        {onAddAudioCue ? <button className="btn btn-sm btn-ghost" type="button" onClick={onAddAudioCue}>{translate('panels.export.addAudioLayer')}</button> : null}
        {audioCues.length === 0 ? <p className="ed-hint">{translate('panels.export.noAudioLayers')}</p> : audioCues.map(cue => {
          const update = (patch: Partial<Omit<typeof cue, 'id' | 'assetId'>>) => store.updateAudioCue(cue.id, patch);
          const seconds = (value: number) => Number.isFinite(value) ? Math.max(0, Math.round(value * 1_000_000)) : 0;
          return (
            <fieldset key={cue.id} className="ed-cue-card">
              <legend>{cue.fileName}</legend>
              <label className="ed-field">{translate('panels.export.role')}
                <select className="ed-select" value={cue.role} onChange={event => update({ role: event.target.value as AudioCueRole })}>
                  {(['dialogue', 'music', 'ambience', 'sfx'] as const).map(role => <option key={role} value={role}>{role}</option>)}
                </select>
              </label>
              <label className="ed-field">{translate('panels.export.start')}
                <input className="ed-input" type="number" min="0" max="3600" step="0.1" value={cue.startUs / 1_000_000} onChange={event => update({ startUs: seconds(Number(event.target.value)) })} />
              </label>
              <label className="ed-field">{translate('panels.export.duration')}
                <input className="ed-input" type="number" min="0.01" max="1200" step="0.1" value={cue.durationUs / 1_000_000} onChange={event => update({ durationUs: Math.max(10_000, seconds(Number(event.target.value))) })} />
              </label>
              <label className="ed-field">{translate('panels.export.sourceInOut')}
                <span className="ed-row">
                  <input className="ed-input" type="number" min="0" max="1200" step="0.1" value={cue.sourceInUs / 1_000_000} onChange={event => update({ sourceInUs: Math.min(seconds(Number(event.target.value)), Math.max(0, cue.sourceOutUs - 10_000)) })} aria-label={`${cue.fileName} source in`} />
                  <input className="ed-input" type="number" min="0.01" max="1200" step="0.1" value={cue.sourceOutUs / 1_000_000} onChange={event => update({ sourceOutUs: Math.max(seconds(Number(event.target.value)), cue.sourceInUs + 10_000) })} aria-label={`${cue.fileName} source out`} />
                </span>
              </label>
              <label className="ed-field">{translate('panels.export.gain')} {cue.gain.toFixed(2)}
                <input type="range" min="0" max="2" step="0.05" value={cue.gain} onChange={event => update({ gain: Number(event.target.value) })} aria-label={`${cue.fileName} gain`} />
              </label>
              <label className="ed-row"><span className="ed-hint">{translate('panels.export.fadeIn')}</span>
                <input className="ed-input" type="number" min="0" max="1200" step="0.1" value={cue.fadeInUs / 1_000_000} onChange={event => update({ fadeInUs: seconds(Number(event.target.value)) })} />
              </label>
              <label className="ed-row"><span className="ed-hint">{translate('panels.export.fadeOut')}</span>
                <input className="ed-input" type="number" min="0" max="1200" step="0.1" value={cue.fadeOutUs / 1_000_000} onChange={event => update({ fadeOutUs: seconds(Number(event.target.value)) })} />
              </label>
              <label className="ed-row"><span className="ed-hint">{translate('panels.export.loop')}</span><input type="checkbox" checked={cue.loop} onChange={event => update({ loop: event.target.checked })} /></label>
              <label className="ed-row"><span className="ed-hint">{translate('panels.design.enabled')}</span><input type="checkbox" checked={cue.enabled} onChange={event => update({ enabled: event.target.checked })} /></label>
              <button className="btn btn-sm btn-ghost" type="button" onClick={() => store.removeAudioCue(cue.id)}>{translate('panels.export.removeLayer')}</button>
            </fieldset>
          );
        })}
      </div>
      </>}

      {isBeginner ? null : <>
      <div className="ed-panel-section">
        <span className="ed-panel-label">{translate('panels.export.watermark')}</span>
        <label className="ed-row">
          <span className="ed-hint">{translate('panels.design.enabled')}</span>
          <input type="checkbox" checked={design.brand.enabled} onChange={(e) => store.setDesign({ brand: { ...design.brand, enabled: e.target.checked } })} />
        </label>
        {design.brand.enabled ? (
          <>
            <input className="ed-input" value={design.brand.text} placeholder={translate('panels.export.channelArtist')} onChange={(e) => store.setDesign({ brand: { ...design.brand, text: e.target.value } })} aria-label={translate('panels.export.watermarkText')} />
            <select className="ed-select" value={design.brand.position} onChange={(e) => store.setDesign({ brand: { ...design.brand, position: e.target.value as typeof design.brand.position } })} aria-label={translate('panels.export.watermarkPosition')}>
              {['top-left', 'top-right', 'bottom-left', 'bottom-right'].map((p) => (
                <option key={p} value={p}>{translate(`panels.export.position.${p}` as MessageKey)}</option>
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
  const audioModeLabel = !project.export.includeAudio ? translate('panels.export.muted')
    : blocker && blocker !== 'LYRICS_EMPTY' ? translate('panels.export.needsAttention')
    : delivery?.plan?.placements.map(p => p.kind === 'song' ? translate('panels.export.importedTrack') : p.kind === 'narration' ? translate('panels.export.narration') : p.fileName).join(' + ') || translate('panels.export.noneInRange');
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
      <div className="ed-preflight" role="group" aria-label={translate('panels.export.deliveryPreflight')}>
        <span className="ed-panel-label">{translate('panels.export.deliveryPreflight')}</span>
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
          <h3>{translate('panels.export.mp4Unavailable')}</h3><p>{delivery.error}</p>
          <p>{translate('panels.export.mp4UnavailableHint')} <a href="/support">{translate('panels.export.supportReport')}</a>.</p>
        </div> : errors.length === 0 ? <p className="ed-hint" role="status">{translate('panels.export.checkingEncoder')}</p> : null}
      {wantsWav ? <label className="ed-row">
        <input type="checkbox" checked={separateWav} onChange={e => setWavConsent(e.target.checked ? delivery : null)} />
        <span>{translate('panels.export.allowVideoOnly')}</span>
      </label> : null}
      {warnings.length > 0 ? <div className="ed-banner" data-kind="warning">{warnings.map(w => <p key={w}>{w}</p>)}</div> : null}
      <h3 className="ed-group-title">{translate('panels.export.render')}</h3>
      <div className="ed-panel-section">
        <button className="btn btn-primary" type="button" onClick={() => { if (delivery?.plan) void runExport(delivery.plan, { separateWav }); }} disabled={!canRender}>
          {busy ? render.kind === 'proof' ? 'Rendering proof…' : 'Rendering…' : 'Render video'}
        </button>
        <button className="btn btn-sm btn-ghost" type="button" onClick={event => { event.currentTarget.focus(); onFrameReview(); }} disabled={busy || trackLoading || blocker === 'LYRICS_EMPTY'}>{translate('panels.export.reviewFrames')}</button>
        <p className="ed-hint">{translate('panels.export.reviewFramesHint')}</p>
        {blocker === 'LYRICS_EMPTY' ? <p className="ed-hint">{translate('panels.export.addLyricsBefore')}</p> : null}
        {blockerMessage ? <div className="ed-banner" data-kind="warning">
          <h3>{blockerMessage.title}</h3>
          <p>{blockerMessage.detail}</p>
        </div> : null}
      </div>
      <h3 className="ed-group-title">{translate('panels.export.videoSettings')}</h3>
      <div className="ed-panel-section">
        <span className="ed-panel-label">{translate('panels.export.preset')}</span>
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
          aria-label={translate('panels.export.presetAria')}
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
        <span className="ed-panel-label">{translate('panels.export.summary')}</span>
        <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 12px', margin: 0, fontSize: '0.78rem' }}>
          <dt style={{ color: 'var(--text-faint)' }}>{translate('panels.export.resolution')}</dt>
          <dd className="mono" style={{ margin: 0 }}>{project.export.width}×{project.export.height}</dd>
          <dt style={{ color: 'var(--text-faint)' }}>{translate('panels.export.frameRate')}</dt>
          <dd className="mono" style={{ margin: 0 }}>{project.export.fps} fps</dd>
          <dt style={{ color: 'var(--text-faint)' }}>{translate('panels.export.frames')}</dt>
          <dd className="mono" style={{ margin: 0 }}>{plan.frames.toLocaleString()}</dd>
          <dt style={{ color: 'var(--text-faint)' }}>{translate('panels.export.audio')}</dt>
          <dd className="mono" style={{ margin: 0 }}>{audioModeLabel}</dd>
          <dt style={{ color: 'var(--text-faint)' }}>{translate('panels.export.estSize')}</dt>
          <dd className="mono" style={{ margin: 0 }}>{formatBytes(bytes)}</dd>
          <dt style={{ color: 'var(--text-faint)' }}>{translate('panels.export.estTime')}</dt>
          <dd className="mono" style={{ margin: 0 }}>~{plan.etaSeconds}s</dd>
        </dl>
      </div>

      {errors.length > 0 ? (
        <div className="ed-banner" data-kind="error">
          <h3>{translate('panels.export.settingsAdjust')}</h3>
          <ul style={{ margin: 0, paddingInlineStart: 18, color: 'var(--text-dim)', fontSize: '0.78rem' }}>
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <button className="btn btn-sm btn-ghost" onClick={() => setShowAdvanced((v) => !v)} aria-expanded={showAdvanced}>
        {translate(showAdvanced ? 'panels.export.hideAdvanced' : 'panels.export.advancedSettings')}
      </button>

      {showAdvanced ? (
        <div className="ed-panel-section">
          <label className="ed-field">
            <span className="ed-panel-label">{translate('panels.export.width')}</span>
            <input className="ed-input" type="number" min={128} max={7680} step={2} value={project.export.width} onChange={(e) => store.setExport({ width: Number(e.target.value) })} />
          </label>
          <label className="ed-field">
            <span className="ed-panel-label">{translate('panels.export.height')}</span>
            <input className="ed-input" type="number" min={128} max={4320} step={2} value={project.export.height} onChange={(e) => store.setExport({ height: Number(e.target.value) })} />
          </label>
          <label className="ed-field">
            <span className="ed-panel-label">{translate('panels.export.frameRate')}</span>
            <input className="ed-input" type="number" min={12} max={60} value={project.export.fps} onChange={(e) => store.setExport({ fps: Number(e.target.value) })} />
          </label>
          <label className="ed-field">
            <span className="ed-panel-label">{translate('panels.export.videoBitrate')}</span>
            <input className="ed-input" type="number" min={500000} max={60000000} step={500000} value={project.export.videoBitrate} onChange={(e) => store.setExport({ videoBitrate: Number(e.target.value) })} />
          </label>
          <label className="ed-field">
            <span className="ed-panel-label">{translate('panels.export.codec')}</span>
            <select className="ed-select" value={project.export.codec} onChange={(e) => store.setExport({ codec: e.target.value as typeof project.export.codec })}>
              <option value="h264">{translate('panels.export.h264')}</option>
              <option value="vp9">{translate('panels.export.vp9')}</option>
              <option value="av1">{translate('panels.export.av1')}</option>
            </select>
          </label>
          <label className="ed-field">
            <span className="ed-panel-label">{translate('panels.export.offsetMs')}</span>
            <input className="ed-input" type="number" step={10} value={Math.round(project.export.globalOffsetUs / 1000)} onChange={(e) => store.setExport({ globalOffsetUs: Number(e.target.value) * 1000 })} />
          </label>
          <label className="ed-field">
            <span className="ed-panel-label">{translate('panels.export.rangeStart')}</span>
            <input className="ed-input" type="number" min={0} step="any" value={usToSeconds(project.export.rangeStartUs)} onChange={(e) => store.setExport({ rangeStartUs: Math.round(Number(e.target.value) * 1_000_000) })} />
          </label>
          <label className="ed-field">
            <span className="ed-panel-label">{translate('panels.export.rangeEnd')}</span>
            <input className="ed-input" type="number" min={0} step="any" value={usToSeconds(project.export.rangeEndUs)} onChange={(e) => store.setExport({ rangeEndUs: Math.round(Number(e.target.value) * 1_000_000) })} />
          </label>
          <button className="btn btn-sm btn-ghost" type="button" onClick={() => store.setExport({ rangeStartUs: 0, rangeEndUs: timelineDurationUs() })}>
            {translate('panels.export.fullCut')}
          </button>
          <label className="ed-row">
            <span className="ed-hint">{translate('panels.export.includeAudio')}</span>
            <input type="checkbox" checked={project.export.includeAudio} onChange={(e) => store.setExport({ includeAudio: e.target.checked })} />
          </label>
          <label className="ed-field">
            <span className="ed-panel-label">{translate('panels.export.fileName')}</span>
            <input className="ed-input" value={project.export.fileName} placeholder={translate('panels.export.filenamePh')} onChange={(e) => store.setExport({ fileName: e.target.value })} />
          </label>
        </div>
      ) : null}

      {regions.length > 0 ? (
        <p className="ed-hint">
          {regions.length} instrumental region{regions.length === 1 ? '' : 's'} detected — lyrics stay hidden during them.
        </p>
      ) : null}

      <h3 className="ed-group-title">{translate('panels.export.subtitles')}</h3>
      <div className="ed-panel-section">
        <span className="ed-panel-label">{translate('panels.export.captions')}</span>
        <p className="ed-hint">{translate('panels.export.captionsHint')}</p>
        <details><summary>{translate('panels.export.nativeH264')}</summary><p className="ed-hint">{translate('panels.export.nativeH264Hint')}</p></details>
        <div className="ed-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {SUBTITLE_FORMATS.filter(f => f.id === 'srt' || f.id === 'vtt').map(f => (
            <button key={f.id} className="btn btn-sm btn-ghost" onClick={() => exportSubtitle(f.id)}>{f.label}</button>
          ))}
        </div>
        <span className="ed-panel-label">{translate('panels.export.lyricsOriginal')}</span>
        <p className="ed-hint">{translate('panels.export.lyricsOriginalHint')}</p>
        <div className="ed-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {SUBTITLE_FORMATS.filter(f => f.id !== 'srt' && f.id !== 'vtt').map((f) => (
            <button key={f.id} className="btn btn-sm btn-ghost" title={f.description} onClick={() => exportSubtitle(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <h3 className="ed-group-title">{translate('panels.export.projectFiles')}</h3>
      <div className="ed-panel-section">
        <div className="ed-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          <button className="btn btn-sm btn-ghost" onClick={() => exportVideoSpecFile()} disabled={project.lyrics.lines.length === 0}>
            {translate('panels.export.exportSpec')}
          </button>
          <button className="btn btn-sm btn-primary" onClick={() => void exportPortableProject()} disabled={!!store.projectTransfer}>
            {translate('panels.export.savePortable')}
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => void exportProjectFile()}>
            {translate('panels.export.exportProject')}
          </button>
        </div>
        <p className="ed-hint">{translate('panels.export.portableHint')}</p>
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
          <button className="btn btn-sm btn-ghost" type="button" onClick={downloadExportResult}>{translate('panels.export.downloadAgain')}</button>
        </div>
      ) : null}
    </>
  );
}
