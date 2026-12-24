import type { Line, Microseconds, Word } from '../types';
import { usFromMs } from '../time';

/**
 * Bulk region operations for the timing step (product gap: "Bulk timing
 * tools"): shift a range of lines, stretch it around its start, or snap
 * word starts to a beat grid.
 *
 * Invariants every operation preserves:
 * - `line.locked` or any `word.locked` inside the range → throw (explicit
 *   freezes are never overridden); lines outside the range are boundary
 *   obstacles and a result that would overlap them throws.
 * - Words stay in order and never overlap; times are microseconds ≥ 0.
 * - One operation = one undoable commit upstream.
 */

export interface BulkEditResult {
  lines: Line[];
  /** False for clamped no-ops — upstream can skip the commit. */
  changed: boolean;
  /** Human-readable outcome for the live status region. */
  message: string;
}

function normalizeRange(lines: Line[], a: number, b: number): { lo: number; hi: number } {
  if (!lines.length) throw new Error('There are no lines yet.');
  const lo = Math.min(a, b), hi = Math.max(a, b);
  if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < 0 || hi >= lines.length) {
    throw new Error('Pick a valid From/To line range first.');
  }
  return { lo, hi };
}

/** Throws when the range contains an explicit freeze (line or word lock). */
function assertRangeFree(lines: Line[], lo: number, hi: number): void {
  for (let i = lo; i <= hi; i++) {
    const line = lines[i];
    if (!line) continue;
    if (line.locked) throw new Error(`Line ${i + 1} is locked — adjust the range or unlock it.`);
    if (line.words.some(w => w.locked)) throw new Error(`Line ${i + 1} has a locked word — adjust the range or unlock it.`);
  }
}

function mapRange(lines: Line[], lo: number, hi: number, fn: (line: Line) => Line): Line[] {
  return lines.map((line, i) => (i >= lo && i <= hi ? fn(line) : line));
}

function moveWord(word: Word, delta: Microseconds): Word {
  return { ...word, start: Math.max(0, word.start + delta), end: Math.max(0, word.end + delta) };
}

/**
 * Shift every line in the range by `deltaMs`, clamped so the result never
 * crosses the line above (negative shifts) or runs into the line below
 * (positive shifts), and never goes below zero.
 */
export function shiftLineRange(all: Line[], a: number, b: number, deltaMs: number): BulkEditResult {
  const { lo, hi } = normalizeRange(all, a, b);
  assertRangeFree(all, lo, hi);
  if (!Number.isFinite(deltaMs)) throw new Error('Enter a shift in milliseconds.');
  const prev = lo > 0 ? all[lo - 1] : null;
  const next = hi < all.length - 1 ? all[hi + 1] : null;
  const firstStart = Math.min(...all.slice(lo, hi + 1).map(l => l.start));
  const lastEnd = Math.max(...all.slice(lo, hi + 1).map(l => l.end));
  let delta = usFromMs(deltaMs);
  if (delta < 0) delta = Math.max(delta, -(prev ? Math.max(0, firstStart - prev.end) : firstStart));
  if (delta > 0 && next) delta = Math.min(delta, next.start - lastEnd);
  if (delta === 0) return { lines: all, changed: false, message: 'Nothing moved — the range is up against a neighbour or the start of the track.' };
  const lines = mapRange(all, lo, hi, line => ({
    ...line,
    start: Math.max(0, line.start + delta),
    end: Math.max(0, line.end + delta),
    words: line.words.map(w => moveWord(w, delta))
  }));
  const ms = Math.round(delta / 1000);
  return { lines, changed: true, message: `Shifted ${hi - lo + 1} line${hi - lo === 0 ? '' : 's'} by ${ms > 0 ? '+' : ''}${ms} ms.` };
}

/**
 * Scale the range's timings around the range start by `scale`
 * (1 = unchanged, 2 = twice as long). Only a forward collision with the
 * line below can fail: pulling together never hits the line above.
 */
export function stretchLineRange(all: Line[], a: number, b: number, scale: number): BulkEditResult {
  const { lo, hi } = normalizeRange(all, a, b);
  assertRangeFree(all, lo, hi);
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('Enter a stretch percentage above 0.');
  if (scale === 1) return { lines: all, changed: false, message: 'Nothing changed — stretch is 100%.' };
  const anchor = Math.min(...all.slice(lo, hi + 1).map(l => l.start));
  const lastEnd = Math.max(...all.slice(lo, hi + 1).map(l => l.end));
  const scaledEnd = anchor + (lastEnd - anchor) * scale;
  const next = hi < all.length - 1 ? all[hi + 1] : null;
  if (next && scaledEnd > next.start) {
    throw new Error('Stretching would run into the line below — reduce the percentage or extend the range.');
  }
  const snap = (t: Microseconds): Microseconds => Math.max(0, Math.round(anchor + (t - anchor) * scale));
  const lines = mapRange(all, lo, hi, line => ({
    ...line,
    start: snap(line.start),
    end: snap(line.end),
    words: line.words.map(w => ({ ...w, start: snap(w.start), end: snap(w.end) }))
  }));
  return { lines, changed: true, message: `Stretched ${hi - lo + 1} line${hi - lo === 0 ? '' : 's'} to ${Math.round(scale * 100)}% of their timing.` };
}

/** Beat-grid spacing in microseconds; BPM clamped to a musically sane band. */
export function beatGridUs(bpm: number): { gridUs: number; bpm: number } {
  if (!Number.isFinite(bpm)) throw new Error('Enter a BPM.');
  const clamped = Math.min(300, Math.max(20, Math.round(bpm)));
  return { gridUs: Math.round(60_000_000 / clamped), bpm: clamped };
}

/**
 * Snap word starts onto the beat grid (origin 0). A word keeps its duration;
 * when rounding would collide with the previous word it is placed right after
 * it instead (grid is best-effort, order is absolute). A result that runs
 * into the line below throws.
 */
export function snapLineRange(all: Line[], a: number, b: number, bpm: number): BulkEditResult {
  const { lo, hi } = normalizeRange(all, a, b);
  assertRangeFree(all, lo, hi);
  const { gridUs, bpm: effective } = beatGridUs(bpm);
  const prev = lo > 0 ? all[lo - 1] : null;
  const next = hi < all.length - 1 ? all[hi + 1] : null;
  let cursor = prev ? prev.end : 0;
  let moved = 0, total = 0;
  let lastEnd = cursor;
  const lines = mapRange(all, lo, hi, line => {
    const words = line.words.map(w => {
      total++;
      const candidate = Math.max(cursor, Math.round(w.start / gridUs) * gridUs);
      const placed = Math.max(candidate, cursor);
      if (placed !== w.start) moved++;
      const end = placed + Math.max(1, w.end - w.start);
      cursor = end;
      return { ...w, start: placed, end };
    });
    lastEnd = cursor;
    const starts = words.map(w => w.start), ends = words.map(w => w.end);
    return { ...line, words, start: Math.min(...starts), end: Math.max(...ends) };
  });
  if (next && lastEnd > next.start) {
    throw new Error('Snapping would run into the line below — adjust the BPM or the range.');
  }
  return {
    lines,
    changed: moved > 0,
    message: `Snapped ${moved} of ${total} words to the ${Math.round(gridUs / 1000)} ms beat grid (${effective} BPM).`
  };
}
