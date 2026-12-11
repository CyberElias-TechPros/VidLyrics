import { serialisePeaks, type PeakData } from '../core/audio/peaks';
import { voiceoverSourceSignature } from '../core/audio/voiceover';
import { appError } from '../core/errors';
import { suggestedFileName } from '../core/export/subtitles';
import { applyMeasuredVoiceoverCues } from '../core/lyrics/script';
import { newId } from '../core/project/factory';
import { projectTimelineDurationUs } from '../core/project/production';
import type { AssetRecord, AudioCue, AudioCueRole, AudioMeta, Project } from '../core/types';
import { extensionOf, IMAGE_EXTENSIONS, sanitizeFileName, sha256Hex, validateAudioDuration, validateAudioFile } from '../core/validation/files';
import { decodeAudioFile, DecodeError, type DecodeOptions } from './audio/decode';
import { encodeWav } from './export/encoder';
import type { GeneratedVoiceover } from './generation';

export interface PreparedAsset {
  record: AssetRecord;
  payload: Blob | ArrayBuffer;
}

export async function prepareAudioAsset(file: File, options: Pick<DecodeOptions, 'signal' | 'onProgress'> & {
  preloaded?: { buffer: ArrayBuffer; contentHash: string };
} = {}) {
  const { signal, preloaded, onProgress } = options;
  const check = validateAudioFile(file.name, file.type, file.size);
  if (!check.ok) {
    const code = check.errorCode ?? 'AUDIO_DECODE_FAILED';
    throw new DecodeError(appError(code).title, code);
  }
  signal?.throwIfAborted();
  const payload = preloaded?.buffer ?? await file.arrayBuffer();
  signal?.throwIfAborted();
  const contentHash = preloaded?.contentHash ?? await sha256Hex(payload);
  signal?.throwIfAborted();
  const audio = await decodeAudioFile(payload, { signal, formatHint: extensionOf(file.name), mimeType: file.type, onProgress });
  signal?.throwIfAborted();
  const duration = validateAudioDuration(audio.durationUs);
  if (!duration.ok) {
    const code = duration.errorCode ?? 'AUDIO_DECODE_FAILED';
    throw new DecodeError(appError(code).title, code);
  }
  const record: AssetRecord = {
    id: `aud_${contentHash.slice(0, 24)}`, kind: 'audio', fileName: sanitizeFileName(file.name),
    mimeType: file.type || 'audio/mpeg', bytes: file.size, contentHash, createdAt: Date.now()
  };
  return { record, payload, audio, warning: duration.warning ?? check.warning };
}

export type PreparedAudio = Awaited<ReturnType<typeof prepareAudioAsset>>;

export async function prepareMasterTrack(prepared: PreparedAudio, previous: AudioMeta | null) {
  const { record, audio } = prepared;
  const payload = new Blob([JSON.stringify(serialisePeaks(audio.peaks))], { type: 'application/json' });
  const peaks: PreparedAsset = {
    record: { ...record, id: `pk_${record.contentHash.slice(0, 24)}`, kind: 'peaks', mimeType: payload.type, bytes: payload.size,
      contentHash: await sha256Hex(await payload.arrayBuffer()) },
    payload
  };
  const meta: AudioMeta = {
    assetId: record.id, fileName: record.fileName, mimeType: record.mimeType, bytes: record.bytes,
    durationUs: audio.durationUs, sampleRate: audio.sampleRate, channels: audio.channels,
    peaksAssetId: peaks.record.id, contentHash: record.contentHash,
    ...(previous?.contentHash === record.contentHash && previous.energyMap ? { energyMap: previous.energyMap } : {})
  };
  return { meta, peaks };
}

function compactAudioWaveform(peaks: PeakData, count = 192): number[] {
  return Array.from({ length: count }, (_, bucket) => {
    const first = Math.floor(bucket * peaks.buckets / count);
    const last = Math.min(peaks.buckets, Math.max(first + 1, Math.floor((bucket + 1) * peaks.buckets / count)));
    let amplitude = 0;
    for (let index = first; index < last; index += 1) {
      const offset = index * 3;
      amplitude = Math.max(amplitude, Math.abs(peaks.data[offset] ?? 0), Math.abs(peaks.data[offset + 1] ?? 0));
    }
    return Math.min(1, amplitude / Math.max(peaks.peakAmplitude, 0.001));
  });
}

export function createAudioCue(prepared: PreparedAudio, role: AudioCueRole, startUs: number, durationLimitUs = Infinity, gain = 1): AudioCue {
  const { record, audio } = prepared;
  const durationUs = Math.min(durationLimitUs, audio.durationUs);
  return {
    id: newId('cue'), assetId: record.id, fileName: record.fileName, role, startUs: Math.max(0, startUs), durationUs,
    sourceInUs: 0, sourceOutUs: durationUs, gain, fadeInUs: 0, fadeOutUs: 0, loop: false, enabled: true,
    waveform: compactAudioWaveform(audio.peaks), waveformDurationUs: audio.durationUs
  };
}

export async function decodeImageBlob(blob: Blob): Promise<CanvasImageSource> {
  if (typeof createImageBitmap === 'function') return await createImageBitmap(blob);
  return await new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not decode that image file.')); };
    img.src = url;
  });
}

export function releaseImage(source: CanvasImageSource): void {
  if ('close' in source && typeof source.close === 'function') source.close();
}

export async function prepareImageAsset(file: File, signal?: AbortSignal) {
  if (!file.type.startsWith('image/') && !IMAGE_EXTENSIONS.includes(extensionOf(file.name))) {
    throw new Error('Choose a PNG, JPEG, WebP, AVIF or GIF image.');
  }
  if (!file.size || file.size > 25 * 1024 * 1024) throw new Error('Choose a non-empty image smaller than 25 MB.');
  signal?.throwIfAborted();
  const payload = new Blob([await file.arrayBuffer()], { type: file.type || 'image/png' });
  const contentHash = await sha256Hex(await payload.arrayBuffer());
  signal?.throwIfAborted();
  const record: AssetRecord = {
    id: `img_${contentHash.slice(0, 24)}`, kind: 'image', fileName: sanitizeFileName(file.name, 'background.png'),
    mimeType: payload.type, bytes: file.size, contentHash, createdAt: Date.now()
  };
  const image = await decodeImageBlob(payload);
  if (signal?.aborted) { releaseImage(image); signal.throwIfAborted(); }
  return { record, payload, image };
}

export async function prepareVoiceoverAsset(project: Project, voice: GeneratedVoiceover, signal: AbortSignal): Promise<PreparedAsset> {
  signal.throwIfAborted();
  const payload = encodeWav(voice.pcm, voice.sampleRate, 1);
  const contentHash = await sha256Hex(await payload.arrayBuffer());
  signal.throwIfAborted();
  return { record: {
    id: `vo_${contentHash.slice(0, 24)}`, kind: 'audio', fileName: suggestedFileName(project, '-voiceover.wav'),
    mimeType: 'audio/wav', bytes: payload.size, contentHash, createdAt: Date.now()
  }, payload };
}

export function attachVoiceover(project: Project, voice: GeneratedVoiceover, record: AssetRecord, mix = project.voiceover): Project {
  const { mode, pauseMs, voiceId, voiceIdB, durationUs, sampleRate } = voice;
  const synced = mode === 'sequential' ? applyMeasuredVoiceoverCues(project.lyrics.lines, voice.cues, { pauseMs }) : null;
  const lines = synced?.lines ?? project.lyrics.lines;
  const next: Project = {
    ...project,
    lyrics: synced ? { ...project.lyrics, lines } : project.lyrics,
    voiceover: {
      assetId: record.id, fileName: record.fileName, mimeType: record.mimeType, bytes: record.bytes, contentHash: record.contentHash,
      sampleRate, durationUs, voiceId, voiceIdB, mode, ...(mode === 'sequential' ? { pauseMs } : {}),
      sourceSignature: voiceoverSourceSignature(lines, { voiceIdB }), enabled: true,
      musicGain: mix?.musicGain ?? 0.25, speechGain: mix?.speechGain ?? 1, createdAt: record.createdAt
    }
  };
  if (synced) next.export = { ...project.export, rangeStartUs: 0, rangeEndUs: projectTimelineDurationUs(next) };
  return next;
}
