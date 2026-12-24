import { describe, expect, it } from 'vitest';
import { describeSelection, excerptLine, studioStatusText, workflowStepForPanel } from '../src/ui/editor/inspectorContext';
import { createLine, createProject } from '../src/core/project/factory';

describe('describeSelection', () => {
  const project = createProject({ title: 'Test' });
  const lineA = createLine('First scene line');
  const lineB = createLine('Second scene line');

  it('returns null when nothing is selected', () => {
    expect(describeSelection([lineA], [], 'design')).toBeNull();
  });

  it('ignores ids that no longer exist (stale selections)', () => {
    expect(describeSelection([lineA], ['missing-id'], 'design')).toBeNull();
  });

  it('describes a single selection and knows the lyrics panel owns it', () => {
    const context = describeSelection([lineA, lineB], [lineA.id], 'design');
    expect(context).not.toBeNull();
    expect(context?.count).toBe(1);
    expect(context?.description).toBe('1 scene selected');
    expect(context?.label).toBe('First scene line');
    expect(context?.ownerPanel).toBe('lyrics');
    expect(context?.resolved).toBe(false);
  });

  it('is resolved when the inspector already shows the owning panel', () => {
    const context = describeSelection([lineA], [lineA.id], 'lyrics');
    expect(context?.resolved).toBe(true);
  });

  it('pluralises multi-selections', () => {
    const context = describeSelection([lineA, lineB], [lineA.id, lineB.id], 'export');
    expect(context?.count).toBe(2);
    expect(context?.description).toBe('2 scenes selected');
  });
});

describe('excerptLine', () => {
  it('normalises whitespace', () => {
    expect(excerptLine(createLine('  hello\n  world  '))).toBe('hello world');
  });

  it('truncates long lines with an ellipsis', () => {
    const long = createLine('x'.repeat(80));
    const excerpt = excerptLine(long);
    expect(excerpt).toHaveLength(48);
    expect(excerpt.endsWith('…')).toBe(true);
  });

  it('falls back to scene copy when the line text is empty', () => {
    const line = createLine('');
    line.scene = { kicker: 'CHAPTER ONE' };
    expect(excerptLine(line)).toBe('CHAPTER ONE');
  });
});

describe('workflowStepForPanel', () => {
  it('maps panels onto the five-stage workflow', () => {
    expect(workflowStepForPanel('lyrics')).toBe('create');
    expect(workflowStepForPanel('code')).toBe('create');
    expect(workflowStepForPanel('design')).toBe('design');
    expect(workflowStepForPanel('export')).toBe('export');
  });
});

describe('studioStatusText', () => {
  const base = {
    save: 'Saved locally',
    audioReady: false,
    hasAudio: false,
    audioMissing: false,
    sceneCount: 0,
    transcriptionState: 'IDLE',
    voiceoverState: 'IDLE'
  };

  it('leads with the save state', () => {
    expect(studioStatusText(base)).toBe('Saved locally');
  });

  it('adds audio, narration, transcription and scene context when present', () => {
    expect(studioStatusText({
      ...base,
      audioReady: true,
      hasAudio: true,
      sceneCount: 3,
      transcriptionState: 'RUNNING',
      voiceoverState: 'SAVING'
    })).toBe('Saved locally · audio ready · narration saving · transcription running · 3 scenes');
  });

  it('flags audio that needs re-linking', () => {
    expect(studioStatusText({ ...base, hasAudio: true, audioMissing: true })).toBe('Saved locally · audio needs re-link');
  });

  it('pluralises scene counts', () => {
    expect(studioStatusText({ ...base, sceneCount: 1 })).toBe('Saved locally · 1 scene');
  });
});
