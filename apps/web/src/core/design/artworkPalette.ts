/**
 * Palette from artwork (ContentSkills "style matching" idea, local-only):
 * pick the dominant colours of an image so a new background image seeds the
 * project palette instead of fighting it. Pure over RGBA pixels — the bitmap
 * sampling lives in `sampleImagePalette` (browser only) so the colour logic
 * stays unit-testable.
 */

function rgbToHex(r: number, g: number, b: number): string {
  const part = (v: number) => Math.round(v).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

/**
 * Dominant colours from RGBA pixel data (4 bytes per pixel), most frequent
 * first. Near-black and near-white pixels are skipped so text contrast is
 * preserved; if everything is extreme, the most frequent extremes win.
 * Deterministic: bucket ties break by bucket index.
 */
export function dominantColors(pixels: ArrayLike<number>, count = 4): string[] {
  const all = new Map<number, { r: number; g: number; b: number; n: number; extreme: boolean }>();
  const length = pixels.length - (pixels.length % 4);
  for (let i = 0; i < length; i += 4) {
    const r = pixels[i] ?? 0;
    const g = pixels[i + 1] ?? 0;
    const b = pixels[i + 2] ?? 0;
    const alpha = pixels[i + 3] ?? 255;
    if (alpha < 128) continue;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // 32 levels per channel keeps hue fidelity while merging dither noise.
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const bucket = all.get(key);
    if (bucket) bucket.n += 1;
    else all.set(key, { r, g, b, n: 1, extreme: luma < 18 || luma > 238 });
  }

  const byFrequency = (a: [number, { n: number }], b: [number, { n: number }]) => b[1].n - a[1].n || a[0] - b[0];
  const ranked = [...all.entries()].filter(([, bucket]) => !bucket.extreme).sort(byFrequency);
  const picks: { r: number; g: number; b: number }[] = [];
  for (const [, bucket] of ranked) {
    // Collapse near-duplicates so the palette is varied, not five greys.
    const tooClose = picks.some(
      (pick) => Math.abs(pick.r - bucket.r) + Math.abs(pick.g - bucket.g) + Math.abs(pick.b - bucket.b) < 96
    );
    if (tooClose) continue;
    picks.push(bucket);
    if (picks.length >= count) break;
  }

  if (picks.length === 0) {
    // Extreme-only image (all near-black or near-white): use its mode.
    const first = [...all.entries()].sort(byFrequency)[0]?.[1];
    return first ? [rgbToHex(first.r, first.g, first.b)] : [];
  }
  return picks.map((pick) => rgbToHex(pick.r, pick.g, pick.b));
}

/** Browser-only: sample a File/Blob into dominant colours (24×24 is plenty). */
export async function sampleImagePalette(source: Blob | ImageBitmap, count = 4): Promise<string[]> {
  const bitmap = source instanceof ImageBitmap ? source : await createImageBitmap(source);
  try {
    const size = 24;
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(size, size) : document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = (canvas as OffscreenCanvas).getContext('2d', { willReadFrequently: true }) as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!ctx) return [];
    ctx.drawImage(bitmap, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;
    return dominantColors(data, count);
  } finally {
    if (!(source instanceof ImageBitmap)) bitmap.close();
  }
}
