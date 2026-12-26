import { describe, it, expect } from 'vitest';
import { buildScene, contentBox, activeLineIndex, toMusicTime } from '../src/core/render/scene';
import { resolveSceneBackground } from '../src/core/render/blocks';
import { reorderTimedLines } from '../src/core/lyrics/reorder';
import { computeFrameState, stagingGuideGeometry } from '../src/core/render/frame';
import { approximateMeasurer, layoutWords, blockAnchorY } from '../src/core/render/layout';
import { createProject, createLine } from '../src/core/project/factory';
import { designFromTheme } from '../src/core/design/tokens';
import { usFromMs, usFromSeconds } from '../src/core/time';

// A measure factory, as the renderer expects: one measurer per font size.
const measure = (fontSizePx: number) => approximateMeasurer(fontSizePx);
// layoutWords takes a single measurer directly.
const measurer = approximateMeasurer(64);

function makeProject(themeId = 'nocturne', aspectId: '16:9' | '9:16' = '16:9') {
  const project = createProject({ themeId });
  project.design = designFromTheme(themeId, aspectId);
  project.audio = {
    assetId: 'a', fileName: 's.mp3', mimeType: 'audio/mpeg', bytes: 1,
    durationUs: usFromSeconds(30), sampleRate: 44100, channels: 2, peaksAssetId: 'p', contentHash: 'h'
  };
  project.lyrics.lines = [
    createLine('Hello there world', { start: usFromSeconds(2), end: usFromSeconds(4), source: 'human' }),
    createLine('Second lyric line', { start: usFromSeconds(6), end: usFromSeconds(8), source: 'human' }),
    createLine('After the long break', { start: usFromSeconds(20), end: usFromSeconds(22), source: 'human' })
  ];
  return project;
}

describe('scene construction', () => {
  it('applies platform safe-area insets per aspect', () => {
    const vertical = contentBox(1080, 1920, designFromTheme('nocturne', '9:16'));
    const landscape = contentBox(1920, 1080, designFromTheme('nocturne', '16:9'));
    // 9:16 reserves far more at the bottom, where platform UI sits.
    expect(vertical.safe.bottom).toBeGreaterThan(landscape.safe.bottom);
    expect(vertical.contentHeight).toBeLessThan(1920);
    expect(landscape.contentWidth).toBeLessThan(1920);
  });

  it('applies the global offset at render time without touching stored timings', () => {
    const project = makeProject();
    const stored = project.lyrics.lines[0]!.start;
    project.export.globalOffsetUs = usFromMs(500);
    const scene = buildScene(project);
    expect(scene.lines[0]!.start).toBe(stored + usFromMs(500));
    // The project itself is untouched, so moving the slider stays reversible.
    expect(project.lyrics.lines[0]!.start).toBe(stored);
  });

  it('shifts lyric time by the intro card duration', () => {
    const project = makeProject();
    project.design.intro = { enabled: true, title: 'T', subtitle: '', durationUs: usFromSeconds(3) };
    const scene = buildScene(project);
    expect(toMusicTime(scene, usFromSeconds(4))).toBe(usFromSeconds(1));
  });

  it('finds the active line with a binary search that handles the edges', () => {
    const scene = buildScene(makeProject());
    expect(activeLineIndex(scene, 0)).toBe(-1);
    expect(activeLineIndex(scene, usFromSeconds(2))).toBe(0);
    expect(activeLineIndex(scene, usFromSeconds(6))).toBe(1);
    expect(activeLineIndex(scene, usFromSeconds(25))).toBe(2);
  });
});

describe('frame computation', () => {
  it('places staging thirds, center and ground guides in normalized composition space', () => {
    expect(stagingGuideGeometry(1200, 800)).toEqual({
      vertical: [400, 600, 800], horizontal: [800 / 3, 400, 1600 / 3], groundY: 656
    });
    expect(stagingGuideGeometry(1080, 1920).groundY).toBeCloseTo(1574.4);
  });

  it('resolves sprite placements and motion deterministically from scene time', () => {
    const project = makeProject();
    project.lyrics.lines = [createLine('A little adventure', {
      start: usFromSeconds(1), end: usFromSeconds(5), source: 'human',
      scene: { sprites: [
        { id: 'hero', assetId: 'img-hero', x: 0.25, y: 0.7, width: 0.2, rotation: 0, opacity: 1, zIndex: 2, motion: 'slide-left' },
        { id: 'tree', assetId: 'img-tree', x: 0.8, y: 0.6, width: 0.3, rotation: -4, opacity: 0.8, zIndex: 1, motion: 'float' }
      ] }
    })];
    const scene = buildScene(project, { assets: { images: new Map() } });
    const frame = computeFrameState(scene, usFromSeconds(1), measure);
    expect(frame.sprites.map(sprite => sprite.id)).toEqual(['tree', 'hero']);
    expect(frame.sprites[0]?.centerX).toBeCloseTo(scene.width * 0.8);
    expect(frame.sprites[1]?.centerX).toBeGreaterThan(scene.width * 0.25);
    expect(JSON.stringify(frame.sprites)).toBe(JSON.stringify(computeFrameState(scene, usFromSeconds(1), measure).sprites));
  });

  it('resolves 3D model placements and orbit motion deterministically from scene time', () => {
    const project = makeProject();
    project.lyrics.lines = [createLine('A scene with 3D models', {
      start: usFromSeconds(1), end: usFromSeconds(5), source: 'human',
      scene: { models: [
        { id: 'm-orbit', assetId: 'glb-a', x: 0.5, y: 0.6, width: 0.3, rotation: 10, opacity: 0.9, zIndex: 2, motion: 'orbit' },
        { id: 'm-static', assetId: 'glb-b', x: 0.2, y: 0.7, width: 0.2, rotation: -5, opacity: 1, zIndex: 1, motion: 'none' }
      ] }
    })];
    const scene = buildScene(project, { assets: { images: new Map() } });
    const frame = computeFrameState(scene, usFromSeconds(1), measure);
    expect(frame.models.map(model => model.id)).toEqual(['m-static', 'm-orbit']);
    // Sorted by zIndex: m-static (1) before m-orbit (2).
    expect(frame.models[0]?.id).toBe('m-static');
    expect(frame.models[1]?.id).toBe('m-orbit');
    // Static model keeps its placement rotation; orbit adds a deterministic offset.
    expect(frame.models[0]?.frameRotation).toBeCloseTo(-5);
    expect(frame.models[1]?.frameRotation).toBeGreaterThan(10);
    // Same instant yields identical output — preview and export parity.
    expect(JSON.stringify(frame.models)).toBe(JSON.stringify(computeFrameState(scene, usFromSeconds(1), measure).models));
    // A different instant yields a different orbit angle (motion is time-driven).
    const later = computeFrameState(scene, usFromSeconds(2), measure);
    expect(later.models[1]?.frameRotation).not.toBeCloseTo(frame.models[1]!.frameRotation);
  });

  it('evaluates idle, walk and jump as deterministic whole-image actions', () => {
    const project = makeProject();
    const line = createLine('Action tests', {
      start: usFromSeconds(1), end: usFromSeconds(5), source: 'human',
      scene: { sprites: [
        { id: 'idle', assetId: 'idle-image', x: 0.2, y: 0.7, width: 0.2, rotation: 0, opacity: 1, zIndex: 0, motion: 'none', action: 'idle' },
        { id: 'walk', assetId: 'walk-image', x: 0.5, y: 0.7, width: 0.2, rotation: 0, opacity: 1, zIndex: 1, motion: 'none', action: 'walk' },
        { id: 'jump', assetId: 'jump-image', x: 0.8, y: 0.7, width: 0.2, rotation: 0, opacity: 1, zIndex: 2, motion: 'none', action: 'jump' }
      ] }
    });
    project.lyrics.lines = [line];
    const scene = buildScene(project);
    const idleFrame = computeFrameState(scene, usFromMs(1_500), measure);
    const walkFrame = computeFrameState(scene, usFromMs(1_250), measure);
    const jumpFrame = computeFrameState(scene, usFromSeconds(3), measure);
    const baseY = scene.height * 0.7;
    expect(idleFrame.sprites[0]?.centerY).toBeGreaterThan(baseY);
    expect(walkFrame.sprites[1]?.centerX).toBeGreaterThan(scene.width * 0.5);
    expect(jumpFrame.sprites[2]?.centerY).toBeCloseTo(baseY - scene.height * 0.1);
    expect(jumpFrame.sprites).toEqual(computeFrameState(scene, usFromSeconds(3), measure).sprites);
  });

  it('keeps sprite opacity in sync with scene entrance and exit transitions', () => {
    const project = makeProject();
    project.design.motion = { ...project.design.motion, enter: 'fade', exit: 'fade', enterUs: usFromMs(500), exitUs: usFromMs(500) };
    project.lyrics.lines = [createLine('Scene transition', {
      start: usFromSeconds(1), end: usFromSeconds(5), source: 'human',
      scene: { sprites: [{ id: 'actor', assetId: 'actor-image', x: 0.5, y: 0.7, width: 0.2, rotation: 0, opacity: 1, zIndex: 0, motion: 'none' }] }
    })];
    const scene = buildScene(project);
    const entering = computeFrameState(scene, usFromMs(750), measure).sprites[0]?.frameOpacity ?? 0;
    const active = computeFrameState(scene, usFromSeconds(2), measure).sprites[0]?.frameOpacity ?? 0;
    const exiting = computeFrameState(scene, usFromMs(5250), measure).sprites[0]?.frameOpacity ?? 0;
    expect(entering).toBeGreaterThan(0);
    expect(entering).toBeLessThan(active);
    expect(exiting).toBeLessThan(active);
  });

  it('is deterministic: the same time always yields the same frame', () => {
    const scene = buildScene(makeProject());
    const a = computeFrameState(scene, usFromSeconds(2.5), measure);
    const b = computeFrameState(scene, usFromSeconds(2.5), measure);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('keeps per-scene background transition timing deterministic when reordered scenes move', () => {
    const project = makeProject();
    project.design.motion = { ...project.design.motion, enterUs: usFromMs(500), exitUs: 0 };
    const first = createLine('Blue opening', {
      start: 0, end: usFromSeconds(2), source: 'human',
      scene: { background: { kind: 'solid', colors: ['#112233'], motion: 0, scrim: 0 }, transition: 'none' }
    });
    const second = createLine('Amber scene', {
      start: usFromSeconds(3), end: usFromSeconds(5), source: 'human',
      scene: { background: { kind: 'solid', colors: ['#445566'], motion: 0, scrim: 0 }, transition: 'fade' }
    });
    const third = createLine('Violet scene', {
      start: usFromSeconds(6), end: usFromSeconds(8), source: 'human',
      scene: { background: { kind: 'solid', colors: ['#778899'], motion: 0, scrim: 0 }, transition: 'wipe' }
    });
    project.lyrics.lines = reorderTimedLines([first, second, third], third.id, -1);

    const reordered = [...project.lyrics.lines].sort((a, b) => a.start - b.start);
    expect(reordered.map(line => [line.text, line.start, line.end])).toEqual([
      ['Blue opening', 0, usFromSeconds(2)],
      ['Violet scene', usFromSeconds(3), usFromSeconds(5)],
      ['Amber scene', usFromSeconds(6), usFromSeconds(8)]
    ]);
    const scene = buildScene(project);

    for (const [line, expectedColor, expectedTransition, previousColor] of [
      [reordered[1]!, '#778899', 'wipe', '#112233'],
      [reordered[2]!, '#445566', 'fade', '#778899']
    ] as const) {
      const before = resolveSceneBackground(scene, line.start - usFromMs(250));
      expect(before.overlay).toBeNull();
      expect(before.base.colors).toContain(previousColor);

      const mid = resolveSceneBackground(scene, line.start + usFromMs(100));
      expect(mid.overlay?.transition).toBe(expectedTransition);
      expect(mid.overlay?.spec.colors).toContain(expectedColor);
      expect(mid.overlay?.progress).toBeCloseTo(0.5, 5);
      expect(mid.base.colors).toContain(previousColor);
      const frame = computeFrameState(scene, line.start + usFromMs(100), measure);
      expect(frame.backgroundOverlay?.transition).toBe(expectedTransition);
      expect(frame.backgroundOverlay?.progress).toBeCloseTo(0.5, 5);

      const settled = resolveSceneBackground(scene, line.start + usFromMs(800));
      expect(settled.overlay).toBeNull();
      expect(settled.base.colors).toContain(expectedColor);
    }
  });

  it('shows nothing during a long instrumental instead of a stale lyric', () => {
    const scene = buildScene(makeProject());
    const frame = computeFrameState(scene, usFromSeconds(14), measure);
    const fullyOpaque = frame.lines.filter((l) => l.opacity > 0.01);
    expect(fullyOpaque).toHaveLength(0);
  });

  it('progresses karaoke fill monotonically across a word', () => {
    const scene = buildScene(makeProject('neon-circuit'));
    const fills: number[] = [];
    for (let ms = 2000; ms <= 4000; ms += 100) {
      const frame = computeFrameState(scene, usFromMs(ms), measure);
      const word = frame.lines[0]?.rows[0]?.tokens[0];
      fills.push(word?.fill ?? 0);
    }
    for (let i = 1; i < fills.length; i += 1) {
      expect(fills[i]!).toBeGreaterThanOrEqual(fills[i - 1]! - 1e-9);
    }
    expect(fills[0]!).toBeLessThanOrEqual(0.001);
    expect(fills[fills.length - 1]!).toBeGreaterThan(0.9);
  });

  it('snaps fill to whole words in word mode', () => {
    const scene = buildScene(makeProject('mono-brutal'));
    const frame = computeFrameState(scene, usFromMs(3000), measure);
    const first = frame.lines[0]?.rows[0]?.tokens[0];
    expect([0, 1]).toContain(first?.fill);
  });

  it('fades a line in and out at its boundaries', () => {
    const scene = buildScene(makeProject());
    const before = computeFrameState(scene, usFromMs(1900), measure);
    const during = computeFrameState(scene, usFromMs(3000), measure);
    const after = computeFrameState(scene, usFromMs(4400), measure);
    // A line absent from the frame is fully gone, which is opacity 0.
    expect(before.lines[0]?.opacity ?? 0).toBeLessThan(during.lines[0]?.opacity ?? 0);
    expect(after.lines[0]?.opacity ?? 0).toBeLessThan(during.lines[0]?.opacity ?? 0);
  });

  it('scales typography with the composition so 9:16 and 16:9 both fit', () => {
    const wide = computeFrameState(buildScene(makeProject('nocturne', '16:9')), usFromSeconds(3), measure);
    const tall = computeFrameState(buildScene(makeProject('nocturne', '9:16')), usFromSeconds(3), measure);
    expect(wide.lines[0]!.fontSizePx).toBeGreaterThan(0);
    expect(tall.lines[0]!.fontSizePx).toBeGreaterThan(wide.lines[0]!.fontSizePx);
    for (const line of tall.lines) {
      for (const row of line.rows) {
        expect(row.widthPx).toBeLessThanOrEqual(tall.guides.width * 1.05);
      }
    }
  });
});

describe('text layout', () => {
  it('wraps long lines into multiple rows inside the content box', () => {
    const words = 'a very long lyric line that cannot possibly fit on one row'.split(' ');
    const layout = layoutWords(words.map((text, index) => ({ text, index })), measurer, {
      fontSizePx: 64, lineHeightPx: 76, maxWidthPx: 600
    });
    expect(layout.rows.length).toBeGreaterThan(1);
    for (const row of layout.rows) expect(row.widthPx).toBeLessThanOrEqual(600);
  });

  it('breaks a single over-wide token by grapheme rather than overflowing', () => {
    const layout = layoutWords([{ text: 'supercalifragilisticexpialidocious', index: 0 }], measurer, {
      fontSizePx: 64, lineHeightPx: 76, maxWidthPx: 200
    });
    expect(layout.rows.length).toBeGreaterThan(1);
    expect(layout.maxWidthPx).toBeLessThanOrEqual(200);
  });

  it('places the block inside the content area for every anchor', () => {
    for (const anchor of ['top', 'center', 'bottom'] as const) {
      const y = blockAnchorY(200, 100, 800, anchor);
      expect(y).toBeGreaterThanOrEqual(100);
      expect(y + 200).toBeLessThanOrEqual(900);
    }
  });
});
