import { describe, expect, it, vi, afterEach } from 'vitest';
import { sampleKeyframes } from '../src/core/render/keyframes';
import {
  EFFECT_DEFINITIONS,
  clampEffectParam,
  defaultEffectParams,
  effectInstanceIssues,
  getEffectDefinition,
  resolveEffectInstance,
  resolveEffects
} from '../src/core/render/effects/registry';
import { computeFrameState, renderFrame, type MeasureFn } from '../src/core/render/frame';
import { buildScene } from '../src/core/render/scene';
import { createProject, createLine, PROJECT_FORMAT_VERSION } from '../src/core/project/factory';
import { designFromTheme } from '../src/core/design/tokens';
import { loadProjectJson } from '../src/core/project/migrate';
import { projectSchema, validateProject } from '../src/core/project/schema';
import { VIDEO_SPEC_VERSION, parseVideoSpecJson } from '../src/core/spec/schema';
import { compileVideoSpec, projectToVideoSpec } from '../src/core/spec/compiler';
import { usFromSeconds } from '../src/core/time';
import type { Design, EffectInstance, Keyframe, Project } from '../src/core/types';

const monoMeasure: MeasureFn = (fontSizePx, _weight, letterSpacingPx) => ({
  width: (text: string) => text.length * (fontSizePx * 0.56 + letterSpacingPx)
});

/* ------------------------------------------------------------------ *
 * Mock 2D contexts (node has no canvas; effects must stay testable).
 * ------------------------------------------------------------------ */

interface MockContext {
  ctx: CanvasRenderingContext2D;
  fillRects: [number, number, number, number][];
  drawImages: unknown[];
  gradients: number;
  filterSets: string[];
  compositeSets: string[];
  canvas: { width: number; height: number };
}

function makeMockContext(width = 640, height = 360): MockContext {
  const fillRects: [number, number, number, number][] = [];
  const drawImages: unknown[] = [];
  const filterSets: string[] = [];
  const compositeSets: string[] = [];
  let filter = 'none';
  let composite = 'source-over';
  const gradient = { addColorStop: vi.fn() };
  const canvas = { width, height };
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
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
      fillRects.push([x, y, w, h]);
    }),
    strokeRect: vi.fn(),
    clearRect: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    setLineDash: vi.fn(),
    drawImage: vi.fn((...args: unknown[]) => {
      drawImages.push(args);
    }),
    createLinearGradient: vi.fn(() => gradient),
    createRadialGradient: vi.fn(() => {
      return gradient as unknown as CanvasGradient;
    }),
    measureText: vi.fn((t: string) => ({ width: t.length * 12 })),
    setTransform: vi.fn(),
    getTransform: vi.fn(() => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })),
    globalAlpha: 1,
    get globalCompositeOperation() {
      return composite;
    },
    set globalCompositeOperation(value: string) {
      composite = value;
      compositeSets.push(value);
    },
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineJoin: 'round',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    get filter() {
      return filter;
    },
    set filter(value: string) {
      filter = value;
      filterSets.push(value);
    }
  } as unknown as CanvasRenderingContext2D;
  return { ctx, fillRects, drawImages, gradients: 0, filterSets, compositeSets, canvas };
}

/** Scratch surfaces come from OffscreenCanvas, absent in node — stub a minimal one. */
class FakeOffscreenCanvas {
  width: number;
  height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  getContext() {
    return makeMockContext(this.width, this.height).ctx;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------ *
 * Fixtures
 * ------------------------------------------------------------------ */

function projectWithEffects(effects: EffectInstance[]): Project {
  const project = createProject({ title: 'Effects' });
  project.design = designFromTheme('nocturne', '16:9');
  project.design.effects = effects;
  project.audio = {
    assetId: 'a', fileName: 's.mp3', mimeType: 'audio/mpeg', bytes: 1,
    durationUs: usFromSeconds(30), sampleRate: 44100, channels: 2, peaksAssetId: 'p', contentHash: 'h'
  };
  project.lyrics.lines = [
    createLine('Hello effects world', { start: usFromSeconds(1), end: usFromSeconds(4), source: 'human' })
  ];
  return project;
}

function instance(overrides: Partial<EffectInstance> = {}): EffectInstance {
  return {
    id: 'fx_test',
    effectId: 'vignette',
    enabled: true,
    params: {},
    keyframes: [],
    ...overrides
  };
}

/* ------------------------------------------------------------------ *
 * Keyframe sampling
 * ------------------------------------------------------------------ */

describe('keyframe sampling', () => {
  const track: Keyframe[] = [
    { t: 0, value: 0 },
    { t: 1_000_000, value: 100, easing: 'easeInOut' },
    { t: 2_000_000, value: 50 }
  ];

  it('holds the first and last values outside the track', () => {
    expect(sampleKeyframes(track, -500_000, 7)).toBe(0);
    expect(sampleKeyframes(track, 0, 7)).toBe(0);
    expect(sampleKeyframes(track, 9_000_000, 7)).toBe(50);
  });

  it('falls back when the track is empty or absent', () => {
    expect(sampleKeyframes([], 100, 42)).toBe(42);
    expect(sampleKeyframes(undefined, 100, 42)).toBe(42);
    expect(sampleKeyframes(null, 100, 42)).toBe(42);
  });

  it('interpolates with the destination keyframe easing and is exactly linear without one', () => {
    const midLinear = sampleKeyframes(
      [{ t: 0, value: 0 }, { t: 1_000_000, value: 10 }],
      500_000,
      0
    );
    expect(midLinear).toBeCloseTo(5, 10);
    // easeInOut at 0.5 is exactly 0.5 as well; check a quarter point instead.
    const eased = sampleKeyframes(
      [{ t: 0, value: 0 }, { t: 1_000_000, value: 10, easing: 'easeInOut' }],
      250_000,
      0
    );
    const linear = sampleKeyframes(
      [{ t: 0, value: 0 }, { t: 1_000_000, value: 10 }],
      250_000,
      0
    );
    expect(eased).toBeLessThan(linear);
    expect(eased).toBeGreaterThan(0);
  });

  it('samples interior segments against the surrounding keys', () => {
    expect(sampleKeyframes(track, 1_500_000, 0)).toBeCloseTo(75, 10);
    expect(sampleKeyframes(track, 1_000_000, 0)).toBe(100);
  });

  it('survives duplicate timestamps without throwing', () => {
    const broken: Keyframe[] = [
      { t: 1_000_000, value: 5 },
      { t: 1_000_000, value: 9 },
      { t: 2_000_000, value: 1 }
    ];
    expect(sampleKeyframes(broken, 1_000_000, 0)).toBe(9);
    expect(sampleKeyframes(broken, 1_500_000, 0)).toBeCloseTo(5, 10);
  });

  it('is a pure function: identical input, identical output, any order', () => {
    const times = [-10, 0, 250_000, 999_999, 1_000_000, 5_000_000];
    const forward = times.map((t) => sampleKeyframes(track, t, -1));
    const shuffled = [...times].reverse().map((t) => sampleKeyframes(track, t, -1));
    expect(forward).toEqual([...shuffled].reverse());
    expect(sampleKeyframes(track, 750_000, 0)).toBe(sampleKeyframes(track, 750_000, 0));
  });

  it('ignores an easing on the first keyframe', () => {
    const withEasing: Keyframe[] = [{ t: 500_000, value: 3, easing: 'spring' }, { t: 1_000_000, value: 4 }];
    expect(sampleKeyframes(withEasing, 100_000, 0)).toBe(3);
    expect(sampleKeyframes(withEasing, 750_000, 0)).toBeCloseTo(3.5, 10);
  });
});

/* ------------------------------------------------------------------ *
 * Registry resolution
 * ------------------------------------------------------------------ */

describe('effect registry', () => {
  it('registers the four phase-1 effects with bounded numeric parameters', () => {
    expect(EFFECT_DEFINITIONS.map((d) => d.id)).toEqual(['colorGrade', 'vignette', 'filmGrain', 'rgbSplit']);
    for (const definition of EFFECT_DEFINITIONS) {
      expect(defaultEffectParams(definition)).not.toEqual({});
      for (const param of definition.params) {
        expect(defaultEffectParams(definition)[param.key]).toBe(param.default);
        if (param.kind === 'number') {
          expect(typeof param.min).toBe('number');
          expect(typeof param.max).toBe('number');
          expect(param.default as number).toBeGreaterThanOrEqual(param.min!);
          expect(param.default as number).toBeLessThanOrEqual(param.max!);
        }
      }
    }
  });

  it('merges defaults, clamps tampered values and skips unknown parameters', () => {
    const definition = getEffectDefinition('vignette')!;
    expect(clampEffectParam(definition, 'strength', 99)).toBe(1);
    expect(clampEffectParam(definition, 'strength', -5)).toBe(0);
    expect(clampEffectParam(definition, 'strength', 'not-a-number')).toBe(0.5);
    const resolved = resolveEffectInstance(
      instance({ effectId: 'vignette', params: { strength: 4, bogus: 1 } }),
      0
    );
    expect(resolved?.params).toEqual({ strength: 1, radius: 0.62 });
  });

  it('skips disabled instances and unknown registry ids while projects keep the data', () => {
    expect(resolveEffectInstance(instance({ enabled: false }), 0)).toBeNull();
    expect(resolveEffectInstance(instance({ effectId: 'doesNotExist' }), 0)).toBeNull();
    expect(resolveEffects([instance({ enabled: false }), instance({ effectId: 'nope' })], 0)).toEqual([]);
  });

  it('samples keyframe tracks over static params at the requested timestamp', () => {
    const resolved = resolveEffectInstance(
      instance({
        effectId: 'vignette',
        params: { strength: 0.2 },
        keyframes: [
          { param: 'strength', keys: [{ t: 0, value: 0 }, { t: 2_000_000, value: 1, easing: 'linear' }] }
        ]
      }),
      1_000_000
    );
    expect(resolved?.params.strength).toBeCloseTo(0.5, 10);
    const later = resolveEffectInstance(
      instance({
        effectId: 'vignette',
        keyframes: [
          { param: 'strength', keys: [{ t: 0, value: 0 }, { t: 2_000_000, value: 1 }] }
        ]
      }),
      5_000_000
    );
    expect(later?.params.strength).toBe(1);
  });

  it('ignores keyframe tracks on non-numeric parameters', () => {
    const resolved = resolveEffectInstance(
      instance({
        effectId: 'colorGrade',
        params: { exposure: 0.3 },
        keyframes: [{ param: 'nope', keys: [{ t: 0, value: 1 }] }]
      }),
      0
    );
    expect(resolved?.params.exposure).toBe(0.3);
  });

  it('reports authoring issues for unknown ids, bad ranges and unordered tracks', () => {
    expect(effectInstanceIssues(instance({ effectId: 'ghost' }), 'effects[0]')[0]).toContain('unknown effect');
    expect(
      effectInstanceIssues(instance({ effectId: 'vignette', params: { strength: 10 } }), 'effects[0]')[0]
    ).toContain('between 0 and 1');
    expect(
      effectInstanceIssues(
        instance({ effectId: 'vignette', params: { nope: 1 } }),
        'effects[0]'
      )[0]
    ).toContain('no such parameter');
    expect(
      effectInstanceIssues(
        instance({
          effectId: 'vignette',
          keyframes: [{ param: 'strength', keys: [{ t: 2_000_000, value: 1 }, { t: 1_000_000, value: 0 }] }]
        }),
        'effects[0]'
      )[0]
    ).toContain('ordered by time');
    expect(effectInstanceIssues(instance(), 'effects[0]')).toEqual([]);
  });
});

/* ------------------------------------------------------------------ *
 * Frame-state resolution and preview/export parity
 * ------------------------------------------------------------------ */

describe('frame computation with effects', () => {
  it('resolves the stack into FrameState in project order at the frame time', () => {
    const project = projectWithEffects([
      instance({ id: 'fx_a', effectId: 'vignette', params: { strength: 0.7 } }),
      instance({ id: 'fx_b', effectId: 'filmGrain', params: { amount: 0.2 } }),
      instance({ id: 'fx_c', effectId: 'colorGrade', enabled: false })
    ]);
    const scene = buildScene(project, { pixelRatio: 1 });
    const state = computeFrameState(scene, usFromSeconds(2), monoMeasure);
    expect(state.effects.map((fx) => fx.id)).toEqual(['fx_a', 'fx_b']);
    expect(state.effects[0]?.params.strength).toBe(0.7);
  });

  it('produces identical FrameState for shuffled seek orders (parity contract)', () => {
    const project = projectWithEffects([
      instance({
        effectId: 'vignette',
        keyframes: [{ param: 'strength', keys: [{ t: 0, value: 0.1 }, { t: 4_000_000, value: 0.9 }] }]
      }),
      instance({ effectId: 'filmGrain' })
    ]);
    const scene = buildScene(project, { pixelRatio: 1 });
    const times = [0, 400_000, 1_250_000, 2_000_000, 3_999_999, 5_000_000];
    const forward = times.map((t) => JSON.stringify(computeFrameState(scene, t, monoMeasure)));
    const shuffled = [...times].reverse().map((t) => JSON.stringify(computeFrameState(scene, t, monoMeasure)));
    expect(forward).toEqual([...shuffled].reverse());
    // And the keyframed value actually moves with time.
    const early = computeFrameState(scene, 0, monoMeasure).effects[0]?.params.strength;
    const late = computeFrameState(scene, 4_000_000, monoMeasure).effects[0]?.params.strength;
    expect(early).toBeCloseTo(0.1, 10);
    expect(late).toBeCloseTo(0.9, 10);
  });

  it('renders an effects-free project with an empty stack (old projects unchanged)', () => {
    const project = projectWithEffects([]);
    const scene = buildScene(project, { pixelRatio: 1 });
    const state = computeFrameState(scene, usFromSeconds(2), monoMeasure);
    expect(state.effects).toEqual([]);
    // Restored sessions from older builds may lack the field entirely.
    const stale = { ...project, design: { ...project.design } } as Project;
    delete (stale.design as Partial<Design>).effects;
    const staleState = computeFrameState(buildScene(stale, { pixelRatio: 1 }), usFromSeconds(2), monoMeasure);
    expect(staleState.effects).toEqual([]);
  });
});

/* ------------------------------------------------------------------ *
 * Paint passes (integration through renderFrame + direct effect tests)
 * ------------------------------------------------------------------ */

describe('effect paint passes', () => {
  it('paints the whole stack through renderFrame after the scene', () => {
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    const project = projectWithEffects([
      instance({ id: 'fx_grade', effectId: 'colorGrade', params: { exposure: 0.4 } }),
      instance({ id: 'fx_vig', effectId: 'vignette', params: { strength: 0.6 } }),
      instance({ id: 'fx_split', effectId: 'rgbSplit', params: { amount: 0.4 } })
    ]);
    const scene = buildScene(project, { pixelRatio: 1 });
    const { ctx, fillRects, drawImages, filterSets } = makeMockContext(scene.width, scene.height);
    const state = renderFrame(ctx, scene, usFromSeconds(2), { measure: monoMeasure });
    expect(state.effects.map((fx) => fx.id)).toEqual(['fx_grade', 'fx_vig', 'fx_split']);
    // Grade drew the scratch copy back with a filter, then restored it.
    expect(filterSets).toContain('none');
    expect(filterSets.some((f) => f.includes('brightness'))).toBe(true);
    expect(drawImages.length).toBeGreaterThanOrEqual(4); // grade: 2, split: snapshot + 3 channels
    // Vignette filled the composition rect.
    expect(fillRects.some(([x, y, w, h]) => x === 0 && y === 0 && w === scene.width && h === scene.height)).toBe(true);
    // The stack left the context exactly as it found it.
    expect(ctx.globalCompositeOperation).toBe('source-over');
    expect(ctx.filter).toBe('none');
  });

  it('leaves an enabled-but-neutral stack costing nothing', () => {
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    const project = projectWithEffects([
      instance({ effectId: 'colorGrade' }), // exposure 0, sat 1, contrast 1
      instance({ effectId: 'vignette', params: { strength: 0 } }),
      instance({ effectId: 'filmGrain', params: { amount: 0 } }),
      instance({ effectId: 'rgbSplit', params: { amount: 0 } })
    ]);
    const scene = buildScene(project, { pixelRatio: 1 });
    const { ctx, drawImages, filterSets } = makeMockContext(scene.width, scene.height);
    renderFrame(ctx, scene, usFromSeconds(2), { measure: monoMeasure });
    // Only scene painting happened: no scratch copies, no filter assignments,
    // no channel composites from the four neutral effects.
    expect(drawImages).toHaveLength(0);
    expect(filterSets).toHaveLength(0);
  });

  it('produces identical grain for the same timestamp and different grain across frames', () => {
    const project = projectWithEffects([instance({ effectId: 'filmGrain', params: { amount: 0.3 } })]);
    const scene = buildScene(project, { pixelRatio: 1 });
    const effect = getEffectDefinition('filmGrain')!;
    const t = usFromSeconds(1.5);

    const first = makeMockContext(scene.width, scene.height);
    effect.paint(first.ctx, { scene, timeUs: t }, { amount: 0.3, size: 1.6 });
    const second = makeMockContext(scene.width, scene.height);
    effect.paint(second.ctx, { scene, timeUs: t }, { amount: 0.3, size: 1.6 });
    expect(first.fillRects.length).toBeGreaterThan(100);
    expect(JSON.stringify(first.fillRects)).toBe(JSON.stringify(second.fillRects));

    const nextFrame = makeMockContext(scene.width, scene.height);
    effect.paint(nextFrame.ctx, { scene, timeUs: t + 16_667 }, { amount: 0.3, size: 1.6 });
    expect(JSON.stringify(nextFrame.fillRects)).not.toBe(JSON.stringify(first.fillRects));
  });

  it('reconstructs the original channels when the split amount is zero', () => {
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    const { ctx, fillRects, drawImages, compositeSets } = makeMockContext(320, 180);
    const scene = { width: 320, height: 180 };
    const effect = getEffectDefinition('rgbSplit')!;
    effect.paint(ctx, { scene, timeUs: 0 }, { amount: 0, angle: 0 });
    expect(fillRects).toHaveLength(0);
    expect(drawImages).toHaveLength(0);

    effect.paint(ctx, { scene, timeUs: 0 }, { amount: 0.5, angle: 0 });
    expect(compositeSets).toContain('lighter');
    expect(ctx.globalCompositeOperation).toBe('source-over');
    // Main context: black fill, then the three channel layers. (The snapshot
    // and channel isolation happen on scratch surfaces with their own mocks.)
    expect(fillRects.length).toBeGreaterThan(0);
    expect(drawImages.length).toBe(3);
  });

  it('falls back to an exposure wash when canvas filters are unavailable', () => {
    const { ctx, fillRects, filterSets } = makeMockContext(320, 180);
    // Simulate a browser without ctx.filter by deleting the property.
    const bare = ctx as unknown as Record<string, unknown>;
    const filterValue = bare.filter;
    delete bare.filter;
    const effect = getEffectDefinition('colorGrade')!;
    effect.paint(ctx, { scene: { width: 320, height: 180 }, timeUs: 0 }, { exposure: 0.5, saturation: 1, contrast: 1 });
    expect(filterSets).toHaveLength(0);
    expect(fillRects.length).toBeGreaterThan(0);
    bare.filter = filterValue;
  });
});

/* ------------------------------------------------------------------ *
 * Project format v10 migration and validation
 * ------------------------------------------------------------------ */

describe('project format v10', () => {
  it('migrates a v9 project by adding an empty effect stack', () => {
    const raw = JSON.parse(JSON.stringify(createProject())) as Record<string, unknown>;
    raw.formatVersion = 9;
    delete (raw.design as Record<string, unknown>).effects;
    const { project, report } = loadProjectJson(raw);
    expect(project.formatVersion).toBe(PROJECT_FORMAT_VERSION);
    expect(project.formatVersion).toBe(10);
    expect(project.design.effects).toEqual([]);
    expect(report.steps).toContain('v9 -> v10: add composable visual effect stack');
  });

  it('fills a missing effect stack on a current-version file', () => {
    const raw = JSON.parse(JSON.stringify(createProject())) as Record<string, unknown>;
    delete (raw.design as Record<string, unknown>).effects;
    const { project, report } = loadProjectJson(raw);
    expect(project.design.effects).toEqual([]);
    expect(report.defaultsFilled).toContain('design.effects');
  });

  it('accepts well-formed effects and rejects tampered ones with a readable path', () => {
    const project = projectWithEffects([
      instance({ id: 'fx_1', effectId: 'rgbSplit', params: { amount: 0.5, angle: 45 } })
    ]);
    expect(validateProject(project).ok).toBe(true);

    const tampered = JSON.parse(JSON.stringify(project)) as Project;
    tampered.design.effects[0]!.params.amount = 5;
    const numeric = projectSchema.safeParse(tampered);
    // Range is enforced at render/authoring time; structure is enforced here.
    expect(numeric.success).toBe(true);

    const broken = JSON.parse(JSON.stringify(project)) as Project;
    broken.design.effects[0]!.enabled = 'yes' as unknown as boolean;
    expect(validateProject(broken).ok).toBe(false);

    const wrongType = JSON.parse(JSON.stringify(project)) as Project;
    wrongType.design.effects[0]!.effectId = 42 as unknown as string;
    expect(validateProject(wrongType).ok).toBe(false);
  });

  it('preserves an unknown effect id in project data but never renders it', () => {
    const project = projectWithEffects([instance({ effectId: 'fromTheFuture' })]);
    expect(validateProject(project).ok).toBe(true);
    const scene = buildScene(project, { pixelRatio: 1 });
    expect(computeFrameState(scene, 0, monoMeasure).effects).toEqual([]);
  });

  it('rejects a project from a newer format version', () => {
    const raw = JSON.parse(JSON.stringify(createProject())) as Record<string, unknown>;
    raw.formatVersion = 11;
    expect(() => loadProjectJson(raw)).toThrow(/newer version/);
  });
});

/* ------------------------------------------------------------------ *
 * vidlyrics.spec v4 effects
 * ------------------------------------------------------------------ */

describe('spec v4 effects', () => {
  it('parses, compiles and round-trips the effect stack', () => {
    const source = JSON.stringify({
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      effects: [
        {
          id: 'fx_one',
          effectId: 'vignette',
          params: { strength: 0.7 },
          keyframes: [{ param: 'strength', keys: [{ t: 0, value: 0.2 }, { t: 1.5, value: 0.9, easing: 'easeOut' }] }]
        },
        { id: 'fx_two', effectId: 'filmGrain', enabled: false, params: { amount: 0.25 } }
      ],
      scenes: [{ text: 'Hello', start: 0, end: 2 }]
    });
    const parsed = parseVideoSpecJson(source);
    expect(parsed.ok).toBe(true);
    const project = compileVideoSpec(parsed.spec!);
    expect(project.design.effects).toHaveLength(2);
    expect(project.design.effects[0]?.enabled).toBe(true);
    expect(project.design.effects[0]?.keyframes?.[0]?.keys[1]?.t).toBe(1_500_000);
    expect(project.design.effects[1]?.enabled).toBe(false);

    const back = projectToVideoSpec(project);
    expect(back.version).toBe(VIDEO_SPEC_VERSION);
    expect(back.effects).toHaveLength(2);
    expect(back.effects?.[0]?.keyframes?.[0]?.keys[1]).toEqual({ t: 1.5, value: 0.9, easing: 'easeOut' });
    expect(back.effects?.[1]?.enabled).toBe(false);

    const reparsed = parseVideoSpecJson(JSON.stringify(back));
    expect(reparsed.ok).toBe(true);
    expect(reparsed.spec?.effects).toEqual(back.effects);
  });

  it('compiles a spec without effects to an empty stack', () => {
    const parsed = parseVideoSpecJson(JSON.stringify({ version: 4, scenes: [{ text: 'No fx', start: 0, end: 1 }] }));
    expect(parsed.ok).toBe(true);
    const project = compileVideoSpec(parsed.spec!);
    expect(project.design.effects).toEqual([]);
    expect(projectToVideoSpec(project).effects).toBeUndefined();
  });

  it('still reads v1–v3 specs', () => {
    const legacy = parseVideoSpecJson(JSON.stringify({ version: 3, scenes: [{ text: 'Legacy', start: 0, end: 1 }] }));
    expect(legacy.ok).toBe(true);
    expect(VIDEO_SPEC_VERSION).toBe(4);
  });

  it('rejects unknown effects, out-of-range params and unordered keyframes with paths', () => {
    const unknown = parseVideoSpecJson(
      JSON.stringify({ version: 4, effects: [{ id: 'x', effectId: 'ghost' }], scenes: [{ text: 'Hi' }] })
    );
    expect(unknown.ok).toBe(false);
    expect(unknown.issues[0]?.message).toContain('unknown effect');

    const outOfRange = parseVideoSpecJson(
      JSON.stringify({ version: 4, effects: [{ id: 'x', effectId: 'vignette', params: { strength: 9 } }], scenes: [{ text: 'Hi' }] })
    );
    expect(outOfRange.ok).toBe(false);
    expect(outOfRange.issues[0]?.message).toContain('between 0 and 1');

    const unordered = parseVideoSpecJson(
      JSON.stringify({
        version: 4,
        effects: [{ id: 'x', effectId: 'vignette', keyframes: [{ param: 'strength', keys: [{ t: 2, value: 1 }, { t: 1, value: 0 }] }] }],
        scenes: [{ text: 'Hi' }]
      })
    );
    expect(unordered.ok).toBe(false);
    expect(unordered.issues[0]?.message).toContain('ordered by time');

    const strict = parseVideoSpecJson(
      JSON.stringify({ version: 4, effects: [{ id: 'x', effectId: 'vignette', bogus: 1 }], scenes: [{ text: 'Hi' }] })
    );
    expect(strict.ok).toBe(false);
  });

  it('refuses effect specs from a newer spec version', () => {
    const future = parseVideoSpecJson(
      JSON.stringify({ version: VIDEO_SPEC_VERSION + 1, effects: [], scenes: [{ text: 'Hi' }] })
    );
    expect(future.ok).toBe(false);
    expect(future.issues[0]?.message).toContain('newer than supported');
  });
});
