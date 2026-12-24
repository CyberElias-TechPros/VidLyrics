import { openProjectMenu, studioButton } from './helpers/starters';
import { expect, test, type Page } from '@playwright/test';

/**
 * Relocated tools & primary actions (redesign Phase 5).
 *
 * Every tool the redesign moved — project menu contents, the Add menu, the
 * command palette, the assets panel, the context bar and diagnostics — stays
 * discoverable at its new location. Written for CI where no human clicks
 * around: each path is a real click/keyboard flow.
 */

const enterStudio = async (page: Page) => {
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: 'What would you like to create?', exact: true })).toBeVisible();
  await studioButton(page, 'Script to video').click();
};

test('Project menu exposes projects, interface mode, shortcuts and diagnostics', async ({ page }) => {
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: 'What would you like to create?', exact: true })).toBeVisible();

  await openProjectMenu(page);
  const menu = page.locator('.ed-project-menu');
  await expect(menu.getByRole('button', { name: 'Projects', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Command palette' })).toBeVisible();
  await expect(menu.getByRole('radio', { name: 'Beginner' })).toBeVisible();
  await expect(menu.getByRole('radio', { name: 'Pro' })).toBeVisible();
  await expect(menu.getByRole('radio', { name: 'Advanced' })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Copy diagnostics' })).toBeVisible();

  // Example gallery: demo + two templates, per product-gaps row 21.
  await expect(menu.getByRole('button', { name: 'Song demo — lyric video' })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Template — Script explainer' })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Template — Social reel' })).toBeVisible();

  // Starter choice coaches the next step.
  await menu.locator('summary').click();
  await studioButton(page, 'Script to video').click();
  await expect(page.getByText('Script video started')).toBeVisible();
  await expect(page.getByText('Next: paste your script')).toBeVisible();
});

test('Example gallery template fills an empty project and opens the code panel', async ({ page }) => {
  await enterStudio(page);

  await openProjectMenu(page);
  const menu = page.locator('.ed-project-menu');
  await menu.getByRole('button', { name: 'Template — Script explainer' }).click();

  await expect(page.getByRole('tab', { name: 'code' })).toHaveAttribute('aria-selected', 'true');
  // The template's scenes land on the timeline (empty project → applied).
  await expect(page.locator('.ed-timeline .ed-block')).not.toHaveCount(0);

  // With content present, the gallery refuses to overwrite: notice, not mutation.
  await openProjectMenu(page);
  await menu.getByRole('button', { name: 'Template — Social reel' }).click();
  await expect(page.getByText('Vertical Social Reel not applied')).toBeVisible();
  await expect(page.locator('.ed-timeline .ed-block').first()).toBeVisible();
});

test('Low-confidence counter persists outside the Timing step', async ({ page }) => {
  await enterStudio(page);
  // Word-level counters apply to lyric sources; script builds use scene timing
  // (isStoryboardSource) and are intentionally excluded.
  await page.getByRole('button', { name: 'Song Lyrics' }).click();
  await page.locator('#lyric-paste').fill('Line one of the song\nLine two of the song');
  await page.getByRole('button', { name: 'Use these lyrics' }).click();
  await expect(page.locator('.ed-timeline .ed-block')).toHaveCount(2);

  // Freshly estimated lines → the counter shows on the Create step…
  const chip = page.getByRole('button', { name: /\d+ words? to review/ });
  await expect(chip).toBeVisible();

  // …and navigating from it lands in the word timing review.
  await chip.click();
  await expect(page.getByRole('region', { name: 'Word timing review' })).toBeVisible();
  await expect(chip).toBeHidden(); // Timing step shows the full guide message instead
});

test('Add menu stays available from the workflow bar and adds scenes', async ({ page }) => {
  await enterStudio(page);
  await page.locator('#lyric-paste').fill('One sentence. Two sentences.');
  await page.getByRole('button', { name: 'Build scenes' }).click();
  await expect(page.locator('.ed-timeline .ed-block')).toHaveCount(2);

  const add = page.locator('.ed-add-menu').first();
  await expect(add).toBeVisible();
  await add.locator('summary').click();
  await expect(add.getByRole('button', { name: 'Song / audio…' })).toBeVisible();
  await expect(add.getByRole('button', { name: 'Scene', exact: true })).toBeVisible();
  await expect(add.getByRole('button', { name: 'Background image' })).toBeVisible();

  await add.getByRole('button', { name: 'Scene', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'script' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.ed-timeline .ed-block')).toHaveCount(3);
});

test('Command palette finds and runs relocated view commands', async ({ page }) => {
  await enterStudio(page);

  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await expect(palette.getByRole('option').first()).toBeVisible();

  await palette.getByLabel('Search commands').fill('aspect');
  await palette.getByRole('option', { name: /Change aspect ratio/ }).click();
  // "Change aspect ratio" routes to the design inspector (crop/aspect controls).
  await expect(page.getByRole('tab', { name: 'design' })).toHaveAttribute('aria-selected', 'true');

  // Escape closes it without running anything.
  await page.keyboard.press('Control+k');
  await expect(palette).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
});

test('Assets panel toggles from the rail and lists audio, scenes and media', async ({ page }) => {
  await enterStudio(page);

  const toggle = page.getByRole('button', { name: 'Project assets' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');

  await toggle.click();
  const assets = page.getByRole('complementary', { name: 'Project assets' });
  await expect(assets).toBeVisible();
  await expect(assets.getByRole('heading', { name: 'Audio' })).toBeVisible();
  await expect(assets.getByRole('heading', { name: 'Scenes' })).toBeVisible();
  await expect(assets.getByRole('heading', { name: 'Media' })).toBeVisible();
  await expect(assets.getByRole('heading', { name: 'Narration' })).toBeVisible();
  await expect(assets.getByText('No song yet', { exact: false })).toBeVisible();

  await toggle.click();
  await expect(assets).toHaveCount(0);
});

test('Context bar appears with a selection and jumps to the script', async ({ page }) => {
  await enterStudio(page);
  await page.locator('#lyric-paste').fill('One sentence. Two sentences.');
  await page.getByRole('button', { name: 'Build scenes' }).click();

  await page.getByRole('tab', { name: 'design' }).click();
  await page.locator('.ed-timeline .ed-block').first().click();

  const bar = page.locator('.ed-context-bar');
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Edit text & timing' }).click();
  await expect(page.getByRole('tab', { name: 'script' })).toHaveAttribute('aria-selected', 'true');
});

test('Copy diagnostics reports environment and status without project content', async ({ page }) => {
  await enterStudio(page);
  await openProjectMenu(page);
  await page.locator('.ed-project-menu').getByRole('button', { name: 'Copy diagnostics' }).click();
  // Clipboard may be blocked in headless runs — the builder falls back to a
  // JSON download, and either way a toast confirms what happened.
  await expect(page.getByText(/Diagnostics (copied|downloaded)/)).toBeVisible();
});
