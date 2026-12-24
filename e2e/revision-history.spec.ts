import { expect, test } from '@playwright/test';
import { openProjectMenu, studioButton } from './helpers/starters';

/**
 * product-gaps 68: "Version history UI beyond previous revision as a copy" —
 * the Projects dialog must show the per-project autosave timeline.
 */
test('Projects dialog lists the save history of a project', async ({ page }) => {
  await page.goto('/app');
  await studioButton(page, 'Script to video').click();
  await page.locator('#lyric-paste').fill('History line one. History line two. History line three.');
  await page.getByRole('button', { name: 'Build scenes', exact: true }).click();
  // The autosave debounces; wait until the pill confirms the save wrote the log.
  await expect(page.locator('.ed-save')).toHaveText('Saved locally', { timeout: 12_000 });
  await openProjectMenu(page);
  await page.locator('.ed-project-menu').getByRole('button', { name: 'Projects', exact: true }).click();
  const history = page.getByRole('dialog', { name: 'Projects' }).locator('details.ed-revision-history');
  await expect(history).toBeVisible();
  await history.locator('summary').click();
  await expect(history.getByText(/· \d+ scenes?$/).first()).toBeVisible();
});
