import type { Line } from '../types';
import type { SilenceRange } from './silence';
import { interpolateWords, lineWeight } from './distribute';

export function isTimingAnchor(line: Line): boolean {
  return line.locked || ['human', 'tap', 'tts'].includes(line.source) || line.words.some(w => w.locked || w.source === 'human');
}

export interface EstimateOptions {
  /** Audio-detected pauses fully inside an estimated run become hard
   * boundaries: lines spread within each segment and never cross a real
   * pause, mirroring "cut in the middle of each pause". */
  pauses?: readonly SilenceRange[];
}

/** Split `count` lines across segments proportional to duration (largest remainder). */
function allocateByDuration(count: number, durations: number[]): number[] {
  const total = durations.reduce((a, b) => a + b, 0);
  const exact = durations.map(d => (total > 0 ? (count * d) / total : 0));
  const base = exact.map(e => Math.floor(e));
  const left = count - base.reduce((a, b) => a + b, 0);
  const order = exact
    .map((e, i) => ({ i, frac: e - Math.floor(e) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; k < left && k < order.length; k++) {
    const i = order[k]!.i;
    base[i] = (base[i] ?? 0) + 1;
  }
  return base;
}

/** Fit only the unconfirmed runs between anchors. Never normalize, sort, or
 * shift a confirmed occurrence as a side effect of estimating another line. */
export function estimateAroundAnchors(lines: Line[], duration: number, options: EstimateOptions = {}): Line[] {
  const result = lines.slice();
  const pauses = (options.pauses ?? []).slice().sort((a, b) => a.startUs - b.startUs);
  for (let first = 0; first < lines.length;) {
    if (isTimingAnchor(lines[first]!)) { first++; continue; }
    let last = first + 1;
    while (last < lines.length && !isTimingAnchor(lines[last]!)) last++;
    const start = lines[first - 1]?.end ?? 0;
    const end = Math.min(duration, lines[last]?.start ?? duration);
    if (end > start) {
      const run = lines.slice(first, last);
      const mids = pauses
        .filter(p => p.startUs > start && p.endUs < end)
        .map(p => Math.round((p.startUs + p.endUs) / 2));
      const bounds = [start, ...mids, end];
      const segments: Array<{ from: number; to: number; count: number }> = [];
      for (let b = 0; b + 1 < bounds.length; b++) {
        const from = bounds[b]!, to = bounds[b + 1]!;
        if (to > from) segments.push({ from, to, count: 0 });
      }
      const counts = allocateByDuration(run.length, segments.map(s => s.to - s.from));
      segments.forEach((seg, i) => { seg.count = counts[i] ?? 0; });
      let cursor = 0;
      let global = first;
      for (const seg of segments) {
        const chunk = run.slice(cursor, cursor + seg.count);
        cursor += seg.count;
        if (!chunk.length) continue;
        const weights = chunk.map(l => lineWeight(l.text));
        const sum = weights.reduce((a,b) => a + b, 0);
        let used = 0, at = seg.from;
        weights.forEach((weight,i) => {
          used += weight;
          const until = seg.from + Math.round((seg.to - seg.from) * used / sum);
          const line: Line = { ...chunk[i]!, start: at, end: until, source: 'estimate', confidence: 0.3 };
          result[global] = { ...line, words: interpolateWords(line, at, until) };
          global++;
          at = until;
        });
      }
    }
    first = last;
  }
  return result;
}
