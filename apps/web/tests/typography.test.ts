import { describe, it, expect, vi, afterEach } from 'vitest';
import { buildScene } from '../src/core/render/scene';
import { computeFrameState, renderFrame, type MeasureFn } from '../src/core/render/frame';
import { approximateMeasurer } from '../src/core/render/layout';
import { createProject, createLine } from '../src/core/project/factory';
import { designFromTheme } from '../src/core/design/tokens';
import { baseDirection } from '../src/core/lyrics/normalize';
import { inspectReviewFrame } from '../src/core/render/review';
import { projectToVideoSpec, compileVideoSpec } from '../src/core/spec/compiler';
import { parseVideoSpecJson } from '../src/core/spec/schema';
import { validateProject } from '../src/core/project/schema';
import { usFromMs, usFromSeconds } from '../src/core/time';
import type { EnterMotion, Project } from '../src/core/types';

const measure: MeasureFn = (fontSizePx, _weight, letterSpacingPx) => ({
  width: (text: string) => text.length * (fontSizePx * 0.56 + letterSpacingPx)
});

function makeProject(text = 'Hello there world'): Project {
  const project = createProject({ title: 'Typography' });
  project.design = designFromTheme('nocturne', '16:9');
  project.audio = {
    assetId: 'a', fileName: 's.mp3', mimeType: 'audio/mpeg', bytes: 1,
    durationUs: usFromSeconds(30), sampleRate: 44100, channels: 2, peaksAssetId: 'p', contentHash: 'h'
  };
  project.lyrics.lines = [
    createLine(text, { start: usFromSeconds(2), end: usFromSeconds(4), source: 'human' }),
    createLine('Second lyric line', { start: usFromSeconds(6), end: usFromSeconds(8), source: 'human' })
  ];
  return project;
}

function withEnter(enter: EnterMotion, text?: string): Project {
  const project = makeProject(text);
  project.design.motion = { ...project.design.motion, enter, enterUs: usFromMs(400) };
  return project;
}

/* ------------------------------------------------------------------ *
 * Mock 2D context (node has no canvas; painting stays testable).
 * ------------------------------------------------------------------ */

function makeMockContext(width = 640, height = 360) {
  const fillTexts: { text: string; x: number; style: unknown }[] = [];
  const strokeTexts: string[] = [];
  const gradient = { addColorStop: vi.fn() };
  const canvas = { width, height };
  let fillStyle: unknown = '#000';
  let composite = 'source-over';
  const ctx = {
    canvas,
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
    arcTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    clearRect: vi.fn(),
    fillText: vi.fn((text: string, x: number) => {
      fillTexts.push({ text, x, style: fillStyle });
    }),
    strokeText: vi.fn((text: string) => {
      strokeTexts.push(text);
    }),
    setLineDash: vi.fn(),
    drawImage: vi.fn(),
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
  return { ctx, fillTexts, strokeTexts };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------ *
 * Bidi direction
 * ------------------------------------------------------------------ */

describe('base direction (bidi first-strong)', () => {
  it('detects the first strongly-directional character', () => {
    expect(baseDirection('Hello world')).toBe('ltr');
    expect(baseDirection('שלום עולם')).toBe('rtl');
    expect(baseDirection('مرحبا بالعالم')).toBe('rtl');
    expect(baseDirection('שלום, world!')).toBe('rtl');
    expect(baseDirection('  123 !? ')).toBe('ltr');
    expect(baseDirection('')).toBe('ltr');
    expect(baseDirection('👋🌍')).toBe('ltr');
  });

  it('honours explicit direction marks', () => {
    expect(baseDirection('\u200Fשלום')).toBe('rtl'); // RLM
    expect(baseDirection('\u200Eשלום')).toBe('ltr'); // LRM forces LTR
  });
});

/* ------------------------------------------------------------------ *
 * Phase 3 entrances
 * ------------------------------------------------------------------ */

describe('phase 3 entrances', () => {
  it('typewriter reveals linearly while clip eases ahead of it', () => {
    // Line starts at 2s with a 400ms entrance: mid-enter is 1.8s (progress 0.5).
    const t = usFromMs(1800);
    const typed = computeFrameState(buildScene(withEnter('typewriter')), t, measure).lines[0]!;
    const clipped = computeFrameState(buildScene(withEnter('clip')), t, measure).lines[0]!;
    expect(typed.clipWipe).toBeCloseTo(0.5, 5);
    expect(typed.opacity).toBeGreaterThan(0);
    // easeOutCubic(0.5) ≈ 0.875 — the clip entrance runs ahead of the linear one.
    expect(clipped.clipWipe).toBeGreaterThan(typed.clipWipe);
    // Settled: fully open.
    const done = computeFrameState(buildScene(withEnter('typewriter')), usFromSeconds(2.5), measure).lines[0]!;
    expect(done.clipWipe).toBe(1);
  });

  it('drop falls from above while rise comes from below', () => {
    const t = usFromMs(1800);
    const dropped = computeFrameState(buildScene(withEnter('drop')), t, measure).lines[0]!;
    const risen = computeFrameState(buildScene(withEnter('rise')), t, measure).lines[0]!;
    expect(dropped.translateY).toBeLessThan(0);
    expect(risen.translateY).toBeGreaterThan(0);
    const settled = computeFrameState(buildScene(withEnter('drop')), usFromSeconds(2.5), measure).lines[0]!;
    expect(Math.abs(settled.translateY)).toBeLessThan(0.01);
    expect(settled.scale).toBeCloseTo(1, 4);
  });

  it('wordPop staggers words: the first word leads the last, then all settle', () => {
    const project = withEnter('wordPop');
    // Progress 0.375 at 1.75s: word 0 is in, the final word has not started.
    const mid = computeFrameState(buildScene(project), usFromMs(1750), measure).lines[0]!;
    const tokens = mid.rows.flatMap((row) => row.tokens);
    expect(tokens.length).toBeGreaterThan(1);
    expect(tokens[0]!.enterAlpha).toBeGreaterThan(tokens[tokens.length - 1]!.enterAlpha);
    expect(tokens[0]!.enterScale).toBeGreaterThan(tokens[tokens.length - 1]!.enterScale);
    expect(tokens[tokens.length - 1]!.enterAlpha).toBeLessThan(0.01);

    const settled = computeFrameState(buildScene(project), usFromSeconds(2.5), measure).lines[0]!;
    for (const token of settled.rows.flatMap((row) => row.tokens)) {
      expect(token.enterAlpha).toBeCloseTo(1, 5);
      expect(token.enterScale).toBeCloseTo(1, 5);
    }
  });

  it('keeps non-wordPop entrances fully settled at the word level', () => {
    const settled = computeFrameState(buildScene(withEnter('rise')), usFromSeconds(2.5), measure).lines[0]!;
    for (const token of settled.rows.flatMap((row) => row.tokens)) {
      expect(token.enterAlpha).toBe(1);
      expect(token.enterScale).toBe(1);
    }
  });
});

/* ------------------------------------------------------------------ *
 * Fill modes, direction, safe zone
 * ------------------------------------------------------------------ */

describe('typography fill modes', () => {
  it('defaults to solid on older projects and validates', () => {
    const project = makeProject();
    expect(project.design.typography.fill).toBe('solid');
    expect(validateProject(project).ok).toBe(true);
    const state = computeFrameState(buildScene(project), usFromSeconds(2.5), measure);
    expect(state.lines[0]!.fillMode).toBe('solid');
  });

  it('round-trips fill through the video spec', () => {
    const project = makeProject();
    project.design.typography.fill = 'outline';
    project.design.motion = { ...project.design.motion, enter: 'typewriter' };
    expect(validateProject(project).ok).toBe(true);

    const spec = projectToVideoSpec(project);
    expect(spec.typography?.fill).toBe('outline');
    const compiled = compileVideoSpec(spec);
    expect(compiled.design.typography.fill).toBe('outline');
    expect(compiled.design.motion.enter).toBe('typewriter');

    const parsed = parseVideoSpecJson(JSON.stringify(spec));
    expect(parsed.ok).toBe(true);
  });

  it('outline mode strokes words without filling them until karaoke sings', () => {
    const project = makeProject();
    project.design.typography.fill = 'outline';
    // Progressive karaoke sampled exactly at the line start: no word has sung
    // yet, so only the hollow pass-1 stroke can appear.
    project.design.karaoke = { ...project.design.karaoke, mode: 'progressive' };
    const scene = buildScene(project);
    expect(computeFrameState(scene, usFromSeconds(2), measure).lines[0]!.fillMode).toBe('outline');
    const { ctx, fillTexts, strokeTexts } = makeMockContext(scene.width, scene.height);
    renderFrame(ctx, scene, usFromSeconds(2), { measure });
    // Our line's words were stroked but never filled.
    expect(strokeTexts).toContain('Hello');
    expect(fillTexts.map((f) => f.text)).not.toContain('Hello');
    expect(fillTexts.map((f) => f.text)).not.toContain('there');
  });

  it('solid mode fills words (historical behaviour unchanged)', () => {
    const project = makeProject();
    project.design.karaoke = { ...project.design.karaoke, mode: 'none' };
    const scene = buildScene(project);
    const { ctx, fillTexts } = makeMockContext(scene.width, scene.height);
    renderFrame(ctx, scene, usFromSeconds(2.5), { measure });
    expect(fillTexts.map((f) => f.text)).toContain('Hello');
    // The default fill paints with a colour, not a gradient object.
    const word = fillTexts.find((f) => f.text === 'Hello');
    expect(typeof word?.style).toBe('string');
  });

  it('gradient mode paints the un-sung words with a gradient fill', () => {
    const project = makeProject();
    project.design.typography.fill = 'gradient';
    project.design.karaoke = { ...project.design.karaoke, mode: 'none' };
    const scene = buildScene(project);
    const { ctx, fillTexts } = makeMockContext(scene.width, scene.height);
    renderFrame(ctx, scene, usFromSeconds(2.5), { measure });
    const word = fillTexts.find((f) => f.text === 'Hello');
    expect(word).toBeTruthy();
    expect(typeof word!.style).not.toBe('string');
    expect(word!.style).toHaveProperty('addColorStop');
  });
});

describe('bidi line painting', () => {
  it('marks RTL lines and paints their words right-to-left', () => {
    const project = makeProject('שלום עולם');
    const scene = buildScene(project);
    const line = computeFrameState(scene, usFromSeconds(2.5), measure).lines[0]!;
    expect(line.dir).toBe('rtl');

    const { ctx, fillTexts } = makeMockContext(scene.width, scene.height);
    renderFrame(ctx, scene, usFromSeconds(2.5), { measure });
    const first = fillTexts.find((f) => f.text === 'שלום');
    const second = fillTexts.find((f) => f.text === 'עולם');
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    // Right-to-left: the first word sits to the RIGHT of the second.
    expect(first!.x).toBeGreaterThan(second!.x);
  });

  it('keeps LTR lines left-to-right', () => {
    const project = makeProject('Hello there');
    const scene = buildScene(project);
    const line = computeFrameState(scene, usFromSeconds(2.5), measure).lines[0]!;
    expect(line.dir).toBe('ltr');

    const { ctx, fillTexts } = makeMockContext(scene.width, scene.height);
    renderFrame(ctx, scene, usFromSeconds(2.5), { measure });
    const first = fillTexts.find((f) => f.text === 'Hello');
    const second = fillTexts.find((f) => f.text === 'there');
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(first!.x).toBeLessThan(second!.x);
  });
});

describe('safe-zone review check', () => {
  it('flags visible lines that extend past the safe area', () => {
    const project = makeProject();
    const scene = buildScene(project);
    const state = computeFrameState(scene, usFromSeconds(2.5), measure);
    expect(state.lines[0]?.opacity ?? 0).toBeGreaterThan(0.5);

    const clean = inspectReviewFrame(scene, state);
    expect(clean.warnings.some((w) => w.includes('safe area'))).toBe(false);

    // Push the line fully off to the right, as an aggressive offset would.
    state.lines[0]!.translateX = scene.width;
    const bad = inspectReviewFrame(scene, state);
    expect(bad.warnings.some((w) => w.includes('safe area'))).toBe(true);
    expect(bad.warnings.some((w) => w.includes('past the safe area'))).toBe(true);
  });

  it('stays quiet when lines sit inside the box', () => {
    const project = makeProject();
    const scene = buildScene(project);
    for (const time of [usFromSeconds(2.5), usFromSeconds(6.5)]) {
      const state = computeFrameState(scene, time, measure);
      const review = inspectReviewFrame(scene, state);
      expect(review.warnings.filter((w) => w.includes('safe area'))).toEqual([]);
    }
  });
});
