import type { AssetRecord, Project } from '../types';
import { isVoiceoverCurrent, voiceoverSourceSignature } from '../audio/voiceover';
import { sha256Hex } from '../validation/files';
import { collectProjectAssetIds, collectProjectImageAssetIds } from './assets';
import { PROJECT_FORMAT_VERSION } from './factory';
import { loadProjectJson } from './migrate';
import { projectBodyDurationUs } from './production';
import { assetRecordSchema, validateProject } from './schema';

export const BUNDLE_EXTENSION = '.vidlyricsbundle';
export const BUNDLE_MAGIC = 'VLBUNDLE';
export const BUNDLE_HEADER_BYTES = BUNDLE_MAGIC.length + 4 + 64;
export const BUNDLE_MIME = 'application/vnd.vidlyrics.bundle';
export const BUNDLE_MAX_MANIFEST = 16 * 1024 * 1024;
export const BUNDLE_MAX_PAYLOAD = 256 * 1024 * 1024;
export const BUNDLE_MAX_FILE = BUNDLE_MAX_PAYLOAD + BUNDLE_MAX_MANIFEST + BUNDLE_HEADER_BYTES;
export const BUNDLE_MAX_ASSET = 128 * 1024 * 1024;
export const BUNDLE_MAX_ITEMS = 200;
export const SHA256 = /^[a-f0-9]{64}$/;
const SAFE_ID = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$/;
const NATIVE_FORMAT = 2;
/** Web portable bundles are format-exact: bumped in lockstep with PROJECT_FORMAT_VERSION. */
const WEB_FORMAT = 11;

type Obj = Record<string, unknown>;
export interface BundleManifest {
  kind: 'vidlyrics.bundle';
  version: 1;
  origin: 'web' | 'android';
  project: unknown;
  assets: AssetRecord[];
}

function object(value: unknown, label: string): Obj {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  return value as Obj;
}

/** Portability needs real SHA-256, not the legacy insecure-context dedupe fallback. */
export function bundleDigest(bytes: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Open VidLyrics over HTTPS to transfer a portable project.');
  return sha256Hex(bytes);
}

/** Never carry analysis caches; waveform/analysis can be rebuilt from the original. */
export function portableAssetIds(project: Project): Set<string> {
  return collectProjectAssetIds(project, { includePeaks: false });
}

export function withoutPortablePeaks(project: Project): Project {
  return project.audio ? { ...project, audio: { ...project.audio, peaksAssetId: `pk_${project.audio.contentHash.slice(0, 24)}` } } : project;
}

export function parseBundleManifest(raw: unknown): BundleManifest {
  const input = object(raw, 'Portable project manifest');
  if (input.kind !== 'vidlyrics.bundle' || input.version !== 1) throw new Error('Unsupported VidLyrics portable project format.');
  if (input.origin !== 'web' && input.origin !== 'android') throw new Error('The portable project has an unknown origin.');
  const project = object(input.project, 'Project');
  requireRecognisedFields(input, { kind: true, version: true, origin: true, project, assets: input.assets }, 'manifest');
  const fileVersion = project.formatVersion;
  if (input.origin === 'android' ? fileVersion !== NATIVE_FORMAT :
    fileVersion !== WEB_FORMAT) {
    throw new Error('Update VidLyrics to open this project version.');
  }
  if (!Array.isArray(input.assets) || input.assets.length > BUNDLE_MAX_ITEMS) throw new Error('Invalid portable media list.');
  const ids = new Set<string>();
  const sizes = new Map<string, number>();
  let total = 0;
  const assets = input.assets.map(value => {
    const checked = assetRecordSchema.safeParse(value);
    if (!checked.success) throw new Error('A portable project media record is invalid.');
    const record = checked.data;
    requireRecognisedFields(value, record, 'manifest.assets[]');
    if (!Number.isSafeInteger(record.createdAt) || record.createdAt < 0) throw new Error('A portable media date is invalid.');
    if (!SAFE_ID.test(record.id) || ids.has(record.id) || !SHA256.test(record.contentHash)) {
      throw new Error('The portable media list has an invalid or duplicate asset reference.');
    }
    if (record.bytes < 1 || record.bytes > BUNDLE_MAX_ASSET || !['audio', 'image'].includes(record.kind)) {
      throw new Error('Portable projects support audio and images up to 128 MiB each.');
    }
    ids.add(record.id);
    const previous = sizes.get(record.contentHash);
    if (previous !== undefined && previous !== record.bytes) throw new Error('Conflicting sizes for the same portable asset.');
    if (previous === undefined) {
      sizes.set(record.contentHash, record.bytes);
      total += record.bytes;
      if (total > BUNDLE_MAX_PAYLOAD) throw new Error('Portable projects can include up to 256 MiB of media.');
    }
    return record;
  });
  return { kind: 'vidlyrics.bundle', version: 1, origin: input.origin, project, assets };
}

/** References and asset metadata have to agree even before the checksum is verified. */
export function requirePortableAssets(project: Project, records: readonly AssetRecord[]): void {
  const expected = portableAssetIds(project);
  const images = new Set(collectProjectImageAssetIds(project));
  const base = project.design.background;
  if ((base.kind === 'image' && !base.assetId) || project.lyrics.lines.some(line => {
    const override = line.scene?.background;
    return override && (override.kind ?? base.kind) === 'image' && !(override.assetId === undefined ? base.assetId : override.assetId);
  })) {
    throw new Error('Re-link the missing background artwork or choose another background.');
  }
  const byId = new Map(records.map(record => [record.id, record]));
  for (const id of expected) {
    const record = byId.get(id);
    if (!record) throw new Error(`Missing portable media: ${project.audio?.assetId === id ? project.audio.fileName : project.voiceover?.assetId === id ? project.voiceover.fileName : id}.`);
    const useAudio = project.audio?.assetId === id || project.voiceover?.assetId === id || project.audioCues.some(cue => cue.assetId === id);
    if ((useAudio && record.kind !== 'audio') || (images.has(id) && record.kind !== 'image')) throw new Error('A portable reference has the wrong media type.');
  }
  if (byId.size !== expected.size) throw new Error('The portable project contains unreferenced media records.');
  for (const track of [project.audio, project.voiceover]) {
    if (!track) continue;
    const record = byId.get(track.assetId);
    if (!record || record.contentHash !== track.contentHash || record.bytes !== track.bytes) {
      throw new Error(`Media size or fingerprint does not match the cut: ${track.fileName}.`);
    }
  }
}

/** Android v2 has nullable inherited styles and uses ARGB rather than CSS RGBA hex. */
function androidWireProject(raw: Obj): Obj {
  const colour = (value: unknown) => typeof value === 'string' && /^#[0-9a-f]{8}$/i.test(value.trim())
    ? `#${value.trim().slice(3)}${value.trim().slice(1, 3)}` : value;
  const lyrics = object(raw.lyrics, 'Android lyrics');
  const settings = object(raw.export, 'Android export settings');
  const design = object(raw.design, 'Android design');
  const typography = { ...object(design.typography, 'Android typography') };
  const background = object(design.background, 'Android background');
  if (settings.codec !== 'h264') throw new Error('This Android cut uses a codec the browser cannot preserve. Select H.264 in Android and save a new portable project.');
  if (!Array.isArray(lyrics.lines)) throw new Error('The Android project is missing its timeline.');
  const lines = lyrics.lines.map(value => {
    const line = object(value, 'Android lyric line');
    const style = object(line.style, 'Android line style');
    return { ...line, style: Object.fromEntries(Object.entries(style).filter(([, value]) => value !== null)
      .map(([key, value]) => [key, key === 'color' ? colour(value) : value])) };
  });
  for (const key of ['color', 'activeColor', 'shadowColor', 'outlineColor']) typography[key] = colour(typography[key]);
  return { ...raw, lyrics: { ...lyrics, lines }, design: { ...design, typography, accent: colour(design.accent),
    background: { ...background, colors: Array.isArray(background.colors) ? background.colors.map(colour) : background.colors } } };
}

async function androidNarrationCurrent(project: Project): Promise<boolean> {
  const voice = project.voiceover;
  if (!voice) return true;
  if (!voice.sourceSignature.startsWith('android-timeline:')) {
    return voice.sourceSignature === `android-guide:${voice.contentHash}` || isVoiceoverCurrent(project);
  }
  const lines = [...project.lyrics.lines].sort((a, b) => a.start - b.start);
  const fields = JSON.stringify([project.meta.language, project.export.globalOffsetUs,
    lines.map(line => [line.scene?.narration?.trim() ? line.scene.narration : line.text, line.start, line.end])]);
  const data = new TextEncoder().encode(fields);
  return voice.sourceSignature === `android-timeline:${await bundleDigest(data.buffer)}`;
}

/** Validators may fill missing defaults but must never strip an authored field. */
function requireRecognisedFields(raw: unknown, decoded: unknown, path: string): void {
  if (!raw || typeof raw !== 'object') return;
  if (!decoded || typeof decoded !== 'object') throw new Error(`Unsupported portable field: ${path}.`);
  for (const [key, value] of Object.entries(raw)) {
    // Programmatically constructed projects can have undefined optionals, unlike JSON.
    if (value === undefined) continue;
    if (!Object.hasOwn(decoded, key)) throw new Error(`This editor cannot preserve a field at ${path}.`);
    requireRecognisedFields(value, (decoded as Obj)[key], Array.isArray(raw) ? `${path}[${key}]` : `${path}.${key}`);
  }
}

/** Adapt export clocks, not stored cue times. Refuse ranges one editor cannot express. */
export async function loadPortableProject(manifest: BundleManifest): Promise<Project> {
  const raw = object(manifest.project, 'Portable project');
  if (manifest.origin === 'web') {
    const result = validateProject(raw);
    if (!result.ok || !result.data) throw new Error(`Invalid portable cut at ${result.issues[0]?.path ?? 'project'}: ${result.issues[0]?.message ?? 'invalid value'}.`);
    requireRecognisedFields(raw, result.data, 'project');
    requirePortableAssets(result.data, manifest.assets);
    return withoutPortablePeaks(result.data);
  }
  const normalised = androidWireProject(raw);
  const { project } = loadProjectJson(normalised);
  requireRecognisedFields(normalised, project, 'project');
  requirePortableAssets(project, manifest.assets);
  const { audio, voiceover, lyrics, design, export: settings } = project;
  const intro = design.intro.enabled ? design.intro.durationUs : 0;
  const cards = intro + (design.outro.enabled ? design.outro.durationUs : 0);
  const isStory = lyrics.source === 'script' || lyrics.source === 'spec';
  const captionEnd = lyrics.lines.reduce((end, line) => Math.max(end, line.end), 0) + settings.globalOffsetUs;
  const storyEnd = Math.max(0, captionEnd, voiceover?.enabled ? voiceover.durationUs : 0);
  const nativeBody = isStory ? storyEnd : projectBodyDurationUs(project);
  if (isStory && (audio?.durationUs ?? 0) > nativeBody) {
    throw new Error('The Android music bed extends past this storyboard. Shorten the bed before transferring to the browser.');
  }
  const unset = settings.rangeStartUs === 0 && settings.rangeEndUs === 0;
  const full = unset || (settings.rangeStartUs === 0 && settings.rangeEndUs === nativeBody);
  if ((cards > 0 && !full) || (!unset && (settings.rangeEndUs <= settings.rangeStartUs || settings.rangeEndUs > nativeBody))) {
    throw new Error('This Android export range cannot be transferred. Choose Full cut on Android before transferring.');
  }
  const rangeEnd = full ? nativeBody + cards : settings.rangeEndUs;
  if (rangeEnd > 0 && rangeEnd - settings.rangeStartUs < 200_000) {
    throw new Error('Choose an Android export range of at least 200 ms to transfer it to the browser.');
  }
  const currentVoice = voiceover ? await androidNarrationCurrent(project) : false;
  if (voiceover?.enabled && (settings.globalOffsetUs !== 0 || !currentVoice)) {
    throw new Error('Regenerate the Android narration with a zero global offset before transferring, or remove it from the cut.');
  }
  const music = project.audioBuses.music;
  return withoutPortablePeaks({ ...project, formatVersion: PROJECT_FORMAT_VERSION,
    voiceover: voiceover ? { ...voiceover,
      sourceSignature: currentVoice && settings.globalOffsetUs === 0
        ? voiceoverSourceSignature(lyrics.lines, { voiceIdB: voiceover.voiceIdB }) : 'portable-stale' } : null,
    audioBuses: { ...project.audioBuses, music: { ...music, ducking: music.ducking ? { ...music.ducking, enabled: false } : undefined } },
    ui: { ...project.ui, lastPlayheadUs: project.ui.lastPlayheadUs ? intro + project.ui.lastPlayheadUs : 0 },
    export: full ? { ...settings, rangeStartUs: 0, rangeEndUs: rangeEnd } : settings
  });
}

/** Rebase logical references into immutable, content-keyed IndexedDB records. */
export function rebasePortableAssets(project: Project, ids: ReadonlyMap<string, string>): Project {
  const remap = (id: string): string => {
    const mapped = ids.get(id);
    if (!mapped) throw new Error('A portable asset reference could not be restored.');
    return mapped;
  };
  const remapNullable = (id: string | null) => id ? remap(id) : null;
  return { ...project,
    audio: project.audio ? { ...project.audio, assetId: remap(project.audio.assetId) } : null,
    voiceover: project.voiceover ? { ...project.voiceover, assetId: remap(project.voiceover.assetId) } : null,
    audioCues: project.audioCues.map(cue => ({ ...cue, assetId: remap(cue.assetId) })),
    characters: project.characters.map(character => ({ ...character, assetId: remap(character.assetId) })),
    design: { ...project.design,
      background: { ...project.design.background, assetId: remapNullable(project.design.background.assetId) },
      brand: { ...project.design.brand, logoAssetId: remapNullable(project.design.brand.logoAssetId) } },
    lyrics: { ...project.lyrics, lines: project.lyrics.lines.map(line => {
      const visual = line.scene;
      return !visual ? line : { ...line, scene: { ...visual,
        background: visual.background?.assetId ? { ...visual.background, assetId: remap(visual.background.assetId) } : visual.background,
        sprites: visual.sprites?.map(sprite => ({ ...sprite, assetId: remap(sprite.assetId) })) } };
    }) }
  };
}
