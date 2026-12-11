import type { AudioCueRole, AudioDuckingConfig, Line, Microseconds, Project } from '../types';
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

export function isVoiceoverCurrent(project: Project): boolean {
  const voice = project.voiceover;
  return !!voice && voice.sourceSignature === voiceoverSourceSignature(project.lyrics.lines, { voiceIdB: voice.voiceIdB });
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

/** Sequential bounded PCM reader. One composition clock and ducking envelope
 * are kept across reads, so splitting at encoder packet boundaries is inaudible. */
export function createAudioMixer(options: MixAudioLayersOptions) {
  const rate = Math.round(options.sampleRate);
  const channels = Math.floor(options.channels);
  const startUs = Math.max(0, options.rangeStartUs);
  const endUs = Math.max(startUs, options.rangeEndUs);
  if (!Number.isFinite(rate) || rate <= 0 || rate > 192_000) throw new RangeError('Output sample rate must be between 1 and 192000 Hz.');
  if (!Number.isFinite(channels) || channels < 1 || channels > 8) throw new RangeError('Output channel count must be between 1 and 8.');
  const frames = Math.ceil((endUs - startUs) * rate / 1_000_000);
  if (!Number.isSafeInteger(frames)) throw new RangeError('Mix range must be finite.');
  const timePerFrame = 1_000_000 / rate;
  const layers = options.layers.flatMap(layer => {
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
    const sourceDurationUs = sourceFrames * 1_000_000 / inputRate;
    const sourceInUs = Math.min(sourceDurationUs, layer.sourceInUs ?? 0);
    const clipDurationUs = Math.max(0, Math.min(sourceDurationUs, layer.sourceOutUs ?? sourceDurationUs) - sourceInUs);
    const placementUs = Math.max(0, layer.durationUs ?? (layer.loop ? endUs - layer.timelineStartUs : clipDurationUs));
    const playbackUs = layer.loop ? placementUs : Math.min(placementUs, clipDurationUs);
    if (clipDurationUs <= 0 || playbackUs <= 0 || layer.gain <= 0) return [];
    return [{ layer, inputRate, inputChannels, sourceFrames, sourceInUs, clipDurationUs, playbackUs,
      gain: Math.min(2, layer.gain), fadeIn: Math.min(playbackUs, layer.fadeInUs ?? 0), fadeOut: Math.min(playbackUs, layer.fadeOutUs ?? 0),
      duck: layer.role === 'music' || layer.role === 'ambience' }];
  });
  const ducking = options.ducking;
  const events: { frame: number; delta: number }[] = [];
  let attack = 0, release = 0;
  if (ducking?.enabled) {
    if (!Number.isFinite(ducking.amount) || ducking.amount < 0 || ducking.amount > 1 || !Number.isFinite(ducking.attackUs) || ducking.attackUs < 0 || !Number.isFinite(ducking.releaseUs) || ducking.releaseUs < 0) {
      throw new RangeError('Ducking amount and attack/release times are invalid.');
    }
    attack = ducking.attackUs > 0 ? Math.exp(-timePerFrame / ducking.attackUs) : 0;
    release = ducking.releaseUs > 0 ? Math.exp(-timePerFrame / ducking.releaseUs) : 0;
    if (ducking.amount > 0) for (const { layer, playbackUs } of layers) if (layer.role === 'dialogue') {
      events.push({ frame: Math.ceil((layer.timelineStartUs - startUs) / timePerFrame), delta: 1 },
        { frame: Math.ceil((layer.timelineStartUs + playbackUs - startUs) / timePerFrame), delta: -1 });
    }
    events.sort((a, b) => a.frame - b.frame);
  }
  let cursor = 0, event = 0, active = 0, gain = 1, target = 1;
  let gainFrame = Math.min(0, events[0]?.frame ?? 0);
  const advanceGain = (next: number) => {
    const steps = next - gainFrame;
    if (steps <= 0) return;
    const decay = target < gain ? attack : release;
    gain = target + (gain - target) * (steps === 1 ? decay : decay ** steps);
    gainFrame = next;
  };
  const gainForFrame = (frame: number) => {
    while (event < events.length && events[event]!.frame <= frame) {
      const current = events[event++]!;
      advanceGain(current.frame);
      active += current.delta;
      target = active > 0 ? 1 - (ducking?.amount ?? 0) : 1;
    }
    advanceGain(frame + 1);
    return gain;
  };
  const read = (requestedFrames: number): Float32Array<ArrayBuffer> => {
    const count = Math.min(frames - cursor, Math.max(0, Math.floor(requestedFrames)));
    const output = new Float32Array(count * channels);
    for (let frame = 0; frame < count; frame++) {
      const absoluteFrame = cursor + frame;
      const compositionUs = startUs + absoluteFrame * timePerFrame;
      const duckGain = events.length ? gainForFrame(absoluteFrame) : 1;
      for (const { layer, inputRate, inputChannels, sourceFrames, sourceInUs, clipDurationUs, playbackUs, gain: layerGain, fadeIn, fadeOut, duck } of layers) {
        const elapsedUs = compositionUs - layer.timelineStartUs;
        if (elapsedUs < 0 || elapsedUs >= playbackUs) continue;
        const position = (sourceInUs + (layer.loop ? elapsedUs % clipDurationUs : elapsedUs)) * inputRate / 1_000_000;
        if (position >= sourceFrames) continue;
        const before = Math.floor(position), fraction = position - before;
        const after = Math.min(sourceFrames - 1, before + 1);
        let envelope = layerGain * (duck ? duckGain : 1);
        if (fadeIn > 0) envelope *= Math.min(1, elapsedUs / fadeIn);
        if (fadeOut > 0) envelope *= Math.min(1, (playbackUs - elapsedUs) / fadeOut);
        const sampleAt = (c: number) => {
          const a = layer.samples[before * inputChannels + c] ?? 0;
          const b = layer.samples[after * inputChannels + c] ?? 0;
          return a * (1 - fraction) + b * fraction;
        };
        for (let channel = 0; channel < channels; channel++) {
          let sample = 0;
          if (channels === 1 && inputChannels > 1) {
            for (let c = 0; c < inputChannels; c++) sample += sampleAt(c) / inputChannels;
          } else sample = sampleAt(Math.min(channel, inputChannels - 1));
          const i = frame * channels + channel;
          output[i] = output[i]! + (Number.isFinite(sample) ? sample : 0) * envelope;
        }
      }
    }
    cursor += count;
    for (let i = 0; i < output.length; i++) output[i] = Math.max(-1, Math.min(1, output[i]!));
    return output;
  };
  return { frames, read };
}

/** Full-range compatibility helper for short, bounded callers. */
export function mixAudioLayers(options: MixAudioLayersOptions): Float32Array {
  const mixer = createAudioMixer(options);
  const limit = options.maxOutputSamples ?? 64_000_000;
  if (!Number.isFinite(limit) || limit < 0) throw new RangeError('Audio mix memory limit must be finite and non-negative.');
  if (mixer.frames * Math.floor(options.channels) > limit) {
    throw new RangeError('Audio mix exceeds the configured output-memory limit. Render a shorter range.');
  }
  return mixer.read(mixer.frames);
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
