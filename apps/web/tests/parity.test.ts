import { describe, it, expect, vi, afterEach } from 'vitest';
import { buildScene } from '../src/core/render/scene';
import { computeFrameState, renderFrame, type MeasureFn } from '../src/core/render/frame';
import { approximateMeasurer } from '../src/core/render/layout';
import { createProject, createLine } from '../src/core/project/factory';
import { designFromTheme } from '../src/core/design/tokens';
import { usFromMs, usFromSeconds, type Microseconds } from '../src/core/time';
import type { Project } from '../src/core/types';

/**
 * Phase 8 parity suite (audit §8 + risk #1): `computeFrameState` must be a
 * pure function of (scene, time) across EVERY render feature — shuffled seek
 * orders cannot change any frame — and the paint pass must be reproducible
 * for the same time. This is the lint-able form of §2.4.
 */

const measure: MeasureFn = (fontSizePx, _weight, letterSpacingPx) => ({
  width: (text: string) => text.length * (fontSizePx * 0.56 + letterSpacingPx)
});

function baseProject(title: string, texts: string[]): Project {
  const project = createProject({ title });
  project.design = designFromTheme('nocturne', '16:9');
  project.audio = {
    assetId: 'a', fileName: 's.mp3', mimeType: 'audio/mpeg', bytes: 1,
    durationUs: usFromSeconds(30), sampleRate: 44100, channels: 2, peaksAssetId: 'p', contentHash: 'h'
  };
  project.lyrics.lines = texts.map((text, index) =>
    createLine(text, { start: usFromSeconds(1 + index * 3), end: usFromSeconds(3 + index * 3), source: 'human' })
  );
  return project;
}

/** The feature matrix: each entry stresses a different render subsystem. */
function featureProjects(): Record<string, Project> {
  const typography = baseProject('typography', ['Outline gradient words', '	typewriter drop wordPop', 'שלום עולם Hebrew line']);
  typography.design.typography.fill = 'outline';
  typography.design.motion = { ...typography.design.motion, enter: 'wordPop', enterUs: usFromMs(380) };
  typography.lyrics.lines[0]!.scene = { kicker: 'CHORUS' } as Project['lyrics']['lines'][number]['scene'];

  const particles = baseProject('particles', ['Sphere field', 'Heart field', 'Explosion field']);
  particles.design.background = {
    ...particles.design.background,
    kind: 'particles',
    particles: { seed: 4242, formation: 'morph' }
  };

  const effects = baseProject('effects', ['Graded and keyed', 'Bound to the bass', 'Behind the captions']);
  effects.design.effects = [
    { id: 'fx_k', effectId: 'vignette', enabled: true, params: { strength: 0.4 },
      keyframes: [{ param: 'strength', keys: [{ t: 0, value: 0.1 }, { t: usFromSeconds(5), value: 0.9 }] }] },
    { id: 'fx_b', effectId: 'filmGrain', enabled: true, params: { amount: 0.3 },
      audio: [{ signal: 'bass', param: 'amount', gain: 1.2, smoothingUs: 250_000, threshold: 0.5 }] },
    { id: 'fx_bg', effectId: 'colorGrade', enabled: true, params: { exposure: 0.2 }, target: 'background' }
  ];

  const blocks = baseProject('blocks', ['Title card scene', 'Stat 10x faster', 'Quote: sharp captions']);
  blocks.design.intro = { enabled: true, title: 'Intro', subtitle: 'Sub', durationUs: usFromSeconds(2) };
  blocks.design.outro = { enabled: true, title: 'The end', subtitle: '', durationUs: usFromSeconds(2) };
  blocks.design.brand = { enabled: true, text: 'BRAND', logoAssetId: null, position: 'top-right', opacity: 0.8 };
  blocks.lyrics.lines[0]!.scene = { layout: 'title', narration: '' } as Project['lyrics']['lines'][number]['scene'];
  blocks.lyrics.lines[1]!.scene = { layout: 'stat', narration: '' } as Project['lyrics']['lines'][number]['scene'];

  const motion = baseProject('motion', ['Rise in', 'Clip reveal', 'Blur soft in', 'Drop down', 'Fade steady']);
  motion.design.motion = { ...motion.design.motion, enter: 'drop', enterUs: usFromMs(420), intensity: 1.4 };

  return { typography, particles, effects, blocks, motion };
}

const SEEK_TIMES: Microseconds[] = [
  0,
  usFromMs(700),
  usFromSeconds(1.5),
  usFromSeconds(2.5),
  usFromSeconds(4),
  usFromSeconds(7.5),
  usFromSeconds(13),
  usFromSeconds(21)
];

describe('seek-order parity across every render feature (audit §2.4 / risk #1)', () => {
  for (const [name, project] of Object.entries(featureProjects())) {
    it(`${name}: shuffled seeks produce byte-identical frame states`, () => {
      const scene = buildScene(project);
      const forward = SEEK_TIMES.map((time) => JSON.stringify(computeFrameState(scene, time, measure)));
      const shuffled = [...SEEK_TIMES].reverse().map((time) => JSON.stringify(computeFrameState(scene, time, measure)));
      expect(forward).toEqual([...shuffled].reverse());
      // And the same time twice is stable (including with scratch-buffer reuse).
      const repeat = JSON.stringify(computeFrameState(scene, SEEK_TIMES[3]!, measure));
      expect(repeat).toBe(forward[3]);
    });
  }

  it('reduced-motion scenes stay seek-parity too', () => {
    const project = featureProjects().particles!;
    const scene = buildScene(project, { reduceMotion: true });
    const forward = SEEK_TIMES.map((time) => JSON.stringify(computeFrameState(scene, time, measure)));
    const shuffled = [...SEEK_TIMES].reverse().map((time) => JSON.stringify(computeFrameState(scene, time, measure)));
    expect(forward).toEqual([...shuffled].reverse());
    // Reduced motion froze the particle clock.
    expect(computeFrameState(scene, usFromSeconds(21), measure).background.particles!.seconds).toBe(0);
  });
});

/* ------------------------------------------------------------------ *
 * Paint-pass determinism: same time → same drawing operations.
 * ------------------------------------------------------------------ */

function makeMockOpsContext(width: number, height: number) {
  const gradient = { addColorStop: vi.fn() };
  const ops: string[] = [];
  let fillStyle: unknown = '#000';
  const ctx = {
    canvas: { width, height },
    save: vi.fn(() => ops.push('save')),
    restore: vi.fn(() => ops.push('restore')),
    scale: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(() => ops.push('clip')),
    fill: vi.fn(() => ops.push('fill')),
    stroke: vi.fn(() => ops.push('stroke')),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => ops.push(`rect:${x},${y},${w},${h}`)),
    strokeRect: vi.fn(),
    clearRect: vi.fn(() => ops.push('clear')),
    fillText: vi.fn((text: string, x: number) => ops.push(`text:${text}@${Math.round(x * 100)}`)),
    strokeText: vi.fn((text: string) => ops.push(`stroke:${text}`)),
    setLineDash: vi.fn(),
    drawImage: vi.fn(() => ops.push('image')),
    createLinearGradient: vi.fn(() => gradient),
    createRadialGradient: vi.fn(() => gradient as unknown as CanvasGradient),
    measureText: vi.fn((t: string) => ({ width: t.length * 12 })),
    setTransform: vi.fn(),
    getTransform: vi.fn(() => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })),
    globalAlpha: 1,
    get globalCompositeOperation() {
      return 'source-over';
    },
    set globalCompositeOperation(_value: string) {
      ops.push(`composite:${_value}`);
    },
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(value: unknown) {
      fillStyle = value;
      ops.push(`fillStyle:${typeof value === 'string' ? value : 'gradient'}`);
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
  return { ctx, ops };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('paint-pass determinism', () => {
  it('renders identical op streams for the same time (preview == export path)', () => {
    vi.stubGlobal('OffscreenCanvas', class {
      constructor(public width = 0, public height = 0) {}
      getContext() {
        return null;
      }
    });
    for (const name of ['typography', 'particles', 'effects'] as const) {
      const scene = buildScene(featureProjects()[name]!);
      const time = usFromSeconds(2.5);
      const first = makeMockOpsContext(scene.width, scene.height);
      renderFrame(first.ctx, scene, time, { measure });
      const second = makeMockOpsContext(scene.width, scene.height);
      renderFrame(second.ctx, scene, time, { measure });
      expect(second.ops).toEqual(first.ops);
      expect(first.ops.length).toBeGreaterThan(10);
    }
  });
});
