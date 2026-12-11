import type { AudioCue, AudioDuckingConfig, Microseconds } from '../../core/types';
import { usFromSeconds, usToSeconds } from '../../core/time';

/**
 * Playback engine.
 *
 * The single rule that matters: the playhead is derived from
 * `AudioContext.currentTime - startedAt + seekOffset`, never from
 * `performance.now()` or `Date.now()`. The audio clock and the wall clock drift
 * apart over a three-minute song, and tap-sync timestamps taken from the wall
 * clock produce a video that is progressively late.
 *
 * iOS requires a user gesture before an AudioContext will start; `resume()` is
 * therefore called from the click handler, and a blocked start is reported as
 * AUDIOCONTEXT_BLOCKED rather than silently doing nothing.
 */

export type PlaybackState = 'idle' | 'playing' | 'paused' | 'blocked';

export interface LoopRegion {
  startUs: Microseconds;
  endUs: Microseconds;
}

export interface PlaybackSnapshot {
  state: PlaybackState;
  positionUs: Microseconds;
  durationUs: Microseconds;
  loop: LoopRegion | null;
  rate: number;
}

export interface PlayerEvents {
  onTick?: (positionUs: Microseconds) => void;
  onStateChange?: (state: PlaybackState) => void;
  onEnded?: () => void;
}

export interface AudioCuePlaybackInput {
  cue: AudioCue;
  interleaved: Float32Array;
  sampleRate: number;
  channels: number;
}

export interface AudioDuckingInterval {
  startUs: Microseconds;
  endUs: Microseconds;
}

/** Evaluate the preview side-chain envelope at an absolute composition time. */
export function audioDuckGainAt(
  timeUs: number,
  intervals: readonly AudioDuckingInterval[],
  config: AudioDuckingConfig | null
): number {
  if (!config?.enabled || config.amount <= 0 || !Number.isFinite(timeUs)) return 1;
  const amount = Number.isFinite(config.amount) ? Math.max(0, Math.min(1, config.amount)) : 0;
  const attackUs = Number.isFinite(config.attackUs) ? Math.max(0, config.attackUs) : 0;
  const releaseUs = Number.isFinite(config.releaseUs) ? Math.max(0, config.releaseUs) : 0;
  if (amount <= 0) return 1;
  let gain = 1;
  for (const interval of intervals) {
    if (timeUs < interval.startUs) break;
    let intervalGain = 1;
    if (timeUs < interval.endUs) {
      const attackEndUs = Math.min(interval.endUs, interval.startUs + attackUs);
      intervalGain = attackUs > 0 && timeUs < attackEndUs
        ? 1 - amount * (timeUs - interval.startUs) / attackUs
        : 1 - amount;
    } else if (timeUs < interval.endUs + releaseUs && releaseUs > 0) {
      const endGain = attackUs > 0
        ? 1 - amount * Math.min(1, (interval.endUs - interval.startUs) / attackUs)
        : 1 - amount;
      intervalGain = endGain + (1 - endGain) * (timeUs - interval.endUs) / releaseUs;
    }
    gain = Math.min(gain, intervalGain);
  }
  return Math.max(0, Math.min(1, gain));
}

/** Join dialogue intervals whose release tails overlap, avoiding a gain jump between speakers. */
export function mergeAudioDuckingIntervals(
  intervals: readonly AudioDuckingInterval[],
  releaseUs: number
): AudioDuckingInterval[] {
  const safeReleaseUs = Number.isFinite(releaseUs) ? Math.max(0, releaseUs) : 0;
  const sorted = intervals
    .filter(interval => Number.isFinite(interval.startUs) && Number.isFinite(interval.endUs) && interval.endUs > interval.startUs)
    .map(interval => ({ startUs: Math.max(0, interval.startUs), endUs: Math.max(0, interval.endUs) }))
    .filter(interval => interval.endUs > interval.startUs)
    .sort((a, b) => a.startUs - b.startUs);
  const merged: AudioDuckingInterval[] = [];
  for (const interval of sorted) {
    const previous = merged[merged.length - 1];
    if (previous && interval.startUs <= previous.endUs + safeReleaseUs) previous.endUs = Math.max(previous.endUs, interval.endUs);
    else merged.push({ ...interval });
  }
  return merged;
}

function createAudioContext(): AudioContext {
  const Ctor: typeof AudioContext | undefined =
    (globalThis as { AudioContext?: typeof AudioContext }).AudioContext ??
    (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) throw new Error('Web Audio is unavailable.');
  return new Ctor();
}

export class PlaybackEngine {
  private context: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private voiceSource: AudioBufferSourceNode | null = null;
  private cueSources: AudioBufferSourceNode[] = [];
  private cueGainNodes: GainNode[] = [];
  private cueDuckGainNodes: GainNode[] = [];
  private musicDuckGain: GainNode | null = null;
  private musicGainConnected = false;
  private duckingIntervals: AudioDuckingInterval[] = [];
  private duckingConfig: AudioDuckingConfig | null = null;
  private cueBuffers = new Map<string, AudioBuffer>();
  private audioCues: { cue: AudioCue; buffer: AudioBuffer }[] = [];
  private buffer: AudioBuffer | null = null;
  private voiceBuffer: AudioBuffer | null = null;
  private gain: GainNode | null = null;
  private voiceGain: GainNode | null = null;
  private cueMasterGain: GainNode | null = null;
  private voiceTimelineOffsetUs = 0;
  private musicTimelineStartUs = 0;
  private musicMixGain = 1;
  private musicBusGain = 1;
  private musicBusEnabled = true;
  private speechMixGain = 0;
  private startedAt = 0;
  private wallStartedMs = 0;
  private clockKind: 'audio' | 'wall' = 'audio';
  private virtualDurationUs: Microseconds = 0;
  private seekOffsetUs: Microseconds = 0;
  private state: PlaybackState = 'idle';
  private rafId: number | null = null;
  private loop: LoopRegion | null = null;
  private rate = 1;
  private volume = 1;

  constructor(private events: PlayerEvents = {}) {}

  get durationUs(): Microseconds {
    const musicUs = this.buffer ? this.musicTimelineStartUs + usFromSeconds(this.buffer.duration) : 0;
    const voiceUs =
      this.voiceBuffer && this.speechMixGain > 0
        ? Math.max(0, this.voiceTimelineOffsetUs) + usFromSeconds(this.voiceBuffer.duration)
        : 0;
    const cueUs = this.audioCues.reduce((end, { cue }) => cue.enabled ? Math.max(end, cue.startUs + cue.durationUs) : end, 0);
    return Math.max(musicUs, voiceUs, cueUs, this.virtualDurationUs);
  }

  /** Set composition timeline length for script-only / silent / intro+outro playback. */
  setVirtualDuration(durationUs: Microseconds): void {
    this.virtualDurationUs = Number.isFinite(durationUs) ? Math.max(0, Math.round(durationUs)) : 0;
  }

  setMusicTimelineStart(timeUs: Microseconds): void {
    if (this.musicTimelineStartUs === timeUs) return;
    const position = this.positionUs;
    this.musicTimelineStartUs = timeUs;
    if (this.state === 'playing') void this.play(position);
  }

  get currentState(): PlaybackState {
    return this.state;
  }

  private ensureMusicGainRouting(context: AudioContext): void {
    if (!this.gain) {
      this.gain = context.createGain();
      this.updateMusicGain();
    }
    if (!this.musicDuckGain) {
      this.musicDuckGain = context.createGain();
      this.musicDuckGain.gain.value = 1;
    }
    if (!this.musicGainConnected) {
      this.gain.connect(this.musicDuckGain);
      this.musicDuckGain.connect(context.destination);
      this.musicGainConnected = true;
    }
  }

  /** Must be called from a user gesture on iOS/Safari. */
  async ensureContext(): Promise<AudioContext> {
    if (this.context) {
      if (this.context.state === 'suspended') {
        await this.context.resume().catch(() => undefined);
      }
      return this.context;
    }
    const Ctor: typeof AudioContext | undefined =
      (globalThis as { AudioContext?: typeof AudioContext }).AudioContext ??
      (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new Error('Web Audio is unavailable.');
    this.context = new Ctor();
    this.gain = this.context.createGain();
    this.updateMusicGain();
    this.ensureMusicGainRouting(this.context);
    this.voiceGain = this.context.createGain();
    this.voiceGain.gain.value = this.speechMixGain;
    this.voiceGain.connect(this.context.destination);
    return this.context;
  }

  setBuffer(pcmInterleaved: Float32Array, sampleRate: number, channels: number): void {
    this.stopSource();
    const context = this.context ?? createAudioContext();
    this.context = context;
    this.ensureMusicGainRouting(context);
    if (!this.voiceGain) {
      this.voiceGain = context.createGain();
      this.voiceGain.gain.value = this.speechMixGain;
      this.voiceGain.connect(context.destination);
    }
    const frames = Math.floor(pcmInterleaved.length / Math.max(1, channels));
    const buffer = context.createBuffer(channels, frames, sampleRate);
    for (let c = 0; c < channels; c += 1) {
      const channel = buffer.getChannelData(c);
      for (let i = 0; i < frames; i += 1) channel[i] = pcmInterleaved[i * channels + c] ?? 0;
    }
    this.buffer = buffer;
    this.seekOffsetUs = 0;
    this.setState('paused');
  }

  /** Drop the master buffer on audio undo/replacement without removing cue tracks. */
  clearBuffer(): void {
    this.pause();
    this.buffer = null;
  }

  /** Install the mono TTS track; it remains independent until playback/export mix it. */
  setVoiceoverBuffer(pcm: Float32Array | null, sampleRate: number): void {
    const wasPlaying = this.state === 'playing';
    const position = this.positionUs;
    if (this.voiceSource) {
      this.voiceSource.onended = null;
      try {
        this.voiceSource.stop();
      } catch {
        /* already stopped */
      }
      this.voiceSource.disconnect();
      this.voiceSource = null;
    }
    if (pcm && pcm.length > 0 && sampleRate > 0) {
      const context = this.context ?? createAudioContext();
      this.context = context;
      this.ensureMusicGainRouting(context);
      if (!this.voiceGain) {
        this.voiceGain = context.createGain();
        this.voiceGain.gain.value = this.speechMixGain;
        this.voiceGain.connect(context.destination);
      }
      const buffer = context.createBuffer(1, pcm.length, sampleRate);
      buffer.getChannelData(0).set(pcm);
      this.voiceBuffer = buffer;
    } else {
      this.voiceBuffer = null;
    }
    if (wasPlaying) this.startVoiceoverSource(position);
  }

  private ensureCueMasterGain(context: AudioContext): GainNode {
    if (!this.cueMasterGain) {
      this.cueMasterGain = context.createGain();
      this.cueMasterGain.gain.value = this.volume;
      this.cueMasterGain.connect(context.destination);
    }
    return this.cueMasterGain;
  }

  /** Install local cue buffers and scheduling metadata for preview playback. */
  setAudioCueBuffers(cues: AudioCuePlaybackInput[]): void {
    const context = this.context ?? createAudioContext();
    this.context = context;
    this.ensureCueMasterGain(context);
    const wasPlaying = this.state === 'playing';
    const position = this.positionUs;
    this.stopCueSources();
    const usedAssets = new Set<string>();
    this.audioCues = cues.map(({ cue, interleaved, sampleRate, channels }) => {
      usedAssets.add(cue.assetId);
      let buffer = this.cueBuffers.get(cue.assetId);
      if (!buffer || buffer.sampleRate !== sampleRate || buffer.numberOfChannels !== channels) {
        const safeChannels = Math.max(1, Math.min(8, Math.floor(channels)));
        const frames = Math.floor(interleaved.length / safeChannels);
        buffer = context.createBuffer(safeChannels, frames, sampleRate);
        for (let channel = 0; channel < safeChannels; channel += 1) {
          const samples = buffer.getChannelData(channel);
          for (let frame = 0; frame < frames; frame += 1) samples[frame] = interleaved[frame * safeChannels + channel] ?? 0;
        }
        this.cueBuffers.set(cue.assetId, buffer);
      }
      return { cue, buffer };
    });
    for (const assetId of this.cueBuffers.keys()) if (!usedAssets.has(assetId)) this.cueBuffers.delete(assetId);
    if (wasPlaying) this.startAudioCueSources(position);
  }

  private duckGainAt(timeUs: number): number {
    return audioDuckGainAt(timeUs, this.duckingIntervals, this.duckingConfig);
  }

  private scheduleDuckingGain(param: AudioParam, timelineStartUs: number, when: number): void {
    const config = this.duckingConfig;
    param.cancelScheduledValues(when);
    param.setValueAtTime(this.duckGainAt(timelineStartUs), when);
    if (!config?.enabled || config.amount <= 0) {
      param.setValueAtTime(1, when);
      return;
    }
    const secondsAt = (compositionUs: number) => when + (compositionUs - timelineStartUs) / (1_000_000 * this.rate);
    for (const interval of this.duckingIntervals) {
      if (interval.endUs + config.releaseUs < timelineStartUs) continue;
      if (interval.startUs > timelineStartUs) {
        const attackEndUs = Math.min(interval.endUs, interval.startUs + config.attackUs);
        param.setValueAtTime(1, secondsAt(interval.startUs));
        if (config.attackUs > 0 && attackEndUs > interval.startUs) {
          param.linearRampToValueAtTime(this.duckGainAt(attackEndUs), secondsAt(attackEndUs));
        } else {
          param.setValueAtTime(1 - config.amount, secondsAt(interval.startUs));
        }
      } else if (config.attackUs > 0 && timelineStartUs < Math.min(interval.endUs, interval.startUs + config.attackUs)) {
        const attackEndUs = Math.min(interval.endUs, interval.startUs + config.attackUs);
        param.linearRampToValueAtTime(this.duckGainAt(attackEndUs), secondsAt(attackEndUs));
      }
      if (interval.endUs > timelineStartUs) {
        param.setValueAtTime(this.duckGainAt(interval.endUs), secondsAt(interval.endUs));
      }
      const releaseEndUs = interval.endUs + config.releaseUs;
      if (config.releaseUs > 0 && releaseEndUs > timelineStartUs) {
        param.linearRampToValueAtTime(1, secondsAt(releaseEndUs));
      } else if (releaseEndUs >= timelineStartUs) {
        param.setValueAtTime(1, secondsAt(releaseEndUs));
      }
    }
  }

  setAudioDucking(intervals: AudioDuckingInterval[], config: AudioDuckingConfig | null): void {
    const nextConfig = config ? {
      enabled: config.enabled,
      amount: Number.isFinite(config.amount) ? Math.max(0, Math.min(1, config.amount)) : 0,
      attackUs: Number.isFinite(config.attackUs) ? Math.max(0, Math.min(5_000_000, config.attackUs)) : 0,
      releaseUs: Number.isFinite(config.releaseUs) ? Math.max(0, Math.min(10_000_000, config.releaseUs)) : 0
    } : null;
    const merged = mergeAudioDuckingIntervals(intervals, nextConfig?.releaseUs ?? 0);
    if (JSON.stringify([this.duckingIntervals, this.duckingConfig]) === JSON.stringify([merged, nextConfig])) return;
    const wasPlaying = this.state === 'playing';
    const position = this.positionUs;
    this.duckingIntervals = merged;
    this.duckingConfig = nextConfig;
    if (wasPlaying) void this.play(position);
  }

  private updateMusicGain(): void {
    if (this.gain) this.gain.gain.value = this.volume * this.musicMixGain * this.musicBusGain * (this.musicBusEnabled ? 1 : 0);
  }

  setMusicBusMix(gain: number, enabled: boolean): void {
    this.musicBusGain = Number.isFinite(gain) ? Math.max(0, Math.min(2, gain)) : 0;
    this.musicBusEnabled = enabled;
    this.updateMusicGain();
  }

  /** Update playback-only ducking and timeline placement without rebuilding PCM. */
  setVoiceoverMix(options: { enabled: boolean; timelineOffsetUs: number; musicGain: number; speechGain: number }): void {
    const offsetChanged = this.voiceTimelineOffsetUs !== options.timelineOffsetUs;
    const speechWasEnabled = this.speechMixGain > 0;
    const wasPlaying = this.state === 'playing';
    const position = this.positionUs;
    this.voiceTimelineOffsetUs = Number.isFinite(options.timelineOffsetUs) ? options.timelineOffsetUs : 0;
    this.musicMixGain = options.enabled ? Math.max(0, Math.min(2, options.musicGain)) : 1;
    this.speechMixGain = options.enabled ? Math.max(0, Math.min(2, options.speechGain)) : 0;
    if (this.gain) this.updateMusicGain();
    if (this.voiceGain) this.voiceGain.gain.value = this.speechMixGain;
    if (wasPlaying && (offsetChanged || speechWasEnabled !== (this.speechMixGain > 0))) void this.play(position);
  }

  private setState(state: PlaybackState): void {
    if (this.state === state) return;
    this.state = state;
    this.events.onStateChange?.(state);
  }

  private stopSource(): void {
    if (this.source) {
      this.source.onended = null;
      try {
        this.source.stop();
      } catch {
        /* already stopped */
      }
      this.source.disconnect();
      this.source = null;
    }
    if (this.voiceSource) {
      this.voiceSource.onended = null;
      try {
        this.voiceSource.stop();
      } catch {
        /* already stopped */
      }
      this.voiceSource.disconnect();
      this.voiceSource = null;
    }
    this.stopCueSources();
  }

  private stopCueSources(): void {
    for (const source of this.cueSources) {
      source.onended = null;
      try { source.stop(); } catch { /* already stopped */ }
      source.disconnect();
    }
    for (const gain of this.cueGainNodes) gain.disconnect();
    for (const gain of this.cueDuckGainNodes) gain.disconnect();
    this.cueSources = [];
    this.cueGainNodes = [];
    this.cueDuckGainNodes = [];
  }

  private startAudioCueSources(positionUs: number, scheduledWhen?: number): void {
    const context = this.context;
    if (!context) return;
    this.stopCueSources();
    const when = scheduledWhen ?? context.currentTime + 0.015;
    const cueMaster = this.ensureCueMasterGain(context);
    for (const { cue, buffer } of this.audioCues) {
      if (!cue.enabled || cue.durationUs <= 0) continue;
      const cueEndUs = cue.startUs + cue.durationUs;
      if (positionUs >= cueEndUs) continue;
      const elapsedUs = Math.max(0, positionUs - cue.startUs);
      const remainingUs = cue.durationUs - elapsedUs;
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = buffer;
      source.loop = cue.loop;
      const trimIn = Math.max(0, Math.min(buffer.duration, cue.sourceInUs / 1_000_000));
      const trimOut = Math.max(trimIn, Math.min(buffer.duration, cue.sourceOutUs / 1_000_000));
      if (trimOut <= trimIn) { source.disconnect(); gain.disconnect(); continue; }
      source.loopStart = trimIn;
      source.loopEnd = trimOut;
      source.playbackRate.value = this.rate;
      const elapsedSourceSeconds = elapsedUs * this.rate / 1_000_000;
      const offset = source.loop ? trimIn + (elapsedSourceSeconds % (trimOut - trimIn)) : trimIn + elapsedSourceSeconds;
      if (offset >= trimOut) { source.disconnect(); gain.disconnect(); continue; }
      source.connect(gain);
      const startsInFuture = cue.startUs > positionUs;
      const startAt = startsInFuture ? when + (cue.startUs - positionUs) / (1_000_000 * this.rate) : when;
      const duckedRole = cue.role === 'music' || cue.role === 'ambience';
      if (duckedRole) {
        const duckGain = context.createGain();
        gain.connect(duckGain);
        duckGain.connect(cueMaster);
        this.scheduleDuckingGain(duckGain.gain, startsInFuture ? cue.startUs : positionUs, startAt);
        this.cueDuckGainNodes.push(duckGain);
      } else {
        gain.connect(cueMaster);
      }
      const fadeElapsed = startsInFuture ? 0 : elapsedUs;
      const fadeInRemaining = Math.max(0, cue.fadeInUs - fadeElapsed);
      const startGain = cue.fadeInUs > 0 ? Math.min(1, fadeElapsed / cue.fadeInUs) * cue.gain : cue.gain;
      gain.gain.setValueAtTime(startGain, startAt);
      if (fadeInRemaining > 0) gain.gain.linearRampToValueAtTime(cue.gain, startAt + fadeInRemaining / (1_000_000 * this.rate));
      if (cue.fadeOutUs > 0) {
        const fadeStartUs = Math.max(0, remainingUs - cue.fadeOutUs);
        gain.gain.setValueAtTime(cue.gain, startAt + fadeStartUs / (1_000_000 * this.rate));
        gain.gain.linearRampToValueAtTime(0, startAt + remainingUs / (1_000_000 * this.rate));
      }
      const sourceDuration = Math.min(remainingUs / (1_000_000 * this.rate), source.loop ? Number.POSITIVE_INFINITY : (trimOut - offset) / this.rate);
      if (sourceDuration <= 0) { source.disconnect(); gain.disconnect(); continue; }
      source.start(startAt, offset, sourceDuration);
      this.cueSources.push(source);
      this.cueGainNodes.push(gain);
    }
  }

  private startVoiceoverSource(positionUs: Microseconds, baseWhen?: number): void {
    if (!this.context || !this.voiceGain || !this.voiceBuffer || this.speechMixGain <= 0) return;
    const voiceTimeUs = positionUs - this.voiceTimelineOffsetUs;
    const voiceDurationUs = usFromSeconds(this.voiceBuffer.duration);
    if (voiceTimeUs >= voiceDurationUs) return;

    const source = this.context.createBufferSource();
    source.buffer = this.voiceBuffer;
    source.playbackRate.value = this.rate;
    source.connect(this.voiceGain);
    const delaySeconds = voiceTimeUs < 0 ? -voiceTimeUs / (1_000_000 * this.rate) : 0;
    const offsetSeconds = Math.max(0, voiceTimeUs / 1_000_000);
    source.start((baseWhen ?? this.context.currentTime + 0.015) + delaySeconds, offsetSeconds);
    this.voiceSource = source;
  }

  /** Returns false when the browser refused to start (needs a gesture). */
  async play(fromUs?: Microseconds): Promise<boolean> {
    const hasMusic = this.buffer !== null;
    const hasVoice = this.voiceBuffer !== null && this.speechMixGain > 0;
    const hasCues = this.audioCues.some(({ cue }) => cue.enabled);
    const totalUs = this.durationUs;
    if (totalUs <= 0) return false;

    this.stopSource();
    const rawStart = fromUs ?? this.seekOffsetUs;
    // Pressing Play at the very end restarts cleanly from 0.
    const start = rawStart >= totalUs - 20_000 && fromUs === undefined ? 0 : rawStart;
    const clamped = Math.max(0, Math.min(start, totalUs));
    this.seekOffsetUs = clamped;

    // Silent timeline playback: script/code scenes with no audio buffer yet.
    if (!hasMusic && !hasVoice && !hasCues) {
      this.clockKind = 'wall';
      this.wallStartedMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.setState('playing');
      this.startTicker();
      return true;
    }

    try {
      await this.ensureContext();
    } catch {
      this.setState('blocked');
      return false;
    }
    if (!this.context || this.context.state !== 'running') {
      this.setState('blocked');
      return false;
    }
    const when = this.context.currentTime + 0.015;
    if (this.musicDuckGain) this.scheduleDuckingGain(this.musicDuckGain.gain, clamped, when);

    if (hasMusic && this.buffer && this.gain) {
      const musicDurUs = usFromSeconds(this.buffer.duration);
      const musicTimeUs = clamped - this.musicTimelineStartUs;
      if (musicTimeUs < musicDurUs) {
        const source = this.context.createBufferSource();
        source.buffer = this.buffer;
        source.playbackRate.value = this.rate;
        source.connect(this.gain);
        source.onended = () => {
          if (this.source !== source) return;
          this.source = null;
          // Stop immediately unless voiceover or an outro card still extends past the song.
          if (this.positionUs >= this.durationUs - 40_000) {
            this.stopSource();
            this.seekOffsetUs = this.durationUs;
            this.setState('paused');
            this.stopTicker();
            this.events.onEnded?.();
          }
        };
        source.start(when + usToSeconds(Math.max(0, -musicTimeUs)) / this.rate, usToSeconds(Math.max(0, musicTimeUs)));
        this.source = source;
      }
    }

    this.startVoiceoverSource(clamped, when);
    this.startAudioCueSources(clamped, when);
    this.clockKind = 'audio';
    this.startedAt = when;
    this.setState('playing');
    this.startTicker();
    return true;
  }

  pause(): void {
    if (this.state !== 'playing') return;
    const position = this.positionUs;
    this.stopSource();
    this.seekOffsetUs = position;
    this.setState('paused');
    this.stopTicker();
  }

  async toggle(): Promise<boolean> {
    if (this.state === 'playing') {
      this.pause();
      return false;
    }
    return this.play();
  }

  seek(positionUs: Microseconds): void {
    const clamped = Math.max(0, Math.min(positionUs, this.durationUs));
    if (this.state === 'playing') {
      void this.play(clamped);
      return;
    }
    this.seekOffsetUs = clamped;
    this.events.onTick?.(clamped);
  }

  nudge(deltaUs: Microseconds): void {
    this.seek(this.positionUs + deltaUs);
  }

  setLoop(region: LoopRegion | null): void {
    this.loop = region;
  }

  getLoop(): LoopRegion | null {
    return this.loop;
  }

  setRate(rate: number): void {
    const wasPlaying = this.state === 'playing';
    const position = this.positionUs;
    this.rate = Math.max(0.25, Math.min(2, rate));
    if (wasPlaying) void this.play(position);
    else {
      if (this.source) this.source.playbackRate.value = this.rate;
      if (this.voiceSource) this.voiceSource.playbackRate.value = this.rate;
      for (const source of this.cueSources) source.playbackRate.value = this.rate;
    }
  }

  setVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.gain) this.updateMusicGain();
    if (this.cueMasterGain) this.cueMasterGain.gain.value = this.volume;
  }

  /**
   * Position on the audio clock.
   * Note `positionUs` is a getter reading live state, which is exactly what
   * tap-sync needs — it is sampled at the moment of the keypress.
   */
  get positionUs(): Microseconds {
    if (this.state !== 'playing') return this.seekOffsetUs;
    if (this.clockKind === 'wall') {
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const elapsedUs = Math.max(0, (nowMs - this.wallStartedMs) * 1000 * this.rate);
      return Math.max(0, Math.min(this.durationUs, this.seekOffsetUs + elapsedUs));
    }
    if (!this.context) return this.seekOffsetUs;
    const elapsedUs = usFromSeconds((this.context.currentTime - this.startedAt) * this.rate);
    return Math.max(0, Math.min(this.durationUs, this.seekOffsetUs + elapsedUs));
  }

  private startTicker(): void {
    this.stopTicker();
    const tick = () => {
      const position = this.positionUs;
      this.events.onTick?.(position);
      if (this.loop && position >= this.loop.endUs) {
        void this.play(this.loop.startUs);
        return;
      }
      if (this.durationUs > 0 && position >= this.durationUs) {
        this.stopSource();
        this.seekOffsetUs = this.durationUs;
        this.setState('paused');
        this.stopTicker();
        this.events.onEnded?.();
        return;
      }
      if (this.state === 'playing') this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopTicker(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  snapshot(): PlaybackSnapshot {
    return {
      state: this.state,
      positionUs: this.positionUs,
      durationUs: this.durationUs,
      loop: this.loop,
      rate: this.rate
    };
  }

  dispose(): void {
    this.stopTicker();
    this.stopSource();
    void this.context?.close().catch(() => undefined);
    this.context = null;
    this.buffer = null;
    this.voiceBuffer = null;
    this.gain = null;
    this.voiceGain = null;
    this.musicDuckGain = null;
    this.musicGainConnected = false;
    this.cueMasterGain = null;
  }
}
