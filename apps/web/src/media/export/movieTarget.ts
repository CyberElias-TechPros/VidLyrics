import { ArrayBufferTarget, StreamTarget } from 'mp4-muxer';

export const BUFFERED_MP4_LIMIT = 128 * 1024 * 1024;
const TEMP_DIR = 'vidlyrics-render-output';
const TEMP_MAX_AGE = 2 * 24 * 60 * 60 * 1000;
const IO_CHUNK = 1024 * 1024;

export interface MovieTarget {
  target: ArrayBufferTarget | StreamTarget;
  mode: 'disk' | 'memory';
  /** Called alongside encoder backpressure so the file writer cannot trail unboundedly. */
  drain: (force?: boolean) => Promise<void>;
  finish: () => Promise<Blob>;
  remove: () => Promise<void>;
}

export function canUseDiskTarget(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function';
}

async function diskTarget(): Promise<MovieTarget> {
  const root = await navigator.storage.getDirectory();
  const folder = await root.getDirectoryHandle(TEMP_DIR, { create: true });
  // Only remove old files that we own, never active or recently downloaded output.
  const staleBefore = Date.now() - TEMP_MAX_AGE;
  try {
    for await (const name of folder.keys()) {
      const match = /^([0-9]+)-[a-z0-9-]+\.mp4$/.exec(name);
      if (match && Number(match[1]) < staleBefore) await folder.removeEntry(name).catch(() => undefined);
    }
  } catch { /* cleanup is opportunistic */ }
  const name = `${Date.now()}-${crypto.randomUUID()}.mp4`;
  const file = await folder.getFileHandle(name, { create: true });
  const stream = await file.createWritable().catch(async error => { await folder.removeEntry(name).catch(() => undefined); throw error; });
  let closed = false, removed = false, queuedBytes = 0;
  let failure: unknown;
  let tail = Promise.resolve();
  const target = new StreamTarget({ chunked: true, chunkSize: IO_CHUNK, onData: (data, position) => {
    if (failure || removed) return;
    queuedBytes += data.byteLength;
    tail = tail.then(async () => {
      if (!failure && !removed) await stream.write({ type: 'write', position, data: data as Uint8Array<ArrayBuffer> });
    }).catch(error => { failure = error; }).finally(() => { queuedBytes -= data.byteLength; });
  } });
  async function drain(force = false) {
    if (force || queuedBytes >= 2 * IO_CHUNK) await tail;
    if (failure) throw new Error('Could not write the temporary video to browser storage. Free disk space or use a shorter cut.', { cause: failure });
  }
  return {
    target, mode: 'disk', drain,
    async finish() { await drain(true); await stream.close(); closed = true; return file.getFile(); },
    async remove() {
      if (removed) return;
      removed = true;
      await tail;
      if (!closed) await stream.abort().catch(() => undefined);
      await folder.removeEntry(name).catch(() => undefined);
    }
  };
}

export async function openMovieTarget(estimatedBytes: number): Promise<MovieTarget> {
  if (canUseDiskTarget()) {
    try { return await diskTarget(); } catch { /* bounded fallback below */ }
  }
  if (estimatedBytes > BUFFERED_MP4_LIMIT) throw new RangeError('This export exceeds the in-memory limit and this browser could not open a disk writer. Choose the lightweight preset or a shorter range.');
  const target = new ArrayBufferTarget();
  return { target, mode: 'memory', drain: async () => {},
    finish: async () => new Blob([target.buffer], { type: 'video/mp4' }), remove: async () => {} };
}
