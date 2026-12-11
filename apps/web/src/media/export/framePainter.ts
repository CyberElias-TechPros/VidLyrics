import { renderFrame, type MeasureFn } from '../../core/render/frame';
import type { Scene } from '../../core/render/scene';
import type { Microseconds } from '../../core/time';

export type OutputCanvas = HTMLCanvasElement | OffscreenCanvas;

export function createOutputCanvas(width: number, height: number): OutputCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function outputFit(scene: Pick<Scene, 'width' | 'height'>, width: number, height: number) {
  const scale = Math.min(width / scene.width, height / scene.height);
  return { scale, left: (width - scene.width * scale) / 2, top: (height - scene.height * scale) / 2 };
}

/** The delivery painter: no editor guides, heat overlay, or drawing outside the composition. */
export function createOutputPainter(canvas: OutputCanvas, scene: Scene, measure: MeasureFn) {
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: false }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error('Could not create a 2D rendering context. Try a smaller output resolution.');
  const { width, height } = canvas;
  const { scale, left, top } = outputFit(scene, width, height);
  // Bars stay black, even when sprites and glowing text move off-stage.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  return (timeUs: Microseconds) => {
    ctx.save();
    try {
      ctx.setTransform(scale, 0, 0, scale, left, top);
      ctx.beginPath();
      ctx.rect(0, 0, scene.width, scene.height);
      ctx.clip();
      return renderFrame(ctx, scene, timeUs, { measure });
    } finally {
      ctx.restore();
    }
  };
}

export async function prepareSceneFonts(scene: Scene): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  try {
    await document.fonts.ready;
    for (const family of scene.requiredFonts) {
      await document.fonts.load(`${scene.design.typography.weight} 100px "${family}"`).catch(() => undefined);
    }
    await document.fonts.ready;
  } catch {
    // Use the same fallback stack for stills and video if fonts can't load.
  }
}

export function canvasToPng(canvas: OutputCanvas): Promise<Blob> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: 'image/png' });
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(new Error('Could not save a PNG at this resolution. Try a smaller output size.'));
  }, 'image/png'));
}
