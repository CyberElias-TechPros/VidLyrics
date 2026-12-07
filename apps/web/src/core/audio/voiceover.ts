import type { AudioCueRole, AudioDuckingConfig, Line, Microseconds } from '../types';
import { spokenTextForScene } from '../lyrics/script';

/**
 * A compact content signature for generated speech. It intentionally covers
 * lyric order, spoken text, and cue starts: changing any of those makes the
 * rendered voice track stale, while changing only a cue end does not.
 */
const signatureCache = new WeakMap<Line[], string>();

export interface VoiceoverSignatureOptions {
  voiceIdB?: string | null;
}

export function voiceoverSourceSignature(lines: Line[], options?: VoiceoverSignatureOptions): string {
  const voiceB = options?.voiceIdB?.trim() || null;
  if (!voiceB) {
    const cached = signatureCache.get(lines);
    if (cached) return cached;
  }

  let hash = 0x811c9dc5;
  let hasLine = false;
  const add = (value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }
  };
  if (voiceB) add(`vb:${voiceB}\u001d`);
  for (const line of lines) {
    const spoken = line.scene ? spokenTextForScene(line) : line.text;
    if (spoken.trim().length === 0) continue;
    if (hasLine) add('\u001e');
    const speakerTag = voiceB && line.speaker === 'B' ? '\u001fB' : '';
    add(`${line.id}\u001f${spoken}\u001f${Math.round(line.start)}${speakerTag}`);
    hasLine = true;
  }
  const signature = (hash >>> 0).toString(16).padStart(8, '0');
  if (!voiceB) signatureCache.set(lines, signature);
  return signature;
}

export interface SequentialClipInput {
  lineId: string;
  samples: Float32Array;
}

export interface SequentialVoiceoverResult {
  pcm: Float32Array;
  sampleRate: number;
  durationUs: Microseconds;
  cues: { lineId: string; startUs: Microseconds; endUs: Microseconds }[];
}

/**
 * Concatenate per-scene speech clips end-to-end and emit sample-exact timings.
 * This powers the local script-to-video workflow where audio length drives each
 * visual scene's exact duration.
 */
export function stitchSequentialVoiceClips(
  clips: SequentialClipInput[],
  sampleRate: number,
  options: { leadInUs?: Microseconds; pauseUs?: Microseconds; tailUs?: Microseconds } = {}
): SequentialVoiceoverResult {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('sampleRate must be positive.');
  }
  const leadFrames = Math.max(0, Math.round(((options.leadInUs ?? 120_000) * sampleRate) / 1_000_000));
  const pauseFrames = Math.max(0, Math.round(((options.pauseUs ?? 300_000) * sampleRate) / 1_000_000));
  const tailFrames = Math.max(0, Math.round(((options.tailUs ?? 240_000) * sampleRate) / 1_000_000));

  const nonEmpty = clips.filter((clip) => clip.samples.length > 0);
  if (nonEmpty.length === 0) {
    return { pcm: new Float32Array(0), sampleRate, durationUs: 0, cues: [] };
  }

  const totalClipFrames = nonEmpty.reduce((sum, clip) => sum + clip.samples.length, 0);
  const totalFrames = leadFrames + totalClipFrames + Math.max(0, nonEmpty.length - 1) * pauseFrames + tailFrames;
  const pcm = new Float32Array(totalFrames);
  const cues: SequentialVoiceoverResult['cues'] = [];

  let cursor = leadFrames;
  for (let i = 0; i < nonEmpty.length; i += 1) {
    const clip = nonEmpty[i]!;
    const startFrame = cursor;
    const endFrame = startFrame + clip.samples.length;
    for (let s = 0; s < clip.samples.length; s += 1) {
      pcm[startFrame + s] = Math.max(-1, Math.min(1, clip.samples[s] ?? 0));
    }
    cues.push({
      lineId: clip.lineId,
      startUs: Math.round((startFrame / sampleRate) * 1_000_000),
      endUs: Math.round((endFrame / sampleRate) * 1_000_000)
    });
    cursor = endFrame + (i < nonEmpty.length - 1 ? pauseFrames : tailFrames);
  }

  return {
    pcm,
    sampleRate,
    durationUs: Math.round((pcm.length / sampleRate) * 1_000_000),
    cues
  };
}

export interface StandaloneVoiceoverOptions {
  voice: Float32Array;
  voiceSampleRate: number;
  targetSampleRate?: number;
  voiceTimelineOffsetUs: number;
  voiceGain: number;
  rangeStartUs: number;
  rangeEndUs: number;
}

/**
 * Render a standalone mono voiceover buffer aligned to a video export window
 * (including intro/outro silence, global render offset and optional resampling
 * to 48 kHz when a browser's AAC encoder rejects 22.05 kHz).
 */
export function renderStandaloneVoiceover(options: StandaloneVoiceoverOptions): { pcm: Float32Array; sampleRate: number } {
  const {
    voice,
    voiceSampleRate,
    voiceTimelineOffsetUs,
    voiceGain,
    rangeStartUs,
    rangeEndUs
  } = options;
  const outRate = Math.max(8_000, Math.round(options.targetSampleRate ?? voiceSampleRate));
  const durationUs = Math.max(0, rangeEndUs - rangeStartUs);
  const frames = Math.max(0, Math.ceil((durationUs / 1_000_000) * outRate));
  const output = new Float32Array(frames);
  const safeGain = Math.max(0, Math.min(2, voiceGain));
  const startSeconds = rangeStartUs / 1_000_000;
  const offsetSeconds = voiceTimelineOffsetUs / 1_000_000;

  for (let frame = 0; frame < frames; frame += 1) {
    const timeSeconds = startSeconds + frame / outRate - offsetSeconds;
    const pos = timeSeconds * voiceSampleRate;
    if (pos >= 0 && pos < voice.length) {
      const before = Math.floor(pos);
      const after = Math.min(voice.length - 1, before + 1);
      const frac = pos - before;
      const sample = ((voice[before] ?? 0) * (1 - frac) + (voice[after] ?? 0) * frac) * safeGain;
      output[frame] = Math.max(-1, Math.min(1, sample));
    }
  }
  return { pcm: output, sampleRate: outRate };
}

export interface MixVoiceoverOptions {
  music: Float32Array;
  musicSampleRate: number;
  channels: number;
  voice: Float32Array;
  voiceSampleRate: number;
  /** Same intro + global-offset transform used by the rendered lyric scene. */
  voiceTimelineOffsetUs: number;
  musicGain: number;
  voiceGain: number;
  /** Optional export window; output begins at this absolute music time. */
  rangeStartUs?: number;
  rangeEndUs?: number;
  /** Keep emitting voice samples past the end of shorter background tracks. */
  extendToRangeEnd?: boolean;
  ducking?: AudioDuckingConfig | null;
}

export interface AudioLayerInput {
  /** Interleaved PCM samples. A mono source is duplicated to each output channel. */
  samples: Float32Array;
  sampleRate: number;
  channels: number;
  /** Absolute composition time at which the source begins. */
  timelineStartUs: Microseconds;
  /** Mixer role; dialogue drives the optional music/ambience sidechain. */
  role?: AudioCueRole;
  /** Optional placement duration; bounds looped clips and can shorten non-looped ones. */
  durationUs?: Microseconds;
  gain: number;
  sourceInUs?: Microseconds;
  sourceOutUs?: Microseconds;
  fadeInUs?: Microseconds;
  fadeOutUs?: Microseconds;
  loop?: boolean;
}

export interface MixAudioLayersOptions {
  layers: AudioLayerInput[];
  sampleRate: number;
  channels: number;
  rangeStartUs: Microseconds;
  rangeEndUs: Microseconds;
  /** Optional dialogue-triggered envelope for music and ambience layers. */
  ducking?: AudioDuckingConfig | null;
  /** Hard upper bound: 64 million float samples (256 MiB). */
  maxOutputSamples?: number;
}

/** Deterministically mix arbitrary PCM clips on an absolute composition clock. */
export function mixAudioLayers(options: MixAudioLayersOptions): Float32Array {
  const outputRate = Math.round(options.sampleRate);
  const outputChannels = Math.floor(options.channels);
  const rangeStartUs = Math.max(0, options.rangeStartUs);
  const rangeEndUs = Math.max(rangeStartUs, options.rangeEndUs);
  if (!Number.isFinite(outputRate) || outputRate <= 0 || outputRate > 192_000) throw new RangeError('Output sample rate must be between 1 and 192000 Hz.');
  if (!Number.isFinite(outputChannels) || outputChannels < 1 || outputChannels > 8) throw new RangeError('Output channel count must be between 1 and 8.');
  if (!Number.isFinite(rangeStartUs) || !Number.isFinite(rangeEndUs)) throw new RangeError('Mix range must be finite.');

  const startFrame = Math.floor(rangeStartUs * outputRate / 1_000_000);
  const endFrame = Math.ceil(rangeEndUs * outputRate / 1_000_000);
  const frames = Math.max(0, endFrame - startFrame);
  const sampleCount = frames * outputChannels;
  const requestedMaxSamples = options.maxOutputSamples ?? 64_000_000;
  if (!Number.isFinite(requestedMaxSamples) || requestedMaxSamples < 0) throw new RangeError('Audio mix memory limit must be finite and non-negative.');
  const maxSamples = Math.floor(requestedMaxSamples);
  if (sampleCount > maxSamples) throw new RangeError('Audio mix exceeds the configured output-memory limit. Render a shorter range.');
  const output = new Float32Array(sampleCount);
  const ducking = options.ducking;
  const duckEvents: { frame: number; delta: number }[] = [];
  if (ducking?.enabled && ducking.amount > 0) {
    if (!Number.isFinite(ducking.amount) || ducking.amount < 0 || ducking.amount > 1 || !Number.isFinite(ducking.attackUs) || ducking.attackUs < 0 || !Number.isFinite(ducking.releaseUs) || ducking.releaseUs < 0) {
      throw new RangeError('Ducking amount and attack/release times are invalid.');
    }
    for (const layer of options.layers) {
      if (layer.role !== 'dialogue' || layer.gain <= 0 || layer.channels < 1) continue;
      const inputRate = Math.round(layer.sampleRate);
      const inputChannels = Math.floor(layer.channels);
      if (inputRate <= 0 || inputChannels <= 0) continue;
      const sourceFrames = Math.floor(layer.samples.length / inputChannels);
      if (sourceFrames <= 0) continue;
      const sourceDurationUs = sourceFrames * 1_000_000 / inputRate;
      const sourceInUs = Math.max(0, Math.min(sourceDurationUs, layer.sourceInUs ?? 0));
      const sourceOutUs = Math.max(sourceInUs, Math.min(sourceDurationUs, layer.sourceOutUs ?? sourceDurationUs));
      const clipDurationUs = sourceOutUs - sourceInUs;
      const placementDurationUs = Math.max(0, layer.durationUs ?? (layer.loop ? rangeEndUs - layer.timelineStartUs : clipDurationUs));
      const activeDurationUs = layer.loop ? placementDurationUs : Math.min(clipDurationUs, placementDurationUs);
      if (activeDurationUs <= 0) continue;
      const start = Math.ceil(layer.timelineStartUs * outputRate / 1_000_000) - startFrame;
      const end = Math.ceil((layer.timelineStartUs + activeDurationUs) * outputRate / 1_000_000) - startFrame;
      if (end <= 0 || start >= frames) continue;
      duckEvents.push({ frame: Math.max(0, start), delta: 1 }, { frame: Math.min(frames, end), delta: -1 });
    }
    duckEvents.sort((a, b) => a.frame - b.frame || a.delta - b.delta);
  }

  for (const layer of options.layers) {
    const inputRate = Math.round(layer.sampleRate);
    const inputChannels = Math.floor(layer.channels);
    if (!Number.isFinite(inputRate) || inputRate <= 0 || inputRate > 192_000 || !Number.isFinite(inputChannels) || inputChannels < 1 || inputChannels > 8) {
      throw new RangeError('Audio layer has invalid sample-rate or channel metadata.');
    }
    if (!Number.isFinite(layer.timelineStartUs) || !Number.isFinite(layer.gain)) throw new RangeError('Audio layer timing and gain must be finite.');
    for (const value of [layer.durationUs, layer.sourceInUs, layer.sourceOutUs, layer.fadeInUs, layer.fadeOutUs]) {
      if (value !== undefined && (!Number.isFinite(value) || value < 0)) throw new RangeError('Audio source trims and fades must be finite and non-negative.');
    }
    const sourceFrames = Math.floor(layer.samples.length / inputChannels);
    if (sourceFrames === 0) continue;
    const sourceDurationUs = sourceFrames * 1_000_000 / inputRate;
    const sourceInUs = Math.max(0, Math.min(sourceDurationUs, layer.sourceInUs ?? 0));
    const sourceOutUs = Math.max(sourceInUs, Math.min(sourceDurationUs, layer.sourceOutUs ?? sourceDurationUs));
    const clipDurationUs = sourceOutUs - sourceInUs;
    if (clipDurationUs <= 0) continue;
    const safeGain = Math.max(0, Math.min(2, layer.gain));
    const placementDurationUs = Math.max(0, layer.durationUs ?? (layer.loop ? rangeEndUs - layer.timelineStartUs : clipDurationUs));
    const playbackDurationUs = layer.loop ? placementDurationUs : Math.min(clipDurationUs, placementDurationUs);
    if (playbackDurationUs <= 0) continue;
    const fadeInUs = Math.max(0, Math.min(playbackDurationUs, layer.fadeInUs ?? 0));
    const fadeOutUs = Math.max(0, Math.min(playbackDurationUs, layer.fadeOutUs ?? 0));
    let duckEventIndex = 0;
    let activeDialogueCount = 0;
    let duckGain = 1;
    const receivesDucking = !!ducking?.enabled && (layer.role === 'music' || layer.role === 'ambience');

    for (let frame = 0; frame < frames; frame += 1) {
      if (receivesDucking && duckEvents.length > 0) {
        while (duckEventIndex < duckEvents.length && (duckEvents[duckEventIndex]?.frame ?? frames) <= frame) {
          activeDialogueCount += duckEvents[duckEventIndex]?.delta ?? 0;
          duckEventIndex += 1;
        }
        const target = activeDialogueCount > 0 ? 1 - (ducking?.amount ?? 0) : 1;
        const timeConstantUs = target < duckGain ? ducking?.attackUs ?? 0 : ducking?.releaseUs ?? 0;
        const step = timeConstantUs <= 0 ? 1 : 1 - Math.exp(-1_000_000 / (timeConstantUs * outputRate));
        duckGain += (target - duckGain) * step;
      }
      const compositionUs = (startFrame + frame) * 1_000_000 / outputRate;
      const elapsedUs = compositionUs - layer.timelineStartUs;
      if (elapsedUs < 0 || elapsedUs >= playbackDurationUs) continue;
      const clipElapsedUs = layer.loop ? elapsedUs % clipDurationUs : elapsedUs;
      const sourcePosition = (sourceInUs + clipElapsedUs) * inputRate / 1_000_000;
      if (sourcePosition >= sourceFrames) continue;
      const before = Math.floor(sourcePosition);
      const after = Math.min(sourceFrames - 1, before + 1);
      const fraction = sourcePosition - before;
      let envelope = safeGain;
      if (fadeInUs > 0) envelope *= Math.min(1, elapsedUs / fadeInUs);
      if (fadeOutUs > 0) envelope *= Math.min(1, (playbackDurationUs - elapsedUs) / fadeOutUs);
      if (envelope <= 0) continue;

      for (let channel = 0; channel < outputChannels; channel += 1) {
        let sample = 0;
        if (inputChannels === 1) {
          const a = layer.samples[before] ?? 0;
          const b = layer.samples[after] ?? 0;
          sample = a * (1 - fraction) + b * fraction;
        } else if (outputChannels === 1) {
          for (let inputChannel = 0; inputChannel < inputChannels; inputChannel += 1) {
            const a = layer.samples[before * inputChannels + inputChannel] ?? 0;
            const b = layer.samples[after * inputChannels + inputChannel] ?? 0;
            sample += (a * (1 - fraction) + b * fraction) / inputChannels;
          }
        } else {
          const sourceChannel = Math.min(channel, inputChannels - 1);
          const a = layer.samples[before * inputChannels + sourceChannel] ?? 0;
          const b = layer.samples[after * inputChannels + sourceChannel] ?? 0;
          sample = a * (1 - fraction) + b * fraction;
        }
        const index = frame * outputChannels + channel;
        output[index] = (output[index] ?? 0) + (Number.isFinite(sample) ? sample : 0) * envelope * duckGain;
      }
    }
  }
  for (let index = 0; index < output.length; index += 1) output[index] = Math.max(-1, Math.min(1, output[index] ?? 0));
  return output;
}

/** Mix a mono voice track over interleaved music, preserving the music's rate. */
export function mixVoiceover(options: MixVoiceoverOptions): Float32Array {
  const {
    music, musicSampleRate, channels, voice, voiceSampleRate,
    voiceTimelineOffsetUs, musicGain, voiceGain, rangeStartUs, rangeEndUs, extendToRangeEnd
  } = options;
  const safeChannels = Math.max(1, Math.floor(channels));
  const musicFrames = Math.floor(music.length / safeChannels);
  const maxFrames = extendToRangeEnd && rangeEndUs !== undefined
    ? Math.max(musicFrames, Math.ceil((rangeEndUs / 1_000_000) * musicSampleRate))
    : musicFrames;
  const startFrame = Math.min(maxFrames, Math.max(0, Math.floor(((rangeStartUs ?? 0) / 1_000_000) * musicSampleRate)));
  const endFrame = Math.min(
    maxFrames,
    Math.max(startFrame, rangeEndUs === undefined ? musicFrames : Math.ceil((rangeEndUs / 1_000_000) * musicSampleRate))
  );
  const mixStartUs = startFrame * 1_000_000 / musicSampleRate;
  const mixEndUs = endFrame * 1_000_000 / musicSampleRate;
  return mixAudioLayers({
    sampleRate: musicSampleRate,
    channels: safeChannels,
    rangeStartUs: mixStartUs,
    rangeEndUs: mixEndUs,
    ducking: options.ducking,
    layers: [
      { samples: music, sampleRate: musicSampleRate, channels: safeChannels, timelineStartUs: 0, role: 'music', gain: musicGain },
      { samples: voice, sampleRate: voiceSampleRate, channels: 1, timelineStartUs: voiceTimelineOffsetUs, role: 'dialogue', gain: voiceGain }
    ]
  });
}
