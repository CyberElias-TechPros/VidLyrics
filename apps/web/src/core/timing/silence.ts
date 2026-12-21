import { BAND_COUNT, type SpectrumEnvelope } from '../audio/spectrum';
import type { Microseconds } from '../types';

/** A stretch of the track quiet enough to act as a timing boundary. */
export interface SilenceRange {
  startUs: Microseconds;
  endUs: Microseconds;
}

export interface SilenceOptions {
  /** Frame max-band at or below this counts as quiet (0..255). */
  threshold?: number;
  /** Pauses shorter than this are breaths/stops, not timing assists. */
  minUs?: Microseconds;
}

export const DEFAULT_SILENCE: Required<SilenceOptions> = { threshold: 10, minUs: 300_000 };

/**
 * Find quiet stretches inside the analysed range of the envelope — the audio
 * half of "cut in the middle of each pause". Line timing uses these as hard
 * boundaries so estimated lines spread inside real pauses instead of across
 * them. Pure and deterministic; silence beyond the last frame is not
 * reported (there is no analysis there to trust).
 */
export function detectSilences(env: SpectrumEnvelope | null, options: SilenceOptions = {}): SilenceRange[] {
  if (!env || env.frameCount <= 0 || env.frameUs <= 0) return [];
  const threshold = options.threshold ?? DEFAULT_SILENCE.threshold;
  const minUs = options.minUs ?? DEFAULT_SILENCE.minUs;
  const ranges: SilenceRange[] = [];
  let runStart = -1;
  for (let frame = 0; frame <= env.frameCount; frame++) {
    let quiet = false;
    if (frame < env.frameCount) {
      quiet = true;
      const base = frame * BAND_COUNT;
      for (let band = 0; band < BAND_COUNT; band++) {
        if ((env.bands[base + band] ?? 0) > threshold) { quiet = false; break; }
      }
    }
    if (quiet && runStart < 0) runStart = frame;
    if (!quiet && runStart >= 0) {
      const startUs = runStart * env.frameUs;
      const endUs = frame * env.frameUs;
      if (endUs - startUs >= minUs) ranges.push({ startUs, endUs });
      runStart = -1;
    }
  }
  return ranges;
}
