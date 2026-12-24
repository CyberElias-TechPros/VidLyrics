import { readFile } from 'node:fs/promises';
import { studioButton } from './helpers/starters';
import { expect, test, type Download, type Page } from '@playwright/test';
import { createFile, MP4BoxBuffer, type Movie } from 'mp4box';
import { createLine, createProject } from '../apps/web/src/core/project/factory';
import { bundleDigest } from '../apps/web/src/core/project/portable';
import { encodeWav } from '../apps/web/src/media/export/encoder';
import { writeProjectBundle, type PortableAsset } from '../apps/web/src/media/projectBundle';
import type { AssetRecord } from '../apps/web/src/core/types';

const art = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4r2yKFTEMLQkA9+xJwfnAXpcAAAAASUVORK5CYII=', 'base64')], { type: 'image/png' });
const button = (page: Page, name: string) => studioButton(page, name);
const reviewName = 'Export frame review';

async function localCut(page: Page) {
  const project = createProject({ title: 'Frame Review Cut', themeId: 'paper-light' });
  project.lyrics.source = 'spec';
  project.lyrics.lines = [
    createLine('First scene', { start: 0, end: 550_000 }),
    createLine('Copper scene', { start: 600_000, end: 1_450_000, scene: { transition: 'none', background: { kind: 'image', assetId: 'cover' } } })
  ];
  project.design.intro = { enabled: true, title: 'Opening card', subtitle: '', durationUs: 300_000 };
  project.design.outro = { enabled: true, title: 'End card', subtitle: '', durationUs: 300_000 };
  project.design.background = { ...project.design.background, kind: 'solid', colors: ['#176ab4'], scrim: 0, motion: 0, visualizerGain: 0 };
  project.export = { ...project.export, width: 320, height: 320, fps: 30, rangeStartUs: 117_007, rangeEndUs: 2_309_090, globalOffsetUs: 50_000, includeAudio: true };
  const rate = 48_000;
  const wav = encodeWav(Float32Array.from({ length: rate * 1.2 }, (_, i) => 0.3 * Math.sin(2 * Math.PI * 440 * i / rate)), rate, 1);
  project.audioCues = [{ id: 'music', assetId: 'tone', role: 'music', fileName: 'tone.wav', startUs: 983_674,
    durationUs: 1_200_000, sourceInUs: 0, sourceOutUs: 1_200_000, gain: 1, fadeInUs: 0, fadeOutUs: 0, loop: false, enabled: true }];
  const assets = new Map<string, PortableAsset>();
  for (const [id, kind, fileName, payload] of [['cover', 'image', 'red.png', art], ['tone', 'audio', 'tone.wav', wav]] as const) {
    const record: AssetRecord = { id, kind, fileName, mimeType: payload.type, bytes: payload.size, contentHash: await bundleDigest(await payload.arrayBuffer()), createdAt: 1 };
    assets.set(id, { record, payload });
  }
  const blob = await writeProjectBundle(project, async id => assets.get(id));
  await page.goto('/app');
  await page.getByLabel('Open project file', { exact: true }).setInputFiles({
    name: 'frame-review.vidlyricsbundle', mimeType: blob.type, buffer: Buffer.from(await blob.arrayBuffer())
  });
  await expect(page.getByText('Portable project opened', { exact: true })).toBeVisible();
  return project.export;
}

async function bytes(download: Download) {
  return readFile((await download.path())!);
}

function sizeOfPng(buffer: Buffer) {
  expect(buffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return [buffer.readUInt32BE(16), buffer.readUInt32BE(20)];
}

async function framePixel(page: Page, base64: string, media: 'png' | 'mp4') {
  return page.evaluate(async ({ base64, media }) => {
    const source = Uint8Array.from(atob(base64), ch => ch.charCodeAt(0));
    const blob = new Blob([source], { type: media === 'png' ? 'image/png' : 'video/mp4' });
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    try {
      const picture = media === 'png' ? await createImageBitmap(blob) : await new Promise<HTMLVideoElement>((resolve, reject) => {
        video.muted = true;
        video.preload = 'auto';
        video.onloadeddata = () => resolve(video);
        video.onerror = () => reject(new Error('Could not decode the proof’s first video frame.'));
        video.src = url;
      });
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 320;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(picture, 0, 0, 320, 320);
      if (picture instanceof ImageBitmap) picture.close();
      const bar = Array.from(ctx.getImageData(25, 15, 1, 1).data.slice(0, 3));
      const artwork = Array.from(ctx.getImageData(35, 108, 1, 1).data.slice(0, 3));
      const corner = Array.from(ctx.getImageData(0, 159, 1, 1).data.slice(0, 3));
      if (media === 'png') return { bar, artwork, corner, rms: 0 };
      const audio = new AudioContext();
      try {
        const decoded = await audio.decodeAudioData(source.buffer);
        const signal = decoded.getChannelData(0).slice(500, 4500);
        return { bar, artwork, corner, rms: Math.sqrt(signal.reduce((sum, v) => sum + v * v, 0) / signal.length) };
      } finally { await audio.close(); }
    } finally {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    }
  }, { base64, media });
}

test.describe('frame review on a phone', () => {
  test.use({ viewport: { width: 320, height: 740 }, isMobile: true, hasTouch: true });

  test('steps across the cut and downloads offline PNGs without a video encoder', async ({ page, context }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'VideoEncoder', { value: undefined, configurable: true });
      Object.defineProperty(window, 'OffscreenCanvas', { value: undefined, configurable: true });
    });
    await localCut(page);
    await button(page, 'Step 4: Preview').tap();
    await page.keyboard.press('g'); // Editor guides should not leak into the downloadable frame.
    const trigger = button(page, 'Frame review');
    await trigger.tap();
    const review = page.getByRole('dialog', { name: reviewName });
    const close = review.getByRole('button', { name: 'Close', exact: true });
    await expect(close).toBeFocused();
    await expect(review).toContainText('Frame #0');
    await expect(review).toContainText('0.117007 s cut time');
    await expect(review).toContainText('Opening card');
    await expect(review.getByRole('button', { name: 'Render short proof' })).toBeDisabled();
    await page.keyboard.press('ArrowRight');
    await expect(review).toContainText('0.150340 s cut time');
    await review.getByRole('button', { name: 'Previous frame', exact: true }).tap();
    await expect(review).toContainText('Frame #0');
    await review.getByLabel('Frame index').fill('26');
    await review.getByRole('button', { name: 'Go to frame' }).tap();
    await expect(review).toContainText('0.983674 s cut time');
    await expect(review).toContainText('Copper scene');
    await expect(review).toContainText('black bars');
    expect(await review.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

    await context.setOffline(true);
    const [still] = await Promise.all([page.waitForEvent('download'), review.getByRole('button', { name: 'Download frame PNG', exact: true }).tap()]);
    expect(still.suggestedFilename()).toBe('Frame-Review-Cut-frame-26.png');
    const png = await bytes(still);
    expect(sizeOfPng(png)).toEqual([320, 320]);
    expect(await framePixel(page, png.toString('base64'), 'png')).toMatchObject({ bar: [0, 0, 0], artwork: [207, 35, 53], corner: [207, 35, 53] });

    const samples = review.getByRole('group', { name: 'Sampled export frames' });
    await expect(samples.getByRole('button')).toHaveCount(6);
    await samples.getByRole('button', { name: /^Outro, frame / }).tap();
    await expect(review).toContainText('Outro card');
    await expect(review).toContainText('End card');
    const [sheet] = await Promise.all([page.waitForEvent('download'), review.getByRole('button', { name: 'Download contact sheet PNG', exact: true }).tap()]);
    expect(sheet.suggestedFilename()).toBe('Frame-Review-Cut-contact-sheet.png');
    expect(sizeOfPng(await bytes(sheet))).toEqual([996, 808]);
    await page.keyboard.press('Escape');
    await expect(review).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(page.getByRole('slider', { name: 'Scrub playhead', exact: true })).toHaveValue('0');
    await trigger.tap();
    await review.getByRole('group', { name: 'Sampled export frames' }).getByRole('button', { name: /^Outro, frame / }).tap();
    await review.getByRole('button', { name: 'Show on timeline' }).tap();
    await expect(review).toBeHidden();
    expect(Number(await page.getByRole('slider', { name: 'Scrub playhead', exact: true }).inputValue())).toBeGreaterThan(2_183_674);
  });
});

test('short proof starts on the chosen frame, has audible audio, and leaves delivery unchanged', async ({ page }) => {
  const settings = await localCut(page);
  await button(page, 'Step 5: Export').click();
  await expect(button(page, 'Render video')).toBeEnabled();
  await button(page, 'Review export frames').click();
  const review = page.getByRole('dialog', { name: reviewName });
  await review.getByLabel('Frame index').fill('26');
  await review.getByRole('button', { name: 'Go to frame' }).click();
  await expect(review).toContainText('(40 frames)');
  const [video] = await Promise.all([page.waitForEvent('download'), review.getByRole('button', { name: 'Render short proof' }).click()]);
  expect(video.suggestedFilename()).toBe('Frame-Review-Cut-proof-f26.mp4');
  const mp4 = await bytes(video);
  const parser = createFile(false);
  let movie: Movie | undefined;
  parser.onReady = info => { movie = info; };
  parser.appendBuffer(MP4BoxBuffer.fromArrayBuffer(Uint8Array.from(mp4).buffer, 0));
  parser.flush();
  expect(movie?.videoTracks).toHaveLength(1);
  expect(movie?.videoTracks[0]).toMatchObject({ nb_samples: 40, video: { width: 320, height: 320 } });
  expect(movie?.audioTracks).toHaveLength(1);
  const pixels = await framePixel(page, mp4.toString('base64'), 'mp4');
  expect(pixels.bar.every(value => value < 8)).toBe(true);
  expect(pixels.artwork[0]).toBeGreaterThan(180);
  expect(pixels.artwork[1]).toBeLessThan(60);
  expect(pixels.rms).toBeGreaterThan(.08);
  await expect(page.getByRole('heading', { name: 'Proof complete · range unchanged', exact: true })).toBeVisible();
  await expect(button(page, 'Render video')).toBeEnabled();
  const [saved] = await Promise.all([page.waitForEvent('download'), button(page, 'Export project (JSON only)').click()]);
  const { project } = JSON.parse((await bytes(saved)).toString('utf8'));
  expect(project.export).toEqual(settings);
});
