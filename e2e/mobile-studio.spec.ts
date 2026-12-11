import { showOtherStarters } from './helpers/starters';
import { expect, test } from '@playwright/test';

for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
  test.describe(`${viewport.width} × ${viewport.height}`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true });
    test('moves between complete workspaces without losing a draft', async ({ page }) => {
      await page.goto('/app');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const panel = page.getByLabel('Inspector');
      await expect(panel).toBeHidden();
      for (const path of ['Import a song', 'Try a song demo']) await expect(button(path)).toBeVisible();
      await expect(button('Script to video')).toBeHidden();
      await showOtherStarters(page);
      await button('Script to video').tap();
      await expect(panel).toBeVisible();
      await expect(page.getByRole('main')).toBeHidden();
      const draft = page.locator('#lyric-paste');
      await draft.fill('One scene. Another scene.');
      const scriptTab = page.getByRole('tab', { name: 'script', exact: true });
      await scriptTab.focus();
      await page.keyboard.press('ArrowRight');
      await expect(page.getByRole('tab', { name: 'code', exact: true })).toHaveAttribute('aria-selected', 'true');
      await page.keyboard.press('End');
      await expect(page.getByRole('tab', { name: 'export', exact: true })).toHaveAttribute('aria-selected', 'true');
      await page.keyboard.press('Home');
      await expect(scriptTab).toHaveAttribute('aria-selected', 'true');
      await button('Preview & timeline').tap();
      await button('Edit project').tap();
      await expect(draft).toHaveValue('One scene. Another scene.');
      await button('Build scenes').tap();
      for (const name of ['design', 'code', 'export']) {
        await page.getByRole('tab', { name, exact: true }).tap();
        const sizes = await panel.locator('.ed-panel-body').evaluate(el => [el.scrollWidth, el.clientWidth]);
        expect(sizes[0]).toBeLessThanOrEqual(sizes[1] + 1);
      }
      await button('Preview & timeline').tap();
      await expect(page.getByRole('group', { name: 'Timeline' })).toBeVisible();
      await button('Actions').tap();
      await button('Projects').tap();
      await expect(page.getByRole('dialog', { name: 'Projects' })).toBeVisible();
      await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).tap();
      await expect(button('Actions')).toHaveAttribute('aria-expanded', 'false');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    });
  });
}

test.describe('product documentation', () => {
  test('guide distinguishes implemented storyboard features from future character systems', async ({ page }) => {
    await page.goto('/guide');
    await expect(page.getByRole('heading', { name: 'Build a storyboard or cartoon explainer', exact: true })).toBeVisible();
    await expect(page.getByText(/whole-image sprites have simple deterministic idle-bob/)).toBeVisible();
    await expect(page.getByText(/First use may download the selected voice model/)).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Trim focused scene start by one export frame' })).toBeVisible();
  });
});

test.describe('project deletion safety', () => {
  test.use({ viewport: { width: 1280, height: 900 } });
  test('requires explicit confirmation and replaces the active session after deletion', async ({ page }) => {
    await page.goto('/app');
    await showOtherStarters(page);
    await page.getByRole('button', { name: 'Start a storyboard', exact: true }).click();
    await expect(page.locator('.ed-save')).toHaveText('Saved locally', { timeout: 8000 });
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Projects' });
    await expect(dialog.getByText(/scene.*script|local TTS/i)).toBeVisible();
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Imported media stays in this browser.');
    await dialog.getByRole('button', { name: 'Keep project', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await dialog.getByRole('button', { name: 'Delete permanently', exact: true }).click();
    await expect(dialog.getByText('No saved projects yet.', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Choose your starting point', exact: true })).toBeVisible();
  });
});

test.describe('route recovery', () => {
  test('recovers from a failed lazy editor chunk without claiming unsaved changes are safe', async ({ page }) => {
    await page.route('**/src/ui/editor/Editor.tsx*', route => route.abort());
    await page.goto('/app');
    await expect(page.getByRole('heading', { name: 'The page could not be loaded.', exact: true })).toBeVisible();
    await expect(page.getByText(/Unsaved edits since the last save may not be recoverable/)).toBeVisible();
    await expect(page.getByRole('main')).toBeFocused();
    await page.getByRole('link', { name: 'Home', exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe('mobile marketing navigation', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  test('offers the licensed sample artwork and project as separate downloads', async ({ page }) => {
    await page.goto('/');
    await page.getByText('More tools: scripts, storyboards and JSON', { exact: true }).click();
    await expect(page.getByRole('img', { name: 'Moonbot sample scene frame rendered by the shared VidLyrics renderer', exact: true })).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('link', { name: 'Download CC0 artwork', exact: true })).toHaveAttribute('download', 'moonbot.png');
    await expect(page.getByRole('link', { name: 'Download sample project', exact: true })).toHaveAttribute('download', 'moonbot-explainer.vidlyricsproject');
    await expect(page.getByText(/Import the artwork into your image library first/)).toBeVisible();
  });

  test('stops the timed lyric demo while it is off-screen', async ({ page }) => {
    await page.goto('/');
    const time = page.locator('.hero-demo-time');
    await expect(time).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(700);
    const frozen = await time.textContent();
    await page.waitForTimeout(600);
    await expect(time).toHaveText(frozen ?? '');
  });

  test('respects reduced motion and does not offer a misleading play control', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const motionControl = page.getByRole('button', { name: 'Reduced motion active', exact: true });
    await expect(motionControl).toBeDisabled();
    await expect(motionControl).toHaveAttribute('aria-pressed', 'true');
  });

  test('opens navigation, closes on Escape and restores focus', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');
    const menu = page.getByRole('button', { name: 'Site navigation', exact: true });
    await menu.tap();
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('link', { name: 'Support', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await expect(menu).toBeFocused();
    await menu.tap();
    await page.locator('main').click({ position: { x: 10, y: 550 } });
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await menu.tap();
    await page.getByRole('link', { name: 'FAQ', exact: true }).tap();
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
  });
});

test.describe('phone creation paths', () => {
  test.use({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true });
  test('artwork-first storyboard starts with an editable scene and no audio requirement', async ({ page }) => {
    await page.goto('/app');
    await showOtherStarters(page);
    await page.getByRole('button', { name: 'Start a storyboard', exact: true }).tap();
    await page.getByRole('button', { name: 'Preview & timeline', exact: true }).tap();
    await expect(page.getByRole('group', { name: 'Timeline' })).toBeVisible();
    await expect(page.getByRole('img', { name: /Composition preview/ })).toBeVisible();
    await expect(page.locator('.ed-transport')).toContainText('1 scene');
    await page.getByRole('button', { name: 'Edit project', exact: true }).tap();
    await page.getByRole('tab', { name: 'export', exact: true }).tap();
    await expect(page.getByRole('button', { name: 'Export project (JSON only)', exact: true })).toBeVisible();
  });

  test('staging guides toggle independently from export-safe guides', async ({ page }) => {
    await page.goto('/app');
    await showOtherStarters(page);
    await page.getByRole('button', { name: 'Start a storyboard', exact: true }).tap();
    await page.getByRole('button', { name: 'Actions', exact: true }).tap();
    const staging = page.getByRole('button', { name: 'Staging guides', exact: true });
    const safe = page.getByRole('button', { name: 'Safe areas', exact: true });
    await expect(staging).toHaveAttribute('aria-pressed', 'false');
    await staging.tap();
    await page.getByRole('button', { name: 'Actions', exact: true }).tap();
    await expect(staging).toHaveAttribute('aria-pressed', 'true');
    await expect(safe).toHaveAttribute('aria-pressed', 'false');
    await safe.tap();
    await page.getByRole('button', { name: 'Actions', exact: true }).tap();
    await expect(safe).toHaveAttribute('aria-pressed', 'true');
    await expect(staging).toHaveAttribute('aria-pressed', 'true');
  });

  test('song starts from a touch file picker without entering script mode', async ({ page }) => {
    await page.goto('/app');
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Import a song' }).tap()]);
    await picker.setFiles('apps/web/tests/fixtures/audio/alac24-mono.m4a');
    await expect(page.getByText('Audio ready', { exact: true })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Timeline' })).toBeVisible();
  });
  test('local-save reminder opens project backup options', async ({ page }) => {
    await page.goto('/app');
    await showOtherStarters(page);
    await page.getByRole('button', { name: 'Script to video', exact: true }).tap();
    const backupReminder = page.locator('.ed-backup-reminder');
    await backupReminder.locator('summary').tap();
    await expect(backupReminder).toHaveAttribute('open', '');
    await expect(backupReminder.getByRole('button', { name: 'Save backup with media', exact: true })).toBeEnabled();
    await expect(backupReminder).toContainText('Offline reload unavailable in this build or context');
  });

  test('storyboard scene actions meet the 44px touch-target size', async ({ page }) => {
    await page.goto('/app');
    await showOtherStarters(page);
    await page.getByRole('button', { name: 'Script to video', exact: true }).tap();
    await page.getByRole('button', { name: 'Add scene', exact: true }).tap();
    await page.getByRole('button', { name: 'Storyboard', exact: true }).tap();
    const controls = page.locator('.ed-storyboard-footer .ed-icon-btn');
    await expect(controls).toHaveCount(4);
    const dimensions = await controls.evaluateAll(elements => elements.map(element => {
      const bounds = element.getBoundingClientRect();
      return { width: bounds.width, height: bounds.height };
    }));
    for (const size of dimensions) {
      expect(size.width).toBeGreaterThanOrEqual(44);
      expect(size.height).toBeGreaterThanOrEqual(44);
    }
    await page.getByRole('button', { name: 'Delete scene: New scene', exact: true }).tap();
    const deletedToast = page.locator('.ed-toast').filter({ hasText: '1 scene deleted' });
    await expect(deletedToast.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
    await deletedToast.getByRole('button', { name: 'Undo', exact: true }).tap();
    await expect(page.getByRole('button', { name: 'Delete scene: New scene', exact: true })).toBeVisible();
  });

  test('export affordance reflects live browser codec support', async ({ page }) => {
    await page.goto('/app');
    await showOtherStarters(page);
    await page.getByRole('button', { name: 'Script to video', exact: true }).tap();
    await page.getByRole('button', { name: 'Add scene', exact: true }).tap();
    await page.getByRole('tab', { name: 'export', exact: true }).tap();
    const supported = page.getByText(/Planned delivery: MP4/);
    const unsupported = page.getByRole('heading', { name: 'MP4 export unavailable at these settings', exact: true });
    await expect.poll(async () => (await supported.isVisible()) || (await unsupported.isVisible())).toBe(true);
    const exportButton = page.getByRole('button', { name: 'Render video', exact: true });
    if (await unsupported.isVisible()) {
      await expect(exportButton).toBeDisabled();
      await expect(page.getByRole('link', { name: 'live browser support report' })).toBeVisible();
    } else {
      await expect(exportButton).toBeEnabled();
    }
    await expect(page.getByRole('button', { name: 'Export project (JSON only)', exact: true })).toBeEnabled();
  });

  test('code starts with editable template scenes and needs no audio', async ({ page }) => {
    await page.goto('/app');
    await showOtherStarters(page);
    await page.getByRole('button', { name: 'Video as code', exact: true }).tap();
    await expect(page.getByLabel('Declarative video JSON specification')).toBeVisible();
    await page.getByRole('button', { name: 'Preview & timeline' }).tap();
    await expect(page.getByRole('img', { name: /Composition preview/ })).toBeVisible();
  });
});
