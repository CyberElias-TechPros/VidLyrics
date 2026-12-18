import { outputFrameAtTime, outputFrameCount, outputFrameTimeUs, type FrameRange } from '../export/frames';
import type { FrameState } from './frame';
import type { Scene } from './scene';

export interface ReviewSample {
  frame: number;
  label: 'First' | 'Last' | 'Intro' | 'Outro' | 'Scene entry' | 'Sample';
}

/** Sample a cut without retaining or drawing every frame. At most six stills. */
export function selectReviewSamples(scene: Scene, range: FrameRange): ReviewSample[] {
  const count = outputFrameCount(range);
  if (count === 0) return [];
  const samples = new Map<number, ReviewSample>();
  const add = (frame: number, label: ReviewSample['label']) => {
    if (frame < count && !samples.has(frame)) samples.set(frame, { frame, label });
  };
  add(0, 'First');
  add(count - 1, 'Last');

  const outroStartUs = scene.introUs + scene.durationUs;
  const addCard = (startUs: number, endUs: number, label: 'Intro' | 'Outro') => {
    const start = Math.max(range.rangeStartUs, startUs);
    const end = Math.min(range.rangeEndUs, endUs);
    if (start >= end) return;
    let frame = outputFrameAtTime(range, Math.floor((start + end) / 2));
    if (outputFrameTimeUs(range, frame) < start) frame++;
    if (outputFrameTimeUs(range, frame) < end) add(frame, label);
  };
  addCard(0, scene.introUs, 'Intro');
  addCard(outroStartUs, outroStartUs + scene.outroUs, 'Outro');

  const cuts = new Set<number>();
  for (const line of scene.lines) {
    const timeUs = scene.introUs + line.start;
    if (timeUs <= range.rangeStartUs || timeUs >= Math.min(outroStartUs, range.rangeEndUs)) continue;
    const before = outputFrameAtTime(range, timeUs);
    const first = outputFrameTimeUs(range, before) < timeUs ? before + 1 : before;
    // An extremely short cue may not land on any encoded frame.
    if (first < count && !samples.has(first) && outputFrameTimeUs(range, first) < scene.introUs + line.end) cuts.add(first);
  }
  const entries = [...cuts];
  if (entries.length) {
    add(entries[Math.floor(entries.length / 3)]!, 'Scene entry');
    add(entries[Math.floor(entries.length * 2 / 3)]!, 'Scene entry');
  }

  // Fill spare slots by bisecting the largest unrepresented stretch.
  while (samples.size < Math.min(6, count)) {
    const ordered = [...samples.keys()].sort((a, b) => a - b);
    let left = 0;
    let gap = 0;
    for (let i = 1; i < ordered.length; i++) {
      const prev = ordered[i - 1]!;
      const width = ordered[i]! - prev;
      if (width > gap) { left = prev; gap = width; }
    }
    add(left + Math.floor(gap / 2), 'Sample');
  }
  return [...samples.values()].sort((a, b) => a.frame - b.frame);
}

/** Inspect what was actually emitted by the frame painter, not the whole project. */
export function inspectReviewFrame(scene: Scene, state: FrameState) {
  const warnings: string[] = [];
  const backgrounds = [state.background, state.backgroundOverlay?.frame];
  if (backgrounds.some(bg => bg?.kind === 'image' && (!bg.image.assetId || !scene.assets.images.has(bg.image.assetId)))) {
    warnings.push('Background artwork is missing; the renderer uses a fallback.');
  }
  const missingSprites = new Set(state.sprites.filter(sprite => sprite.frameOpacity > 0.001 && sprite.drawWidth > 0 &&
    !scene.assets.images.has(sprite.assetId)).map(sprite => sprite.assetId));
  if (missingSprites.size) warnings.push(`${missingSprites.size} sprite ${missingSprites.size === 1 ? 'image is' : 'images are'} missing.`);
  const blocks = state.blocks.filter(block => block.opacity > 0.01);
  const fit = Math.min(1, ...blocks.map(block => block.fitScale));
  if (fit < 0.75) warnings.push(`A graphic block shrinks to ${Math.round(fit * 100)}% to fit. Check readability.`);

  // Safe-zone check (the same content box the safe-area guides draw): any
  // visible line whose live row boxes cross the box — speaker offsets,
  // entrances and scale included — is flagged with its worst overflow.
  const safeLeft = scene.box.contentLeft;
  const safeRight = scene.box.contentLeft + scene.box.contentWidth;
  let worstOverflow = 0;
  const overflowing = new Set<string>();
  for (const line of state.lines) {
    if (line.opacity <= 0.01) continue;
    for (const row of line.rows) {
      const cx = scene.width / 2;
      const left = cx + (row.originX + line.translateX - cx) * line.scale;
      const right = cx + (row.originX + row.widthPx + line.translateX - cx) * line.scale;
      const over = Math.max(safeLeft - left, right - safeRight, 0);
      if (over > 1) {
        overflowing.add(line.id);
        worstOverflow = Math.max(worstOverflow, over);
      }
    }
  }
  if (overflowing.size) {
    warnings.push(
      `${overflowing.size === 1 ? 'A line extends' : `${overflowing.size} lines extend`} past the safe area by up to ${Math.ceil(worstOverflow)}px. Check alignment, anchor or speaker offset.`
    );
  }
  const ids = new Set([...state.lines.filter(line => line.opacity > 0.01).map(line => line.id), ...blocks.map(block => block.id)]);
  const text = state.card ? [state.card.title, state.card.subtitle].filter(Boolean).join(' — ')
    : scene.lines.filter(line => ids.has(line.id)).slice(0, 3).map(line => line.text).join(' / ');
  return { warnings, text, section: state.card ? state.card.kind === 'intro' ? 'Intro card' : 'Outro card' : ids.size ? 'Body · visible scene' : 'Body · no visible scene' };
}
