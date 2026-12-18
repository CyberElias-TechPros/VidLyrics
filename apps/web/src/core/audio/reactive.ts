import type { AudioBinding } from '../types';
import type { SpectrumEnvelope } from './spectrum';
import { bandsAt, energyAt, BAND_COUNT } from './spectrum';
import type { BeatGrid } from './beats';
import { beatStrength } from './beats';

/**
 * Audio-reactive mapping layer (Phase 2).
 *
 * Every signal here is a pure function of the precomputed spectrum / beat
 * grid and a music-clock time — no analysers, no wall clock, no accumulated
 * state — so the same `musicTimeUs` always yields the same value in preview,
 * in a scrub, and in the encoder.
 */

export interface ReactiveContext {
  spectrum: SpectrumEnvelope | null;
  beatGrid: BeatGrid | null;
  /** True when the OS asks for reduced motion: bindings contribute nothing. */
  reduceMotion: boolean;
}

/** Smoothing sample step (~60 Hz) — fixed so windows are order-independent. */
const STEP_US = 16_667;
/** Upper bound on smoothing taps so long windows stay cheap per frame. */
const MAX_TAPS = 120;

/** Instantaneous signal value in 0..1 at a music-clock time. */
export function instantSignal(
  signal: AudioBinding['signal'],
  ctx: ReactiveContext,
  musicTimeUs: number
): number {
  if (signal === 'beat') {
    if (!ctx.beatGrid || ctx.beatGrid.intervalUs <= 0) return 0;
    const tolerance = Math.round(ctx.beatGrid.intervalUs * 0.18);
    return beatStrength(ctx.beatGrid, musicTimeUs, tolerance);
  }
  if (!ctx.spectrum || ctx.spectrum.frameCount === 0) return 0;
  // Band groups over the 32-band mel envelope; `energyAt` takes a 0..1
  // normalised band index and divides by the track mean per band.
  const [from, to] =
    signal === 'bass' ? [0, 3] :
    signal === 'mid' ? [4, 15] :
    signal === 'treble' ? [16, 31] :
    [0, BAND_COUNT - 1]; // volume
  let sum = 0;
  let count = 0;
  for (let b = from; b <= to; b += 1) {
    sum += energyAt(ctx.spectrum, musicTimeUs, b / (BAND_COUNT - 1));
    count += 1;
  }
  return Math.min(1, sum / Math.max(1, count));
}

/**
 * Running average of the signal over `[musicTimeUs - smoothingUs, musicTimeUs]`
 * sampled at a fixed step. Averaging taps from oldest to newest makes the
 * result independent of frame rate or seek direction.
 */
export function smoothedSignal(
  signal: AudioBinding['signal'],
  ctx: ReactiveContext,
  musicTimeUs: number,
  smoothingUs: number
): number {
  if (smoothingUs <= 0) return instantSignal(signal, ctx, musicTimeUs);
  const taps = Math.min(MAX_TAPS, Math.max(1, Math.round(smoothingUs / STEP_US) + 1));
  const span = smoothingUs / Math.max(1, taps - 1);
  let sum = 0;
  for (let i = 0; i < taps; i += 1) {
    sum += instantSignal(signal, ctx, Math.max(0, musicTimeUs - smoothingUs + span * i));
  }
  return sum / taps;
}

/**
 * Apply one binding to a base parameter value: `(signal - threshold) * gain`
 * added on top, clamped to the declared parameter range. Unknown signals,
 * non-finite maths and reduced motion all resolve to the base value.
 */
export function applyBinding(
  base: number,
  binding: AudioBinding,
  ctx: ReactiveContext,
  musicTimeUs: number,
  range: { min: number; max: number }
): number {
  if (ctx.reduceMotion) return base;
  const signal = smoothedSignal(binding.signal, ctx, musicTimeUs, binding.smoothingUs);
  const value = base + (signal - binding.threshold) * binding.gain;
  if (!Number.isFinite(value)) return base;
  return Math.min(range.max, Math.max(range.min, value));
}
