import { describe, it, expect } from 'vitest';
import { remixProject } from '../src/core/project/remix';
import { dominantColors } from '../src/core/design/artworkPalette';
import { createProject, createLine } from '../src/core/project/factory';
import { designFromTheme } from '../src/core/design/tokens';
import { validateProject } from '../src/core/project/schema';
import { EFFECT_DEFINITIONS, getEffectDefinition } from '../src/core/render/effects/registry';
import { usFromSeconds } from '../src/core/time';
import type { Project } from '../src/core/types';

function makeProject(): Project {
  const project = createProject({ title: 'Remix' });
  project.design = designFromTheme('nocturne', '16:9');
  project.audio = {
    assetId: 'a', fileName: 's.mp3', mimeType: 'audio/mpeg', bytes: 1,
    durationUs: usFromSeconds(30), sampleRate: 44100, channels: 2, peaksAssetId: 'p', contentHash: 'h'
  };
  project.design.background = {
    ...project.design.background,
    kind: 'particles',
    particles: { seed: 104_729, formation: 'sphere' }
  };
  // An effect with bounded numeric params so the jitter clamps are exercised.
  const withNumbers = EFFECT_DEFINITIONS.find((definition) =>
    definition.params.some((param) => param.kind === 'number' && param.min !== undefined && param.max !== undefined)
  );
  if (withNumbers) {
    project.design.effects = [{ id: 'fx1', effectId: withNumbers.id, enabled: true, params: {}, keyframes: [] }];
  }
  project.lyrics.lines = [
    createLine('Hello there world', { start: usFromSeconds(2), end: usFromSeconds(4), source: 'human' })
  ];
  return project;
}

describe('style remix (deterministic re-seed)', () => {
  it('is deterministic for a seed and never mutates the input', () => {
    const project = makeProject();
    const before = JSON.stringify(project);
    const a = remixProject(project, 7);
    const b = remixProject(project, 7);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(project)).toBe(before);
    expect(validateProject(a).ok).toBe(true);
  });

  it('produces a different style for a different seed', () => {
    const project = makeProject();
    const a = remixProject(project, 7);
    const b = remixProject(project, 8);
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
  });

  it('keeps every remixed value inside schema bounds', () => {
    const project = makeProject();
    for (let nonce = 1; nonce <= 12; nonce += 1) {
      const remixed = remixProject(project, nonce);
      expect(validateProject(remixed).ok).toBe(true);
      const { typography, motion, background, effects, accent } = remixed.design;
      expect(typography.weight).toBeGreaterThanOrEqual(300);
      expect(typography.weight).toBeLessThanOrEqual(900);
      expect(typography.weight % 100).toBe(0);
      expect(typography.sizeRatio).toBeGreaterThanOrEqual(0.03);
      expect(typography.sizeRatio).toBeLessThanOrEqual(0.13);
      expect(typography.lineHeight).toBeGreaterThanOrEqual(1);
      expect(typography.lineHeight).toBeLessThanOrEqual(2.2);
      expect(motion.intensity).toBeGreaterThanOrEqual(0);
      expect(motion.intensity).toBeLessThanOrEqual(2);
      for (const color of [...background.colors, typography.color, typography.activeColor]) {
        expect(color).toMatch(/^#[0-9a-f]{6}$/);
      }
      if (accent) expect(accent).toMatch(/^#[0-9a-f]{6}$/);
      expect(background.particles?.seed).toBeGreaterThanOrEqual(0);
      expect(background.particles?.seed).toBeLessThanOrEqual(2_147_483_647);
      for (const instance of effects) {
        const definition = getEffectDefinition(instance.effectId);
        if (!definition) continue;
        for (const param of definition.params) {
          if (param.kind !== 'number' || param.min === undefined || param.max === undefined) continue;
          const value = instance.params[param.key];
          if (typeof value !== 'number') continue;
          expect(value).toBeGreaterThanOrEqual(param.min);
          expect(value).toBeLessThanOrEqual(param.max);
        }
      }
    }
  });

  it('re-seeds the particle world', () => {
    const project = makeProject();
    const a = remixProject(project, 3);
    const b = remixProject(project, 4);
    expect(a.design.background.particles?.seed).not.toBe(project.design.background.particles?.seed);
    expect(a.design.background.particles?.seed).not.toBe(b.design.background.particles?.seed);
    expect(a.design.background.particles?.formation).toBe('sphere');
  });

  it('remixes effect params when the project has effects', () => {
    const project = makeProject();
    expect(project.design.effects.length).toBeGreaterThan(0);
    const remixed = remixProject(project, 5);
    expect(remixed.design.effects).toHaveLength(project.design.effects.length);
    expect(remixed.design.effects[0]!.id).toBe('fx1');
  });
});

describe('palette from artwork', () => {
  const rgba = (...pixels: [number, number, number, number][]) => new Uint8ClampedArray(pixels.flat());

  it('ranks colours by frequency and skips near-black/white', () => {
    const pixels = rgba(
      ...Array.from({ length: 8 }, () => [200, 40, 40, 255] as [number, number, number, number]),
      ...Array.from({ length: 5 }, () => [30, 60, 200, 255] as [number, number, number, number]),
      [4, 4, 4, 255], // near-black: skipped
      [252, 252, 252, 255], // near-white: skipped
      [10, 10, 10, 40] // transparent: skipped
    );
    const colors = dominantColors(pixels, 4);
    expect(colors[0]).toBe('#c82828');
    expect(colors[1]).toBe('#1e3cc8');
    expect(colors.some((color) => color === '#040404')).toBe(false);
    expect(colors.some((color) => color === '#fcfcfc')).toBe(false);
  });

  it('merges near-duplicate buckets into one swatch', () => {
    const pixels = rgba(
      ...Array.from({ length: 10 }, () => [120, 60, 200, 255] as [number, number, number, number]),
      ...Array.from({ length: 6 }, () => [124, 62, 198, 255] as [number, number, number, number]) // same-ish
    );
    expect(dominantColors(pixels, 4)).toHaveLength(1);
  });

  it('falls back to the most frequent colour for extreme images', () => {
    const pixels = rgba(...Array.from({ length: 12 }, () => [2, 2, 2, 255] as [number, number, number, number]));
    expect(dominantColors(pixels, 4)).toEqual(['#020202']);
  });

  it('is deterministic and handles empty input', () => {
    const pixels = rgba([100, 150, 200, 255], [110, 140, 190, 255], [200, 100, 50, 255]);
    expect(dominantColors(pixels, 3)).toEqual(dominantColors(pixels, 3));
    expect(dominantColors(new Uint8ClampedArray(0), 4)).toEqual([]);
  });
});
