import type { Line } from '../types';

export const SCENE_PAUSE_REVIEW_THRESHOLD_US = 500_000;

export interface SceneBoundaryPair {
  before: Line;
  after: Line;
  durationUs: number;
}

export interface SceneBoundaryReview {
  /** Long pauses are informational; silence can be intentional. */
  pauses: SceneBoundaryPair[];
  /** Overlapping scenes whose incoming scene has no explicit transition. */
  untransitionedOverlaps: SceneBoundaryPair[];
  /** Overlaps with an explicit non-none transition on the incoming scene. */
  transitionedOverlaps: SceneBoundaryPair[];
  /** Scene IDs whose start/end cannot define a valid positive-duration interval. */
  invalidSceneTimingLineIds: string[];
  /** Scene IDs with authored word cues outside their scene interval. */
  invalidWordCueLineIds: string[];
}

export function hasValidSceneBounds(line: Line): boolean {
  return Number.isFinite(line.start) && Number.isFinite(line.end) && line.start >= 0 && line.end > line.start;
}

/** Inspect scripted/spec scenes without rewriting authored timing. */
export function reviewSceneBoundaries(lines: Line[]): SceneBoundaryReview {
  const ordered = lines
    .filter(line => line.text.trim().length > 0)
    .sort((a, b) => {
      const aHasUsableStart = Number.isFinite(a.start) && a.start >= 0;
      const bHasUsableStart = Number.isFinite(b.start) && b.start >= 0;
      if (aHasUsableStart !== bHasUsableStart) return aHasUsableStart ? -1 : 1;
      if (aHasUsableStart && bHasUsableStart && a.start !== b.start) return a.start - b.start;
      return a.id.localeCompare(b.id);
    });
  const pauses: SceneBoundaryPair[] = [];
  const untransitionedOverlaps: SceneBoundaryPair[] = [];
  const transitionedOverlaps: SceneBoundaryPair[] = [];
  const invalidSceneTimingLineIds = new Set<string>();
  const invalidWordCueLineIds = new Set<string>();
  for (const line of lines) {
    if (!hasValidSceneBounds(line)) invalidSceneTimingLineIds.add(line.id);
  }

  for (const line of ordered) {
    // New/untimed words often carry placeholder 0..0 times. The renderer derives
    // those safely, so only inspect a word cue set once it contains real timings.
    const hasAuthoredWordTiming = line.words.some(word => word.start !== 0 || word.end !== 0);
    if (hasValidSceneBounds(line) && hasAuthoredWordTiming && line.words.some(word =>
      !Number.isFinite(word.start) || !Number.isFinite(word.end) ||
      word.start < line.start || word.end > line.end || word.end <= word.start
    )) {
      invalidWordCueLineIds.add(line.id);
    }
  }

  for (let index = 0; index < ordered.length - 1; index += 1) {
    const before = ordered[index]!;
    const after = ordered[index + 1]!;
    // Invalid timing is reported above; it cannot reliably establish a gap or overlap.
    if (!hasValidSceneBounds(before) || !hasValidSceneBounds(after)) continue;
    const deltaUs = after.start - before.end;
    if (deltaUs >= SCENE_PAUSE_REVIEW_THRESHOLD_US) {
      pauses.push({ before, after, durationUs: deltaUs });
    } else if (deltaUs < 0) {
      const pair = { before, after, durationUs: -deltaUs };
      if (after.scene?.transition && after.scene.transition !== 'none') transitionedOverlaps.push(pair);
      else untransitionedOverlaps.push(pair);
    }
  }

  const sortIds = (ids: Set<string>) => [...ids].sort((a, b) => a.localeCompare(b));
  return {
    pauses,
    untransitionedOverlaps,
    transitionedOverlaps,
    invalidSceneTimingLineIds: sortIds(invalidSceneTimingLineIds),
    invalidWordCueLineIds: sortIds(invalidWordCueLineIds)
  };
}
