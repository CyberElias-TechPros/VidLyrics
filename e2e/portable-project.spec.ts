import { readFile } from 'node:fs/promises';
import { openProjectMenu, studioButton } from './helpers/starters';
import { expect, test, type Page } from '@playwright/test';
import { readProjectBundle } from '../apps/web/src/media/projectBundle';
import { encodeWav } from '../apps/web/src/media/export/encoder';

const button = (page: Page, name: string) => studioButton(page, name);
const picker = (page: Page) => page.getByLabel('Open project file', { exact: true });
const cover = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4r2yKFTEMLQkA9+xJwfnAXpcAAAAASUVORK5CYII=', 'base64');

async function startSong(page: Page) {
  await page.goto('/app');
  await page.getByLabel('Project title').fill('A portable cut');
  const wav = Buffer.from(await encodeWav(Float32Array.from({ length: 96_000 }, (_, n) => .2 * Math.sin(n * 2 * Math.PI * 440 / 48_000)), 48_000, 1).arrayBuffer());
  await page.locator('input[type=file][accept^="audio/*,video/*"]').setInputFiles({ name: 'song.wav', mimeType: 'audio/wav', buffer: wav });
  await expect(page.getByText('Audio ready', { exact: true })).toBeVisible();
  const [lyrics] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Import lyric file').click()]);
  await lyrics.setFiles({ name: 'timed.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,200 --> 00:00:01,300\nKeep this chorus\n') });
  // Same image import path as dropping a local artwork file into the studio.
  const items = await page.evaluateHandle(data => {
    const list = new DataTransfer();
    list.items.add(new File([new Uint8Array(data)], 'cover.png', { type: 'image/png' }));
    return list;
  }, [...cover]);
  await page.locator('.ed').dispatchEvent('drop', { dataTransfer: items });
  await expect(page.getByText('Background image imported')).toBeVisible();
  await button(page, 'Step 5: Export').click();
  await button(page, 'Advanced settings').click();
  await page.getByLabel('Width', { exact: true }).fill('320');
  await page.getByLabel('Height', { exact: true }).fill('180');
}

test('portable download reopens with audio and artwork in a clean browser and survives reload', async ({ page, browser }, info) => {
  await startSong(page);
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Save portable project').click()]);
  expect(download.suggestedFilename()).toBe('A-portable-cut.vidlyricsbundle');
  const path = info.outputPath('cut.vidlyricsbundle');
  await download.saveAs(path);
  const bundle = await readProjectBundle(new Blob([new Uint8Array(await readFile(path))]));
  expect(bundle.assets.map(asset => asset.record.kind)).toEqual(['audio', 'image']);
  expect(bundle.project.lyrics.lines[0]?.text).toBe('Keep this chorus');

  const context = await browser.newContext({ baseURL: page.url(), offline: false });
  try {
    const restored = await context.newPage();
    await restored.goto('/app');
    await restored.getByLabel('Project title').fill('A separate old cut');
    await expect(restored.getByText('Saved locally', { exact: true })).toBeVisible();
    // No network traffic is needed to open the file after the studio is loaded.
    await context.setOffline(true);
    await picker(restored).setInputFiles(path);
    await expect(restored.getByText('Portable project opened', { exact: true })).toBeVisible();
    await expect(restored.getByLabel('Project title')).toHaveValue('A portable cut');
    await expect(restored.getByText('Audio ready', { exact: true })).toBeVisible();
    await expect(restored.getByRole('heading', { name: 'Re-link your audio' })).toHaveCount(0);
    await context.setOffline(false);
    await restored.reload();
    await openProjectMenu(restored);
    await button(restored, 'Projects').click();
    const library = restored.getByRole('dialog', { name: 'Projects' });
    await expect(library).toContainText('A separate old cut');
    await expect(library).toContainText('A portable cut');
    await library.getByRole('button', { name: 'Open', exact: true }).first().click();
    await expect(restored.getByText('Audio ready', { exact: true })).toBeVisible();
    await expect(restored.getByLabel('Project title')).toHaveValue('A portable cut');
    await button(restored, 'Step 5: Export').click();
    await expect(button(restored, 'Render video')).toBeEnabled();
    const [video] = await Promise.all([restored.waitForEvent('download'), button(restored, 'Render video').click()]);
    expect(video.suggestedFilename()).toMatch(/\.mp4$/);
    const listener = await context.newPage();
    await listener.goto('/');
    await listener.setContent('<input type="file">');
    await listener.locator('input').setInputFiles((await video.path())!);
    const audio = await listener.evaluate(async () => {
      const ctx = new AudioContext();
      try {
        const track = await ctx.decodeAudioData(await document.querySelector('input')!.files![0]!.arrayBuffer());
        const frames = track.getChannelData(0).slice(0, 4800);
        return { seconds: track.duration, rms: Math.sqrt(frames.reduce((sum, v) => sum + v * v, 0) / frames.length) };
      } finally { await ctx.close(); }
    });
    expect(audio.seconds).toBeCloseTo(2, 1);
    expect(audio.rms).toBeGreaterThan(.08);
  } finally { await context.close(); }
});

test('a damaged bundle leaves the current cut and project library untouched', async ({ page }) => {
  await page.goto('/app');
  await page.getByLabel('Project title').fill('Keep this local edit');
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible();
  const fixture = await readFile('apps/android/app/src/androidTest/assets/web-transfer.vidlyricsbundle');
  fixture[fixture.length - 1] ^= 1;
  await picker(page).setInputFiles({ name: 'fragment.vidlyricsbundle', mimeType: 'application/octet-stream', buffer: fixture });
  await expect(page.getByText('Could not open that project', { exact: true })).toBeVisible();
  await expect(page.getByText(/Media bytes do not match/)).toBeVisible();
  await expect(page.getByLabel('Project title')).toHaveValue('Keep this local edit');
  await openProjectMenu(page);
  await button(page, 'Projects').click();
  await expect(page.getByRole('dialog', { name: 'Projects' })).not.toContainText('Offline handoff');
});

test('a failure publishing the copy rolls back its media writes', async ({ page }) => {
  await page.addInitScript(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (value, key) {
      if (this.name === 'projects' && value.project?.meta.title === 'Offline handoff') {
        throw new DOMException('Test: storage exhausted during commit', 'QuotaExceededError');
      }
      return add.call(this, value, key);
    };
  });
  await page.goto('/app');
  await page.getByLabel('Project title').fill('Old cut remains');
  await picker(page).setInputFiles('apps/android/app/src/androidTest/assets/web-transfer.vidlyricsbundle');
  await expect(page.getByText('Could not open that project', { exact: true })).toBeVisible();
  await expect(page.getByText('Browser storage is full. Your current edit is unchanged.', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Project title')).toHaveValue('Old cut remains');
  const assets = await page.evaluate(() => new Promise<number>((resolve, reject) => {
    const request = indexedDB.open('vidlyrics');
    request.onsuccess = () => {
      const db = request.result;
      const count = db.transaction('assets').objectStore('assets').count();
      count.onsuccess = () => { db.close(); resolve(count.result); };
      count.onerror = () => { db.close(); reject(count.error); };
    };
    request.onerror = () => reject(request.error);
  }));
  expect(assets).toBe(0);
});
