/**
 * Seeded particle worlds — the pure, deterministic core of the Phase 4/5
 * render layer. Positions are computed here for EVERY backend (Canvas2D in
 * the preview, WebGL behind the LayerRenderer seam in export/preview once
 * loaded), so both paths consume the exact same world: parity by
 * construction. No wall-clock time, no Math.random(), no GPU state — the
 * same (seed, formation, seconds, energy) always yields the same field.
 */

import type { ParticleFormation } from '../types';

export interface ParticleWorldSpec {
  seed: number;
  formation: ParticleFormation;
  /** Drift/rotation speed from the background's motion setting (0..2). */
  speed: number;
}

export interface ParticleFrameInput {
  /** Seconds on the music timeline (already reduced under reduce-motion). */
  seconds: number;
  /** Beat/energy pulse 0..1 — expands and brightens the field. */
  energy: number;
}

/** Deterministic 0..1 hash for particle index i of a given seed. */
export function particleRand(seed: number, i: number, salt = 0): number {
  let h = (Math.imul(seed >>> 0, 0x9e3779b9) ^ Math.imul(i + 1, 0x85ebca6b) ^ Math.imul(salt + 1, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0x27d4eb2f) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Particle count scales with the composition area and is capped so the
 * Canvas2D path stays inside its frame budget; the WebGL path may draw more.
 */
export function particleCount(width: number, height: number, backend: '2d' | 'webgl' = '2d'): number {
  const base = Math.round((width * height) / 1700);
  return backend === 'webgl' ? Math.max(400, Math.min(6000, base * 4)) : Math.max(200, Math.min(1600, base));
}

/** Per-particle world-space size (0..1-ish), shared by both backends. */
export function particleSize(seed: number, i: number): number {
  return 0.55 + 0.9 * particleRand(seed, i, 7);
}

const GOLDEN = Math.PI * (1 + Math.sqrt(5));

function fibDir(i: number, count: number): { x: number; y: number; z: number } {
  const y = 1 - (2 * (i + 0.5)) / count;
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  const theta = GOLDEN * i;
  return { x: Math.cos(theta) * r, y, z: Math.sin(theta) * r };
}

function heartPoint(t: number): { x: number; y: number } {
  const sin = Math.sin(t);
  // Classic cardioid-style heart, normalised into roughly [-1, 1].
  const x = (16 * sin * sin * sin) / 17;
  const y = (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 17;
  return { x, y };
}

/**
 * The particle world: one Float32Array of xyz positions in normalized space
 * (roughly [-1, 1], z is depth used for size/perspective). Pure function of
 * the spec and frame input — preview, export and both backends agree.
 */
export function particleWorld(
  spec: ParticleWorldSpec,
  input: ParticleFrameInput,
  count: number,
  /** Optional scratch buffer (hardening: reuse instead of allocating per frame). */
  out?: Float32Array
): Float32Array {
  const target = out && out.length >= count * 3 ? out : new Float32Array(count * 3);
  const spin = input.seconds * (0.15 + spec.speed * 0.35);
  const cosY = Math.cos(spin);
  const sinY = Math.sin(spin);
  // Morph breathes between the sphere and the heart on a slow loop.
  const morph = spec.formation === 'morph' ? 0.5 - 0.5 * Math.cos(input.seconds * (0.4 + spec.speed * 0.5) * Math.PI * 2) : 0;

  for (let i = 0; i < count; i += 1) {
    const dir = fibDir(i, count);
    const jitter = particleRand(spec.seed, i, 1);
    const phase = particleRand(spec.seed, i, 2);

    let x: number;
    let y: number;
    let z: number;

    if (spec.formation === 'heart') {
      const t = ((i + 0.5) / count) * Math.PI * 2;
      const p = heartPoint(t + Math.sin(input.seconds * (0.6 + spec.speed) + phase * 6.28) * 0.06);
      const depth = (jitter - 0.5) * 0.5;
      x = p.x * 1.05;
      y = p.y * 1.05;
      z = depth;
    } else if (spec.formation === 'explosion') {
      // Radial burst that loops: each particle flies out on its own clock.
      const travel = (phase + input.seconds * (0.12 + spec.speed * 0.22)) % 1;
      const radius = 0.15 + travel * 1.05;
      x = dir.x * radius;
      y = dir.y * radius;
      z = dir.z * radius;
    } else {
      // Sphere (and the morph target): fibonacci shell with per-particle depth.
      const radius = 0.72 + 0.28 * jitter;
      x = dir.x * radius;
      y = dir.y * radius;
      z = dir.z * radius;
      if (morph > 0) {
        const t = ((i + 0.5) / count) * Math.PI * 2;
        const h = heartPoint(t);
        x = x * (1 - morph) + h.x * morph;
        y = y * (1 - morph) + h.y * morph;
        z = z * (1 - morph) + (jitter - 0.5) * 0.5 * morph;
      }
    }

    // Beat pulse pushes the field outward without breaking determinism.
    const pulse = 1 + input.energy * 0.3;
    x *= pulse;
    y *= pulse;
    z *= pulse;

    // Shared slow Y rotation for every formation.
    const rx = x * cosY + z * sinY;
    const rz = -x * sinY + z * cosY;
    target[i * 3] = rx;
    target[i * 3 + 1] = y;
    target[i * 3 + 2] = rz;
  }
  return target;
}

/** Map normalized x/y into pixel space for the Canvas2D backend. */
export function particlePixel(
  world: Float32Array,
  i: number,
  width: number,
  height: number
): { x: number; y: number; depth: number } {
  const nx = world[i * 3] ?? 0;
  const ny = world[i * 3 + 1] ?? 0;
  const nz = world[i * 3 + 2] ?? 0;
  const scale = 1 + nz * 0.18;
  return {
    x: width / 2 + nx * width * 0.46 * scale,
    y: height / 2 + ny * height * 0.46 * scale,
    depth: nz
  };
}
