import type { AssetRecord, Project } from '../core/types';
import { newId } from '../core/project/factory';
import { changeProjectRecord, idbGet, idbGetAll, idbHasKey, idbPut, putProjectWithAssets, STORE_ASSETS, STORE_PROJECTS } from './idb';

interface StoredProject {
  id: string;
  project: Project;
  updatedAt: number;
  audioMissing: boolean;
  /** Absent on older records. No IndexedDB schema or interchange format change. */
  revision?: string;
  previous?: { project: Project; updatedAt: number };
}

export interface ProjectCheckpoint {
  revision: string;
  savedAt: number;
}

export interface LocalProject extends ProjectCheckpoint {
  project: Project;
  audioMissing: boolean;
}

export interface ProjectSummary {
  id: string;
  title: string;
  artist: string;
  updatedAt: number;
  revision: string;
  previousSavedAt: number | null;
  lineCount: number;
  hasAudio: boolean;
  hasVoiceover: boolean;
  audioMissing: boolean;
}

export class ProjectConflictError extends Error {
  constructor() {
    super('A different tab saved or removed this project. This tab did not overwrite it.');
    this.name = 'ProjectConflictError';
  }
}

function revisionOf(stored: StoredProject): string {
  return stored.revision ?? `legacy:${stored.updatedAt}`;
}

function requireRevision(old: StoredProject | undefined, expected: string | null): void {
  if ((old ? revisionOf(old) : null) !== expected) throw new ProjectConflictError();
}

function masterMissing(project: Project): Promise<boolean> {
  return project.audio ? idbHasKey(STORE_ASSETS, project.audio.assetId).then(present => !present) : Promise.resolve(false);
}

export async function saveProject(project: Project, expected: string | null): Promise<ProjectCheckpoint> {
  const audioMissing = await masterMissing(project);
  return changeProjectRecord<StoredProject, ProjectCheckpoint>(project.id, old => {
    requireRevision(old, expected);
    const savedAt = Date.now();
    const revision = newId('rev');
    return {
      next: { id: project.id, project: { ...project, updatedAt: savedAt }, updatedAt: savedAt, revision, audioMissing,
        previous: old ? { project: old.project, updatedAt: old.updatedAt } : undefined },
      result: { revision, savedAt }
    };
  });
}

/** Import/recovery always creates a new project ID; media are content-addressed. */
export async function saveProjectCopy(source: Project, assets: readonly { record: AssetRecord; payload: Blob | ArrayBuffer }[] = [], signal?: AbortSignal): Promise<LocalProject> {
  const savedAt = Date.now();
  const project = { ...source, id: newId('prj'), createdAt: savedAt, updatedAt: savedAt };
  const audioMissing = !assets.some(asset => asset.record.id === project.audio?.assetId) && await masterMissing(project);
  const revision = newId('rev');
  const record: StoredProject = { id: project.id, project, audioMissing, revision, updatedAt: savedAt };
  await putProjectWithAssets(record,
    assets.map(({ record, payload }) => ({ id: record.id, contentHash: record.contentHash, record, payload })), signal);
  return { project, audioMissing, revision, savedAt };
}

export async function loadProject(id: string): Promise<LocalProject | null> {
  const stored = await idbGet<StoredProject>(STORE_PROJECTS, id);
  if (!stored?.project) return null;
  return { project: stored.project, audioMissing: await masterMissing(stored.project), revision: revisionOf(stored), savedAt: stored.updatedAt };
}

export async function loadPreviousProject(id: string): Promise<Project | null> {
  return (await idbGet<StoredProject>(STORE_PROJECTS, id))?.previous?.project ?? null;
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const all = await idbGetAll<StoredProject>(STORE_PROJECTS);
  return all.filter(s => s?.project).sort((a, b) => b.updatedAt - a.updatedAt).map(stored => ({
    id: stored.id,
    title: stored.project.meta.title || 'Untitled project',
    artist: stored.project.meta.artist,
    updatedAt: stored.updatedAt,
    revision: revisionOf(stored),
    previousSavedAt: stored.previous?.updatedAt ?? null,
    lineCount: stored.project.lyrics.lines.length,
    hasAudio: stored.project.audio !== null,
    hasVoiceover: stored.project.voiceover !== null,
    audioMissing: stored.audioMissing
  }));
}

export async function deleteProject(id: string, expected: string): Promise<void> {
  await changeProjectRecord<StoredProject, void>(id, old => {
    requireRevision(old, expected);
    return { next: null, result: undefined };
  });
  // Do not sweep assets here. Another tab may be editing a reference that has
  // not been committed yet; previous revisions and the image library use them too.
}

export async function saveAsset(record: AssetRecord, payload: Blob | ArrayBuffer): Promise<AssetRecord> {
  await idbPut(STORE_ASSETS, { id: record.id, contentHash: record.contentHash, record, payload });
  return record;
}

export async function getAsset(id: string): Promise<{ record: AssetRecord; payload: Blob | ArrayBuffer } | undefined> {
  return idbGet(STORE_ASSETS, id);
}

export async function getAssetPayload(id: string): Promise<Blob | ArrayBuffer | undefined> {
  return (await getAsset(id))?.payload;
}

export function hasAsset(id: string): Promise<boolean> {
  return idbHasKey(STORE_ASSETS, id);
}

export async function listAssets(): Promise<AssetRecord[]> {
  const all = await idbGetAll<{ record: AssetRecord }>(STORE_ASSETS);
  return all.map(a => a.record).filter(Boolean);
}

/** Ordered per-tab operations. A failed write does not poison the queue. */
export function createSerialExecutor() {
  let tail: Promise<unknown> = Promise.resolve();
  return function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = tail.then(operation, operation);
    tail = result.catch(() => undefined);
    return result;
  };
}
