/**
 * IndexedDB access.
 *
 * Deliberately a thin, hand-rolled wrapper rather than a dependency: the whole
 * persistence layer is under 200 lines, and every error path has to be handled
 * specifically anyway (quota exceeded, Safari private mode, blocked upgrades).
 */

export const DB_NAME = 'vidlyrics';
export const DB_VERSION = 1;
export const STORE_PROJECTS = 'projects';
export const STORE_ASSETS = 'assets';
export const STORE_META = 'meta';

export class StorageUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageUnavailableError';
  }
}

export class StorageQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageQuotaError';
  }
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new StorageUnavailableError('IndexedDB is not available in this browser context.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        const store = db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt');
        store.createIndex('title', 'meta.title');
      }
      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        const assets = db.createObjectStore(STORE_ASSETS, { keyPath: 'id' });
        assets.createIndex('contentHash', 'contentHash');
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new StorageUnavailableError(request.error?.message ?? 'Could not open IndexedDB.'));
    request.onblocked = () => reject(new StorageUnavailableError('Another tab is holding the database open at an older version.'));
  });
  return dbPromise;
}

function isQuotaError(error: unknown): boolean {
  const name = (error as { name?: string })?.name ?? '';
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || name === 'ConstraintError';
}

async function run<T>(
  storeName: string,
  mode: IDBTransactionMode,
  handler: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const request = handler(transaction.objectStore(storeName));
    // A successful put can still be rolled back (for example on quota exhaustion).
    transaction.oncomplete = () => resolve(request.result);
    request.onerror = () => {
      if (isQuotaError(request.error)) reject(new StorageQuotaError('Browser storage is full.'));
      else reject(request.error ?? new Error('IndexedDB request failed.'));
    };
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed.'));
    transaction.onabort = () => {
      if (isQuotaError(transaction.error)) reject(new StorageQuotaError('Browser storage is full.'));
      else reject(transaction.error ?? new Error('IndexedDB transaction aborted.'));
    };
  });
}

/** Read/compare/write under one store lock, including across tabs. */
export async function changeProjectRecord<T, R>(id: string, change: (old: T | undefined) => { next: T | null; result: R }): Promise<R> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    const store = tx.objectStore(STORE_PROJECTS);
    let result: R;
    let failure: unknown;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => {
      const error = failure ?? tx.error;
      reject(isQuotaError(error) ? new StorageQuotaError('Browser storage is full.') : error ?? new Error('Project storage transaction aborted.'));
    };
    const read = store.get(id);
    read.onsuccess = () => {
      try {
        const { next, result: value } = change(read.result as T | undefined);
        if (next === null) store.delete(id);
        else store.put(next);
        result = value;
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
  });
}

export async function idbHasKey(storeName: string, id: string): Promise<boolean> {
  return (await run(storeName, 'readonly', store => store.count(id))) > 0;
}

/** Publish a project and its verified media in one rollback-safe transaction. */
export async function putProjectWithAssets(project: { id: string }, assets: readonly { id: string }[], signal?: AbortSignal): Promise<void> {
  const db = await openDb();
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_PROJECTS, STORE_ASSETS], 'readwrite');
    const abort = () => { try { transaction.abort(); } catch { /* already complete */ } };
    signal?.addEventListener('abort', abort, { once: true });
    const cleanup = () => signal?.removeEventListener('abort', abort);
    transaction.oncomplete = () => { cleanup(); resolve(); };
    let requestError: DOMException | null = null;
    transaction.onerror = (event) => { requestError = (event.target as IDBRequest | null)?.error ?? transaction.error; };
    transaction.onabort = () => {
      cleanup();
      const error = requestError ?? transaction.error;
      reject(signal?.aborted ? signal.reason : isQuotaError(error) ? new StorageQuotaError('Browser storage is full.') : error ?? new Error('Could not save the portable project.'));
    };
    try {
      const store = transaction.objectStore(STORE_ASSETS);
      for (const asset of assets) store.put(asset);
      transaction.objectStore(STORE_PROJECTS).add(project);
    } catch (error) {
      cleanup(); abort();
      reject(isQuotaError(error) ? new StorageQuotaError('Browser storage is full.') : error);
    }
  });
}

export function idbPut<T>(storeName: string, value: T): Promise<IDBValidKey> {
  return run(storeName, 'readwrite', (store) => store.put(value as unknown as Record<string, unknown>) as IDBRequest<IDBValidKey>);
}

export function idbGet<T>(storeName: string, key: IDBValidKey): Promise<T | undefined> {
  return run<T | undefined>(storeName, 'readonly', (store) => store.get(key) as IDBRequest<T | undefined>);
}

export function idbDelete(storeName: string, key: IDBValidKey): Promise<undefined> {
  return run(storeName, 'readwrite', (store) => store.delete(key) as IDBRequest<undefined>);
}

export function idbGetAll<T>(storeName: string): Promise<T[]> {
  return run<T[]>(storeName, 'readonly', (store) => store.getAll() as IDBRequest<T[]>);
}

export function idbClear(storeName: string): Promise<undefined> {
  return run(storeName, 'readwrite', (store) => store.clear() as IDBRequest<undefined>);
}

export async function idbCount(storeName: string): Promise<number> {
  return run<number>(storeName, 'readonly', (store) => store.count() as IDBRequest<number>);
}

/** Index lookup, used to find an asset by content hash for dedupe. */
export function idbGetByIndex<T>(storeName: string, indexName: string, value: IDBValidKey): Promise<T | undefined> {
  return run<T | undefined>(storeName, 'readonly', (store) => store.index(indexName).get(value) as IDBRequest<T | undefined>);
}

export interface StorageEstimate {
  usageBytes: number;
  quotaBytes: number;
  percentUsed: number;
}

export async function estimateStorage(): Promise<StorageEstimate | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
  try {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    return { usageBytes: usage, quotaBytes: quota, percentUsed: quota > 0 ? usage / quota : 0 };
  } catch {
    return null;
  }
}

/** Ask for persistent storage so the browser does not evict projects under pressure. */
export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
  try {
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
