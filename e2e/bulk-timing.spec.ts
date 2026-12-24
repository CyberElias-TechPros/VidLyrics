import { expect, test } from '@playwright/test';
import { studioButton } from './helpers/starters';

/**
 * product-gaps 42: "Bulk timing tools (shift selection, stretch region,
 * beat-grid snap toggle)" — the timing step must offer range operations with
 * live status feedback. The whole track is selected so no neighbour can
 * refuse the operation.
 */
test('bulk timing shifts, stretches and snaps the selected line range', async ({ page }) => {
  await page.goto('/app');
  await studioButton(page, 'Script to video').click();
  await page.locator('#lyric-paste').fill('First sentence lands here. Second sentence follows it. Third sentence closes the scene.');
  await page.getByRole('button', { name: 'Build scenes', exact: true }).click();
  await page.getByRole('region', { name: 'Production workflow' }).getByRole('button', { name: /Step [1-5]: Timing/ }).click();

  const section = page.locator('#ed-word-timing');
  await expect(section).toBeVisible();
  const lines = section.getByLabel('To line').locator('option');
  const count = await lines.count();
  expect(count).toBeGreaterThan(1);
  // Select the whole track: nothing sits below the range to collide with.
  await section.getByLabel('From line').selectOption('0');
  await section.getByLabel('To line').selectOption(String(count - 1));

  await section.getByLabel('Shift (ms)').fill('250');
  await section.getByRole('button', { name: 'Shift selection', exact: true }).click();
  await expect(section.locator('[role="status"]')).toContainText(/Shifted \d+ lines by \+250 ms/);

  await section.getByLabel('Stretch (%)').fill('150');
  await section.getByRole('button', { name: 'Stretch selection', exact: true }).click();
  await expect(section.locator('[role="status"]')).toContainText(/Stretched \d+ lines to 150%/);

  await section.getByLabel('Snap to beat grid').check();
  await section.getByRole('button', { name: 'Snap selection', exact: true }).click();
  await expect(section.locator('[role="status"]')).toContainText(/Snapped \d+ of \d+ words to the \d+ ms beat grid \(120 BPM\)/);
});
