import type { Line } from '../types';
import { hasValidSceneBounds } from './sceneBoundaries';

export interface WordCueBoundsRepair {
  line: Line;
  repairedCount: number;
  lockedCount: number;
}

/**
 * Clamp only out-of-scene word cues. Existing valid word timings are retained
 * byte-for-byte; repaired cues are marked as estimates with conservative confidence.
 * A locked line/word is never changed. Invalid scene ranges require a separate,
 * explicit timing edit and are not guessed here.
 */
export function repairWordCueBounds(line: Line): WordCueBoundsRepair {
  if (!hasValidSceneBounds(line)) return { line, repairedCount: 0, lockedCount: 0 };

  let repairedCount = 0;
  let lockedCount = 0;
  const words = line.words.map(word => {
    const isValid = Number.isFinite(word.start) && Number.isFinite(word.end) &&
      word.start >= line.start && word.end <= line.end && word.end > word.start;
    if (isValid) return word;
    if (line.locked || word.locked) {
      lockedCount += 1;
      return word;
    }

    const requestedStart = Number.isFinite(word.start) ? word.start : line.start;
    const start = Math.max(line.start, Math.min(line.end - 1, requestedStart));
    const requestedEnd = Number.isFinite(word.end) ? word.end : start + 1;
    const end = Math.max(start + 1, Math.min(line.end, requestedEnd));
    repairedCount += 1;
    return {
      ...word,
      start,
      end,
      confidence: Number.isFinite(word.confidence) ? Math.min(word.confidence, 0.3) : 0.3,
      source: 'estimate' as const
    };
  });

  return {
    line: repairedCount > 0 ? { ...line, words } : line,
    repairedCount,
    lockedCount
  };
}
