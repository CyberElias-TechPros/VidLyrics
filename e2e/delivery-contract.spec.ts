import { readFile, writeFile } from 'node:fs/promises';
import { studioButton } from './helpers/starters';
import { expect, test, type Download, type Page } from '@playwright/test';
import { createFile, MP4BoxBuffer, type Movie } from 'mp4box';
import { createLine, createProject } from '../apps/web/src/core/project/factory';
import type { Project } from '../apps/web/src/core/types';
import { encodeWav } from '../apps/web/src/media/export/encoder';

const button = (page: Page, name: string) => studioButton(page, name);
const bytes = async (download: Download) => readFile((await download.path())!);
const take = async (page: Page, name: string) => {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15_000 }), button(page, name).click()]);
  return bytes(download);
};

async function fixture(page: Page, value: string, content: object) {
  await page.getByLabel('Open project file').setInputFiles({ name: value, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(content)) });
}

function mp4Info(buffer: Buffer): Movie {
  const file = createFile(false);
  let movie: Movie | undefined;
  file.onReady = info => { movie = info; };
  file.appendBuffer(MP4BoxBuffer.fromArrayBuffer(Uint8Array.from(buffer).buffer, 0));
  file.flush();
  if (!movie) throw new Error('No MP4 tracks');
  return movie;
}

function draft(): Project {
  const project = createProject({ title: 'Delivery test' });
  project.lyrics.lines = [createLine('Video cue', { start: 100_000, end: 1_000_000 })];
  project.export = { ...project.export, width: 320, height: 180, fps: 24, rangeEndUs: 1_000_000 };
  return project;
}

async function rms(page: Page, buffer: Buffer, times: number[]) {
  return page.evaluate(async ({ base64, times }) => {
    const context = new AudioContext();
    const pcm = await context.decodeAudioData(Uint8Array.from(atob(base64), c => c.charCodeAt(0)).buffer);
    const signal = pcm.getChannelData(0);
    const results = times.map(seconds => {
      const samples = signal.slice(seconds * pcm.sampleRate, (seconds + .06) * pcm.sampleRate);
      return Math.sqrt(samples.reduce((sum, n) => sum + n * n, 0) / samples.length);
    });
    await context.close();
    return results;
  }, { base64: buffer.toString('base64'), times });
}

test('intro, preview, trimmed MP4 and captions share a clock; LRC matches original track time', async ({ page }, info) => {
  await page.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start;
    const delays: number[] = [];
    Object.defineProperty(window, 'testMusicDelays', { value: delays });
    AudioBufferSourceNode.prototype.start = function (when = 0, offset = 0, duration?: number) {
      if (this.buffer && this.buffer.duration >= 2) delays.push(when - this.context.currentTime);
      return start.call(this, when, offset, duration);
    };
  });
  await page.goto('/app');
  const rate = 48_000;
  const wave = Buffer.from(await encodeWav(Float32Array.from({ length: rate * 2 }, (_, i) =>
    i >= rate * .4 && i < rate * .8 ? .3 * Math.sin(2 * Math.PI * 440 * i / rate) : 0), rate, 1).arrayBuffer());
  await page.locator('input[type=file][accept^="audio/*,video/*"]').setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: wave });
  await expect(page.getByText('Audio ready', { exact: true })).toBeVisible();
  await fixture(page, 'intro.spec.json', { kind: 'vidlyrics.spec', title: 'Intro plus trim', aspect: 'custom', fps: 24, customSize: { width: 320, height: 180 },
    intro: { title: 'One-second intro', duration: 1 }, scenes: [
      { id: 'tone', text: 'Cue on the tone', start: .4, end: .8, background: { kind: 'solid', colors: ['#e46261'] } },
      { id: 'tail', text: 'Clipped caption', start: 1, end: 1.5 }
    ] });
  await expect(page.getByText('Video spec applied', { exact: true })).toBeVisible();
  await button(page, 'Go to start').click(); await button(page, 'Play').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { testMusicDelays: number[] }).testMusicDelays.at(-1) ?? 0)).toBeGreaterThan(.95);
  await button(page, 'Pause').click();
  await page.getByRole('tab', { name: 'design', exact: true }).click();
  const accent = Buffer.from(await encodeWav(Float32Array.from({ length: Math.round(rate * .23) }, (_, i) =>
    .28 * Math.sin(2 * Math.PI * 200 * i / rate)), rate, 1).arrayBuffer());
  await page.locator('input[type=file][accept^="audio/*,application/octet-stream"]').setInputFiles({ name: 'accent.wav', mimeType: 'audio/wav', buffer: accent });
  await page.getByRole('group', { name: 'accent.wav' }).getByLabel('Start (seconds)').fill('2');
  await page.getByRole('slider', { name: 'sfx bus gain' }).fill('.5');
  await button(page, 'Step 5: Export').click();
  await button(page, 'Advanced settings').click();
  await page.getByLabel('Range start (s)', { exact: true }).fill('0.75');
  await page.getByLabel('Range end (s)', { exact: true }).fill('2.25');
  await expect(page.getByText(/Planned delivery: MP4 · (H\.264|VP9|AV1) \+ (AAC|Opus)/)).toBeVisible();
  const srt = (await take(page, 'SubRip (.srt)')).toString();
  const vtt = (await take(page, 'WebVTT (.vtt)')).toString();
  expect(srt).toContain('00:00:00,650 --> 00:00:01,050\nCue on the tone');
  expect(srt).toContain('00:00:01,250 --> 00:00:01,500\nClipped caption');
  expect(vtt).toContain('00:00:00.650 --> 00:00:01.050\nCue on the tone');
  expect((await take(page, 'LRC')).toString()).toContain('[00:00.40]Cue on the tone');
  const mp4 = await take(page, 'Render video');
  const tracks = mp4Info(mp4);
  expect(tracks.audioTracks).toHaveLength(1);
  expect(tracks.videoTracks[0]).toMatchObject({ nb_samples: 36, video: { width: 320, height: 180 } });
  const videoTrack = tracks.videoTracks[0]!;
  expect(videoTrack.duration / videoTrack.timescale).toBeCloseTo(1.5, 2);
  const audioTrack = tracks.audioTracks[0]!;
  expect(Math.abs(audioTrack.duration / audioTrack.timescale - 1.5)).toBeLessThan(.065);
  const sound = await rms(page, mp4, [.1, .8, 1.13, 1.33]);
  expect(sound[0]).toBeLessThan(.01); expect(sound[1]).toBeGreaterThan(.13); expect(sound[2]).toBeLessThan(.01);
  expect(sound[3]).toBeGreaterThan(.07); expect(sound[3]).toBeLessThan(.125); // half-gain SFX bus
  // Decode the actual exported picture at the rebased cue, not a canvas proxy.
  const [introPixel, lyricPixel] = await page.evaluate(async b64 => {
    const video = document.createElement('video');
    video.muted = true;
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type: 'video/mp4' }));
    try {
      await new Promise<void>((resolve, reject) => { video.onloadeddata = () => resolve(); video.onerror = reject; video.src = url; });
      const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180;
      const ctx = canvas.getContext('2d')!;
      const sample = async (time: number) => {
        await new Promise<void>(resolve => { video.onseeked = () => resolve(); video.currentTime = time; });
        ctx.drawImage(video, 0, 0);
        return Array.from(ctx.getImageData(14, 14, 1, 1).data).slice(0, 3);
      };
      return [await sample(.12), await sample(.82)];
    } finally { URL.revokeObjectURL(url); }
  }, mp4.toString('base64'));
  expect(lyricPixel![0]!).toBeGreaterThan(lyricPixel![1]! + 25);
  expect(lyricPixel![0]!).toBeGreaterThan(introPixel![0]! + 30);
  await Promise.all([
    writeFile(info.outputPath('intro-browser.mp4'), mp4),
    take(page, 'Export project (JSON only)').then(file => writeFile(info.outputPath('intro.vidlyricsproject'), file)),
    writeFile(info.outputPath('intro-tone.wav'), wave),
    writeFile(info.outputPath('accent.wav'), accent)
  ]);
});

test('missing active audio is blocked; explicitly turning it off produces verified video-only output', async ({ page }) => {
  await page.goto('/app');
  const project = draft();
  project.audioCues = [{ id: 'cue', fileName: 'missing.wav', assetId: 'aud_missing', role: 'sfx', startUs: 100_000, durationUs: 800_000,
    gain: 1, enabled: true, loop: false, fadeInUs: 0, fadeOutUs: 0, sourceInUs: 0, sourceOutUs: 800_000 }];
  await fixture(page, 'missing.vidlyricsproject', project);
  await expect(page.getByText('Project opened', { exact: true })).toBeVisible();
  await button(page, 'Step 5: Export').click();
  let downloads = 0; page.on('download', () => downloads++);
  await button(page, 'Render video').click();
  await expect(page.getByRole('heading', { name: 'Export blocked: media is missing' })).toBeVisible();
  await expect(page.getByText(/Could not use “missing.wav”/)).toBeVisible();
  expect(downloads).toBe(0);
  await button(page, 'Advanced settings').click();
  await page.getByRole('checkbox', { name: 'Include audio' }).uncheck();
  await page.getByLabel('Range start (s)', { exact: true }).fill('0.25');
  await page.getByLabel('Export preset').selectOption('lightweight');
  await expect(page.getByLabel('Range start (s)', { exact: true })).toHaveValue('0.25');
  await expect(page.getByRole('checkbox', { name: 'Include audio' })).not.toBeChecked();
  const movie = mp4Info(await take(page, 'Render video'));
  expect(movie.audioTracks).toHaveLength(0);
  expect(movie.videoTracks).toHaveLength(1);
  expect(movie.videoTracks[0]).toMatchObject({ nb_samples: 18, video: { width: 1280, height: 720 } });
});

test('no audio encoder requires consent for separate WAV; memory fallback remains bounded', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'AudioEncoder', { value: undefined });
    Object.defineProperty(navigator.storage, 'getDirectory', { value: undefined });
  });
  await page.goto('/app');
  await button(page, 'Try a song demo').click();
  await expect(page.getByText('Song demo ready', { exact: true })).toBeVisible();
  await button(page, 'Step 5: Export').click();
  await expect(button(page, 'Render video')).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Allow a video-only MP4 and a separate WAV' }).check();
  const downloads: Download[] = [];
  page.on('download', download => downloads.push(download));
  await button(page, 'Render video').click();
  await expect.poll(() => downloads.map(d => d.suggestedFilename().split('.').at(-1)).sort(), { timeout: 20_000 }).toEqual(['mp4', 'wav']);
  expect(mp4Info(await bytes(downloads.find(d => d.suggestedFilename().endsWith('.mp4'))!)).audioTracks).toHaveLength(0);
  expect((await rms(page, await bytes(downloads.find(d => d.suggestedFilename().endsWith('.wav'))!), [.1]))[0]).toBeGreaterThan(.03);
  await expect(page.getByText(/bounded memory output/)).toBeVisible();
});


test('missing artwork is not silently replaced in a delivery', async ({ page }) => {
  await page.goto('/app');
  const project = draft();
  project.design.background = { ...project.design.background, kind: 'image', assetId: 'img_absent' };
  await fixture(page, 'missing-art.vidlyricsproject', project);
  await expect(page.getByText('Project opened', { exact: true })).toBeVisible();
  await button(page, 'Export video').click();
  await button(page, 'Render video').click();
  await expect(page.getByRole('heading', { name: 'Export blocked: media is missing' })).toBeVisible();
  await expect(page.getByText(/Artwork used by this cut is missing or unreadable/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Export complete', exact: true })).toHaveCount(0);
});

test('cancel cleans the disk target and the same project can render again without reloading', async ({ page }) => {
  await page.goto('/app');
  await button(page, 'Try a song demo').click();
  await expect(page.getByText('Song demo ready', { exact: true })).toBeVisible();
  await button(page, 'Export video').click();
  let downloads = 0; page.on('download', () => downloads++);
  const render = button(page, 'Render video');
  await render.click();
  await expect(page.getByText(/RENDERING · [1-9][0-9]*\/198 frames/)).toBeVisible();
  await button(page, 'Cancel render').click();
  await expect(page.getByRole('heading', { name: 'Cancelled', exact: true })).toBeVisible();
  const fileCount = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    try { const dir = await root.getDirectoryHandle('vidlyrics-render-output'); let count = 0; for await (const _ of dir.keys()) count++; return count; }
    catch (error) { if ((error as DOMException).name === 'NotFoundError') return 0; throw error; }
  });
  expect(fileCount).toBe(0);
  expect(downloads).toBe(0);
  const mp4 = await take(page, 'Render video');
  expect(mp4Info(mp4).videoTracks[0].nb_samples).toBe(198);
  expect(await take(page, 'Download again')).toEqual(mp4);
});
