/** Headless adapter for tools/native-render. Not imported into the studio bundle. */
import { loadProjectJson } from '../../core/project/migrate';
import { collectPlacedArtwork } from '../../core/project/assets';
import { compileVideoSpec } from '../../core/spec/compiler';
import { isVideoSpecJson, parseVideoSpecJson } from '../../core/spec/schema';
import { buildScene } from '../../core/render/scene';
import { loadWebglLayer } from '../../core/render/webglLayer';
import { exportSettingsForTimeline, projectTimelineDurationUs } from '../../core/project/production';
import { outputFrameCount, outputFrameTimeUs } from '../../core/export/frames';
import { createOutputPainter, prepareSceneFonts } from './framePainter';
import { createMeasureFn } from '../canvasMeasurer';
import { computeSpectrum } from '../../core/audio/spectrum';
import { detectBeatGrid } from '../../core/audio/beats';
import { createAudioMixer, isVoiceoverCurrent, type AudioLayerInput } from '../../core/audio/voiceover';
import { decodeWav } from '../../core/audio/wav';
import { encodeWavBlocks } from './wavBlocks';
import { planAudioPlacements } from '../../core/export/audioPlan';

let paint: ((i: number) => string) | null = null;
let wav: Blob | null = null;

export async function prepare(source: string, hashes: string[], files: Blob[]) {
  const raw = JSON.parse(source);
  const spec = isVideoSpecJson(source) ? parseVideoSpecJson(source) : null;
  if (spec && !spec.spec) throw new Error(spec.issues.map(v => v.message).join('; '));
  const p = spec?.spec ? compileVideoSpec(spec.spec) : loadProjectJson(raw).project;
  if (!p.lyrics.lines.length) throw new Error('Add at least one scene before rendering.');
  const file = (hash: string | undefined, role: string) => {
    const f = hash && files[hashes.indexOf(hash)];
    if (!f) throw new Error(`Missing matching ${role}. Pass the original asset file after the output path.`);
    return f;
  };
  const hashOf = (id: string): string | undefined => Array.isArray(raw.assets)
    ? raw.assets.find((r: { id?: string }) => r?.id === id)?.contentHash : undefined;
  const images = new Map<string, CanvasImageSource>();
  for (const id of collectPlacedArtwork(p)) images.set(id, await createImageBitmap(file(hashOf(id), `image ${id}`)));
  const settings = exportSettingsForTimeline(p.export, projectTimelineDurationUs(p));
  const { rangeStartUs: start, rangeEndUs: end, fps, width, height, videoBitrate, audioBitrate } = settings;
  const count = outputFrameCount(settings);
  if (end <= start || end-start > 3600e6 || width % 2 || height % 2) throw new Error('Use even output dimensions and an export range of up to one hour.');
  const placements = planAudioPlacements(p, start, end);
  const rate = 48_000;
  const channels = placements.some(place => place.kind === 'song') ? Math.max(1, Math.min(2, p.audio?.channels || 1)) : 1;
  const decode = (blob: Blob) => blob.arrayBuffer().then(bytes => new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes));
  // Use supplied song energy even for video-only output, but only require its
  // bytes when the selected range actually calls for that audio layer.
  const song = p.audio && (placements.some(place => place.kind === 'song') || hashes.includes(p.audio.contentHash))
    ? await decode(file(p.audio.contentHash, 'song')) : null;
  const pcm = (buffer: AudioBuffer) => {
    const samples = new Float32Array(buffer.length * buffer.numberOfChannels);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const data = buffer.getChannelData(c);
      for (let n = 0; n < buffer.length; n++) samples[n * buffer.numberOfChannels + c] = data[n]!;
    }
    return { samples, channels: buffer.numberOfChannels, sampleRate: buffer.sampleRate };
  };
  const layers: AudioLayerInput[] = [];
  let speech: ReturnType<typeof decodeWav> | null = null;
  const cueAudio = new Map<string, ReturnType<typeof pcm>>();
  for (const placement of placements) {
    if (placement.kind === 'song' && song) layers.push({ ...placement, ...pcm(song) });
    else if (placement.kind === 'narration') {
      if (!isVoiceoverCurrent(p)) throw new Error('Narration is stale. Regenerate it and export the project again.');
      speech = decodeWav(await file(p.voiceover?.contentHash, 'generated WAV').arrayBuffer());
      layers.push({ ...placement, samples: speech.samples, sampleRate: speech.sampleRate, channels: 1 });
    } else if (placement.kind === 'cue') {
      let data = cueAudio.get(placement.assetId);
      if (!data) {
        data = pcm(await decode(file(hashOf(placement.assetId), placement.fileName)));
        cueAudio.set(placement.assetId, data);
      }
      layers.push({ ...placement, ...data });
    }
  }
  const mono = song ? new Float32Array(song.length) : speech?.samples;
  if (song && mono) for (let c = 0; c < song.numberOfChannels; c++) {
    const samples = song.getChannelData(c);
    for (let i = 0; i < samples.length; i++) mono[i]! += samples[i]! / song.numberOfChannels;
  }
  const spectrum = mono ? await computeSpectrum(mono, song?.sampleRate ?? speech!.sampleRate) : null;
  const reduceMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
  const scene = buildScene(p, { spectrum, beatGrid: spectrum && song ? detectBeatGrid(spectrum) : null, reduceMotion, assets: { images } });
  wav = layers.length ? await encodeWavBlocks(createAudioMixer({ layers, sampleRate: rate, channels,
    rangeStartUs: start, rangeEndUs: end, ducking: p.audioBuses.music.ducking }), rate, channels) : null;
  const canvas = document.createElement('canvas'); canvas.width=width; canvas.height=height;
  await prepareSceneFonts(scene);
  await loadWebglLayer();
  const paintFrame = createOutputPainter(canvas, scene, createMeasureFn(scene.design.typography.fontStack));
  paint = i => { paintFrame(outputFrameTimeUs(settings, i)); return canvas.toDataURL('image/png').split(',')[1]!; };
  return {count,fps,videoBitrate,audioBitrate,wavBytes:wav?.size ?? 0};
}
export function frame(i:number) { return paint!(i); }
export async function audioChunk(offset:number) {
  const bytes=new Uint8Array(await wav!.slice(offset,offset+65536).arrayBuffer());
  return btoa(String.fromCharCode(...bytes));
}
