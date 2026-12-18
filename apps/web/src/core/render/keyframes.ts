import type { Keyframe } from '../types';
import { getEasing, linear } from './easing';

/**
 * Keyframe sampling.
 *
 * A track is evaluated as a pure function of (keys, timeUs): there is no
 * accumulated animation state, so seeking backwards, scrubbing randomly and
 * the offline exporter all produce the same value for the same timestamp.
 *
 * Contract:
 *   - keys are ordered by ascending `t` (project/spec validation enforces
 *     well-formed tracks; hand-authored disorder degrades to hold, never throws).
 *   - before the first keyframe the first value holds; after the last keyframe
 *     the last value holds.
 *   - `easing` on a keyframe describes the curve from the previous keyframe
 *     into this one. The first keyframe's easing is never sampled.
 *   - duplicate timestamps resolve to the later entry (a rewritten key wins).
 */
export function sampleKeyframes(
  keys: readonly Keyframe[] | undefined | null,
  timeUs: number,
  fallback: number
): number {
  if (!keys || keys.length === 0) return fallback;
  const first = keys[0]!;
  if (keys.length === 1) return Number.isFinite(first.value) ? first.value : fallback;
  if (timeUs < first.t) return Number.isFinite(first.value) ? first.value : fallback;
  const last = keys[keys.length - 1]!;
  if (timeUs >= last.t) return Number.isFinite(last.value) ? last.value : fallback;

  // Binary search for the segment [lo, hi] with keys[lo].t <= timeUs < keys[hi].t.
  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid]!.t <= timeUs) lo = mid;
    else hi = mid;
  }
  const a = keys[lo]!;
  const b = keys[hi]!;
  if (!Number.isFinite(a.value) || !Number.isFinite(b.value)) {
    return Number.isFinite(b.value) ? b.value : fallback;
  }
  const span = b.t - a.t;
  if (span <= 0) return b.value;
  const u = (timeUs - a.t) / span;
  const ease = getEasing(b.easing ?? 'linear');
  const eased = typeof ease === 'function' ? ease(u) : linear(u);
  return a.value + (b.value - a.value) * eased;
}
