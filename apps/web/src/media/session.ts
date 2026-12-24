import type { AssetRecord, AudioCueRole, Project } from '../core/types';
import { usFromMs } from '../core/time';
import { bundledVoice, DEFAULT_VOICE_B } from '../core/audio/voices';
import { decodeWav } from '../core/audio/wav';
import { effectiveAudioBusGain, isAudioBusAudible } from '../core/audio/buses';
import { isVoiceoverCurrent, createAudioMixer, mixVoiceover, renderStandaloneVoiceover, voiceoverSourceSignature, type AudioLayerInput } from '../core/audio/voiceover';
import { appError, type ErrorCode } from '../core/errors';
import { sha256Hex, sanitizeFileName, validateAudioFile, extensionOf, MAX_AUDIO_BYTES } from '../core/validation/files';
import { decodeAudioFile, DecodeError, type DecodeResult } from './audio/decode';
import { PlaybackEngine, type AudioCuePlaybackInput, type AudioDuckingInterval } from './audio/player';
import { exportVideo, downloadBlob, ExportError } from './export/encoder';
import type { DeliveryPlan } from './export/delivery';
import { encodeWavBlocks } from './export/wavBlocks';
import type { AudioPlacement } from '../core/export/audioPlan';
import { createMeasureFn } from './canvasMeasurer';
import { prepareSceneFonts } from './export/framePainter';
import { planVideoFrames } from '../core/export/frames';
import { buildScene } from '../core/render/scene';
import { detectBeatGrid } from '../core/audio/beats';
import { computePeaks, deserialisePeaks, type PeakData } from '../core/audio/peaks';
import { computeSpectrum } from '../core/audio/spectrum';
import { newId } from '../core/project/factory';
import { narrationStartUs, lyricCompositionTime, projectIntroUs } from '../core/project/clock';
import { exportSettingsForTimeline, isRenderInProgress, productionRenderBlocker, projectTimelineDurationUs } from '../core/project/production';
import { collectPlacedArtwork, collectProjectAssetIds, collectProjectImageAssetIds } from '../core/project/assets';
import { loadProjectJson } from '../core/project/migrate';
import { BUNDLE_EXTENSION } from '../core/project/portable';
import { isProjectBundle, readProjectBundle, writeProjectBundle, type PortableAsset } from './projectBundle';
import { isVideoSpecJson, parseVideoSpecJson } from '../core/spec/schema';
import { serialiseVideoSpec } from '../core/spec/compiler';
import { buildProjectFile, serialiseProjectFile, suggestedFileName, serialiseSubtitle, serialiseCutCaptions, subtitleExtension, type SubtitleFormat } from '../core/export/subtitles';
import { saveProjectCopy, deleteProject, saveAsset, getAsset, getAssetPayload, hasAsset, loadProject, loadPreviousProject, type LocalProject } from '../storage/projectRepo';
import { estimateStorage, StorageQuotaError } from '../storage/idb';
import { flushBeforeLeaving, persist, queueProjectWrite } from './projectPersistence';
export { persist } from './projectPersistence';
import { useEditor, type MediaStatus } from '../state/store';
import { getEdgeClient } from '../backend/edge';
import {
  attachVoiceover, createAudioCue, decodeImageBlob, prepareAudioAsset, prepareImageAsset,
  prepareMasterTrack, prepareVoiceoverAsset, releaseImage
} from './assets';
import { recognizeAudio, synthesizeVoiceover, voiceoverRequest, type GenerateVoiceoverOptions } from './generation';
import { stageProductionDraft, type DraftProgress, type DraftRequest } from './draft';
import { translate } from '../core/i18n/i18n';

export type { GenerateVoiceoverOptions } from './generation';
export { projectTimelineDurationUs } from '../core/project/production';

/**
 * Session orchestration.
 *
 * Everything that touches a File, an AudioContext, IndexedDB or the encoder
 * lives here rather than in components, so a component can never start a render
 * behind the store's back and leave the UI showing a state the app is not in.
 */

let engine: PlaybackEngine | null = null;
let decoded: (DecodeResult & { assetId: string }) | null = null;
let voiceoverAudio: { pcm: Float32Array; sampleRate: number; assetId: string } | null = null;
const sceneImages = new Map<string, CanvasImageSource>();
let importController: AbortController | null = null;
let exportController: AbortController | null = null;
let projectEpoch = 0;
type GenerationKind = 'transcription' | 'voiceover';
let activeGeneration: { kind: GenerationKind; controller: AbortController } | null = null;
let activeDraft: AbortController | null = null;
let activeTransfer: AbortController | null = null;

function beginProjectTransfer(kind: 'import' | 'export') {
  const state = useEditor.getState();
  if (activeTransfer || activeDraft || activeGeneration || trackIsLoading(state.media.state) || isRenderInProgress(state.render.state)) {
    state.notify({ kind: 'warning', title: translate('notice.waitForTheCurrentJobToFinish'), detail: translate('notice.thenTryTheProjectTransferAgain') });
    return null;
  }
  const controller = new AbortController();
  activeTransfer = controller;
  const report = (message: string) => {
    if (activeTransfer === controller) useEditor.setState({ projectTransfer: { kind, message } });
  };
  const finish = () => {
    if (activeTransfer !== controller) return;
    activeTransfer = null;
    useEditor.setState({ projectTransfer: null });
  };
  report(kind === 'import' ? 'Opening project…' : 'Preparing a portable project…');
  return { controller, signal: controller.signal, report, finish };
}

export function cancelProjectTransfer(): void { activeTransfer?.abort(); }

function reserveGeneration(kind: GenerationKind): AbortController | null {
  if (activeGeneration || activeDraft) {
    useEditor.getState().notify({ kind: 'warning', title: translate('notice.aGenerationOrDraftBuildIsAlreadyRunning'), detail: translate('notice.waitForItToFinishOrCancelItFirst') });
    return null;
  }
  const controller = new AbortController();
  activeGeneration = { kind, controller };
  return controller;
}

function stopActiveGeneration(kind?: GenerationKind): void {
  if (activeGeneration && (!kind || activeGeneration.kind === kind)) activeGeneration.controller.abort();
}

function trackIsLoading(state: MediaStatus['state']): boolean {
  return state === 'IMPORTING' || state === 'VALIDATING' || state === 'DECODING' || state === 'ANALYZING';
}

export function getEngine(): PlaybackEngine | null {
  return engine;
}

export function getDecodedAudio(): DecodeResult | null {
  return decoded && decoded.assetId === useEditor.getState().project.audio?.assetId ? decoded : null;
}

export function getSceneImages(): Map<string, CanvasImageSource> {
  return sceneImages;
}

function syncVoiceoverPlayback(): void {
  if (!engine) return;
  const project = useEditor.getState().project;
  engine.setVirtualDuration(timelineDurationUs());
  engine.setMusicTimelineStart(projectIntroUs(project));
  const musicBus = project.audioBuses.music;
  const meta = project.voiceover;
  const loaded = voiceoverAudio;
  const current = !!meta && isVoiceoverCurrent(project) && loaded?.assetId === meta.assetId;
  const musicDuckGain = current && meta?.enabled && project.audio ? meta.musicGain : 1;
  engine.setMusicBusMix(effectiveAudioBusGain(musicDuckGain, musicBus.gain), isAudioBusAudible(project.audioBuses, 'music'));
  const dialogueAudible = isAudioBusAudible(project.audioBuses, 'dialogue');
  const duckingIntervals: AudioDuckingInterval[] = project.audioCues
    .filter(cue => cue.enabled && cue.role === 'dialogue' && cue.gain > 0 && dialogueAudible && project.audioBuses.dialogue.gain > 0 && audioCuePcmCache.has(cue.assetId))
    .map(cue => ({ startUs: cue.startUs, endUs: cue.startUs + cue.durationUs }));
  if (current && meta?.enabled && dialogueAudible && meta.speechGain > 0 && project.audioBuses.dialogue.gain > 0) {
    const startUs = narrationStartUs(project);
    duckingIntervals.push({ startUs, endUs: startUs + meta.durationUs });
  }
  engine.setAudioDucking(duckingIntervals, musicBus.ducking ?? null);

  if (!current || !meta || !loaded) {
    if (engineVoiceoverAssetId !== null) engine.setVoiceoverBuffer(null, 0);
    engineVoiceoverAssetId = null;
    engine.setVoiceoverMix({ enabled: false, timelineOffsetUs: 0, musicGain: 1, speechGain: 0 });
    return;
  }

  if (engineVoiceoverAssetId !== meta.assetId) {
    engine.setVoiceoverBuffer(loaded.pcm, loaded.sampleRate);
    engineVoiceoverAssetId = meta.assetId;
  }
  engine.setVoiceoverMix({
    enabled: meta.enabled,
    timelineOffsetUs: narrationStartUs(project),
    musicGain: project.audio ? 1 : 0,
    speechGain: isAudioBusAudible(project.audioBuses, 'dialogue') ? effectiveAudioBusGain(meta.speechGain, project.audioBuses.dialogue.gain) : 0
  });
}

async function analyseStandaloneVoiceover(voice: NonNullable<typeof voiceoverAudio>, epoch: number): Promise<void> {
  const isCurrent = () => {
    const project = useEditor.getState().project;
    return projectEpoch === epoch && !project.audio && project.voiceover?.assetId === voice.assetId;
  };
  try {
    const peaks = await computePeaks(voice.pcm, voice.sampleRate, 1);
    if (!isCurrent()) return;
    const spectrum = await computeSpectrum(voice.pcm, voice.sampleRate);
    if (isCurrent()) useEditor.getState().setAnalysis({ peaks, spectrum, beatGrid: null });
  } catch {
    /* non-fatal: timeline falls back to scene blocks without waveform */
  }
}

function disposeSceneImages(): void {
  for (const image of sceneImages.values()) releaseImage(image);
  sceneImages.clear();
}

export async function hydrateImagesFromStorage(): Promise<void> {
  const store = useEditor.getState();
  const projectId = store.project.id;
  const epoch = projectEpoch;
  const needed = collectProjectImageAssetIds(store.project).filter((id) => !sceneImages.has(id));
  if (needed.length === 0) return;

  let loadedAny = false;
  const missingIds: string[] = [];
  for (const id of needed) {
    try {
      const payload = await getAssetPayload(id);
      if (epoch !== projectEpoch || useEditor.getState().project.id !== projectId) return;
      if (!payload) {
        missingIds.push(id);
        continue;
      }
      const blob = payload instanceof Blob ? payload : new Blob([payload]);
      const source = await decodeImageBlob(blob);
      if (epoch !== projectEpoch || useEditor.getState().project.id !== projectId) { releaseImage(source); return; }
      // A simultaneous preview/export may have hydrated the same image while we waited.
      if (sceneImages.has(id)) { releaseImage(source); continue; }
      sceneImages.set(id, source);
      loadedAny = true;
    } catch {
      missingIds.push(id);
    }
  }
  if (loadedAny) useEditor.getState().bumpImageAssets();
  if (missingIds.length > 0 && epoch === projectEpoch && useEditor.getState().project.id === projectId) {
    useEditor.getState().notify({
      kind: 'warning',
      title: translate('notice.someArtworkIsUnavailable'),
      detail: translate(missingIds.length === 1 ? 'notice.assetsMissingOne' : 'notice.assetsMissingMany', { n: missingIds.length })
    });
  }
}

/** Import a local background image (global or per-scene) into IndexedDB and the renderer cache. */
export async function importImageAsset(file: File): Promise<AssetRecord | null> {
  const store = useEditor.getState();
  const epoch = projectEpoch;
  let prepared: Awaited<ReturnType<typeof prepareImageAsset>> | undefined;
  try {
    prepared = await prepareImageAsset(file);
    if (epoch !== projectEpoch) return null;
    const saved = await saveAsset(prepared.record, prepared.payload);
    if (epoch !== projectEpoch) return null;
    cacheImageAsset(saved.id, prepared.image);
    prepared = undefined;
    return saved;
  } catch (error) {
    if (epoch === projectEpoch) store.notify({ kind: 'error', title: translate('notice.couldNotImportImage'), detail: errorMessage(error) });
    return null;
  } finally {
    if (prepared) releaseImage(prepared.image);
  }
}

function cacheImageAsset(id: string, image: CanvasImageSource): void {
  const old = sceneImages.get(id);
  if (old && old !== image) releaseImage(old);
  sceneImages.set(id, image);
  useEditor.getState().bumpImageAssets();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

let engineVoiceoverAssetId: string | null = null;
let audioCueHydrationSignature = '';
let audioCueHydrationEpoch = 0;
const audioCuePcmCache = new Map<string, Omit<AudioCuePlaybackInput, 'cue'>>();

function cacheAudioCuePcm(id: string, { interleaved, sampleRate, channels }: DecodeResult): void {
  audioCuePcmCache.set(id, { interleaved, sampleRate, channels });
}

async function hydrateAudioCuesFromStorage(): Promise<void> {
  const project = useEditor.getState().project;
  const signature = JSON.stringify({ cues: project.audioCues, audioBuses: project.audioBuses });
  if (signature === audioCueHydrationSignature) return;
  audioCueHydrationSignature = signature;
  const hydrationId = ++audioCueHydrationEpoch;
  const epoch = projectEpoch;
  const projectId = project.id;
  const hydrated: AudioCuePlaybackInput[] = [];
  for (const cue of project.audioCues) {
    if (!cue.enabled || !isAudioBusAudible(project.audioBuses, cue.role)) continue;
    const bus = project.audioBuses[cue.role];
    const routedCue = { ...cue, gain: effectiveAudioBusGain(cue.gain, bus.gain) };
    try {
      const cached = audioCuePcmCache.get(cue.assetId);
      if (cached) {
        hydrated.push({ cue: routedCue, ...cached });
        continue;
      }
      const payload = await getAssetPayload(cue.assetId);
      if (hydrationId !== audioCueHydrationEpoch || epoch !== projectEpoch || useEditor.getState().project.id !== projectId) return;
      if (!payload) continue;
      const buffer = payload instanceof ArrayBuffer ? payload : await payload.arrayBuffer();
      const decodedCue = await decodeAudioFile(buffer, { formatHint: extensionOf(cue.fileName), mimeType: '', withSpectrum: false });
      if (hydrationId !== audioCueHydrationEpoch || epoch !== projectEpoch || useEditor.getState().project.id !== projectId) return;
      const pcm = { interleaved: decodedCue.interleaved, sampleRate: decodedCue.sampleRate, channels: decodedCue.channels };
      audioCuePcmCache.set(cue.assetId, pcm);
      hydrated.push({ cue: routedCue, ...pcm });
    } catch {
      // Keep unavailable cues in project data; planned but unreadable cues block export.
    }
  }
  const referencedAssetIds = new Set(project.audioCues.map(cue => cue.assetId));
  for (const assetId of audioCuePcmCache.keys()) if (!referencedAssetIds.has(assetId)) audioCuePcmCache.delete(assetId);
  if (hydrationId === audioCueHydrationEpoch && epoch === projectEpoch && useEditor.getState().project.id === projectId && (project.audioCues.length > 0 || engine)) {
    ensureEngine().setAudioCueBuffers(hydrated);
    syncVoiceoverPlayback();
  }
}

export function ensureEngine(): PlaybackEngine {
  if (!engine) {
    engine = new PlaybackEngine({
      onTick: (positionUs) => useEditor.getState().setPlayhead(positionUs),
      onStateChange: (state) => useEditor.getState().setPlaying(state === 'playing'),
      onEnded: () => useEditor.getState().setPlaying(false)
    });
    syncVoiceoverPlayback();
  }
  return engine;
}

function releaseExportLater(): void {
  const previous = useEditor.getState().render.result;
  if (previous?.storage === 'disk') setTimeout(() => void previous.release(), 35_000);
}

function resetProjectRuntime(): void {
  projectEpoch += 1;
  cancelProjectTransfer();
  activeDraft?.abort();
  activeDraft = null;
  stopActiveGeneration();
  activeGeneration = null;
  importController?.abort();
  importController = null;
  exportController?.abort();
  releaseExportLater();
  if (useEditor.getState().render.result) useEditor.getState().setRender({ result: null, state: 'IDLE' });
  engine?.dispose();
  engine = null;
  decoded = null;
  voiceoverAudio = null;
  engineVoiceoverAssetId = null;
  audioCuePcmCache.clear();
  audioCueHydrationSignature = '';
  audioCueHydrationEpoch += 1;
  disposeSceneImages();
}

function installMasterAudio(assetId: string, result: DecodeResult): void {
  const player = ensureEngine();
  player.pause();
  player.setBuffer(result.interleaved, result.sampleRate, result.channels);
  player.setLoop(useEditor.getState().loop);
  decoded = { ...result, assetId };
}

function updateMasterAnalysis(result: DecodeResult) {
  const beatGrid = result.spectrum ? detectBeatGrid(result.spectrum) : null;
  const store = useEditor.getState();
  store.setAnalysis({ peaks: result.peaks, spectrum: result.spectrum, beatGrid });
  store.setAudioMissing(false);
  store.setMedia({ state: 'READY', stage: 'idle', progress: 1, error: null });
  return beatGrid;
}

useEditor.subscribe((state, previous) => {
  if (state.project.id !== previous.project.id) {
    resetProjectRuntime();
    void hydrateAudioCuesFromStorage();
  } else if (state.project !== previous.project) {
    const audioChanged = state.project.audio?.assetId !== previous.project.audio?.assetId;
    const voiceChanged = state.project.voiceover?.assetId !== previous.project.voiceover?.assetId;
    if (audioChanged) {
      stopActiveGeneration('transcription');
      dismissGeneratedTranscript();
      if (!getDecodedAudio()) {
        // Undo/redo can restore a different master or remove it entirely. Do
        // not keep playing or exporting PCM from the previous project snapshot.
        decoded = null;
        engine?.clearBuffer();
        state.setAnalysis({ peaks: null, spectrum: null, beatGrid: null });
        state.setAudioMissing(false);
        if (state.project.audio) void hydrateAudioFromStorage();
        else state.setMedia({ state: 'IDLE', stage: 'idle', progress: 0, error: null });
      }
    }
    if (voiceChanged || (audioChanged && !state.project.audio)) void hydrateVoiceoverFromStorage();
  }
  if (state.project.audioCues !== previous.project.audioCues || state.project.audioBuses !== previous.project.audioBuses) void hydrateAudioCuesFromStorage();
  if (state.project !== previous.project && engine) syncVoiceoverPlayback();
});

export async function importAudioCueFile(file: File, role: AudioCueRole = 'sfx'): Promise<void> {
  const store = useEditor.getState();
  const epoch = projectEpoch;
  try {
    const prepared = await prepareAudioAsset(file);
    if (epoch !== projectEpoch) return;
    await saveAsset(prepared.record, prepared.payload);
    if (epoch !== projectEpoch) return;
    cacheAudioCuePcm(prepared.record.id, prepared.audio);
    store.addAudioCue(createAudioCue(prepared, role, useEditor.getState().playheadUs));
    if (prepared.warning) store.notify({ kind: 'warning', title: translate('notice.longAudioCue'), detail: prepared.warning });
    await persist();
  } catch (error) {
    if (epoch === projectEpoch) store.notify({ kind: 'error', title: translate('notice.couldNotAddAudioCue'), detail: errorMessage(error) });
  }
}

export async function importAudioFile(file: File, preloaded?: { buffer: ArrayBuffer; contentHash: string }): Promise<void> {
  const store = useEditor.getState();
  const epoch = projectEpoch;
  stopActiveGeneration();
  const edge = getEdgeClient();
  importController?.abort();
  exportController?.abort();
  const controller = new AbortController();
  importController = controller;
  const signal = controller.signal;
  const isCurrentImport = () => !signal.aborted && projectEpoch === epoch && importController === controller;
  store.setMedia({ state: 'IMPORTING', stage: 'reading', progress: 0, error: null });
  try {
    const prepared = await prepareAudioAsset(file, { preloaded, signal, onProgress: (stage, progress) => {
      if (!isCurrentImport()) return;
      store.setMedia({ state: stage === 'decoding' ? 'DECODING' : 'ANALYZING', stage,
        progress: stage === 'peaks' ? 0.35 + progress * 0.3 : stage === 'spectrum' ? 0.65 + progress * 0.3 : progress * 0.3 });
    } });
    const { meta, peaks } = await prepareMasterTrack(prepared, useEditor.getState().project.audio);
    if (!isCurrentImport()) return;
    await saveAsset(prepared.record, prepared.payload);
    if (!isCurrentImport()) return;
    await saveAsset(peaks.record, peaks.payload);
    if (!isCurrentImport()) return;

    const preserveVoiceover = useEditor.getState().project.audio?.contentHash === meta.contentHash;
    installMasterAudio(meta.assetId, prepared.audio);
    store.commit('Import audio', p => ({
      ...p, voiceover: preserveVoiceover ? p.voiceover : null, audio: meta,
      export: preloaded && preserveVoiceover ? p.export : { ...p.export, rangeStartUs: 0, rangeEndUs: meta.durationUs },
      meta: { ...p.meta, title: p.meta.title || meta.fileName.replace(/\.[^.]+$/, '') }
    }));
    // Re-time untyped lyrics now that the real track duration is known.
    const lines = useEditor.getState().project.lyrics.lines;
    if (lines.length && lines.every(line => line.start === 0 && line.end === 0)) store.generateTimings();
    const beatGrid = updateMasterAnalysis(prepared.audio);
    if (preserveVoiceover) await hydrateVoiceoverFromStorage();
    if (!isCurrentImport()) return;
    if (prepared.warning) store.notify({ kind: 'warning', title: translate('notice.longTrack'), detail: prepared.warning });
    if (beatGrid) store.notify({ kind: 'info', title: translate('notice.bpmDetected', { bpm: Math.round(beatGrid.bpm) }),
      detail: translate('notice.beatConfidence', { pct: Math.round(beatGrid.confidence * 100) }) });
    edge.track('audio_imported', { bucket: bucketBytes(file.size), outcome: 'success' });
    await persist();
  } catch (error) {
    if (!isCurrentImport()) return;
    const code = error instanceof DecodeError ? error.errorCode : error instanceof StorageQuotaError ? 'STORAGE_QUOTA' : 'AUDIO_DECODE_FAILED';
    store.setMedia({ state: 'FAILED', stage: 'idle', progress: 0, error: appError(code, errorMessage(error)) });
    edge.track('audio_imported', { outcome: 'failure' });
  } finally {
    if (importController === controller) importController = null;
  }
}

function bucketBytes(bytes: number): string {
  if (bytes < 1_000_000) return '<1mb';
  if (bytes < 10_000_000) return '1-10mb';
  if (bytes < 50_000_000) return '10-50mb';
  return '>50mb';
}

/** Re-link the audio file a project references, verifying the content hash. */
export async function relinkAudioFile(file: File, expectedHash: string): Promise<boolean> {
  const store = useEditor.getState();
  const projectId = store.project.id;
  const runtimeEpoch = projectEpoch;
  const isCurrentRelink = () => {
    const current = useEditor.getState();
    return projectEpoch === runtimeEpoch && current.project.id === projectId && current.audioMissing && current.project.audio?.contentHash === expectedHash;
  };
  const check = validateAudioFile(file.name, file.type, file.size);
  if (!check.ok && check.errorCode) {
    await importAudioFile(file);
    return false;
  }

  store.setMedia({ state: 'IMPORTING', stage: 'reading', progress: 0, error: null });
  try {
    const buffer = await file.arrayBuffer();
    if (!isCurrentRelink()) return false;
    if (buffer.byteLength > MAX_AUDIO_BYTES) throw new DecodeError('File exceeds the size limit.', 'AUDIO_TOO_LARGE');
    const contentHash = await sha256Hex(buffer);
    if (!isCurrentRelink()) return false;
    if (contentHash !== expectedHash) {
      store.setMedia({ state: 'IDLE', stage: 'idle', progress: 0, error: appError('IMPORT_MISSING_ASSET') });
      store.notify({
        kind: 'error',
        title: translate('notice.thatIsADifferentFile'),
        detail: translate('notice.theContentHashDoesNotMatchTheAudioThisProjectW')
      });
      return false;
    }
    await importAudioFile(file, { buffer, contentHash });
    return true;
  } catch (error) {
    if (!isCurrentRelink()) return false;
    const code: ErrorCode = error instanceof DecodeError ? error.errorCode : 'AUDIO_DECODE_FAILED';
    store.setMedia({ state: 'FAILED', stage: 'idle', progress: 0, error: appError(code, error instanceof Error ? error.message : String(error)) });
    return false;
  }
}

/**
 * Read a stored waveform back, or null if it is absent or unreadable.
 *
 * A corrupt or legacy entry is deliberately not an error: the waveform is
 * recomputed from the audio as soon as it decodes, so this is a fast path with
 * a correct fallback rather than a dependency.
 */
async function loadStoredPeaks(peaksAssetId: string): Promise<PeakData | null> {
  const payload = await getAssetPayload(peaksAssetId);
  if (!payload) return null;
  try {
    const text = payload instanceof ArrayBuffer ? new TextDecoder().decode(payload) : await payload.text();
    const parsed = JSON.parse(text) as Parameters<typeof deserialisePeaks>[0];
    if (!Array.isArray(parsed?.data) || typeof parsed.buckets !== 'number') return null;
    return deserialisePeaks(parsed);
  } catch {
    return null;
  }
}

/** Restore the active master track without letting a late decode replace a newer track. */
export async function hydrateAudioFromStorage(): Promise<boolean> {
  const store = useEditor.getState();
  const audio = store.project.audio;
  const epoch = projectEpoch;
  const importAtStart = importController;
  if (!audio) return false;
  if (getDecodedAudio()) return true;
  const isCurrentAudio = () => projectEpoch === epoch && importController === importAtStart && useEditor.getState().project.audio?.assetId === audio.assetId;
  store.setMedia({ state: 'DECODING', stage: 'reading', progress: 0, error: null });
  try {
    const payload = await getAssetPayload(audio.assetId);
    if (!isCurrentAudio()) return false;
    if (!payload) {
      store.setAudioMissing(true);
      store.setMedia({ state: 'IDLE', stage: 'idle', progress: 0, error: appError('IMPORT_MISSING_ASSET') });
      await hydrateVoiceoverFromStorage();
      return false;
    }
    const storedPeaks = await loadStoredPeaks(audio.peaksAssetId);
    if (!isCurrentAudio()) return false;
    if (storedPeaks) store.setAnalysis({ peaks: storedPeaks });
    const buffer = payload instanceof ArrayBuffer ? payload : await payload.arrayBuffer();
    if (!isCurrentAudio()) return false;
    const result = await decodeAudioFile(buffer, { formatHint: extensionOf(audio.fileName), mimeType: audio.mimeType,
      onProgress: (stage, progress) => { if (isCurrentAudio()) store.setMedia({ stage, progress }); } });
    if (!isCurrentAudio()) return false;
    const playhead = useEditor.getState().playheadUs;
    installMasterAudio(audio.assetId, result);
    updateMasterAnalysis(result);
    seekTo(playhead);
    await hydrateVoiceoverFromStorage();
    return isCurrentAudio();
  } catch (error) {
    if (isCurrentAudio()) store.setMedia({ state: 'FAILED', stage: 'idle', progress: 0, error: appError('AUDIO_DECODE_FAILED', errorMessage(error)) });
    return false;
  }
}

/* ------------------------ transcription + speech ------------------------ */

/** Generate a reviewable, line-timed transcript without uploading the audio. */
export async function transcribeAudio(model: 'tiny' | 'base', language = 'auto', options: { centre?: boolean; draft?: boolean } = {}): Promise<void> {
  const store = useEditor.getState();
  const controller = reserveGeneration('transcription');
  if (!controller) return;
  const { signal } = controller;
  const epoch = projectEpoch;
  const audioId = store.project.audio?.assetId;
  const isCurrent = () => epoch === projectEpoch && useEditor.getState().project.audio?.assetId === audioId;
  store.setTranscription({ state: 'PREPARING', progress: 0, message: 'Preparing local transcription…', error: null, result: null });
  try {
    if (!audioId || store.audioMissing) throw new Error('Import or relink the original audio track before generating subtitles.');
    if (!getDecodedAudio() && !(await hydrateAudioFromStorage())) throw new Error('The project audio could not be loaded from local storage.');
    if (!isCurrent()) return;
    const audio = getDecodedAudio();
    if (!audio) throw new Error('The project audio is unavailable.');
    const result = await recognizeAudio(audio, { model, language, centre: options.centre }, signal,
      status => { if (isCurrent()) store.setTranscription(status); });
    signal.throwIfAborted();
    if (!isCurrent()) return;
    const latest = useEditor.getState();
    if (options.draft && !latest.project.lyrics.lines.length) {
      latest.setLyricsFromTranscript(result.cues, true);
      store.setTranscription({ state: 'COMPLETE', progress: 1, message: 'Editable lyric video draft ready.', error: null, result: null });
      store.notify({ kind: 'success', title: translate('notice.lyricVideoDraftReady'), detail: translate('notice.reviewUncertainTimingsOrChangeTheTreatmentUnde') });
      await persist();
    } else store.setTranscription({ state: 'COMPLETE', progress: 1,
      message: `Transcript ready · ${result.cues.length} timed ${result.cues.length === 1 ? 'line' : 'lines'}${result.language ? ` · ${result.language}` : ''}`, error: null, result });
  } catch (error) {
    if (!isCurrent()) return;
    if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      store.setTranscription({ state: 'CANCELLED', progress: 0, message: 'Transcription cancelled.', error: null, result: null });
    } else {
      store.setTranscription({ state: 'FAILED', progress: 0, message: 'Transcription did not finish.', error: errorMessage(error), result: null });
      store.notify({ kind: 'error', title: translate('notice.subtitleGenerationFailed'), detail: errorMessage(error) });
    }
  } finally {
    if (activeGeneration?.controller === controller) activeGeneration = null;
  }
}

export function cancelTranscription(): void { stopActiveGeneration('transcription'); }

export async function applyGeneratedTranscript(): Promise<void> {
  const store = useEditor.getState();
  const result = store.transcription.result;
  if (!result || result.cues.length === 0) return;
  store.setLyricsFromTranscript(result.cues);
  store.setTranscription({ state: 'IDLE', progress: 0, message: '', error: null, result: null });
  store.notify({ kind: 'success', title: translate('notice.generatedSubtitlesApplied'), detail: translate('notice.theTranscriptIsASingleUndoableLyricsEditReview') });
  await persist();
}

export function dismissGeneratedTranscript(): void {
  useEditor.getState().setTranscription({ state: 'IDLE', progress: 0, message: '', error: null, result: null });
}

/** Load the generated WAV asset for playback/export after a project is reopened. */
export async function hydrateVoiceoverFromStorage(): Promise<boolean> {
  const store = useEditor.getState();
  const runtimeEpoch = projectEpoch;
  const meta = store.project.voiceover;
  if (!meta) {
    voiceoverAudio = null;
    if (!store.project.audio) store.setAnalysis({ peaks: null, spectrum: null, beatGrid: null });
    store.setVoiceoverJob({ state: 'IDLE', progress: 0, message: '', error: null, available: false });
    syncVoiceoverPlayback();
    return false;
  }
  const isCurrentVoiceover = () => {
    const current = useEditor.getState();
    return projectEpoch === runtimeEpoch && current.project.voiceover?.assetId === meta.assetId;
  };
  if (voiceoverAudio?.assetId === meta.assetId) {
    store.setVoiceoverJob({ state: 'COMPLETE', progress: 1, message: 'Generated voiceover is available locally.', error: null, available: true });
    syncVoiceoverPlayback();
    if (!store.project.audio && !store.peaks) void analyseStandaloneVoiceover(voiceoverAudio, runtimeEpoch);
    return true;
  }

  try {
    const payload = await getAssetPayload(meta.assetId);
    if (!isCurrentVoiceover()) return false;
    if (!payload) {
      store.setVoiceoverJob({ state: 'IDLE', progress: 0, message: 'Generated audio is not stored in this browser. Regenerate it to restore the voiceover.', error: null, available: false });
      syncVoiceoverPlayback();
      return false;
    }
    const buffer = payload instanceof ArrayBuffer ? payload : await payload.arrayBuffer();
    if (!isCurrentVoiceover()) return false;
    const wav = decodeWav(buffer);
    const mono = wav.channels === 1 ? wav.samples : (() => {
      const frames = Math.floor(wav.samples.length / wav.channels);
      const samples = new Float32Array(frames);
      for (let frame = 0; frame < frames; frame += 1) {
        let sum = 0;
        for (let channel = 0; channel < wav.channels; channel += 1) sum += wav.samples[frame * wav.channels + channel] ?? 0;
        samples[frame] = sum / wav.channels;
      }
      return samples;
    })();
    voiceoverAudio = { pcm: mono, sampleRate: wav.sampleRate, assetId: meta.assetId };
    engineVoiceoverAssetId = null;
    store.setVoiceoverJob({ state: 'COMPLETE', progress: 1, message: 'Generated voiceover is available locally.', error: null, available: true });
    syncVoiceoverPlayback();
    if (!useEditor.getState().project.audio) {
      void analyseStandaloneVoiceover(voiceoverAudio, runtimeEpoch);
    }
    return true;
  } catch (error) {
    if (!isCurrentVoiceover()) return false;
    store.setVoiceoverJob({ state: 'FAILED', progress: 0, message: 'Generated voiceover could not be read.', error: error instanceof Error ? error.message : String(error), available: false });
    syncVoiceoverPlayback();
    return false;
  }
}

/** Synthesize and save a voiceover for the currently applied cut. */
export async function generateVoiceover(voiceId: string, options: GenerateVoiceoverOptions = {}): Promise<void> {
  const store = useEditor.getState();
  const controller = reserveGeneration('voiceover');
  if (!controller) return;
  const { signal } = controller;
  const epoch = projectEpoch;
  const audioId = store.project.audio?.assetId;
  const isCurrent = () => projectEpoch === epoch && audioId === useEditor.getState().project.audio?.assetId;
  try {
    const request = voiceoverRequest(store.project, voiceId, options);
    const signature = voiceoverSourceSignature(store.project.lyrics.lines, request);
    const assertSource = () => {
      signal.throwIfAborted();
      const project = useEditor.getState().project;
      if (!isCurrent() || voiceoverSourceSignature(project.lyrics.lines, request) !== signature) {
        throw new Error('Lines or audio changed during speech generation. Generate again for the new cut.');
      }
      return project;
    };
    const voice = await synthesizeVoiceover(request, signal, status => { if (isCurrent()) store.setVoiceoverJob({ ...status, error: null }); });
    const current = assertSource();
    store.setVoiceoverJob({ state: 'SAVING', progress: 0.96, message: 'Saving the WAV locally…', error: null });
    const asset = await prepareVoiceoverAsset(current, voice, signal);
    assertSource();
    await saveAsset(asset.record, asset.payload);
    const next = attachVoiceover(assertSource(), voice, asset.record);
    voiceoverAudio = { pcm: voice.pcm, sampleRate: voice.sampleRate, assetId: asset.record.id };
    const synced = voice.mode === 'sequential';
    store.commit(synced ? 'Generate & sync speech voiceover' : 'Generate speech voiceover', () => next);
    store.setVoiceoverJob({ state: 'COMPLETE', progress: 1, message: synced
      ? `Synced ${voice.lineCount} scenes to local voiceover.` : `Generated speech for ${voice.lineCount} lines.`, error: null, available: true });
    store.notify({ kind: 'success', title: synced ? translate('notice.scenesSyncedToSpeech') : translate('notice.voiceoverGenerated'), detail: translate('notice.pressPlayToReviewItOnTheTimeline') });
    await persist();
  } catch (error) {
    if (!isCurrent()) return;
    if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      store.setVoiceoverJob({ state: 'CANCELLED', progress: 0, message: 'Speech generation cancelled.', error: null });
    } else {
      const meta = useEditor.getState().project.voiceover;
      store.setVoiceoverJob({ state: 'FAILED', progress: 0, message: 'Speech generation did not finish.', error: errorMessage(error), available: !!meta && voiceoverAudio?.assetId === meta.assetId });
      store.notify({ kind: 'error', title: translate('notice.speechGenerationFailed'), detail: errorMessage(error) });
    }
  } finally {
    if (activeGeneration?.controller === controller) activeGeneration = null;
  }
}

export function cancelVoiceoverGeneration(): void { stopActiveGeneration('voiceover'); }

export async function downloadGeneratedVoiceover(): Promise<void> {
  const store = useEditor.getState();
  const meta = store.project.voiceover;
  if (!meta || voiceoverAudio?.assetId !== meta.assetId) {
    store.notify({ kind: 'warning', title: translate('notice.voiceoverAudioIsUnavailable'), detail: translate('notice.regenerateSpeechInThisBrowserToDownloadItsWavF') });
    return;
  }
  // Export the exact stored asset. Re-quantising decoded PCM after reopen
  // can produce different bytes and break project hash-based relinking.
  try {
    const original = await getAssetPayload(meta.assetId);
    if (!original) throw new Error('Stored WAV is missing. Regenerate narration and try again.');
    downloadBlob(original instanceof Blob ? original : new Blob([original], { type: 'audio/wav' }), meta.fileName);
  } catch (error) {
    store.notify({ kind: 'error', title: translate('notice.couldNotDownloadNarration'), detail: error instanceof Error ? error.message : String(error) });
  }
}

export async function removeGeneratedVoiceover(): Promise<void> {
  const store = useEditor.getState();
  const removed = store.project.voiceover;
  if (!removed) return;
  const hasSong = store.project.audio !== null;
  store.commit('Remove generated voiceover', (project) => ({ ...project, voiceover: null }));
  if (voiceoverAudio?.assetId === removed.assetId) voiceoverAudio = null;
  if (!hasSong) store.setAnalysis({ peaks: null, spectrum: null, beatGrid: null });
  store.setVoiceoverJob({ state: 'IDLE', progress: 0, message: '', error: null, available: false });
  syncVoiceoverPlayback();
  await persist();
}

/* ------------------------------- draft build ---------------------------- */

export async function buildProductionDraft(request: DraftRequest, options: {
  signal: AbortSignal;
  report: (progress: DraftProgress) => void;
}): Promise<void> {
  const store = useEditor.getState();
  if (activeDraft || activeGeneration || trackIsLoading(store.media.state) || isRenderInProgress(store.render.state)) {
    throw new Error('Wait for the current import, generation or render to finish before building a draft.');
  }
  options.signal.throwIfAborted();
  const base = store.project;
  const epoch = projectEpoch;
  const controller = new AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort(options.signal.reason);
  options.signal.addEventListener('abort', cancel, { once: true });
  activeDraft = controller;
  const unsubscribe = useEditor.subscribe(state => {
    if (state.project !== base || trackIsLoading(state.media.state)) {
      controller.abort(new Error('The project or original track changed while building. Start again from the current cut.'));
    }
  });
  let staged: Awaited<ReturnType<typeof stageProductionDraft>> | undefined;
  let artworkInstalled = false;
  try {
    staged = await stageProductionDraft(base, request, { signal,
      report: progress => { if (!signal.aborted) options.report(progress); }, loadedSong: getDecodedAudio(), spectrum: store.spectrum });
    signal.throwIfAborted();
    if (projectEpoch !== epoch || useEditor.getState().project !== base) throw new Error('The project changed while building. No draft was applied.');
    const { cut, master, voice, music, artwork, notes } = staged;
    // All input, generation, validation and asset writes succeeded. Commit the
    // candidate once; the existing editor history owns the inverse and redo.
    if (master && cut.audio) installMasterAudio(cut.audio.assetId, master);
    if (voice && cut.voiceover) voiceoverAudio = { pcm: voice.pcm, sampleRate: voice.sampleRate, assetId: cut.voiceover.assetId };
    if (music) cacheAudioCuePcm(music.record.id, music.audio);
    engine?.pause();
    unsubscribe();
    store.commit('Build draft', () => cut);
    if (master) updateMasterAnalysis(master);
    else if (store.media.error && (!cut.audio || getDecodedAudio())) {
      store.setMedia({ state: cut.audio ? 'READY' : 'IDLE', stage: 'idle', progress: cut.audio ? 1 : 0, error: null });
    }
    if (artwork) {
      cacheImageAsset(artwork.record.id, artwork.image);
      artworkInstalled = true;
    }
    if (request.source.kind !== 'current') {
      if (request.source.kind === 'song') dismissGeneratedTranscript();
      store.stopTapSync();
      store.setSelection(cut.lyrics.lines[0] ? [cut.lyrics.lines[0].id] : []);
      clearLoopRegion();
      const first = cut.lyrics.lines[0];
      if (first) seekTo(lyricCompositionTime(cut, first.start + Math.min(usFromMs(400), (first.end - first.start) / 3)));
    }
    void hydrateImagesFromStorage();
    store.notify({ kind: 'success', title: translate('notice.draftReadyToReview'), detail: notes.join(' ') || translate('notice.reviewTimingExport') });
    void persist();
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw error;
  } finally {
    unsubscribe();
    options.signal.removeEventListener('abort', cancel);
    if (activeDraft === controller) activeDraft = null;
    if (staged?.artwork && !artworkInstalled) releaseImage(staged.artwork.image);
  }
}

/* ------------------------------- playback ------------------------------- */

export async function togglePlayback(): Promise<void> {
  const store = useEditor.getState();
  const player = ensureEngine();
  if (store.project.audio) {
    if (!getDecodedAudio()) {
      const ok = await hydrateAudioFromStorage();
      if (!ok) return;
    }
  } else {
    if (store.project.voiceover && !voiceoverAudio) {
      await hydrateVoiceoverFromStorage();
    }
    if (store.project.lyrics.lines.length === 0 && !store.project.voiceover) {
      store.notify({
        kind: 'warning',
        title: translate('notice.nothingOnTheTimelineYet'),
        detail: translate('notice.importAudioPasteAScriptOrLoadAVideoAsCodeTempl')
      });
      return;
    }
  }
  syncVoiceoverPlayback();
  const started = await player.toggle();
  if (!started && player.currentState === 'blocked') {
    store.setMedia({ ...store.media, error: appError('AUDIOCONTEXT_BLOCKED') });
  }
}

export function pausePlayback(): void {
  if (engine?.currentState !== 'playing') return;
  engine.pause();
  useEditor.getState().setPlayhead(engine.positionUs);
}

export function seekTo(timeUs: number): void {
  const store = useEditor.getState();
  const player = ensureEngine();
  player.setVirtualDuration(timelineDurationUs());
  const clamped = Math.max(0, Math.min(timelineDurationUs(), timeUs));
  player.seek(clamped);
  store.setPlayhead(clamped);
}

export function nudgePlayhead(deltaUs: number): void {
  const store = useEditor.getState();
  const next = Math.max(0, store.playheadUs + deltaUs);
  seekTo(next);
}

export function setLoopRegion(startUs: number, endUs: number): void {
  const store = useEditor.getState();
  store.setLoop({ startUs, endUs });
  ensureEngine().setLoop({ startUs, endUs });
}

export function clearLoopRegion(): void {
  useEditor.getState().setLoop(null);
  ensureEngine().setLoop(null);
}

export function setPlaybackRate(rate: number): void {
  ensureEngine().setRate(rate);
}

/* -------------------------------- export -------------------------------- */

export function buildCurrentScene(pixelRatio = 1) {
  const state = useEditor.getState();
  const measure = createMeasureFn(state.project.design.typography.fontStack);
  const scene = buildScene(state.project, {
    spectrum: state.spectrum,
    beatGrid: state.beatGrid,
    reduceMotion: state.reduceMotion,
    assets: { images: new Map(sceneImages) },
    pixelRatio,
    durationUs: null
  });
  return { scene, measure };
}

/** Resolve the same local images and typefaces used by delivery, with no encoder or audio requirement. */
export async function prepareFrameReview(project: Project, signal: AbortSignal) {
  const epoch = projectEpoch;
  const checkCurrent = () => {
    signal.throwIfAborted();
    if (epoch !== projectEpoch || useEditor.getState().project !== project) throw new Error('The cut changed. Reopen frame review to refresh it.');
  };
  checkCurrent();
  await hydrateImagesFromStorage();
  checkCurrent();
  const result = buildCurrentScene();
  await prepareSceneFonts(result.scene);
  checkCurrent();
  return result;
}

async function resolveAudioForExport(placements: AudioPlacement[], signal: AbortSignal): Promise<AudioLayerInput[]> {
  const cues = new Map<string, Pick<AudioLayerInput, 'samples' | 'sampleRate' | 'channels'>>();
  const layers: AudioLayerInput[] = [];
  for (const placement of placements) {
    const { assetId, fileName, kind } = placement;
    signal.throwIfAborted();
    try {
      let pcm: Pick<AudioLayerInput, 'samples' | 'sampleRate' | 'channels'> | undefined;
      const master = kind === 'song' ? getDecodedAudio() : null;
      if (master) pcm = { samples: master.interleaved, sampleRate: master.sampleRate, channels: master.channels };
      if (kind === 'narration' && voiceoverAudio?.assetId === assetId) {
        pcm = { samples: voiceoverAudio.pcm, sampleRate: voiceoverAudio.sampleRate, channels: 1 };
      }
      if (kind === 'cue') {
        pcm = cues.get(assetId);
        const cached = audioCuePcmCache.get(assetId);
        if (!pcm && cached) pcm = { samples: cached.interleaved, sampleRate: cached.sampleRate, channels: cached.channels };
        if (!pcm) {
          const payload = await getAssetPayload(assetId);
          if (!payload) throw new Error('File is not saved in this browser.');
          const decodedCue = await decodeAudioFile(payload instanceof ArrayBuffer ? payload : await payload.arrayBuffer(), {
            signal, formatHint: extensionOf(fileName), withSpectrum: false
          });
          pcm = { samples: decodedCue.interleaved, sampleRate: decodedCue.sampleRate, channels: decodedCue.channels };
        }
        cues.set(assetId, pcm);
      }
      if (!pcm?.samples.length || !await hasAsset(assetId)) throw new Error('File is not saved in this browser.');
      layers.push({ ...placement, ...pcm });
    } catch (error) {
      signal.throwIfAborted();
      throw new ExportError(`Could not use “${fileName}”: ${errorMessage(error)} Restore the media or explicitly disable this audio before rendering.`, 'MISSING_RENDER_MEDIA');
    }
  }
  return layers;
}

export async function runExport(plan: DeliveryPlan, options: { separateWav: boolean; kind?: 'video' | 'proof' }): Promise<void> {
  const store = useEditor.getState();
  if (exportController || activeDraft || activeTransfer || isRenderInProgress(store.render.state)) return;
  const { project, settings, frames } = plan;
  if (store.project !== project) return; // Never deliver a plan from an older snapshot.
  const kind = options.kind ?? 'video';
  const edge = getEdgeClient();
  const controller = new AbortController();
  exportController = controller;
  const signal = controller.signal;
  const ownsExport = () => exportController === controller && useEditor.getState().project.id === project.id;
  const checkCurrent = () => {
    signal.throwIfAborted();
    if (!ownsExport() || useEditor.getState().project !== project) throw new ExportError('The cut changed. Check your settings and render it again.', 'CANCELLED');
  };
  const unsubscribe = useEditor.subscribe(state => {
    if (state.project !== project) controller.abort();
  });
  releaseExportLater();
  store.setRender({ kind, state: 'QUEUED', progress: 0, framesDone: 0, framesTotal: 0, etaSeconds: 0, error: null, result: null });
  let pendingOutput: Awaited<ReturnType<typeof exportVideo>> | null = null;
  try {
    if (plan.placements.length && !plan.audio && !options.separateWav) {
      throw new ExportError('Enable the separate WAV option in Export, or switch to a browser that can encode audio for this MP4.', 'MP4_AUDIO_UNAVAILABLE');
    }
    if (project.audio && !getDecodedAudio()) await hydrateAudioFromStorage();
    if (plan.placements.some(p => p.kind === 'narration') && voiceoverAudio?.assetId !== project.voiceover?.assetId) await hydrateVoiceoverFromStorage();
    await hydrateImagesFromStorage();
    checkCurrent();
    const blocker = productionRenderBlocker(project, { audioMissing: !getDecodedAudio(),
      voiceoverAvailable: !!voiceoverAudio && voiceoverAudio.assetId === project.voiceover?.assetId,
      startUs: frames.startUs, endUs: frames.endUs });
    if (blocker) {
      store.setRender({ state: 'FAILED', error: appError(blocker) });
      edge.track('export_failed', { bucket: blocker, outcome: 'failure' });
      return;
    }
    for (const id of collectPlacedArtwork(project)) {
      if (!sceneImages.has(id) || !await hasAsset(id)) {
        throw new ExportError('Artwork used by this cut is missing or unreadable. Open a backup with media, or replace/remove the missing image before rendering.', 'MISSING_RENDER_MEDIA');
      }
    }
    const layers = await resolveAudioForExport(plan.placements, signal);
    checkCurrent();
    const mixer = layers.length > 0 ? createAudioMixer({ layers, sampleRate: plan.sampleRate, channels: plan.channels,
      rangeStartUs: frames.startUs, rangeEndUs: frames.endUs, ducking: project.audioBuses.music.ducking }) : null;
    const separate = mixer && !plan.audio ? await encodeWavBlocks(mixer, plan.sampleRate, plan.channels, signal) : null;
    checkCurrent();
    const { scene, measure } = buildCurrentScene();
    edge.track('export_started', { bucket: `${settings.width}x${settings.height}` });
    const output = pendingOutput = await exportVideo({
      scene, measure, frames, signal,
      audio: plan.audio ? mixer : null, sampleRate: plan.sampleRate, channels: plan.channels, audioCodec: plan.audio?.codec ?? null,
      codec: settings.codec, videoPlan: plan.video, width: settings.width, height: settings.height,
      videoBitrate: settings.videoBitrate, audioBitrate: settings.audioBitrate,
      onProgress: progress => {
        if (!ownsExport() || signal.aborted) return;
        store.setRender({ state: progress.state, progress: progress.framesTotal ? progress.framesDone / progress.framesTotal : 0,
          framesDone: progress.framesDone, framesTotal: progress.framesTotal, etaSeconds: Math.round(progress.etaSeconds), error: null });
      }
    });
    checkCurrent();
    const suffix = kind === 'proof' ? `-proof-f${frames.firstFrame}` : '';
    const fileName = settings.fileName.trim() ? sanitizeFileName(settings.fileName.trim(), 'lyric-video') + suffix + '.mp4'
      : suggestedFileName(project, suffix + '.mp4');
    const result = { ...output, fileName, format: plan.format, startUs: frames.startUs, endUs: frames.endUs,
      sidecar: separate ? { blob: separate, fileName: fileName.replace(/\.mp4$/, '.wav') } : null };
    store.setRender({ state: 'COMPLETE', progress: 1, result, error: null });
    pendingOutput = null;
    downloadBlob(output.blob, fileName);
    if (result.sidecar) downloadBlob(result.sidecar.blob, result.sidecar.fileName);
    edge.track('export_completed', { bucket: `${settings.width}x${settings.height}`, outcome: 'success' });
    store.notify({ kind: 'success', title: kind === 'proof' ? translate('notice.proofComplete') : translate('notice.exportComplete'), detail: translate('notice.renderSummary', { format: plan.format, frames: output.frames }) });
  } catch (error) {
    if (signal.aborted || (error instanceof ExportError && error.code === 'CANCELLED')) {
      if (pendingOutput) { await pendingOutput.release(); pendingOutput = null; }
      if (ownsExport()) store.setRender({ state: 'CANCELLED', error: appError('CANCELLED') });
      return;
    }
    const code: ErrorCode = error instanceof ExportError ? error.code : 'ENCODER_FAILED';
    store.setRender({ state: 'FAILED', error: appError(code, errorMessage(error)) });
    edge.track('export_failed', { bucket: code, outcome: 'failure' });
  } finally {
    unsubscribe();
    if (pendingOutput) await pendingOutput.release();
    if (exportController === controller) exportController = null;
  }
}

export function cancelExport(): void {
  exportController?.abort();
}

export function downloadExportResult(): void {
  const result = useEditor.getState().render.result;
  if (!result) return;
  downloadBlob(result.blob, result.fileName);
  if (result.sidecar) downloadBlob(result.sidecar.blob, result.sidecar.fileName);
}

/* ------------------------------- file I/O ------------------------------- */

export function downloadText(content: string, fileName: string, mimeType: string): void {
  downloadBlob(new Blob([content], { type: mimeType }), fileName);
}

export function exportSubtitle(format: SubtitleFormat): void {
  const store = useEditor.getState();
  const project = store.project;
  const isCutCaption = format === 'srt' || format === 'vtt';
  const frames = planVideoFrames(exportSettingsForTimeline(project.export, projectTimelineDurationUs(project)));
  const content = isCutCaption ? serialiseCutCaptions(project, format, frames) : serialiseSubtitle(project, format);
  downloadText(content, suggestedFileName(project, (isCutCaption ? '-cut' : '') + subtitleExtension(format)), 'text/plain;charset=utf-8');
  store.notify({ kind: 'success', title: translate('notice.exportedFormat', { format: format.toUpperCase() }) });
  getEdgeClient().track('subtitle_exported', { bucket: format });
}

export function exportVideoSpecFile(): void {
  const store = useEditor.getState();
  const content = serialiseVideoSpec(store.project);
  downloadText(content, suggestedFileName(store.project, '.spec.json'), 'application/json;charset=utf-8');
  store.notify({
    kind: 'success',
    title: translate('notice.videoSpecExported'),
    detail: translate('notice.declarativeJsonSavedEditItInAnyCodeEditorCommi')
  });
}

export function importVideoSpecText(text: string, label = 'Import video spec', narrate = false): boolean {
  const store = useEditor.getState();
  const parsed = parseVideoSpecJson(text);
  if (!parsed.ok || !parsed.spec) {
    const first = parsed.issues[0];
    store.notify({
      kind: 'error',
      title: translate('notice.invalidVideoSpec'),
      detail: first ? `${first.path}${first.line ? ` (line ${first.line})` : ''}: ${first.message}` : translate('notice.validateSpecFailed')
    });
    return false;
  }
  engine?.pause();
  const spec = parsed.spec;
  // Resolve the combined action from this draft, never the displaced project's voice hint.
  const voice = {
    ...spec.voice,
    voiceId: bundledVoice(spec.voice?.voiceId),
    voiceIdB: spec.scenes.some(scene => scene.speaker === 'B')
      ? bundledVoice(spec.voice?.voiceIdB, DEFAULT_VOICE_B) : spec.voice?.voiceIdB,
    pauseMs: spec.voice?.pauseMs ?? 300
  };
  store.applyVideoSpec(narrate ? { ...spec, voice } : spec, { label, resetPlayhead: true });
  seekTo(useEditor.getState().playheadUs);
  void hydrateImagesFromStorage();
  store.notify({
    kind: 'success',
    title: translate('notice.videoSpecApplied'),
    detail: translate(parsed.spec.scenes.length === 1 ? 'notice.scenesCompiledOne' : 'notice.scenesCompiledMany', { n: parsed.spec.scenes.length })
  });
  void persist();
  if (narrate) void generateVoiceover(voice.voiceId, { mode: 'sequential', pauseMs: voice.pauseMs, voiceIdB: voice.voiceIdB });
  return true;
}

export async function exportProjectFile(): Promise<void> {
  const store = useEditor.getState();
  const project = store.project;
  const referenced = (await Promise.all([...collectProjectAssetIds(project)].map(id => getAsset(id))))
    .flatMap(asset => asset ? [asset.record] : []);
  const file = buildProjectFile(project, referenced);
  downloadText(serialiseProjectFile(file), suggestedFileName(project, '.vidlyricsproject'), 'application/json');
  store.notify({
    kind: 'info',
    title: translate('notice.projectExported'),
    detail: translate('notice.thisJsonOnlyCopyDoesNotEmbedMediaKeepYourOrigi')
  });
  getEdgeClient().track('project_exported');
}

export async function exportPortableProject(): Promise<void> {
  const project = useEditor.getState().project;
  const task = beginProjectTransfer('export');
  if (!task) return;
  try {
    const bundle = await writeProjectBundle(project, getAsset, task.report, task.signal);
    task.signal.throwIfAborted();
    downloadBlob(bundle, suggestedFileName(project, BUNDLE_EXTENSION));
    useEditor.getState().notify({ kind: 'success', title: translate('notice.portableProjectDownloaded'),
      detail: translate('notice.thisCopyIncludesTheEditableCutAndItsMediaItHas') });
  } catch (error) {
    if (!task.signal.aborted) useEditor.getState().notify({ kind: 'error', title: translate('notice.couldNotSaveThePortableProject'), detail: errorMessage(error) });
  } finally { task.finish(); }
}

/** Decode before publication so verified bytes from another device cannot replace the cut with unusable media. */
async function preflightPortableMedia(project: Project, assets: readonly PortableAsset[], signal: AbortSignal, report: (message: string) => void) {
  let master: DecodeResult | null = null;
  for (const { record, payload } of assets) {
    signal.throwIfAborted();
    report(`Checking that this browser can read ${record.fileName || record.kind}…`);
    const blob = payload instanceof Blob ? payload : new Blob([payload], { type: record.mimeType });
    try {
      if (record.kind === 'image') {
        const image = await decodeImageBlob(blob);
        releaseImage(image);
      } else {
        const masterMeta = project.audio?.assetId === record.id ? project.audio : null;
        // A WAV can be referenced in more than one role. Check narration's dedicated reader as well.
        const isVoice = record.id === project.voiceover?.assetId;
        if (isVoice && !decodeWav(await blob.arrayBuffer()).samples.length) throw new Error('Empty narration WAV.');
        if (!isVoice || masterMeta || project.audioCues.some(cue => cue.assetId === record.id)) {
          const result = await decodeAudioFile(await blob.arrayBuffer(), { signal, withSpectrum: !!masterMeta,
            formatHint: extensionOf(masterMeta?.fileName ?? record.fileName), mimeType: masterMeta?.mimeType ?? record.mimeType });
          if (!result.pcm.length) throw new Error('Empty audio track.');
          if (masterMeta) master = result;
        }
      }
    } catch (error) {
      signal.throwIfAborted();
      throw new Error(`This browser cannot read ${record.fileName || record.kind}. Replace that media and save a new portable project. ${errorMessage(error)}`);
    }
  }
  return master;
}

async function activateLocalProject(local: LocalProject, master?: DecodeResult | null): Promise<void> {
  resetProjectRuntime();
  const store = useEditor.getState();
  store.replaceProject(local.project, { audioMissing: local.audioMissing, checkpoint: local });
  if (master && local.project.audio) {
    installMasterAudio(local.project.audio.assetId, master);
    updateMasterAnalysis(master);
    seekTo(local.project.ui.lastPlayheadUs);
  } else if (!local.audioMissing && local.project.audio) {
    await hydrateAudioFromStorage();
  }
  if (useEditor.getState().project.id !== local.project.id) return;
  if (local.audioMissing) store.setMedia({ state: 'IDLE', stage: 'idle', progress: 0, error: appError('IMPORT_MISSING_ASSET') });
  await Promise.all([hydrateImagesFromStorage(), hydrateVoiceoverFromStorage()]);
}

export async function importProjectFile(file: File): Promise<boolean> {
  const base = useEditor.getState().project;
  const task = beginProjectTransfer('import');
  if (!task) return false;
  const unsubscribe = useEditor.subscribe(state => {
    if (state.project !== base || isRenderInProgress(state.render.state) || trackIsLoading(state.media.state)) {
      task.controller.abort(new Error('The current cut changed. Open the file again when you are ready.'));
    }
  });
  try {
    const portable = extensionOf(file.name) === BUNDLE_EXTENSION.slice(1) || await isProjectBundle(file);
    task.signal.throwIfAborted();
    let source: Project;
    let assets: readonly PortableAsset[] = [];
    let master: DecodeResult | null = null;
    let migratedVersion: number | null = null;
    if (portable) {
      ({ project: source, assets } = await readProjectBundle(file, task.report, task.signal));
      master = await preflightPortableMedia(source, assets, task.signal, task.report);
    } else {
      if (file.size > 24 * 1024 * 1024) throw new Error('This project JSON is too large.');
      const text = await file.text();
      task.signal.throwIfAborted();
      if (isVideoSpecJson(text)) {
        unsubscribe();
        task.finish();
        return importVideoSpecText(text, `Import ${sanitizeFileName(file.name, 'spec.json')}`);
      }
      const { project, report } = loadProjectJson(JSON.parse(text));
      source = project;
      if (report.steps.length) migratedVersion = report.fromVersion;
    }
    if (!await flushBeforeLeaving(base.id)) return false;
    task.signal.throwIfAborted();
    task.report('Saving a separate editable copy…');
    const local = await queueProjectWrite(() => saveProjectCopy(source, assets, task.signal));
    task.signal.throwIfAborted();
    unsubscribe();
    task.finish();
    await activateLocalProject(local, master);
    useEditor.getState().notify({ kind: 'success', title: portable ? translate('notice.portableProjectOpened') : translate('notice.projectOpened'),
      detail: translate(migratedVersion === null ? 'notice.savedCopyPlain' : 'notice.savedCopyMigrated', migratedVersion === null ? undefined : { version: migratedVersion }) });
    getEdgeClient().track('project_imported');
    return true;
  } catch (error) {
    if (task.signal.reason?.name !== 'AbortError') useEditor.getState().notify({ kind: 'error', title: translate('notice.couldNotOpenThatProject'),
      detail: error instanceof StorageQuotaError ? translate('notice.browserStorageIsFullYourCurrentEditIsUnchanged') : errorMessage(error) });
    return false;
  } finally { unsubscribe(); task.finish(); }
}

/* ------------------------------ project switching ----------------------------- */

export async function openSongDemo(): Promise<boolean> {
  const task = beginProjectTransfer('import');
  if (!task) return false;
  const baseId = useEditor.getState().project.id;
  try {
    task.report('Preparing the demo song, lyrics and artwork locally…');
    const { prepareSongDemo } = await import('./songDemo');
    const demo = await prepareSongDemo(task.signal);
    if (!await flushBeforeLeaving(baseId)) return false;
    const base = useEditor.getState().project;
    const saved = await queueProjectWrite(() => saveProjectCopy(demo.project, demo.assets, task.signal));
    const current = useEditor.getState();
    if (base !== current.project || current.dirty || task.signal.aborted) {
      current.notify({ kind: 'info', title: translate('notice.songDemoSavedInProjects'), detail: translate('notice.theActiveCutWasLeftOpenBecauseItChanged') });
      return false;
    }
    task.finish();
    await activateLocalProject(saved, demo.master);
    useEditor.getState().notify({ kind: 'success', title: translate('notice.songDemoReady'), detail: translate('notice.playTheTrackAdjustALineInTimingThenExportYourO') });
    return true;
  } catch (error) {
    if (!task.signal.aborted) useEditor.getState().notify({ kind: 'error', title: translate('notice.couldNotOpenTheSongDemo'), detail: errorMessage(error) });
    return false;
  } finally { task.finish(); }
}

export async function startNewProject(): Promise<boolean> {
  const task = beginProjectTransfer('import');
  if (!task) return false;
  try {
    if (!await flushBeforeLeaving() || useEditor.getState().dirty || task.signal.aborted) return false;
    task.finish();
    resetProjectRuntime();
    useEditor.getState().newProject();
    return true;
  } finally { task.finish(); }
}

export async function loadStoredProject(id: string): Promise<boolean> {
  const baseId = useEditor.getState().project.id;
  const task = beginProjectTransfer('import');
  if (!task) return false;
  try {
    if (!await flushBeforeLeaving(baseId)) return false;
    const loaded = await loadProject(id);
    if (!loaded) throw new Error('It may have been deleted in another tab.');
    // Don't discard edits made during the database read or reload a now-stale
    // checkpoint for the project that is already active.
    const current = useEditor.getState();
    if (current.project.id !== baseId || current.dirty || task.signal.aborted) return false;
    task.finish();
    await activateLocalProject(loaded);
    return true;
  } catch (error) {
    useEditor.getState().notify({ kind: 'error', title: translate('notice.couldNotOpenProject'), detail: errorMessage(error) });
    return false;
  } finally { task.finish(); }
}

/** Called only after the user explicitly agrees to discard the rejected edit. */
export async function reopenSavedProject(): Promise<boolean> {
  const base = useEditor.getState();
  if (!base.saveIssue) return false;
  const task = beginProjectTransfer('import');
  if (!task) return false;
  try {
    const loaded = await loadProject(base.project.id);
    if (!loaded) throw new Error('There is no saved copy of this project in this browser. Save this edit as a separate copy or download a backup.');
    if (task.signal.aborted || useEditor.getState().project !== base.project) return false;
    task.finish();
    await activateLocalProject(loaded);
    return true;
  } catch (error) {
    useEditor.getState().notify({ kind: 'error', title: translate('notice.couldNotReopenTheSavedCut'), detail: errorMessage(error) });
    return false;
  } finally { task.finish(); }
}

/** Previous snapshots and edits rejected by the revision guard never overwrite a project. */
export async function openRecoveryCopy(previousId?: string): Promise<boolean> {
  const task = beginProjectTransfer('import');
  if (!task) return false;
  const base = useEditor.getState().project;
  try {
    if (previousId && !await flushBeforeLeaving(base.id)) return false;
    const source = previousId ? await loadPreviousProject(previousId) : base;
    if (!source) throw new Error('No previous revision is available.');
    const label = previousId ? 'previous revision' : 'recovered edit';
    const copy = { ...source, meta: { ...source.meta, title: `${source.meta.title || 'Untitled project'} (${label})`.slice(0, 300) } };
    const local = await queueProjectWrite(() => saveProjectCopy(copy, [], task.signal));
    if (useEditor.getState().project !== base || task.signal.aborted) {
      useEditor.getState().notify({ kind: 'info', title: translate('notice.recoveryCopySavedInProjects'), detail: translate('notice.theActiveCutChangedAndWasLeftOpen') });
      return false;
    }
    task.finish();
    await activateLocalProject(local);
    useEditor.getState().notify({ kind: 'success', title: translate('notice.recoveryCopyOpened'), detail: translate('notice.theOriginalProjectWasNotChanged') });
    return true;
  } catch (error) {
    useEditor.getState().notify({ kind: 'error', title: translate('notice.couldNotSaveARecoveryCopy'), detail: errorMessage(error) });
    return false;
  } finally { task.finish(); }
}

export async function removeStoredProject(id: string, revision: string): Promise<boolean> {
  const task = beginProjectTransfer('import');
  if (!task) return false;
  try {
    await queueProjectWrite(async () => {
      task.signal.throwIfAborted();
      await deleteProject(id, revision);
      if (useEditor.getState().project.id === id) {
        task.finish();
        resetProjectRuntime();
        useEditor.getState().newProject();
      }
    });
    return true;
  } catch (error) {
    useEditor.getState().notify({ kind: 'error', title: translate('notice.projectDeletionFailed'), detail: errorMessage(error) });
    return false;
  } finally { task.finish(); }
}

/** Total timeline duration for the active editor project. */
export function timelineDurationUs(): number {
  return projectTimelineDurationUs(useEditor.getState().project);
}

/** The applied cut stays in the SPA store while its runtime media is released. */
export function resumeSession(): void {
  if (useEditor.getState().project.audio) void hydrateAudioFromStorage();
  else void hydrateVoiceoverFromStorage();
  void hydrateImagesFromStorage();
  void hydrateAudioCuesFromStorage();
}

export function disposeSession(): void {
  resetProjectRuntime();
  useEditor.getState().setPlaying(false);
}

export async function storageSummary() {
  return estimateStorage();
}

export { newId };
