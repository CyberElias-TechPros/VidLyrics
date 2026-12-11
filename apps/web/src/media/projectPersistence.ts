import { useEditor } from '../state/store';
import { StorageQuotaError } from '../storage/idb';
import { createSerialExecutor, ProjectConflictError, saveProject } from '../storage/projectRepo';

/** Keep saves ordered within one tab; the repository guards order across tabs. */
export const queueProjectWrite = createSerialExecutor();

export function persist(): Promise<boolean> {
  const id = useEditor.getState().project.id;
  return queueProjectWrite(async () => {
    const { project, projectRevision, dirty, saveIssue } = useEditor.getState();
    if (project.id !== id) return false;
    if (!dirty) return true;
    if (saveIssue?.conflict) return false;
    try {
      const { savedAt, revision } = await saveProject(project, projectRevision);
      useEditor.setState(current => current.project.id === id ? {
        dirty: current.project !== project,
        projectRevision: revision,
        lastSavedAt: savedAt,
        saveIssue: null
      } : current);
      return true;
    } catch (error) {
      const detail = error instanceof StorageQuotaError
        ? 'Browser storage is full. Keep a portable backup outside the browser before clearing browser data.'
        : error instanceof Error ? error.message : String(error);
      useEditor.setState(current => current.project.id === id ? {
        saveIssue: { conflict: error instanceof ProjectConflictError, detail }
      } : current);
      return false;
    }
  });
}

/** Never switch past an uncommitted edit, including edits made during a save. */
export async function flushBeforeLeaving(id = useEditor.getState().project.id): Promise<boolean> {
  for (;;) {
    const state = useEditor.getState();
    if (state.project.id !== id) return false;
    if (!state.dirty) return true;
    if (!await persist()) return false;
  }
}
