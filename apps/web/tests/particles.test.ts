import { describe, it, expect, vi } from 'vitest';
import {
  particleCount,
  particlePixel,
  particleRand,
  particleSize,
  particleWorld,
  type ParticleWorldSpec
} from '../src/core/render/particles';
import { webglLayerReady, loadWebglLayer, drawWebglParticles } from '../src/core/render/webglLayer';
import { buildScene } from '../src/core/render/scene';
import { computeFrameState, renderFrame, type MeasureFn } from '../src/core/render/frame';
import { approximateMeasurer } from '../src/core/render/layout';
import { createProject, createLine } from '../src/core/project/factory';
import { designFromTheme } from '../src/core/design/tokens';
import { projectToVideoSpec, compileVideoSpec } from '../src/core/spec/compiler';
import { parseVideoSpecJson } from '../src/core/spec/schema';
import { validateProject } from '../src/core/project/schema';
import { usFromMs, usFromSeconds } from '../src/core/time';
import type { Project } from '../src/core/types';

const measure: MeasureFn = (fontSizePx, _weight, letterSpacingPx) => ({
  width: (text: string) => text.length * (fontSizePx * 0.56 + letterSpacingPx)
});

function makeParticlesProject(formation: 'sphere' | 'heart' | 'explosion' | 'morph' = 'sphere'): Project {
  const project = createProject({ title: 'Particles' });
  project.design = designFromTheme('nocturne', '16:9');
  project.audio = {
    assetId: 'a', fileName: 's.mp3', mimeType: 'audio/mpeg', bytes: 1,
    durationUs: usFromSeconds(30), sampleRate: 44100, channels: 2, peaksAssetId: 'p', contentHash: 'h'
  };
  project.design.background = {
    ...project.design.background,
    kind: 'particles',
    particles: { seed: 104_729, formation }
  };
  project.lyrics.lines = [
    createLine('Hello there world', { start: usFromSeconds(2), end: usFromSeconds(4), source: 'human' })
  ];
  return project;
}

const spec = (over: Partial<ParticleWorldSpec> = {}): ParticleWorldSpec => ({
  seed: 104_729,
  formation: 'sphere',
  speed: 0.6,
  ...over
});

describe('particle world (pure, seeded)', () => {
  it('is deterministic: same inputs always yield the identical field', () => {
    const a = particleWorld(spec(), { seconds: 3.25, energy: 0.4 }, 500);
    const b = particleWorld(spec(), { seconds: 3.25, energy: 0.4 }, 500);
    expect(Array.from(a)).toEqual(Array.from(b));
    const otherSeed = particleWorld(spec({ seed: 7 }), { seconds: 3.25, energy: 0.4 }, 500);
    expect(Array.from(otherSeed)).not.toEqual(Array.from(a));
  });

  it('keeps the sphere inside its shell (including beat pulse)', () => {
    const world = particleWorld(spec(), { seconds: 1, energy: 1 }, 400);
    for (let i = 0; i < 400; i += 1) {
      const x = world[i * 3] ?? 0;
      const y = world[i * 3 + 1] ?? 0;
      const z = world[i * 3 + 2] ?? 0;
      // Max radius = 1.0 shell × 1.3 pulse ≈ 1.3.
      expect(Math.hypot(x, y, z)).toBeLessThanOrEqual(1.32);
    }
  });

  it('scales every axis by the beat pulse (1 + energy × 0.3)', () => {
    const calm = particleWorld(spec(), { seconds: 2, energy: 0 }, 64);
    const pumped = particleWorld(spec(), { seconds: 2, energy: 1 }, 64);
    for (let i = 0; i < 64 * 3; i += 1) {
      expect(pumped[i] ?? 0).toBeCloseTo((calm[i] ?? 0) * 1.3, 5);
    }
  });

  it('heart formation sits in the heart silhouette and stays time-alive', () => {
    const t0 = particleWorld(spec({ formation: 'heart' }), { seconds: 0, energy: 0 }, 300);
    const t1 = particleWorld(spec({ formation: 'heart' }), { seconds: 4, energy: 0 }, 300);
    for (let i = 0; i < 300; i += 1) {
      const x = t0[i * 3] ?? 0;
      expect(Math.abs(x)).toBeLessThanOrEqual(1.2);
      expect(Math.abs(t0[i * 3 + 1] ?? 0)).toBeLessThanOrEqual(1.2);
    }
    expect(Array.from(t0)).not.toEqual(Array.from(t1));
  });

  it('explosion bursts outward on a loop', () => {
    const world = particleWorld(spec({ formation: 'explosion' }), { seconds: 0.5, energy: 0 }, 200);
    for (let i = 0; i < 200; i += 1) {
      const r = Math.hypot(world[i * 3] ?? 0, world[i * 3 + 1] ?? 0, world[i * 3 + 2] ?? 0);
      expect(r).toBeGreaterThanOrEqual(0.14);
      expect(r).toBeLessThanOrEqual(1.4);
    }
  });

  it('morph starts exactly at the sphere pose (phase 0 = no blend)', () => {
    const sphere = particleWorld(spec({ formation: 'sphere' }), { seconds: 0, energy: 0 }, 128);
    const morph = particleWorld(spec({ formation: 'morph' }), { seconds: 0, energy: 0 }, 128);
    expect(Array.from(morph)).toEqual(Array.from(sphere));
  });

  it('scales particle counts with the composition and caps the 2D budget', () => {
    expect(particleCount(640, 360, '2d')).toBeGreaterThanOrEqual(200);
    expect(particleCount(1920, 1080, '2d')).toBeLessThanOrEqual(1600);
    expect(particleCount(1920, 1080, 'webgl')).toBeGreaterThan(particleCount(1920, 1080, '2d'));
    expect(particleCount(3840, 2160, 'webgl')).toBeLessThanOrEqual(6000);
  });

  it('hash helpers stay in range and stable', () => {
    for (let i = 0; i < 50; i += 1) {
      const r = particleRand(42, i, 3);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThan(1);
      expect(particleRand(42, i, 3)).toBe(r);
      const size = particleSize(42, i);
      expect(size).toBeGreaterThanOrEqual(0.55);
      expect(size).toBeLessThan(1.46);
    }
  });

  it('computes a 1600-particle world inside the 16ms frame budget', () => {
    const started = performance.now();
    particleWorld(spec(), { seconds: 5, energy: 0.5 }, 1600);
    expect(performance.now() - started).toBeLessThan(16);
  });
});

/* ------------------------------------------------------------------ *
 * Scene integration: background kind, reduce-motion freeze, fallback.
 * ------------------------------------------------------------------ */

function makeMockContext(width = 640, height = 360) {
  const gradient = { addColorStop: vi.fn() };
  let fillStyle: unknown = '#000';
  let composite = 'source-over';
  const counts = { fillRect: 0, drawImage: 0 };
  const ctx = {
    canvas: { width, height },
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(() => {
      counts.fillRect += 1;
    }),
    strokeRect: vi.fn(),
    clearRect: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    setLineDash: vi.fn(),
    drawImage: vi.fn(() => {
      counts.drawImage += 1;
    }),
    createLinearGradient: vi.fn(() => gradient),
    createRadialGradient: vi.fn(() => gradient as unknown as CanvasGradient),
    measureText: vi.fn((t: string) => ({ width: t.length * 12 })),
    setTransform: vi.fn(),
    getTransform: vi.fn(() => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })),
    globalAlpha: 1,
    get globalCompositeOperation() {
      return composite;
    },
    set globalCompositeOperation(value: string) {
      composite = value;
    },
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(value: unknown) {
      fillStyle = value;
    },
    strokeStyle: '#000',
    lineWidth: 1,
    lineJoin: 'round',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    direction: 'inherit',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    filter: 'none'
  } as unknown as CanvasRenderingContext2D;
  return { ctx, counts };
}

describe('particles background integration', () => {
  it('carries the world inputs on the background frame', () => {
    const scene = buildScene(makeParticlesProject());
    const state = computeFrameState(scene, usFromSeconds(2.5), measure);
    const world = state.background.particles;
    expect(world).not.toBeNull();
    expect(world!.formation).toBe('sphere');
    expect(world!.seed).toBe(104_729);
    expect(world!.seconds).toBeCloseTo(2.5, 5);
  });

  it('freezes the field under reduced motion (grain precedent)', () => {
    const scene = buildScene(makeParticlesProject(), { reduceMotion: true });
    const state = computeFrameState(scene, usFromSeconds(2.5), measure);
    expect(state.background.particles!.seconds).toBe(0);
    // Same time, same pose: fully deterministic.
    const again = computeFrameState(scene, usFromSeconds(2.5), measure);
    expect(JSON.stringify(again.background.particles)).toBe(JSON.stringify(state.background.particles));
  });

  it('paints the Canvas2D field and keeps the GPU layer out of node (fallback)', async () => {
    await loadWebglLayer();
    expect(webglLayerReady()).toBe(false); // no webgl2 in the test environment
    const scene = buildScene(makeParticlesProject());
    const { ctx, counts } = makeMockContext(scene.width, scene.height);
    renderFrame(ctx, scene, usFromSeconds(2.5), { measure });
    // One backdrop wash plus every particle dot (and the scrim on top).
    expect(counts.fillRect).toBeGreaterThanOrEqual(particleCount(scene.width, scene.height, '2d'));
    expect(counts.drawImage).toBe(0);
  });

  it('drawWebglParticles reports unavailable before the layer loads', async () => {
    await loadWebglLayer();
    const { ctx } = makeMockContext();
    const drew = drawWebglParticles(ctx, 640, 360, spec(), { seconds: 1, energy: 0 }, ['#fff']);
    expect(drew).toBe(false);
  });

  it('maps normalized positions into the composition exactly', () => {
    const world = new Float32Array([0, 0, 0, 1, -1, 0]);
    expect(particlePixel(world, 0, 1000, 500)).toEqual({ x: 500, y: 250, depth: 0 });
    const p1 = particlePixel(world, 1, 1000, 500);
    expect(p1.x).toBeCloseTo(500 + 460, 5);
    expect(p1.y).toBeCloseTo(250 - 230, 5);
  });
});

describe('particles video spec round-trip', () => {
  it('decompiles, validates and recompiles the background', () => {
    const project = makeParticlesProject('heart');
    expect(validateProject(project).ok).toBe(true);

    const parsed = projectToVideoSpec(project);
    expect(parsed.background?.kind).toBe('particles');
    expect(parsed.background?.particles).toEqual({ seed: 104_729, formation: 'heart' });

    const json = JSON.stringify(parsed);
    const round = parseVideoSpecJson(json);
    expect(round.ok).toBe(true);
    if (!round.ok || !round.spec) throw new Error('spec round-trip failed');
    const compiled = compileVideoSpec(round.spec);
    expect(compiled.design.background.kind).toBe('particles');
    expect(compiled.design.background.particles).toEqual({ seed: 104_729, formation: 'heart' });
  });

  it('rejects unknown formations at the schema boundary', () => {
    const project = makeParticlesProject();
    project.design.background.particles = { seed: 1, formation: 'spiral' as never };
    expect(validateProject(project).ok).toBe(false);
  });
});
