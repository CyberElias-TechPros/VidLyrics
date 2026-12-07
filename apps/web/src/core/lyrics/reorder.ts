import type { Line } from '../types';
import { interpolateWords } from '../timing/distribute';
import { hasValidSceneBounds } from './sceneBoundaries';

/**
 * Move a timed scene within storyboard order while preserving each scene's
 * duration and the nonnegative gaps at timeline positions. Later scenes are
 * deterministically reflowed; media is never moved by wall-clock playback.
 */
export function reorderTimedLines(lines: Line[], lineId: string, deltaIndex: number): Line[] {
  if (!Number.isInteger(deltaIndex) || deltaIndex === 0 || lines.length < 2) return lines;
  // Reflowing malformed ranges would silently turn invalid timing into NaN or
  // guessed durations. Let the boundary review guide the user to fix timing first.
  if (lines.some(line => !hasValidSceneBounds(line))) return lines;
  const ordered = [...lines].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const from = ordered.findIndex(line => line.id === lineId);
  if (from < 0) return lines;
  const to = Math.max(0, Math.min(ordered.length - 1, from + deltaIndex));
  if (to === from) return lines;

  const gaps = ordered.map((line, index) => {
    const next = ordered[index + 1];
    return next ? Math.max(0, next.start - line.end) : 0;
  });
  const reordered = [...ordered];
  const [moving] = reordered.splice(from, 1);
  if (!moving) return lines;
  reordered.splice(to, 0, moving);

  const updated = new Map<string, Line>();
  let cursor = ordered[0]?.start ?? 0;
  for (let index = 0; index < reordered.length; index += 1) {
    const line = reordered[index];
    if (!line) continue;
    const duration = Math.max(1, line.end - line.start);
    const start = cursor;
    const end = start + duration;
    const offset = start - line.start;
    const timingsAreUsable = line.words.length > 0 && line.words.every((word, wordIndex) => {
      const previous = line.words[wordIndex - 1];
      return word.start >= line.start && word.end > word.start && word.end <= line.end && (!previous || word.start >= previous.start);
    });
    const moved = offset === 0
      ? line
      : {
          ...line,
          start,
          end,
          words: timingsAreUsable
            ? line.words.map(word => ({ ...word, start: word.start + offset, end: word.end + offset }))
            : interpolateWords({ ...line, start, end }, start, end)
        };
    updated.set(line.id, moved);
    cursor = end + (gaps[index] ?? 0);
  }

  return lines.map(line => updated.get(line.id) ?? line);
}
