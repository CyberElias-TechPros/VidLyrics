import { describe, it, expect } from 'vitest';
import {
  applyShots, chosenCandidate, markCandidate, planShots, setPick, withMark
} from '../src/core/director/plan';
import { createLine, createProject } from '../src/core/project/factory';
import { validateProject } from '../src/core/project/schema';
import { usFromSeconds } from '../src/core/time';
import type { Project, StoryboardMark } from '../src/core/types';

function makeProject(): Project {
  const project = createProject({ title: 'Storyboard' });
  project.audio = {
    assetId: 'a', fileName: 's.mp3', mimeType: 'audio/mpeg', bytes: 1,
    durationUs: usFromSeconds(60), sampleRate: 44100, channels: 2, peaksAssetId: 'p', contentHash: 'h'
  };
  project.lyrics.lines = ['One line here', 'Two line here'].map((text, i) =>
    createLine(text, { start: usFromSeconds(i * 4), end: usFromSeconds(i * 4 + 3), source: 'human' })
  );
  return project;
}

describe('storyboard candidates and pick (rough-draft review loop)', () => {
  it('plans three draft candidates per shot, base first, deterministically', () => {
    const project = makeProject();
    const shots = planShots(project, null, 'sanctuary', false);
    expect(shots).toHaveLength(2);
    for (const shot of shots) {
      expect(shot.candidates).toHaveLength(3);
      expect(shot.pick).toBe(0);
      expect(shot.candidates.map(c => c.status)).toEqual(['draft', 'draft', 'draft']);
      expect(shot.candidates[0]!.visual).toEqual(shot.visual);
    }
    expect(shots).toEqual(planShots(project, null, 'sanctuary', false));
  });

  it('offers calmer and bolder reads of the same decision', () => {
    const [shot] = planShots(makeProject(), null, 'sanctuary', false);
    const [base, soft, bold] = shot!.candidates;
    expect(base!.visual.background!.scrim).toBeCloseTo(0.46, 5);
    expect(soft!.visual.background!.scrim).toBeCloseTo(0.54, 5);
    expect(bold!.visual.background!.scrim).toBeCloseTo(0.36, 5);
    expect(bold!.visual.transition).toBe('wipe');
    expect(soft!.visual.transition).toBe('fade');
  });

  it('marks and picks immutably; a rejected candidate can never be picked', () => {
    const [shot] = planShots(makeProject(), null, 'sanctuary', false);
    const marked = markCandidate(shot!, 1, 'usable');
    expect(shot!.candidates[1]!.status).toBe('draft');
    expect(marked.candidates[1]!.status).toBe('usable');
    const picked = setPick(marked, 1);
    expect(picked.pick).toBe(1);
    const rejected = markCandidate(marked, 1, 'rejected');
    expect(setPick(rejected, 1).pick).toBe(0);
    expect(setPick(rejected, 99).pick).toBe(0);
  });

  it('resolves the cut: usable pick, then first usable, then first not rejected', () => {
    let shot = planShots(makeProject(), null, 'sanctuary', false)[0]!;
    expect(chosenCandidate(shot)).toBe(shot.candidates[0]); // all draft → the picked base

    shot = markCandidate(shot, 2, 'usable');
    expect(chosenCandidate(shot)).toBe(shot.candidates[2]); // no usable pick → first usable

    shot = setPick(markCandidate(shot, 1, 'usable'), 1);
    expect(chosenCandidate(shot)).toBe(shot.candidates[1]); // a usable pick wins

    let allRejected = shot;
    for (let i = 0; i < 3; i++) allRejected = markCandidate(allRejected, i, 'rejected');
    expect(chosenCandidate(allRejected)).toBe(allRejected.candidates[0]); // never blanks a scene
  });

  it('restores persisted marks and drops stale ones', () => {
    const [shot] = planShots(makeProject(), null, 'sanctuary', false);
    const mark: StoryboardMark = { pick: 2, status: ['usable', 'rejected', 'usable'] };
    const marked = withMark(shot!, mark);
    expect(marked.pick).toBe(2);
    expect(marked.candidates.map(c => c.status)).toEqual(mark.status);
    expect(withMark(shot!, { pick: 9, status: ['usable'] })).toBe(shot); // count mismatch → stale
    expect(withMark(shot!, { pick: 9, status: ['usable', 'draft', 'draft'] }).pick).toBe(0); // clamped
    expect(withMark(shot!, undefined)).toBe(shot);
  });

  it('applyShots renders the picked candidate from the project marks', () => {
    const project = makeProject();
    const fresh = planShots(project, null, 'sanctuary', false);
    expect(fresh[0]!.candidates[1]!.visual.background!.scrim).toBeCloseTo(0.54, 5);

    // Marks stored on the project apply to freshly planned shots.
    const markedProject: Project = {
      ...project,
      ui: { ...project.ui, storyboard: { [fresh[0]!.id]: { pick: 1, status: ['draft', 'usable', 'draft'] } } }
    };
    const next = applyShots(markedProject, planShots(markedProject, null, 'sanctuary', false));
    expect(next.lyrics.lines[0]!.scene?.background?.scrim).toBeCloseTo(0.54, 5);
    expect(next.lyrics.lines[1]!.scene?.background?.scrim).toBeCloseTo(0.46, 5); // untouched pick
  });

  it('keeps authored image artwork when applying a picked candidate', () => {
    const project = makeProject();
    project.lyrics.lines[0] = {
      ...project.lyrics.lines[0]!,
      scene: { background: { kind: 'image', assetId: 'img' } }
    };
    const applied = applyShots(project, planShots(project, null, 'sanctuary', false));
    expect(applied.lyrics.lines[0]!.scene?.background?.kind).toBe('image');
    expect(applied.lyrics.lines[0]!.scene?.background?.assetId).toBe('img');
  });

  it('the project schema round-trips ui.storyboard', () => {
    const project = makeProject();
    const withMarks: Project = {
      ...project,
      ui: { ...project.ui, storyboard: { ln_x: { pick: 1, status: ['usable', 'draft', 'rejected'] } } }
    };
    const result = validateProject(withMarks);
    expect(result.ok).toBe(true);
    expect(result.data?.ui.storyboard?.['ln_x']).toEqual({ pick: 1, status: ['usable', 'draft', 'rejected'] });
    const legacy = validateProject(project);
    expect(legacy.ok).toBe(true);
    expect(legacy.data?.ui.storyboard).toBeUndefined();
  });
});
