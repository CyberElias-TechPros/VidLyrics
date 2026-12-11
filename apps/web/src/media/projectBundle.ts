import type { AssetRecord, Project } from '../core/types';
import { newId } from '../core/project/factory';
import {
  BUNDLE_MAGIC, BUNDLE_HEADER_BYTES, BUNDLE_MAX_ASSET, BUNDLE_MAX_FILE, BUNDLE_MAX_ITEMS, BUNDLE_MAX_MANIFEST, BUNDLE_MAX_PAYLOAD, BUNDLE_MIME,
  bundleDigest, loadPortableProject, parseBundleManifest, portableAssetIds, rebasePortableAssets, withoutPortablePeaks
} from '../core/project/portable';

export type PortableAsset = { record: AssetRecord; payload: Blob | ArrayBuffer };
export type TransferFeedback = (message: string) => void;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export async function isProjectBundle(file: Blob): Promise<boolean> {
  const prefix = new Uint8Array(await file.slice(0, BUNDLE_MAGIC.length).arrayBuffer());
  const magic = encoder.encode(BUNDLE_MAGIC);
  return prefix.length === magic.length && prefix.every((byte, index) => byte === magic[index]);
}

async function verifyPayload(blob: Blob, record: AssetRecord, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (blob.size !== record.bytes || blob.size < 1 || blob.size > BUNDLE_MAX_ASSET ||
      await bundleDigest(await blob.arrayBuffer()) !== record.contentHash) {
    throw new Error(`Media bytes do not match the cut: ${record.fileName}. Re-link the original media and try again.`);
  }
  signal?.throwIfAborted();
}

/** Fixed header, checked UTF-8 manifest, then distinct media bytes in manifest order. */
export async function writeProjectBundle(project: Project, find: (id: string) => Promise<PortableAsset | undefined>,
  report: TransferFeedback = () => {}, signal?: AbortSignal): Promise<Blob> {
  const required = [...portableAssetIds(project)];
  if (required.length > BUNDLE_MAX_ITEMS) throw new Error('Use at most 200 media references in a portable project.');
  const records: AssetRecord[] = [];
  const payloads = new Map<string, Blob>();
  let total = 0;
  for (const [index, id] of required.entries()) {
    signal?.throwIfAborted();
    report(`Checking media ${index + 1} of ${required.length}…`);
    const asset = await find(id);
    if (!asset || asset.record.id !== id) {
      const name = [project.audio, project.voiceover].find(track => track?.assetId === id)?.fileName ?? 'artwork or an audio cue';
      throw new Error(`Re-link missing media before saving a portable project: ${name}.`);
    }
    const record = asset.record;
    const blob = asset.payload instanceof Blob ? asset.payload : new Blob([asset.payload]);
    if (!payloads.has(record.contentHash)) {
      total += blob.size;
      if (total > BUNDLE_MAX_PAYLOAD) throw new Error('Portable projects can include up to 256 MiB of media.');
    }
    await verifyPayload(blob, record, signal);
    records.push(record);
    if (!payloads.has(record.contentHash)) payloads.set(record.contentHash, blob);
  }
  const manifest = parseBundleManifest({ kind: 'vidlyrics.bundle', version: 1, origin: 'web', project: withoutPortablePeaks(project), assets: records });
  // Don't issue a download which this editor could not open.
  await loadPortableProject(manifest);
  report('Packing the editable cut and media…');
  const metadata = encoder.encode(JSON.stringify(manifest));
  if (metadata.byteLength > BUNDLE_MAX_MANIFEST) throw new Error('The editable project exceeds the 16 MiB metadata limit.');
  const header = new Uint8Array(BUNDLE_HEADER_BYTES);
  header.set(encoder.encode(BUNDLE_MAGIC));
  new DataView(header.buffer).setUint32(BUNDLE_MAGIC.length, metadata.byteLength);
  header.set(encoder.encode(await bundleDigest(metadata.buffer)), BUNDLE_MAGIC.length + 4);
  signal?.throwIfAborted();
  return new Blob([header, metadata, ...payloads.values()], { type: BUNDLE_MIME });
}

/** Check the complete file before exposing any project or media to storage. */
export async function readProjectBundle(file: Blob, report: TransferFeedback = () => {}, signal?: AbortSignal) {
  if (file.size <= BUNDLE_HEADER_BYTES || file.size > BUNDLE_MAX_FILE) throw new Error('This portable project is incomplete or exceeds the file-size limit.');
  if (!await isProjectBundle(file)) throw new Error('This file is not a VidLyrics portable project.');
  signal?.throwIfAborted();
  report('Reading and checking the editable cut…');
  const header = await file.slice(0, BUNDLE_HEADER_BYTES).arrayBuffer();
  const length = new DataView(header).getUint32(BUNDLE_MAGIC.length);
  let offset = BUNDLE_HEADER_BYTES + length;
  if (!length || length > BUNDLE_MAX_MANIFEST || offset > file.size) throw new Error('Invalid portable project metadata size.');
  const bytes = await file.slice(BUNDLE_HEADER_BYTES, offset).arrayBuffer();
  if (await bundleDigest(bytes) !== decoder.decode(header.slice(BUNDLE_MAGIC.length + 4))) {
    throw new Error('The editable project did not pass its integrity check. Copy the file again.');
  }
  const manifest = parseBundleManifest(JSON.parse(decoder.decode(bytes)));
  const project = await loadPortableProject(manifest);
  const unique = new Map(manifest.assets.map(record => [record.contentHash, record]));
  const size = [...unique.values()].reduce((total, record) => total + record.bytes, offset);
  if (size !== file.size) throw new Error('The portable file is truncated or contains unexpected data.');
  const payloads = new Map<string, Blob>();
  for (const record of unique.values()) {
    report(`Verifying media ${payloads.size + 1} of ${unique.size}…`);
    const blob = file.slice(offset, offset + record.bytes);
    await verifyPayload(blob, record, signal);
    payloads.set(record.contentHash, blob);
    offset += record.bytes;
  }
  signal?.throwIfAborted();
  const ids = new Map<string, string>();
  const assets = new Map<string, PortableAsset>();
  for (const record of manifest.assets) {
    // Separate audio from images without trusting IDs from a foreign project.
    const id = `bundle_${record.kind}_${record.contentHash}`;
    ids.set(record.id, id);
    if (!assets.has(id)) assets.set(id, { record: { ...record, id }, payload: payloads.get(record.contentHash)!.slice(0, record.bytes, record.mimeType) });
  }
  const now = Date.now();
  return { project: { ...rebasePortableAssets(project, ids), id: newId('prj'), createdAt: now, updatedAt: now }, assets: [...assets.values()] };
}
