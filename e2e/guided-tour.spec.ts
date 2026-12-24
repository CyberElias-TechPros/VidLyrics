import { expect, test } from '@playwright/test';
import { openProjectMenu, studioButton } from './helpers/starters';

/**
 * Beginner-mode guided tour (product gap: "no guided first project").
 *
 * The tour only exists in beginner mode with `ui.tourCompleted` unset, so the
 * default-mode suites never see it; this spec walks all four steps, finishes,
 * and proves the dismissal persists with the project across a reload.
 */

test('beginner mode walks a four-step tour that stays dismissed', async ({ page }) => {
  await page.goto('/app');
  await studioButton(page, 'Script to video').click();
  await expect(page.getByText('Script video started')).toBeVisible();

  await openProjectMenu(page);
  const menu = page.locator('.ed-project-menu');
  await menu.getByRole('radio', { name: 'Beginner' }).click();

  const tour = page.getByRole('dialog', { name: 'Guided tour' });
  await expect(tour).toBeVisible();
  await expect(tour).toContainText('Step 1 of 4');
  await expect(tour).toContainText('Add your content');

  await tour.getByRole('button', { name: 'Next' }).click();
  await expect(tour).toContainText('Step 2 of 4');
  await expect(tour).toContainText('Script panel');

  await tour.getByRole('button', { name: 'Next' }).click();
  await expect(tour).toContainText('Step 3 of 4');
  await expect(tour).toContainText('Timing step');

  await tour.getByRole('button', { name: 'Next' }).click();
  await expect(tour).toContainText('Step 4 of 4');
  await expect(tour.getByRole('button', { name: 'Finish' })).toBeVisible();
  await tour.getByRole('button', { name: 'Finish' }).click();
  await expect(tour).toBeHidden();

  // Completion persists with the project: wait out the 5s autosave debounce
  // (status pill flips from Saving… to Saved locally) before reloading.
  await expect(page.locator('.ed-save')).toHaveText('Saved locally', { timeout: 12_000 });
  await page.reload();
  await openProjectMenu(page);
  await expect(menu.getByRole('radio', { name: 'Beginner' })).toHaveAttribute('aria-checked', 'true');
  await menu.locator('summary').click();
  await studioButton(page, 'Script to video').click();
  await expect(page.getByRole('dialog', { name: 'Guided tour' })).toBeHidden();
});

test('skip tour dismisses immediately without walking the steps', async ({ page }) => {
  await page.goto('/app');
  await studioButton(page, 'Script to video').click();
  await openProjectMenu(page);
  await page.locator('.ed-project-menu').getByRole('radio', { name: 'Beginner' }).click();

  const tour = page.getByRole('dialog', { name: 'Guided tour' });
  await expect(tour).toBeVisible();
  await tour.getByRole('button', { name: 'Skip tour' }).click();
  await expect(tour).toBeHidden();
});
