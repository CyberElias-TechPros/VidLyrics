import { describe, expect, it } from 'vitest';
import { outputFrameAtTime, outputFrameCount, outputFrameTimeUs, planVideoFrames, validateFrameOutput } from '../src/core/export/frames';
import { estimateRender } from '../src/core/design/tokens';
import { createLine, createProject } from '../src/core/project/factory';
import { exportSettingsForTimeline, projectTimelineDurationUs } from '../src/core/project/production';
import { computeFrameState } from '../src/core/render/frame';
import { approximateMeasurer } from '../src/core/render/layout';
import { buildScene, totalDuration } from '../src/core/render/scene';
import { inspectReviewFrame, selectReviewSamples } from '../src/core/render/review';
import { outputFit } from '../src/media/export/framePainter';

const clock = { rangeStartUs: 117_007, rangeEndUs: 2_309_090, fps: 30 };

function sampleProject() {
  const project = createProject();
  project.lyrics.lines = [createLine('First part', { start: 0, end: 600_000 }), createLine('Second part', { start: 700_000, end: 1_400_000 })];
  project.design.intro = { enabled: true, title: 'Intro', subtitle: '', durationUs: 250_000 };
  project.design.outro = { enabled: true, title: 'Outro', subtitle: '', durationUs: 420_000 };
  project.export.globalOffsetUs = 25_000;
  project.audioCues = [{
    id: 'tail', assetId: 'bed', fileName: 'tail.wav', role: 'sfx', startUs: 1_600_000, durationUs: 400_000,
    sourceInUs: 0, sourceOutUs: 400_000, gain: 1, fadeInUs: 0, fadeOutUs: 0, loop: false, enabled: true
  }];
  return project;
}

const measure = (px: number) => approximateMeasurer(px);

describe('export frame clock', () => {
  it.each([24, 30, 60])('round-trips the actual rounded timestamps at %i fps', fps => {
    const range = { ...clock, fps };
    const count = outputFrameCount(range);
    expect(outputFrameTimeUs(range, 0)).toBe(range.rangeStartUs);
    expect(outputFrameAtTime(range, 0)).toBe(0);
    expect(outputFrameAtTime(range, range.rangeEndUs + 10_000_000)).toBe(count - 1);
    for (let frame = 1; frame < count; frame++) {
      const stamp = outputFrameTimeUs(range, frame);
      expect(outputFrameAtTime(range, stamp)).toBe(frame);
      expect(outputFrameAtTime(range, stamp - 1)).toBe(frame - 1);
    }
  });

  it('resolves default and sub-200 ms ranges once for export and review', () => {
    const project = createProject();
    const settings = { ...project.export, rangeStartUs: 150_001, rangeEndUs: 200_001 };
    const explicit = exportSettingsForTimeline(settings, 4_000_000);
    expect(explicit.rangeEndUs).toBe(350_001);
    expect(estimateRender(explicit).frames).toBe(planVideoFrames(explicit).frameCount);
    expect(exportSettingsForTimeline({ ...settings, rangeEndUs: 0 }, 4_000_000)).toMatchObject({ rangeStartUs: 150_001, rangeEndUs: 4_000_000 });
    expect(settings.rangeEndUs).toBe(200_001);
    expect(validateFrameOutput({ ...explicit, fps: 30.5 })).toHaveLength(1);
    expect(validateFrameOutput({ ...explicit, rangeEndUs: 0 })).toHaveLength(1);
  });

  it('plans a bounded proof from the selected frame on the original, non-aligned frame grid', () => {
    const range = { ...clock, rangeEndUs: 29_112_013 };
    const proof = planVideoFrames(range, 1);
    expect(proof).toMatchObject({ firstFrame: 1, frameCount: 300, startUs: 150_340, endUs: 10_150_340 });
    // At 30 fps, frame 2 is 66,667µs into the full range. A proof that
    // restarted the grid locally would sample one microsecond earlier.
    expect(outputFrameTimeUs(proof.range, proof.firstFrame + 1)).toBe(proof.startUs + 33_334);
    const last = planVideoFrames(range, Number.MAX_SAFE_INTEGER);
    expect(last.firstFrame).toBe(outputFrameCount(range) - 1);
    expect(last.frameCount).toBe(1);
    expect(last.startUs).toBeLessThan(last.endUs);
    expect(last.endUs).toBeLessThanOrEqual(range.rangeEndUs);
    expect(planVideoFrames(range)).toMatchObject({ firstFrame: 0, startUs: range.rangeStartUs, endUs: range.rangeEndUs });
    expect(range.rangeStartUs).toBe(117_007);
  });
});

describe('visual review', () => {
  it('keeps the outro aligned to composition-clock cue tails without adding the intro twice', () => {
    const project = sampleProject();
    const scene = buildScene(project);
    expect(scene.durationUs).toBe(1_750_000);
    expect(totalDuration(scene)).toBe(2_420_000);
    expect(totalDuration(scene)).toBe(projectTimelineDurationUs(project));
    expect(computeFrameState(scene, 1_999_999, measure).card).toBeNull();
    expect(computeFrameState(scene, 2_000_000, measure).card?.kind).toBe('outro');
    project.audioCues[0]!.enabled = false;
    expect(buildScene(project).durationUs).toBe(1_425_000);
    expect(buildScene(project, { offsetUs: 70_000 }).durationUs).toBe(1_470_000);
  });

  it('samples bounded frames inside a trim, including visible card interiors and scene entries', () => {
    const scene = buildScene(sampleProject());
    const range = { ...clock, rangeEndUs: totalDuration(scene) - 20_000 };
    const samples = selectReviewSamples(scene, range);
    expect(samples).toEqual(selectReviewSamples(scene, range));
    const indices = samples.map(sample => sample.frame);
    expect(indices).toHaveLength(6);
    expect(indices).toEqual([...new Set(indices)].sort((a, b) => a - b));
    expect(indices[0]).toBe(0);
    expect(indices.at(-1)).toBe(outputFrameCount(range) - 1);
    expect(samples.map(sample => sample.label)).toEqual(expect.arrayContaining(['Intro', 'Outro', 'Scene entry']));
    expect(indices.every(index => outputFrameTimeUs(range, index) < range.rangeEndUs)).toBe(true);
    expect(selectReviewSamples(scene, { ...clock, rangeEndUs: clock.rangeStartUs + 10_000 })).toEqual([{ frame: 0, label: 'First' }]);
  });

  it('inspects missing art only when it is used in the sampled frame', () => {
    const project = sampleProject();
    project.lyrics.lines[0]!.scene = {
      background: { kind: 'image', assetId: 'not-loaded' },
      transition: 'none',
      sprites: [{ id: 'sprite', assetId: 'sprite-image', x: 0.5, y: 0.5, width: 0.3, rotation: 0, opacity: 1, zIndex: 0, motion: 'none' }]
    };
    const scene = buildScene(project);
    const body = inspectReviewFrame(scene, computeFrameState(scene, 450_000, measure));
    expect(body.text).toContain('First part');
    expect(body.warnings).toEqual([
      'Background artwork is missing; the renderer uses a fallback.', '1 sprite image is missing.'
    ]);
    const later = inspectReviewFrame(scene, computeFrameState(scene, 1_550_000, measure));
    expect(later.text).toContain('Second part');
    expect(later.warnings).toEqual([]);
  });

  it('fits mismatched aspect ratios without stretching geometry', () => {
    expect(outputFit({ width: 1920, height: 1080 }, 320, 320)).toEqual({ scale: 1 / 6, left: 0, top: 70 });
    expect(outputFit({ width: 1080, height: 1920 }, 320, 320)).toEqual({ scale: 1 / 6, left: 70, top: 0 });
  });
});
