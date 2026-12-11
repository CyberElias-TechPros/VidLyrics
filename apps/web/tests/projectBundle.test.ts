import { readFile, writeFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLine, createProject, createWord } from '../src/core/project/factory';
import type { AssetRecord, Project } from '../src/core/types';
import { isVoiceoverCurrent, voiceoverSourceSignature } from '../src/core/audio/voiceover';
import { BUNDLE_HEADER_BYTES, BUNDLE_MAGIC, BUNDLE_MAX_MANIFEST, bundleDigest, type BundleManifest } from '../src/core/project/portable';
import { buildProjectFile } from '../src/core/export/subtitles';
import { loadProjectJson } from '../src/core/project/migrate';
import { encodeWav } from '../src/media/export/encoder';
import { readProjectBundle, writeProjectBundle, type PortableAsset } from '../src/media/projectBundle';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4r2yKFTEMLQkA9+xJwfnAXpcAAAAASUVORK5CYII=', 'base64');
const fixturePath = new URL('../../android/app/src/androidTest/assets/web-transfer.vidlyricsbundle', import.meta.url);
const bytes = (view: Uint8Array) => Uint8Array.from(view).buffer;

async function asset(id: string, kind: 'audio' | 'image', fileName: string, payload: Blob): Promise<PortableAsset> {
  const record: AssetRecord = { id, kind, fileName, mimeType: payload.type, bytes: payload.size,
    contentHash: await bundleDigest(await payload.arrayBuffer()), createdAt: 100 };
  return { record, payload };
}

async function fixture() {
  const wav = (period: number, level: number) => encodeWav(Float32Array.from({ length: 16_000 }, (_, n) =>
    n >= 1000 && n < 14_000 ? (n % period < period / 2 ? level : -level) : 0), 8000, 1);
  const song = await asset('aud_fixture', 'audio', 'bed.wav', wav(40, .12));
  const voice = await asset('vo_fixture', 'audio', 'narration.wav', wav(20, .24));
  const art = await asset('img_fixture', 'image', 'cover.png', new Blob([bytes(png)], { type: 'image/png' }));
  const lines = [createLine('Ẹ jẹ́ ká lọ 🎶', { id: 'line_a', start: 120_000, end: 850_000, source: 'human', locked: true,
    words: [{ ...createWord('line_a', 'Ẹ', 0, 120_000, 280_000), source: 'human', locked: true, confidence: 1 }],
    scene: { layout: 'caption', narration: ' Ẹ jẹ́ ká lọ! 🎶 ' } }),
  createLine('Keep the editable cut', { id: 'line_b', start: 1_020_000, end: 1_910_000, speaker: 'B', words: [],
    scene: { narration: 'Keep the editable cut.' } })];
  const seed = createProject({ title: 'Offline handoff' });
  const project: Project = { ...seed, id: 'prj_portable_fixture', createdAt: 100, updatedAt: 100,
    lyrics: { ...seed.lyrics, source: 'script', lines, originalText: lines.map(line => line.text).join('\n') },
    audio: { assetId: song.record.id, fileName: song.record.fileName, mimeType: song.record.mimeType,
      bytes: song.record.bytes, contentHash: song.record.contentHash, durationUs: 2_000_000, sampleRate: 8000, channels: 1,
      peaksAssetId: 'waveform-only', energyMap: [{ start: 0, level: 'steady' }] },
    voiceover: { assetId: voice.record.id, fileName: voice.record.fileName, mimeType: voice.record.mimeType, bytes: voice.record.bytes,
      contentHash: voice.record.contentHash, createdAt: 100, sampleRate: 8000, durationUs: 2_000_000,
      voiceId: 'fixture-a', voiceIdB: 'fixture-b', mode: 'sequential', pauseMs: 100, enabled: true, speechGain: .9, musicGain: .5,
      sourceSignature: voiceoverSourceSignature(lines, { voiceIdB: 'fixture-b' }) },
    audioBuses: { ...seed.audioBuses, music: { ...seed.audioBuses.music, ducking: { ...seed.audioBuses.music.ducking!, enabled: false } } },
    design: { ...seed.design, background: { ...seed.design.background, kind: 'image', assetId: art.record.id, scrim: 0, visualizerGain: 0 },
      intro: { enabled: true, title: 'Portable proof', subtitle: '', durationUs: 300_000 },
      outro: { enabled: true, title: 'End', subtitle: '', durationUs: 250_000 } },
    export: { ...seed.export, width: 320, height: 180, fps: 24, videoBitrate: 650_000, audioBitrate: 96_000, rangeEndUs: 2_550_000 } };
  const byId = new Map([song, voice, art].map(item => [item.record.id, item]));
  return { project, byId, song, voice, art, write: (cut = project) => writeProjectBundle(cut, async id => byId.get(id)) };
}

async function repack(original: Blob, edit: (manifest: BundleManifest) => void, payload?: Blob) {
  const header = new DataView(await original.slice(0, BUNDLE_HEADER_BYTES).arrayBuffer());
  const end = BUNDLE_HEADER_BYTES + header.getUint32(8);
  const manifest = JSON.parse(await original.slice(BUNDLE_HEADER_BYTES, end).text()) as BundleManifest;
  edit(manifest);
  return pack(manifest, payload ?? original.slice(end));
}

async function pack(manifest: BundleManifest, payload: Blob) {
  const metadata = new TextEncoder().encode(JSON.stringify(manifest));
  const header = new Uint8Array(BUNDLE_HEADER_BYTES);
  header.set(new TextEncoder().encode(BUNDLE_MAGIC));
  new DataView(header.buffer).setUint32(8, metadata.length);
  header.set(new TextEncoder().encode(await bundleDigest(metadata.buffer)), 12);
  return new Blob([header, metadata, payload]);
}

async function nativeFixture() {
  const { project, byId } = await fixture();
  const { audioCues, audioBuses, characters, ...native } = project;
  void audioCues; void audioBuses; void characters;
  const { voiceover, lyrics, ...rest } = native;
  const encoded = new TextEncoder().encode(JSON.stringify(['en', 0, lyrics.lines.map(line => [line.scene?.narration, line.start, line.end])]));
  const nativeVoice = { ...voiceover!, sourceSignature: `android-timeline:${await bundleDigest(encoded.buffer)}` };
  const manifest: BundleManifest = { kind: 'vidlyrics.bundle', origin: 'android', version: 1,
    project: { ...rest, formatVersion: 2, voiceover: nativeVoice, export: { ...rest.export, rangeEndUs: 2_000_000 },
      lyrics: { ...lyrics, lines: lyrics.lines.map(line => ({ ...line, scene: { narration: line.scene!.narration }, style: { sizeRatio: null, weight: null } })) } },
    assets: [...byId.values()].map(asset => asset.record) };
  return pack(manifest, new Blob([...byId.values()].map(a => a.payload)));
}

afterEach(() => vi.unstubAllGlobals());

describe('portable project v1', () => {
  it('creates the deterministic web-to-Android render fixture with song, narration, artwork and cards', async () => {
    const { write, project, byId } = await fixture();
    const file = await write();
    const payload = Buffer.from(await file.arrayBuffer());
    if (process.env.UPDATE_PORTABLE_FIXTURE === '1') await writeFile(fixturePath, payload);
    expect(payload.equals(await readFile(fixturePath))).toBe(true);
    const restored = await readProjectBundle(file);
    expect(restored.project.id).not.toBe(project.id);
    expect(restored.project.audio?.energyMap).toEqual(project.audio?.energyMap);
    expect(restored.project.lyrics).toEqual(project.lyrics);
    expect(restored.project.export).toEqual(project.export);
    expect(restored.project.design.background.assetId).not.toBe(project.design.background.assetId);
    expect(restored.assets.map(a => a.record.contentHash)).toEqual([...byId.values()].map(a => a.record.contentHash));
    for (const restoredAsset of restored.assets) {
      const original = [...byId.values()].find(a => a.record.contentHash === restoredAsset.record.contentHash)!;
      expect(await (restoredAsset.payload as Blob).arrayBuffer()).toEqual(await (original.payload as Blob).arrayBuffer());
    }
    expect(isVoiceoverCurrent(restored.project)).toBe(true);
  });

  it('preserves web-only media refs and deduplicates identical asset bytes', async () => {
    const { project, art, byId, write } = await fixture();
    const extra = { ...art, record: { ...art.record, id: 'alternate_art' } };
    byId.set(extra.record.id, extra);
    const result = await readProjectBundle(await write({ ...project, design: { ...project.design,
      brand: { ...project.design.brand, enabled: true, logoAssetId: extra.record.id } } }));
    expect(result.assets).toHaveLength(3);
    expect(result.project.design.brand.logoAssetId).toBe(result.project.design.background.assetId);
  });

  it('cannot create a misleading backup if artwork or source bytes are unavailable', async () => {
    const { byId, art, song, write } = await fixture();
    byId.delete(art.record.id);
    await expect(write()).rejects.toThrow(/Re-link missing media/);
    byId.set(art.record.id, art);
    byId.set(song.record.id, { ...song, payload: new Blob([new Uint8Array(song.record.bytes)]) });
    await expect(write()).rejects.toThrow(/Media bytes do not match/);
  });

  it('rejects corrupt, truncated, extra and cancelled payloads', async () => {
    const file = await (await fixture()).write();
    const data = new Uint8Array(await file.arrayBuffer());
    data[data.length - 1] = data[data.length - 1]! ^ 1;
    await expect(readProjectBundle(new Blob([data]))).rejects.toThrow(/Media bytes do not match/);
    await expect(readProjectBundle(file.slice(0, -1))).rejects.toThrow(/truncated/);
    await expect(readProjectBundle(new Blob([file, 'extra']))).rejects.toThrow(/unexpected data/);
    const controller = new AbortController();
    await expect(readProjectBundle(file, message => { if (message.includes('media')) controller.abort(); }, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    data[BUNDLE_HEADER_BYTES + 2] = data[BUNDLE_HEADER_BYTES + 2]! ^ 1;
    await expect(readProjectBundle(new Blob([data]))).rejects.toThrow(/integrity check/);
    new DataView(data.buffer).setUint32(8, BUNDLE_MAX_MANIFEST + 1);
    await expect(readProjectBundle(new Blob([data]))).rejects.toThrow(/metadata size/);
  });

  it('rejects forward versions, unknown fields, duplicate references and missing/unlisted media', async () => {
    const file = await (await fixture()).write();
    await expect(readProjectBundle(await repack(file, m => { (m as { version: number }).version = 2; }))).rejects.toThrow(/Unsupported/);
    await expect(readProjectBundle(await repack(file, m => { (m.project as Project).formatVersion = 10; }))).rejects.toThrow(/Update VidLyrics/);
    await expect(readProjectBundle(await repack(file, m => { Object.assign(m.project as Project, { futureFeature: [] }); }))).rejects.toThrow(/cannot preserve/);
    await expect(readProjectBundle(await repack(file, m => { m.assets.push(m.assets[0]!); }))).rejects.toThrow(/duplicate/);
    await expect(readProjectBundle(await repack(file, m => { m.assets[0]!.id = '../not-an-id'; }))).rejects.toThrow(/invalid/);
    await expect(readProjectBundle(await repack(file, m => { m.assets.pop(); }))).rejects.toThrow(/Missing portable media/);
    await expect(readProjectBundle(await repack(file, m => { m.assets.push({ ...m.assets[0]!, id: 'unreferenced' }); }))).rejects.toThrow(/unreferenced/);
  });

  it('converts Android card time and verifies narration before adapting its signature', async () => {
    const file = await nativeFixture();
    const { project } = await readProjectBundle(file);
    expect(project.export.rangeEndUs).toBe(2_550_000);
    expect(project.lyrics.lines[0]?.style).toEqual({});
    expect(project.audioBuses.music.ducking?.enabled).toBe(false);
    expect(project.voiceover?.voiceIdB).toBe('fixture-b');
    expect(isVoiceoverCurrent(project)).toBe(true);
    const colour = await readProjectBundle(await repack(file, m => { (m.project as Project).design.typography.color = '#80ff0000'; }));
    expect(colour.project.design.typography.color).toBe('#ff000080');
    await expect(readProjectBundle(await repack(file, m => { (m.project as Project).lyrics.lines[0]!.start++; }))).rejects.toThrow(/Regenerate/);
    await expect(readProjectBundle(await repack(file, m => { (m.project as Project).export.rangeStartUs = 200_000; }))).rejects.toThrow(/Full cut/);
    await expect(readProjectBundle(await repack(file, m => { Object.assign((m.project as Project).export, { codec: 'hevc' }); }))).rejects.toThrow(/H\.264/);
  });

  it('leaves legacy metadata-only JSON loadable', async () => {
    const { project } = await fixture();
    expect(loadProjectJson(JSON.parse(JSON.stringify(buildProjectFile(project, [])))).project.audio?.assetId).toBe('aud_fixture');
  });

  it.runIf(!!process.env.VIDLYRICS_KOTLIN_BUNDLE)('opens the actual Kotlin-written return bundle', async () => {
    const { project, assets } = await readProjectBundle(new Blob([bytes(await readFile(process.env.VIDLYRICS_KOTLIN_BUNDLE!))]));
    expect(project.meta.title).toBe('Offline handoff');
    expect(project.export.rangeEndUs).toBe(2_550_000);
    expect(project.lyrics.lines.map(line => line.start)).toEqual([120_000, 1_020_000]);
    expect(isVoiceoverCurrent(project)).toBe(true);
    expect(assets).toHaveLength(3);
  });
});
