import { afterEach, describe, expect, it, vi } from 'vitest';
import { composeDraftCut } from '../src/core/project/draft';
import { stageProductionDraft, type DraftRequest } from '../src/media/draft';
import { buildProductionDraft, disposeSession } from '../src/media/session';
import { useEditor } from '../src/state/store';

vi.mock('../src/media/draft', () => ({ stageProductionDraft: vi.fn() }));

const request: DraftRequest = { source: { kind: 'script', text: 'A late draft.', narrate: false } };

function startWaitingBuild() {
  let finish!: () => void;
  let signal!: AbortSignal;
  vi.mocked(stageProductionDraft).mockImplementationOnce((base, input, runtime) => {
    signal = runtime.signal;
    return new Promise(resolve => {
      finish = () => resolve({ cut: composeDraftCut(base, input.source), notes: [],
        master: undefined, voice: undefined, music: undefined, artwork: undefined });
    });
  });
  const caller = new AbortController();
  const result = buildProductionDraft(request, { signal: caller.signal, report: vi.fn() }).catch(error => error as unknown);
  return { caller, result, finish, signal };
}

afterEach(() => { disposeSession(); vi.clearAllMocks(); });

describe('draft session ownership', () => {
  it('drops late results when another edit changes the active cut', async () => {
    const editor = useEditor.getState();
    editor.newProject({ title: 'Working edit' });
    editor.setScenesFromScript('Existing content.');
    const job = startWaitingBuild();
    editor.setMeta({ title: 'Manual revision' });
    const edited = useEditor.getState();
    expect(job.signal.aborted).toBe(true);
    job.finish();
    expect(await job.result).toEqual(new Error('The project or original track changed while building. Start again from the current cut.'));
    expect(useEditor.getState().project).toBe(edited.project);
    expect(useEditor.getState().history).toBe(edited.history);
  });

  it('cancels on a track import even before it replaces the source, and leaves its state alone', async () => {
    const editor = useEditor.getState();
    editor.newProject();
    const job = startWaitingBuild();
    editor.setMedia({ state: 'IMPORTING', stage: 'reading' });
    expect(job.signal.aborted).toBe(true);
    job.finish();
    expect(await job.result).toBeInstanceOf(Error);
    expect(useEditor.getState().project.lyrics.lines).toHaveLength(0);
    expect(useEditor.getState().media.state).toBe('IMPORTING');
  });

  it('cannot commit after switching projects or cancelling', async () => {
    const editor = useEditor.getState();
    editor.newProject();
    const oldJob = startWaitingBuild();
    editor.newProject({ title: 'A different project' });
    const next = useEditor.getState().project;
    expect(oldJob.signal.aborted).toBe(true);
    const newJob = startWaitingBuild();
    oldJob.finish();
    expect(await oldJob.result).toMatchObject({ name: 'AbortError' });
    newJob.caller.abort();
    expect(newJob.signal.aborted).toBe(true);
    newJob.finish();
    expect(await newJob.result).toMatchObject({ name: 'AbortError' });
    expect(useEditor.getState().project).toBe(next);
    expect(useEditor.getState().canUndo()).toBe(false);
  });
});
