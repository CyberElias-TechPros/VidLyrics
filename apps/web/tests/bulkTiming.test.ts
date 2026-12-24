import { describe, expect, it } from 'vitest';
import { beatGridUs, shiftLineRange, snapLineRange, stretchLineRange } from '../src/core/timing/bulk';
import type { Line, Word } from '../src/core/types';

/** Indexed access under noUncheckedIndexedAccess, narrowed for assertions. */
function at<T>(items: readonly T[], index: number): T {
  const value = items[index];
  if (value === undefined) throw new Error(`No item at ${index}`);
  return value;
}

function word(id: string, start: number, end: number, extra: Partial<Word> = {}): Word {
  return { id, text: id, norm: id, start, end, confidence: 1, source: 'human', locked: false, ...extra };
}

function line(id: string, start: number, end: number, words: Word[], extra: Partial<Line> = {}): Line {
  return {
    id, text: id, words, start, end, sectionId: null, locked: false, style: {},
    speaker: null, translation: null, source: 'estimate', ...extra
  };
}

/**
 * Three lines with breathing room between them (µs):
 * l1 0–1s, l2 1.2–2.2s, l3 2.5–3.5s — gaps are what a shift can absorb.
 */
function fixture(): Line[] {
  return [
    line('l1', 0, 1_000_000, [word('a', 0, 500_000), word('b', 500_000, 1_000_000)]),
    line('l2', 1_200_000, 2_200_000, [word('c', 1_200_000, 1_700_000), word('d', 1_700_000, 2_200_000)]),
    line('l3', 2_500_000, 3_500_000, [word('e', 2_500_000, 3_000_000), word('f', 3_000_000, 3_500_000)])
  ];
}

describe('bulk timing tools', () => {
  it('shifts a range by a positive delta without touching the line below', () => {
    const { lines, message, changed } = shiftLineRange(fixture(), 0, 1, 250);
    expect(changed).toBe(true);
    expect(at(lines, 0).start).toBe(250_000);
    expect(at(at(lines, 0).words, 0).start).toBe(250_000);
    expect(at(at(lines, 1).words, 1).end).toBe(2_450_000);
    expect(at(lines, 2).start).toBe(2_500_000); // untouched
    expect(message).toContain('+250 ms');
  });

  it('clamps a backward shift to the gap above the range', () => {
    const lines = fixture();
    lines[1] = { ...at(lines, 1), start: 1_400_000, end: 2_400_000, words: at(lines, 1).words.map(w => ({ ...w, start: w.start + 200_000, end: w.end + 200_000 })) };
    const result = shiftLineRange(lines, 1, 1, -1000); // 10s back → clamped to the 400ms gap
    expect(at(result.lines, 1).start).toBe(1_000_000); // = prev.end, no overlap
    expect(result.message).toContain('by -400 ms');
  });

  it('reports an honest no-op when a contiguous range cannot move', () => {
    const contiguous = [
      line('l1', 0, 1_000_000, [word('a', 0, 1_000_000)]),
      line('l2', 1_000_000, 2_000_000, [word('b', 1_000_000, 2_000_000)])
    ];
    const result = shiftLineRange(contiguous, 1, 1, -100);
    expect(result.changed).toBe(false);
    expect(result.lines).toBe(contiguous);
    expect(result.message).toMatch(/Nothing moved/);
  });

  it('refuses to shift a range containing a locked line', () => {
    const lines = fixture();
    lines[1] = { ...at(lines, 1), locked: true };
    expect(() => shiftLineRange(lines, 0, 2, 100)).toThrow(/locked/i);
  });

  it('refuses a stretch that would run into the line below', () => {
    expect(() => stretchLineRange(fixture(), 0, 1, 4)).toThrow(/line below/i);
  });

  it('stretches around the range anchor when there is room', () => {
    const lines = fixture();
    lines[1] = line('l2', 2_500_000, 3_500_000, [word('c', 2_500_000, 3_000_000), word('d', 3_000_000, 3_500_000)]);
    const { lines: out, message } = stretchLineRange(lines, 0, 0, 2);
    expect(at(out, 0).start).toBe(0); // anchor fixed
    expect(at(out, 0).end).toBe(2_000_000); // 1s → 2s
    expect(at(at(out, 0).words, 1).end).toBe(2_000_000);
    expect(at(out, 1).start).toBe(2_500_000); // untouched
    expect(message).toContain('200%');
  });

  it('snaps word starts onto the 120 BPM grid and keeps durations', () => {
    const lines = [line('l1', 0, 1_040_000, [word('a', 0, 480_000), word('b', 520_000, 1_040_000)])];
    const { lines: out, message, changed } = snapLineRange(lines, 0, 0, 120); // grid = 500ms
    expect(changed).toBe(true);
    expect(at(at(out, 0).words, 0).start).toBe(0);
    expect(at(at(out, 0).words, 1).start).toBe(500_000); // 520ms → 500ms
    expect(at(at(out, 0).words, 1).end).toBe(1_020_000); // duration kept
    expect(message).toContain('500 ms');
  });

  it('keeps words ordered when a snap would collide', () => {
    const tight = [line('l1', 0, 510_000, [word('a', 0, 505_000), word('b', 506_000, 510_000)])];
    const snapped = at(snapLineRange(tight, 0, 0, 120).lines, 0);
    const first = at(snapped.words, 0), second = at(snapped.words, 1);
    expect(second.start).toBeGreaterThanOrEqual(first.end);
    expect(second.end).toBeGreaterThan(second.start);
  });

  it('clamps BPM into the supported band', () => {
    expect(beatGridUs(1).bpm).toBe(20);
    expect(beatGridUs(9999).bpm).toBe(300);
    expect(beatGridUs(60).gridUs).toBe(1_000_000);
  });

  it('rejects an empty or out-of-bounds range', () => {
    expect(() => shiftLineRange([], 0, 0, 100)).toThrow(/no lines/i);
    expect(() => shiftLineRange(fixture(), 0, 9, 100)).toThrow(/range/i);
  });
});
