import { describe, expect, it } from 'vitest';
import { createLine } from '../src/core/project/factory';
import { interpolateWords } from '../src/core/timing/distribute';
import { reorderTimedLines } from '../src/core/lyrics/reorder';
import { usFromSeconds } from '../src/core/time';

function timedLine(text: string, start: number, end: number) {
  const line = createLine(text, { start: usFromSeconds(start), end: usFromSeconds(end), source: 'human' });
  line.words = interpolateWords(line, line.start, line.end);
  return line;
}

describe('timed scene ordering', () => {
  it('moves a scene earlier while preserving each duration, position gaps, and word offsets', () => {
    const first = timedLine('Opening shot', 1, 3);
    const second = timedLine('Character arrives', 4, 5);
    const third = timedLine('Closing shot', 6, 8);
    const result = reorderTimedLines([first, second, third], second.id, -1);
    const ordered = [...result].sort((a, b) => a.start - b.start);

    expect(ordered.map(line => line.text)).toEqual(['Character arrives', 'Opening shot', 'Closing shot']);
    expect(ordered.map(line => [line.start, line.end])).toEqual([
      [usFromSeconds(1), usFromSeconds(2)],
      [usFromSeconds(3), usFromSeconds(5)],
      [usFromSeconds(6), usFromSeconds(8)]
    ]);
    expect(ordered[0]?.words.every(word => word.start >= ordered[0]!.start && word.end <= ordered[0]!.end)).toBe(true);
    expect(ordered[1]?.words[0]?.start).toBe(ordered[1]?.start);
  });

  it('does not mutate or move beyond either end of the storyboard', () => {
    const first = timedLine('First', 0, 2);
    const second = timedLine('Second', 2, 4);
    const lines = [first, second];
    expect(reorderTimedLines(lines, first.id, -1)).toBe(lines);
    expect(reorderTimedLines(lines, second.id, 1)).toBe(lines);
    expect(first.start).toBe(0);
    expect(second.start).toBe(usFromSeconds(2));
  });

  it('refuses to reflow scenes with invalid or non-finite bounds', () => {
    const valid = timedLine('Valid scene', 0, 2);
    const zeroDuration = createLine('Zero duration', { start: usFromSeconds(2), end: usFromSeconds(2) });
    const invalidNumber = createLine('Invalid number', { start: Number.NaN, end: usFromSeconds(5) });

    for (const invalid of [zeroDuration, invalidNumber]) {
      const lines = [valid, invalid];
      expect(reorderTimedLines(lines, valid.id, 1)).toBe(lines);
      expect(valid.start).toBe(0);
      expect(valid.end).toBe(usFromSeconds(2));
    }
  });

  it('repairs placeholder word timings when moving an untimed script scene', () => {
    const first = createLine('No measured word cues', { start: usFromSeconds(3), end: usFromSeconds(6) });
    const second = timedLine('Opening', 0, 2);
    const result = reorderTimedLines([second, first], first.id, -1);
    const moved = result.find(line => line.id === first.id)!;
    expect(moved.start).toBe(0);
    expect(moved.words.every(word => word.start >= moved.start && word.end <= moved.end)).toBe(true);
  });
});
