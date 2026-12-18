import type { Scene } from '../scene';

/**
 * Effect definitions.
 *
 * An effect is a registered, versionable paint pass that runs inside the ONE
 * shared `renderFrame` pipeline — never a second renderer. Everything that
 * decides *what* appears is resolved in the pure half (`computeFrameState`
 * stores a `ResolvedEffect` per enabled instance); `paint` only draws those
 * resolved numbers, so preview and export cannot diverge.
 *
 * Determinism rules for every implementation in this folder:
 *   - no wall-clock reads, no unseeded randomness (derive variation from
 *     `frame.timeUs` through `render/easing`'s noise helpers);
 *   - allocate scratch surfaces lazily and reuse them — never per frame;
 *   - early-return at neutral parameter values so an enabled-but-zero effect
 *     costs nothing.
 */

export type EffectParamValue = number | boolean | string;
export type EffectParams = Record<string, EffectParamValue>;

export type EffectCategory = 'colour' | 'light' | 'texture' | 'distortion';

export interface EffectParamDef {
  key: string;
  label: string;
  kind: 'number' | 'boolean' | 'color';
  default: EffectParamValue;
  min?: number;
  max?: number;
  step?: number;
}

export interface EffectFrameContext {
  /** Resolved composition dimensions; paint in this space (0,0,w,h). */
  scene: Pick<Scene, 'width' | 'height' | 'reduceMotion'>;
  /** Exact composition timestamp this frame represents. */
  timeUs: number;
}

export interface EffectDefinition {
  /** Stable registry id — persisted in projects and specs; never rename. */
  id: string;
  label: string;
  category: EffectCategory;
  description: string;
  params: EffectParamDef[];
  paint(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    frame: EffectFrameContext,
    params: EffectParams
  ): void;
}

/** An enabled instance with defaults merged, values clamped and keyframes sampled. */
export interface ResolvedEffect {
  id: string;
  effectId: string;
  params: EffectParams;
}
