/**
 * Deterministic remix (audit §F): re-seeds palette, typography, motion and
 * effect parameters from a user-visible nonce. No wall-clock, no Math.random
 * at render time — the same (project, nonce) always yields the same result,
 * so remixes are reproducible and share the engine's determinism contract.
 * Every jitter stays inside the schema's declared bounds.
 */

import type { Project } from '../types';
import { getEffectDefinition } from '../render/effects/registry';

/** Small deterministic PRNG (mulberry32) keyed by the remix nonce. */
function rng(nonce: number): () => number {
  let state = nonce >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/* --- minimal hex ↔ HSL so palette remixing stays theme-shaped ---------- */

function hexToRgb(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  let body = match[1]!;
  if (body.length === 3) body = body.split('').map((c) => c + c).join('');
  return [parseInt(body.slice(0, 2), 16), parseInt(body.slice(2, 4), 16), parseInt(body.slice(4, 6), 16)];
}

function rgbToHex(r: number, g: number, b: number): string {
  const part = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return [h * 360, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = (((h % 360) + 360) % 360) / 360;
  if (s === 0) {
    const v = l * 255;
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [channel(hn + 1 / 3) * 255, channel(hn) * 255, channel(hn - 1 / 3) * 255];
}

/**
 * Deterministic style remix. Pure: the input project is never mutated.
 * Bounds mirror the zod schema (motion 0..2, weight 300..900 step 100,
 * sizeRatio 0.03..0.13, lineHeight 1..2.2, effect params clamped to their
 * registry min/max).
 */
export function remixProject(project: Project, nonce: number): Project {
  const random = rng(nonce);
  const jitter = (span: number) => (random() - 0.5) * span;

  // One shared hue rotation keeps colours and the accent in harmony.
  const hueShift = jitter(56);
  const shiftColor = (hex: string, lightSpan: number, satSpan: number): string => {
    const rgb = hexToRgb(hex);
    if (!rgb) return hex;
    const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
    const [nr, ng, nb] = hslToRgb(
      h + hueShift,
      clamp(s + jitter(satSpan), 0.05, 1),
      clamp(l + jitter(lightSpan), 0.06, 0.94)
    );
    return rgbToHex(nr, ng, nb);
  };

  const background = {
    ...project.design.background,
    colors: project.design.background.colors.map((color) => shiftColor(color, 0.16, 0.18)),
    ...(project.design.background.particles
      ? {
          particles: {
            ...project.design.background.particles,
            seed: Math.floor(random() * 2_147_483_647)
          }
        }
      : {})
  };

  const typography = {
    ...project.design.typography,
    weight: Math.round(clamp(project.design.typography.weight + Math.round(jitter(2)) * 100, 300, 900) / 100) * 100,
    sizeRatio: clamp(project.design.typography.sizeRatio * (1 + jitter(0.13)), 0.03, 0.13),
    lineHeight: clamp(project.design.typography.lineHeight * (1 + jitter(0.08)), 1, 2.2),
    color: shiftColor(project.design.typography.color, 0.1, 0.12),
    activeColor: shiftColor(project.design.typography.activeColor, 0.1, 0.12)
  };

  const motion = {
    ...project.design.motion,
    intensity: clamp(project.design.motion.intensity * (1 + jitter(0.24)), 0.4, 1.7)
  };

  const effects = (project.design.effects ?? []).map((instance) => {
    const definition = getEffectDefinition(instance.effectId);
    if (!definition) return instance;
    const params = { ...instance.params };
    for (const param of definition.params) {
      if (param.kind !== 'number' || param.min === undefined || param.max === undefined) continue;
      const current = typeof params[param.key] === 'number' ? (params[param.key] as number) : (param.default as number);
      const next = clamp(current + jitter((param.max - param.min) * 0.18), param.min, param.max);
      params[param.key] = Math.round(next * 1000) / 1000;
    }
    return { ...instance, params };
  });

  return {
    ...project,
    design: {
      ...project.design,
      background,
      typography,
      motion,
      effects,
      ...(project.design.accent ? { accent: shiftColor(project.design.accent, 0.14, 0.2) } : {})
    }
  };
}
