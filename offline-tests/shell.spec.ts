import { expect, test } from '@playwright/test';
import { openProjectMenu, studioButton } from '../e2e/helpers/starters';
import { readFile } from 'node:fs/promises';
import { readProjectBundle } from '../apps/web/src/media/projectBundle';

test('a landing-only visit provisions an editable offline studio and song demo without speech weights', async ({ page, context }) => {
  const models: string[] = [];
  context.on('request', req => { if (new URL(req.url()).pathname.startsWith('/models/')) models.push(req.url()); });
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Make a lyric video', exact: true })).toBeVisible();
  const demo = await page.getByRole('link', { name: 'Try a song demo', exact: true }).getAttribute('href');
  expect(demo).toBe('/app?demo=song');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  // Never opened the studio when online. Disable the network before its first navigation.
  await context.setOffline(true);
  await page.goto('/app');
  await expect(studioButton(page, 'Import a song')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Try a song demo', exact: true })).toBeVisible();
  await page.goto('/support');
  await expect(page.getByText('Editor ready offline', { exact: true })).toBeVisible();
  await expect(page.getByText('No speech models downloaded', { exact: true })).toBeVisible();
  await page.goto(demo!);
  await expect(page.getByText('Song demo ready', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Project title', { exact: true })).toHaveValue('Follow the Beat');
  await expect(page.getByText('Audio ready', { exact: true })).toBeVisible();
  const play = page.getByRole('button', { name: 'Play', exact: true });
  await play.click();
  const scrub = page.getByRole('slider', { name: 'Scrub playhead' });
  await expect.poll(async () => Number(await scrub.inputValue())).toBeGreaterThan(100_000);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByLabel('Project title', { exact: true }).fill('My offline demo');
  await page.getByRole('button', { name: 'Step 5: Export', exact: true }).click();
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible();
  const [video] = await Promise.all([page.waitForEvent('download', { timeout: 25_000 }), page.getByRole('button', { name: 'Render video', exact: true }).click()]);
  expect(video.suggestedFilename()).toMatch(/\.mp4$/);
  await expect(page.getByRole('heading', { name: 'Export complete', exact: true })).toBeVisible();
  await page.reload();
  await openProjectMenu(page);
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Projects' });
  await dialog.locator('.ed-row').filter({ hasText: 'My offline demo' }).getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByText('Audio ready', { exact: true })).toBeVisible();
  await openProjectMenu(page);
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  const [backup] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Save backup with media', exact: true }).click()]);
  const bundle = await readProjectBundle(new Blob([new Uint8Array(await readFile((await backup.path())!))]));
  expect(bundle.project.lyrics.lines).toHaveLength(4);
  expect(bundle.assets.map(asset => asset.record.kind)).toEqual(expect.arrayContaining(['audio', 'image']));
  expect(models).toEqual([]);
});

test('cache eviction removes the offline-ready claim even with a controlling service worker', async ({ page }) => {
  await page.goto('/support');
  await expect(page.getByText('Editor ready offline', { exact: true })).toBeVisible();
  await page.evaluate(async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('vidlyrics-shell-v2-')) await (await caches.open(name)).delete('/index.html');
    }
    window.dispatchEvent(new Event('offline'));
  });
  await expect(page.getByText('Editor not ready offline yet', { exact: true })).toBeVisible();
  await expect(page.getByText('No speech models downloaded', { exact: true })).toBeVisible();
});
