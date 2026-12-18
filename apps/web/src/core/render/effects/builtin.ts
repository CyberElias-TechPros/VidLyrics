import { clamp01, noise1 } from '../easing';
import type { EffectDefinition, EffectParams } from './types';

/**
 * Phase-1 built-in effects: four pure-Canvas2D passes with no GPU dependency.
 *
 * All four run AFTER the scene is composed (background → sprites → text →
 * brand) and BEFORE the editor-only guides, inside `renderFrame`. They share
 * one scratch-canvas pool keyed by the destination canvas so nothing is
 * allocated per frame.
 */

function num(params: EffectParams, key: string, fallback: number): number {
  const value = params[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/* ------------------------------------------------------------------ *
 * SCRATCH POOL
 * ------------------------------------------------------------------ */

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

interface ScratchPair {
  /** Full copy of the destination, or intermediate for single-pass effects. */
  a: AnyCanvas | null;
  /** Second surface for per-channel work (RGB split). */
  b: AnyCanvas | null;
}

function makeCanvas(width: number, height: number): AnyCanvas | null {
  if (width < 1 || height < 1) return null;
  try {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
    if (typeof document !== 'undefined') return document.createElement('canvas');
  } catch {
    // A browser can refuse a large surface; the effect degrades to a no-op.
  }
  return null;
}

function context2d(canvas: AnyCanvas): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null {
  try {
    return canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  } catch {
    return null;
  }
}

const scratchPool = new WeakMap<object, ScratchPair>();

/**
 * Two reusable surfaces matching the destination's device size. Re-keyed per
 * destination canvas, so preview (composition-sized) and export (output-sized)
 * each keep their own correctly sized pair.
 */
function getScratch(destination: { width: number; height: number } & object): ScratchPair {
  const cached = scratchPool.get(destination);
  if (cached && cached.a?.width === destination.width && cached.a?.height === destination.height) {
    return cached;
  }
  const pair: ScratchPair = {
    a: makeCanvas(destination.width, destination.height),
    b: makeCanvas(destination.width, destination.height)
  };
  scratchPool.set(destination, pair);
  return pair;
}

/* ------------------------------------------------------------------ *
 * VIGNETTE
 * ------------------------------------------------------------------ */

export const vignetteEffect: EffectDefinition = {
  id: 'vignette',
  label: 'Vignette',
  category: 'light',
  description: 'Darkens the corners so faces and type stay the subject.',
  params: [
    { key: 'strength', label: 'Strength', kind: 'number', default: 0.5, min: 0, max: 1, step: 0.02 },
    { key: 'radius', label: 'Radius', kind: 'number', default: 0.62, min: 0.1, max: 1, step: 0.02 }
  ],
  paint(ctx, { scene }, params) {
    const strength = num(params, 'strength', 0.5);
    if (strength <= 0.001) return;
    const { width, height } = scene;
    const cx = width / 2;
    const cy = height / 2;
    const outer = Math.hypot(width, height) / 2;
    const inner = outer * clamp01(num(params, 'radius', 0.62)) * 0.92;
    const gradient = ctx.createRadialGradient(cx, cy, inner, cx, cy, outer);
    gradient.addColorStop(0, 'rgba(0,0,0,0)');
    gradient.addColorStop(1, `rgba(0,0,0,${clamp01(strength)})`);
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
};

/* ------------------------------------------------------------------ *
 * FILM GRAIN
 * ------------------------------------------------------------------ */

/**
 * Deterministic speckle grain. Each dot's position and brightness come from
 * `noise1(index + phase)` where `phase` is a whole function of `timeUs`
 * (~60 Hz flicker), so the same timestamp always yields the same grain — in
 * preview, in a scrub, and in the encoded file.
 */
export const filmGrainEffect: EffectDefinition = {
  id: 'filmGrain',
  label: 'Film grain',
  category: 'texture',
  description: 'Seeded speckle noise that flickers with time, never with the clock.',
  params: [
    { key: 'amount', label: 'Amount', kind: 'number', default: 0.14, min: 0, max: 0.6, step: 0.01 },
    { key: 'size', label: 'Grain size', kind: 'number', default: 1.6, min: 1, max: 4, step: 0.1 }
  ],
  paint(ctx, { scene, timeUs }, params) {
    const amount = num(params, 'amount', 0.14);
    if (amount <= 0.001) return;
    const { width, height } = scene;
    // Density scales with area but stays bounded so 4K does not quadruple cost.
    const count = Math.round(Math.min(1400, Math.max(160, (width * height) / 2600)));
    const scale = Math.max(1, height / 1080);
    const dot = Math.max(1, num(params, 'size', 1.6) * scale);
    // Reduced motion freezes the flicker at phase 0 — grain stays, strobing goes.
    const phase = scene.reduceMotion ? 0 : Math.floor(timeUs / 16_667);
    ctx.save();
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = clamp01(amount);
    for (let i = 0; i < count; i += 1) {
      const x = (noise1(i * 12.9898 + phase * 78.233) * 0.5 + 0.5) * width;
      const y = (noise1(i * 39.3468 + phase * 11.135 + 7) * 0.5 + 0.5) * height;
      const value = Math.round(128 + noise1(i * 4.172 + phase * 0.731 + 3) * 112);
      const channel = Math.max(0, Math.min(255, value));
      ctx.fillStyle = `rgb(${channel},${channel},${channel})`;
      ctx.fillRect(x, y, dot, dot);
    }
    ctx.restore();
  }
};

/* ------------------------------------------------------------------ *
 * COLOUR GRADE
 * ------------------------------------------------------------------ */

/**
 * Exposure / saturation / contrast through the canvas `filter` property,
 * applied by copying the composed frame to a scratch surface and drawing it
 * back under an identity transform (so the letterbox clip still holds).
 *
 * Where `ctx.filter` is unavailable the effect falls back to a plain exposure
 * wash rather than silently doing nothing; both paths are pure functions of
 * the resolved parameters, so preview and export stay identical within a
 * browser.
 */
export const colorGradeEffect: EffectDefinition = {
  id: 'colorGrade',
  label: 'Colour grade',
  category: 'colour',
  description: 'Exposure, saturation and contrast over the finished frame.',
  params: [
    { key: 'exposure', label: 'Exposure', kind: 'number', default: 0, min: -1, max: 1, step: 0.02 },
    { key: 'saturation', label: 'Saturation', kind: 'number', default: 1, min: 0, max: 2, step: 0.02 },
    { key: 'contrast', label: 'Contrast', kind: 'number', default: 1, min: 0.4, max: 1.8, step: 0.02 }
  ],
  paint(ctx, { scene }, params) {
    const exposure = num(params, 'exposure', 0);
    const saturation = num(params, 'saturation', 1);
    const contrast = num(params, 'contrast', 1);
    const filter = [
      Math.abs(exposure) > 0.001 ? `brightness(${(1 + exposure * 0.55).toFixed(4)})` : '',
      Math.abs(saturation - 1) > 0.001 ? `saturate(${saturation.toFixed(4)})` : '',
      Math.abs(contrast - 1) > 0.001 ? `contrast(${contrast.toFixed(4)})` : ''
    ].filter(Boolean).join(' ');
    if (!filter) return;

    const destination = ctx.canvas as (AnyCanvas & { width: number; height: number }) | undefined;
    if (!destination) return;

    // Runtime feature detect without narrowing the context union: browsers
    // lacking canvas `filter` expose the property as undefined, not absent.
    const supportsFilter = typeof (ctx as { filter?: string }).filter === 'string';
    if (!supportsFilter) {
      // Honest degradation: exposure only, no filter machinery.
      if (Math.abs(exposure) > 0.001) {
        ctx.save();
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = clamp01(Math.abs(exposure) * 0.55);
        ctx.fillStyle = exposure > 0 ? '#ffffff' : '#000000';
        ctx.fillRect(0, 0, scene.width, scene.height);
        ctx.restore();
      }
      return;
    }

    const { a } = getScratch(destination);
    if (!a) return;
    const scratchCtx = context2d(a);
    if (!scratchCtx) return;

    scratchCtx.setTransform(1, 0, 0, 1, 0, 0);
    scratchCtx.globalCompositeOperation = 'source-over';
    scratchCtx.globalAlpha = 1;
    scratchCtx.clearRect(0, 0, a.width, a.height);
    scratchCtx.drawImage(destination, 0, 0);

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.filter = filter;
    ctx.drawImage(a, 0, 0);
    ctx.filter = 'none';
    ctx.restore();
  }
};

/* ------------------------------------------------------------------ *
 * RGB SPLIT
 * ------------------------------------------------------------------ */

/**
 * Classic chromatic split: isolate each channel of the composed frame with a
 * multiply pass, then add the three channels back at offset positions.
 *
 * At `amount = 0` the three offsets are zero and the lighter-sum reconstructs
 * the original frame exactly; at any other value the pass costs a bounded
 * number of full-frame composites, which is why it early-returns when neutral.
 */
export const rgbSplitEffect: EffectDefinition = {
  id: 'rgbSplit',
  label: 'RGB split',
  category: 'distortion',
  description: 'Separates red and blue channels for a glitch or anaglyph edge.',
  params: [
    { key: 'amount', label: 'Amount', kind: 'number', default: 0.35, min: 0, max: 1, step: 0.01 },
    { key: 'angle', label: 'Angle', kind: 'number', default: 0, min: 0, max: 360, step: 1 }
  ],
  paint(ctx, { scene }, params) {
    const amount = num(params, 'amount', 0.35);
    if (amount <= 0.001) return;
    const destination = ctx.canvas as (AnyCanvas & { width: number; height: number }) | undefined;
    if (!destination) return;
    const { a, b } = getScratch(destination);
    if (!a || !b) return;
    const aCtx = context2d(a);
    const bCtx = context2d(b);
    if (!aCtx || !bCtx) return;

    const angle = (num(params, 'angle', 0) * Math.PI) / 180;
    const transform = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null;
    const scale = transform && Number.isFinite(transform.a) && transform.a !== 0 ? transform.a : 1;
    const distance = amount * Math.max(3, scene.height * 0.012) * Math.abs(scale);
    const ox = Math.cos(angle) * distance;
    const oy = Math.sin(angle) * distance;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    // Snapshot the destination before overwriting it.
    aCtx.setTransform(1, 0, 0, 1, 0, 0);
    aCtx.globalCompositeOperation = 'source-over';
    aCtx.globalAlpha = 1;
    aCtx.clearRect(0, 0, a.width, a.height);
    aCtx.drawImage(destination, 0, 0);

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, destination.width, destination.height);

    const channels: { color: string; x: number; y: number }[] = [
      { color: '#ff0000', x: ox, y: oy },
      { color: '#00ff00', x: 0, y: 0 },
      { color: '#0000ff', x: -ox, y: -oy }
    ];
    for (const channel of channels) {
      bCtx.setTransform(1, 0, 0, 1, 0, 0);
      bCtx.globalCompositeOperation = 'source-over';
      bCtx.globalAlpha = 1;
      bCtx.clearRect(0, 0, b.width, b.height);
      bCtx.drawImage(a, 0, 0);
      bCtx.globalCompositeOperation = 'multiply';
      bCtx.fillStyle = channel.color;
      bCtx.fillRect(0, 0, b.width, b.height);
      bCtx.globalCompositeOperation = 'source-over';
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(b, channel.x, channel.y);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
  }
};

/* ------------------------------------------------------------------ *
 * GLITCH
 * ------------------------------------------------------------------ */

/**
 * Time-seeded horizontal slice tearing. The band offsets come from
 * `noise1(band, phase)` at a fixed ~20 Hz phase, so the same timestamp
 * always tears identically — no randomness, no wall clock. Under reduced
 * motion the pass is skipped entirely (strobing displacement).
 */
export const glitchEffect: EffectDefinition = {
  id: 'glitch',
  label: 'Glitch',
  category: 'distortion',
  description: 'Tears the frame into displaced horizontal slices.',
  params: [
    { key: 'amount', label: 'Amount', kind: 'number', default: 0.35, min: 0, max: 1, step: 0.01 },
    { key: 'slices', label: 'Slices', kind: 'number', default: 8, min: 2, max: 24, step: 1 }
  ],
  paint(ctx, { scene, timeUs }, params) {
    const amount = num(params, 'amount', 0.35);
    if (amount <= 0.001 || scene.reduceMotion) return;
    const destination = ctx.canvas as (AnyCanvas & { width: number; height: number }) | undefined;
    if (!destination) return;
    const { a } = getScratch(destination);
    if (!a) return;
    const aCtx = context2d(a);
    if (!aCtx) return;

    // Identity transform below, so everything is in device pixels — the same
    // space the snapshot and the destination canvas share.
    const width = destination.width;
    const height = destination.height;
    const slices = Math.round(Math.min(24, Math.max(2, num(params, 'slices', 8))));
    const phase = Math.floor(timeUs / 50_000);

    aCtx.setTransform(1, 0, 0, 1, 0, 0);
    aCtx.globalCompositeOperation = 'source-over';
    aCtx.globalAlpha = 1;
    aCtx.clearRect(0, 0, a.width, a.height);
    aCtx.drawImage(destination, 0, 0);

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    const bandH = height / slices;
    for (let band = 0; band < slices; band += 1) {
      // Only bands whose roll is non-negative move; the rest stay put so the
      // frame still reads.
      const roll = noise1(band * 17.31 + phase * 5.9);
      if (roll < 0) continue;
      const offset = (roll - 0.5) * 2 * amount * width * 0.18;
      const y = band * bandH;
      ctx.drawImage(a, 0, y, width, bandH, offset, y, width, bandH);
    }
    ctx.restore();
  }
};

/* ------------------------------------------------------------------ *
 * BLOOM
 * ------------------------------------------------------------------ */

/**
 * Cheap bloom: a brightness-boosted, blurred copy added back with `lighter`.
 * Requires the canvas `filter` property; where it is unavailable the pass is
 * a documented no-op rather than a silently different picture.
 */
export const bloomEffect: EffectDefinition = {
  id: 'bloom',
  label: 'Bloom',
  category: 'light',
  description: 'Soft glow bleeding from the bright areas of the frame.',
  params: [
    { key: 'strength', label: 'Strength', kind: 'number', default: 0.5, min: 0, max: 1, step: 0.01 },
    { key: 'radius', label: 'Radius', kind: 'number', default: 14, min: 0, max: 60, step: 1 }
  ],
  paint(ctx, { scene }, params) {
    const strength = num(params, 'strength', 0.5);
    if (strength <= 0.001) return;
    const supportsFilter = typeof (ctx as { filter?: string }).filter === 'string';
    if (!supportsFilter) return;
    const destination = ctx.canvas as (AnyCanvas & { width: number; height: number }) | undefined;
    if (!destination) return;
    const { a } = getScratch(destination);
    if (!a) return;
    const aCtx = context2d(a);
    if (!aCtx) return;

    aCtx.setTransform(1, 0, 0, 1, 0, 0);
    aCtx.globalCompositeOperation = 'source-over';
    aCtx.globalAlpha = 1;
    aCtx.clearRect(0, 0, a.width, a.height);
    aCtx.drawImage(destination, 0, 0);

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp01(strength);
    ctx.filter = `brightness(1.35) blur(${Math.round(num(params, 'radius', 14))}px)`;
    ctx.drawImage(a, 0, 0);
    ctx.filter = 'none';
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
  }
};

/* ------------------------------------------------------------------ *
 * LIGHT LEAK
 * ------------------------------------------------------------------ */

/**
 * Warm wash entering from one edge — a soft radial gradient screened over
 * the frame. Fully static for fixed parameters (keyframes animate it), so
 * it is safe under reduced motion as-is.
 */
export const lightLeakEffect: EffectDefinition = {
  id: 'lightLeak',
  label: 'Light leak',
  category: 'light',
  description: 'Warm light bleeding in from the edge of the frame.',
  params: [
    { key: 'strength', label: 'Strength', kind: 'number', default: 0.4, min: 0, max: 1, step: 0.01 },
    { key: 'angle', label: 'Angle', kind: 'number', default: 45, min: 0, max: 360, step: 1 }
  ],
  paint(ctx, { scene }, params) {
    const strength = num(params, 'strength', 0.4);
    if (strength <= 0.001) return;
    const { width, height } = scene;
    const angle = (num(params, 'angle', 45) * Math.PI) / 180;
    const cx = width / 2;
    const cy = height / 2;
    const reach = Math.hypot(width, height) * 0.75;
    // Anchor just outside the frame along the angle, glow reaching inward.
    const sx = cx + Math.cos(angle) * reach;
    const sy = cy + Math.sin(angle) * reach;
    const gradient = ctx.createRadialGradient(sx, sy, 0, sx, sy, reach * 1.4);
    gradient.addColorStop(0, `rgba(255, 176, 104, ${clamp01(strength)})`);
    gradient.addColorStop(0.45, `rgba(255, 142, 92, ${clamp01(strength) * 0.45})`);
    gradient.addColorStop(1, 'rgba(255, 130, 80, 0)');
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = 1;
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    // Explicitly restore the blend (like the filter resets above) so the pass
    // leaves the context exactly as it found it even before restore applies.
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
  }
};

/** Painted in catalogue order; instances render in project stack order. */
export const BUILTIN_EFFECTS: readonly EffectDefinition[] = [
  colorGradeEffect,
  vignetteEffect,
  filmGrainEffect,
  rgbSplitEffect,
  glitchEffect,
  bloomEffect,
  lightLeakEffect
];
