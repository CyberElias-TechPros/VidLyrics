/**
 * Lightweight per-project save history for the Projects dialog (product gap:
 * "version history UI"). This is an **append-only timeline of autosaves** —
 * it records when edits happened, not payloads; deep restore remains the
 * existing single-slot previous revision ("Open previous revision as a copy").
 *
 * Kept in localStorage (best-effort, per browser): it must never enter the
 * project file or the IndexedDB interchange format.
 */

export interface RevisionEntry {
  /** Epoch ms of the save. */
  at: number;
  /** Scene count at save time — the one number that makes a row meaningful. */
  scenes: number;
}

export type RevisionLog = Record<string, RevisionEntry[]>;

export const REVISION_LOG_KEY = 'vidlyrics.revision-log.v1';
const CAP = 20;
/** Saves closer than this with the same scene count are one editing burst. */
const DEDUPE_WINDOW_MS = 2000;

export function readRevisionLog(raw: string | null): RevisionLog {
  if (raw === null) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const log: RevisionLog = {};
    for (const [id, entries] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(entries)) continue;
      log[id] = entries.filter((e): e is RevisionEntry =>
        e !== null && typeof e === 'object' &&
        typeof (e as RevisionEntry).at === 'number' &&
        typeof (e as RevisionEntry).scenes === 'number'
      );
    }
    return log;
  } catch {
    return {};
  }
}

/** Prepend a save (newest first), collapsing bursts, capped per project. */
export function appendRevisionEntry(log: RevisionLog, projectId: string, entry: RevisionEntry): RevisionLog {
  const existing = log[projectId] ?? [];
  const newest = existing[0];
  const merged = newest &&
    entry.at - newest.at < DEDUPE_WINDOW_MS &&
    newest.scenes === entry.scenes
    ? [{ ...newest, at: entry.at }, ...existing.slice(1)]
    : [entry, ...existing];
  return { ...log, [projectId]: merged.slice(0, CAP) };
}

export function revisionEntries(log: RevisionLog, projectId: string): RevisionEntry[] {
  return log[projectId] ?? [];
}

/** Best-effort write: a full or blocked storage must not fail the save itself. */
export function writeRevisionLog(log: RevisionLog): void {
  try {
    localStorage.setItem(REVISION_LOG_KEY, JSON.stringify(log));
  } catch {
    // Quota or private mode — history is advisory, the project save already succeeded.
  }
}
