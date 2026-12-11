import { outputFrameTimeUs, type FrameOutput } from '../../core/export/frames';
import type { MeasureFn } from '../../core/render/frame';
import type { Scene } from '../../core/render/scene';
import { inspectReviewFrame, type ReviewSample } from '../../core/render/review';
import { canvasToPng, createOutputCanvas, createOutputPainter } from './framePainter';

export function thumbnailSize(output: Pick<FrameOutput, 'width' | 'height'>, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(output.width, output.height));
  return { width: Math.max(1, Math.round(output.width * scale)), height: Math.max(1, Math.round(output.height * scale)) };
}

export async function renderFramePng(scene: Scene, measure: MeasureFn, output: FrameOutput, frame: number): Promise<Blob> {
  const canvas = createOutputCanvas(output.width, output.height);
  createOutputPainter(canvas, scene, measure)(outputFrameTimeUs(output, frame));
  return canvasToPng(canvas);
}

/** A shareable, bounded proof: reuse one thumbnail surface, label output indices and composition time. */
export async function renderReviewSheet(scene: Scene, measure: MeasureFn, output: FrameOutput, samples: ReviewSample[], title: string): Promise<Blob> {
  const thumbSize = thumbnailSize(output, 300);
  const thumb = createOutputCanvas(thumbSize.width, thumbSize.height);
  const paint = createOutputPainter(thumb, scene, measure);
  const padding = 16;
  const header = 64;
  const cols = Math.min(samples.length, 3);
  const cellWidth = Math.max(thumb.width, 220) + padding * 2;
  const cellHeight = thumb.height + 64;
  const sheet = createOutputCanvas(cols * cellWidth, header + Math.ceil(samples.length / cols) * cellHeight + padding);
  const ctx = sheet.getContext('2d', { alpha: false }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error('Could not create a canvas for the contact sheet.');
  ctx.fillStyle = '#141822';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.fillStyle = '#f1f4fa';
  ctx.font = 'bold 19px sans-serif';
  ctx.fillText(title.slice(0, 80) || 'VidLyrics', padding, 26, sheet.width - padding * 2);
  ctx.font = '13px sans-serif';
  ctx.fillStyle = '#b1bbce';
  ctx.fillText(`Contact sheet · ${output.width} × ${output.height} · ${output.fps} fps · frame # / cut time`, padding, 48, sheet.width - padding * 2);
  for (const [index, sample] of samples.entries()) {
    const x = (index % cols) * cellWidth + padding;
    const y = header + Math.floor(index / cols) * cellHeight;
    const timeUs = outputFrameTimeUs(output, sample.frame);
    const state = paint(timeUs);
    const { warnings } = inspectReviewFrame(scene, state);
    ctx.fillStyle = '#202635';
    ctx.fillRect(x, y, cellWidth - padding, cellHeight - 8);
    ctx.drawImage(thumb, x + (cellWidth - padding - thumb.width) / 2, y);
    const textWidth = cellWidth - padding - 20;
    ctx.fillStyle = '#ffcf83';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(`${sample.label} · #${sample.frame} · ${(timeUs / 1_000_000).toFixed(6)}s`, x + 10, y + thumb.height + 21, textWidth);
    ctx.fillStyle = '#b1bbce';
    ctx.font = '12px sans-serif';
    ctx.fillText(warnings.length ? `Review: ${warnings.length} ${warnings.length === 1 ? 'note' : 'notes'}` : 'Rendered sample', x + 10, y + thumb.height + 40, textWidth);
  }
  return canvasToPng(sheet);
}
