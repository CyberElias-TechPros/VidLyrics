import { showOtherStarters } from './helpers/starters';
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { buildProjectFile } from '../apps/web/src/core/export/subtitles';
import { createLine, createProject } from '../apps/web/src/core/project/factory';
import { voiceoverSourceSignature } from '../apps/web/src/core/audio/voiceover';

const step = (page: Page, name: string) => page.getByRole('navigation', { name: 'Production steps' })
  .getByRole('button', { name: new RegExp(`^Step [1-5]: ${name}$`) });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.describe('guided phone workflow', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('a script keeps its draft and reaches preview and export through the same project', async ({ page }) => {
    await page.goto('/app');
    await expect(step(page, 'Create')).toHaveAttribute('aria-current', 'step');
    await showOtherStarters(page);
    await button(page, 'Script to video').tap();
    const draft = page.locator('#lyric-paste');
    await draft.fill('The moon rises. The city falls quiet.');
    await step(page, 'Design').tap();
    await step(page, 'Create').tap();
    await expect(draft).toHaveValue('The moon rises. The city falls quiet.');
    await button(page, 'Build scenes').tap();
    await button(page, 'Add narration').tap();
    await expect(page.getByRole('region', { name: 'Local TTS voiceover & sync' })).toBeFocused();
    await expect(button(page, 'Generate & sync speech')).toBeEnabled();

    await button(page, 'Review timing').tap();
    await expect(step(page, 'Timing')).toHaveAttribute('aria-current', 'step');
    await expect(page.getByRole('region', { name: 'Scene boundary review' })).toBeFocused();
    await expect(page.getByRole('navigation', { name: 'Production steps' })).toBeInViewport({ ratio: 1 });
    await button(page, 'Continue to design').tap();
    await page.getByLabel('Visual treatment').selectOption('afterglow');
    await button(page, 'Apply scene direction').tap();
    await button(page, 'Check preview').tap();
    await expect(page.getByRole('complementary', { name: 'Inspector' })).toBeHidden();
    await expect(page.getByRole('img', { name: /Composition preview/ })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Timeline' })).toBeVisible();
    await button(page, 'Compare aspect ratios').tap();
    const cropCheck = page.getByRole('dialog', { name: 'Aspect-ratio crop check' });
    await expect(cropCheck).toBeVisible();
    await cropCheck.getByRole('button', { name: 'Close', exact: true }).tap();

    await button(page, 'Continue to export').tap();
    await expect(step(page, 'Export')).toHaveAttribute('aria-current', 'step');
    const [file] = await Promise.all([page.waitForEvent('download'), button(page, 'Export project (JSON only)').tap()]);
    const { project } = JSON.parse(await readFile((await file.path())!, 'utf8'));
    expect(project.lyrics.source).toBe('script');
    expect(project.lyrics.lines.map((line: { text: string }) => line.text)).toEqual(['The moon rises.', 'The city falls quiet.']);
    expect(project.lyrics.lines[0].scene.background.kind).toBe('horizon');
    expect(project.audio).toBeNull();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
});

test('template drafts stay unapplied across steps and applied code follows visual edits', async ({ page }) => {
  await page.goto('/app');
  await showOtherStarters(page);
  await page.locator('.ed-start-paths').getByRole('button', { name: 'Video as code' }).click();
  const title = page.getByRole('textbox', { name: 'Project title' });
  const originalTitle = await title.inputValue();
  const live = page.getByRole('checkbox', { name: 'Live', exact: true });
  const code = page.getByLabel('Declarative video JSON specification');
  await live.uncheck();
  const draft = JSON.stringify({ title: 'One shared cut', scenes: [{ id: 'proof', text: 'A short scene.', start: 0, end: 2 }] });
  await code.fill(draft);
  await step(page, 'Preview').click();
  await expect(title).toHaveValue(originalTitle);
  await step(page, 'Create').click();
  await expect(code).toHaveValue(draft);
  await expect(live).not.toBeChecked();
  await button(page, 'Apply spec').click();
  await expect(title).toHaveValue('One shared cut');

  await step(page, 'Design').click();
  await button(page, 'Neon Circuit').click();
  await step(page, 'Create').click();
  await expect(code).toHaveValue(/"theme": "neon-circuit"/);
  const invalid = '{"title":';
  await code.fill(invalid);
  await step(page, 'Export').click();
  await expect(page.getByRole('region', { name: 'Production workflow' })).toContainText('Export uses the last applied scenes.');
  await expect(title).toHaveValue('One shared cut');
  await step(page, 'Create').click();
  await expect(code).toHaveValue(invalid);
  await expect(code).toHaveAttribute('aria-invalid', 'true');
  await button(page, 'Discard draft').click();
  await expect(code).toHaveValue(/"theme": "neon-circuit"/);
});

test('delivery routes missing narration back to its controls without blocking project downloads', async ({ page }) => {
  const project = createProject({ title: 'Needs local narration' });
  project.lyrics = { ...project.lyrics, source: 'script', lines: [createLine('Keep this scene.', { start: 0, end: 2_000_000 })] };
  project.export.rangeEndUs = 2_000_000;
  project.voiceover = {
    assetId: 'missing-wav', fileName: 'narration.wav', mimeType: 'audio/wav', bytes: 100, contentHash: 'a'.repeat(64),
    sampleRate: 48_000, durationUs: 2_000_000, voiceId: 'en_US-norman-medium', sourceSignature: voiceoverSourceSignature(project.lyrics.lines),
    enabled: true, musicGain: 1, speechGain: 1, createdAt: Date.now()
  };
  await page.goto('/app');
  await page.locator('input[type=file][aria-label="Open project file"]').setInputFiles({
    name: 'narration.vidlyricsproject', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(buildProjectFile(project, [])))
  });
  await expect(page.getByRole('textbox', { name: 'Project title' })).toHaveValue('Needs local narration');
  await step(page, 'Export').click();
  await expect(button(page, 'Render video')).toBeDisabled();
  await expect(button(page, 'Export video')).toBeEnabled(); // opens options even when rendering is blocked
  await expect(button(page, 'Export project (JSON only)')).toBeEnabled();
  await expect(page.getByRole('heading', { name: 'Narration audio is unavailable' })).toBeVisible();

  await button(page, 'Fix narration').click();
  await expect(page.getByRole('region', { name: 'Local TTS voiceover & sync' })).toBeFocused();
  await page.getByRole('checkbox', { name: 'Include voiceover in playback and video export' }).uncheck();
  await step(page, 'Export').click();
  await expect(page.getByRole('heading', { name: 'Narration audio is unavailable' })).toHaveCount(0);
  await expect(page.getByText(/no audio planned/)).toBeVisible();
});
