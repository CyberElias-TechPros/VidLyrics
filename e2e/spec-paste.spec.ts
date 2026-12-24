import { showOtherStarters, openProjectMenu, studioButton } from './helpers/starters';
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
const example = JSON.parse(readFileSync(new URL('../examples/the-sin-cycle.spec.json', import.meta.url), 'utf8'));

test('compares safe-area renders in the four planned output aspect ratios', async ({ page }) => {
  await page.goto('/app');
  await showOtherStarters(page);
  await studioButton(page, 'Script to video').click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  const trigger = page.getByRole('button', { name: 'Compare aspect ratios' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Aspect-ratio crop check' });
  await expect(dialog).toBeVisible();
  for (const ratio of ['16:9', '9:16', '1:1', '4:5']) {
    await expect(dialog.getByRole('img', { name: `${ratio} output preview with safe-area boundary` })).toBeVisible();
  }
  await expect(dialog.getByText(/does not change your project or export settings/)).toBeVisible();
  for (const [width, height] of [[320, 568], [375, 812], [390, 844], [768, 1024], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    const geometry = await dialog.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      const grid = element.querySelector<HTMLElement>('.ed-crop-grid');
      return {
        left: bounds.left,
        right: bounds.right,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        columns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0
      };
    });
    expect(geometry.left).toBeGreaterThanOrEqual(0);
    expect(geometry.right).toBeLessThanOrEqual(width);
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);
    expect(geometry.columns).toBe(width <= 720 ? 2 : 4);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('keyboard shortcuts dialog traps and restores keyboard focus', async ({ page }) => {
  await page.goto('/app');
  const openButton = page.getByRole('button', { name: 'Keyboard shortcuts' });
  await openButton.click();
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(openButton).toBeFocused();
});

test('paste a chat spec, preview it, undo, reopen and recover from a bad paste', async ({ page }) => {
  await page.goto('/app');
  const button = (name: string) => studioButton(page, name);
  const count = page.getByRole('complementary', { name: 'Inspector' }).getByText('13 scenes', { exact: true });
  const draft = page.locator('#lyric-paste');
  await showOtherStarters(page);
  await button('Script to video').click();
  const legacy = { ...example, voice: { ...example.voice, voiceId: 'en_US-ryan-medium' } };
  const escaped = JSON.stringify(legacy, null, 2).replace(/[\[\]_]/g, '\\$&');
  await draft.fill('```json\n' + escaped + '\n```');
  await button('Apply video spec').click();
  await expect(count).toBeVisible();
  // Before any play or scrub, the first paused frame must already contain its
  // light title text, not a black canvas cleared by a late resize effect.
  const preview = page.locator('canvas.ed-preview-canvas');
  await expect.poll(() => preview.evaluate((canvas: HTMLCanvasElement) => {
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let light = 0;
    for (let i = 0; i < pixels.length; i += 16) if (pixels[i] > 180 && pixels[i + 1] > 180) light++;
    return light;
  })).toBeGreaterThan(500);
  await expect(page.getByRole('textbox', { name: 'Project title' })).toHaveValue(example.title);
  await expect(page.getByRole('combobox', { name: 'Voice', exact: true })).toHaveValue(legacy.voice.voiceId);
  await button('Undo').click();
  await expect(page.getByRole('complementary', { name: 'Inspector' }).getByText('0 scenes', { exact: true })).toBeVisible();
  await button('Redo').click();
  await expect(count).toBeVisible();
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible();
  await page.reload();
  await openProjectMenu(page);
  await button('Projects').click();
  await page.getByRole('dialog', { name: 'Projects' }).getByRole('button', { name: 'Open', exact: true }).click();
  await expect(count).toBeVisible();
  if (!await draft.isVisible()) await button('Paste script / lyrics').click();
  const broken = '{"kind":"vidlyrics.spec","scenes":[';
  await draft.fill(broken);
  await button('Apply & narrate').click();
  await expect(page.getByText('Invalid video spec', { exact: true })).toBeVisible();
  await expect(draft).toHaveValue(broken);
  await expect(count).toBeVisible();
});

test('reviews scene pauses and overlaps without rewriting timing, with undoable explicit fade marking', async ({ page }) => {
  await page.goto('/app');
  await showOtherStarters(page);
  await studioButton(page, 'Script to video').click();
  await page.locator('#lyric-paste').fill(JSON.stringify({
    title: 'Scene boundary review',
    scenes: [
      { id: 'first', text: 'First scene', start: 0, end: 3 },
      { id: 'second', text: 'Second overlapping scene', start: 2.5, end: 4 },
      { id: 'third', text: 'Scene after a pause', start: 6, end: 7 }
    ]
  }));
  await page.getByRole('button', { name: 'Apply video spec' }).click();
  await page.getByRole('button', { name: 'Storyboard', exact: true }).click();
  const review = page.getByRole('region', { name: 'Scene boundary review' });
  await expect(review.getByText(/overlap by 0.50s without an explicit scene transition/)).toBeVisible();
  await expect(review.getByText(/Pause of 2.00s/)).toBeVisible();
  await review.getByRole('button', { name: 'Mark fade' }).click();
  await expect(review.getByText(/incoming scene declares fade/)).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(review.getByText(/without an explicit scene transition/)).toBeVisible();
});

test('clamps an invalid word cue only on request and restores it with undo', async ({ page }) => {
  await page.goto('/app');
  await showOtherStarters(page);
  await studioButton(page, 'Script to video').click();
  await page.locator('#lyric-paste').fill(JSON.stringify({
    title: 'Cue bounds repair',
    scenes: [{ id: 'cue-scene', text: 'A cue outside its scene', start: 0, end: 3 }]
  }));
  await page.getByRole('button', { name: 'Apply video spec' }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export project (JSON only)', exact: true }).click();
  const download = await downloadPromise;
  const projectFile = JSON.parse(readFileSync(await download.path(), 'utf8')) as {
    project: { lyrics: { lines: Array<{ start: number; end: number; words: Array<{ start: number; end: number }> }> } }
  };
  const line = projectFile.project.lyrics.lines[0]!;
  line.words[0]!.start = line.end - 100_000;
  line.words[0]!.end = line.end + 100_000;
  await page.locator('input[type=file][aria-label="Open project file"]').setInputFiles({
    name: 'cue-bounds-repair.vidlyricsproject',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(projectFile))
  });
  await page.getByRole('button', { name: 'Script and lyrics' }).click();
  await page.getByRole('button', { name: 'Storyboard', exact: true }).click();
  const review = page.getByRole('region', { name: 'Scene boundary review' });
  const clampButton = review.getByRole('button', { name: 'Clamp invalid word cues: A cue outside its scene' });
  await expect(clampButton).toBeEnabled();
  await clampButton.click();
  await expect(review.getByRole('button', { name: 'Clamp invalid word cues: A cue outside its scene' })).toHaveCount(0);
  await expect(page.getByText('Word cue bounds repaired', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(review.getByRole('button', { name: 'Clamp invalid word cues: A cue outside its scene' })).toBeVisible();
});

test('sets a per-scene background through the visual scene controls', async ({ page }) => {
  await page.goto('/app');
  await showOtherStarters(page);
  await studioButton(page, 'Script to video').click();
  await page.locator('#lyric-paste').fill(JSON.stringify({
    title: 'Scene background check',
    scenes: [{ id: 'location', text: 'A new location', start: 0, end: 3 }]
  }));
  await page.getByRole('button', { name: 'Apply video spec' }).click();
  await page.getByRole('button', { name: /^Layout:/ }).click();
  await page.getByRole('combobox', { name: 'Scene background' }).selectOption('horizon');
  await expect(page.getByRole('combobox', { name: 'Scene background' })).toHaveValue('horizon');
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible();
  const background = await page.evaluate(() => new Promise<string>((resolve, reject) => {
    const request = indexedDB.open('vidlyrics');
    request.onsuccess = () => {
      const db = request.result;
      const read = db.transaction('projects', 'readonly').objectStore('projects').getAll();
      read.onsuccess = () => {
        const entry = read.result.find((item: { project?: { meta?: { title?: string } } }) => item.project?.meta?.title === 'Scene background check');
        const scene = entry?.project?.lyrics?.lines?.[0]?.scene;
        resolve(scene?.background?.kind ?? '');
        db.close();
      };
      read.onerror = () => { db.close(); reject(read.error); };
    };
    request.onerror = () => reject(request.error);
  }));
  expect(background).toBe('horizon');
});

test('stores a cartoon sprite locally and restores its placement after reopening the project', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/app');
  await showOtherStarters(page);
  await studioButton(page, 'Script to video').click();
  await page.locator('#lyric-paste').fill(JSON.stringify({
    title: 'Sprite persistence check',
    scenes: [{ id: 'sprite_scene', text: 'A character enters the story.', duration: 3 }]
  }));
  await page.getByRole('button', { name: 'Apply video spec' }).click();
  await page.getByRole('button', { name: 'Storyboard', exact: true }).click();
  await page.getByRole('button', { name: 'Select scene 1: A character enters the story.' }).click();
  await page.getByRole('button', { name: 'Add image', exact: true }).click();
  await page.getByLabel('Add character or prop image')
    .setInputFiles('apps/web/public/icon-192.png');
  await expect(page.getByText(/Sprite 1 · icon-192.png/)).toBeVisible();
  await page.getByRole('button', { name: 'Use existing art', exact: true }).click();
  await page.getByRole('button', { name: 'Save preset', exact: true }).click();
  await page.getByRole('textbox', { name: 'Preset name: icon-192' }).fill('Moonbot');
  await page.getByRole('textbox', { name: 'Preset name: icon-192' }).press('Tab');
  await page.getByText('License / source · Moonbot', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Provenance or license note for Moonbot' }).fill('CC0 test artwork');
  await page.getByRole('button', { name: 'Add scene', exact: true }).click();
  await page.getByRole('button', { name: 'Add to scene', exact: true }).click();
  await expect(page.getByText(/Sprite 1 · icon-192.png/)).toBeVisible();
  await page.getByRole('combobox', { name: 'Sprite 1 whole-image action' }).selectOption('jump');
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible();

  const stored = await page.evaluate(() => new Promise<{ assetId: string; reusedAssetId: string; reusedAction: string; presetAssetId: string; presetName: string; presetProvenance: string; payloadBytes: number }>((resolve, reject) => {
    const request = indexedDB.open('vidlyrics');
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(['projects', 'assets'], 'readonly');
      const projects = tx.objectStore('projects').getAll();
      projects.onsuccess = () => {
        const entry = projects.result.find((item: { project?: { meta?: { title?: string } } }) => item.project?.meta?.title === 'Sprite persistence check');
        const sprite = entry?.project?.lyrics?.lines?.[0]?.scene?.sprites?.[0];
        const reusedSprite = entry?.project?.lyrics?.lines?.[1]?.scene?.sprites?.[0];
        const preset = entry?.project?.characters?.[0];
        if (!sprite?.assetId || !reusedSprite?.assetId || !preset?.assetId) { db.close(); reject(new Error('Sprite placements or reusable preset were not saved in the project record.')); return; }
        const asset = tx.objectStore('assets').get(sprite.assetId);
        asset.onsuccess = () => {
          const payload = asset.result?.payload as Blob | undefined;
          resolve({ assetId: sprite.assetId, reusedAssetId: reusedSprite.assetId, reusedAction: reusedSprite.action ?? 'none', presetAssetId: preset.assetId, presetName: preset.name, presetProvenance: preset.provenance ?? '', payloadBytes: payload?.size ?? 0 });
          db.close();
        };
        asset.onerror = () => { db.close(); reject(asset.error); };
      };
      projects.onerror = () => { db.close(); reject(projects.error); };
    };
    request.onerror = () => reject(request.error);
  }));
  expect(stored.assetId).toMatch(/^img_/);
  expect(stored.reusedAssetId).toBe(stored.assetId);
  expect(stored.reusedAction).toBe('jump');
  expect(stored.presetAssetId).toBe(stored.assetId);
  expect(stored.presetName).toBe('Moonbot');
  expect(stored.presetProvenance).toBe('CC0 test artwork');
  expect(stored.payloadBytes).toBeGreaterThan(0);

  await test.step('reopen project and verify restored sprite placement', async () => {
    await page.reload();
    await openProjectMenu(page);
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    await page.getByRole('dialog', { name: 'Projects' }).getByRole('button', { name: 'Open', exact: true }).click();
    await page.getByRole('tab', { name: 'script', exact: true }).click();
    await page.getByRole('button', { name: 'Storyboard', exact: true }).click();
    await page.getByRole('button', { name: 'Select scene 1: A character enters the story.' }).click();
    await expect(page.getByRole('button', { name: 'Collapse', exact: true })).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByText(/Sprite 1 · icon-192.png/)).toBeVisible();
    const presets = page.getByRole('region', { name: 'Reusable character presets' });
    const removePreset = page.getByRole('button', { name: 'Remove Moonbot preset' });
    let firstConfirmMessage = '';
    page.once('dialog', async dialog => {
      firstConfirmMessage = dialog.message();
      await dialog.dismiss();
    });
    await removePreset.click();
    expect(firstConfirmMessage).toContain('2 scene placements remain');
    await expect(presets).toBeVisible();
    page.once('dialog', dialog => dialog.accept());
    await removePreset.click();
    await expect(presets).toBeHidden();
    await expect(page.getByText(/Sprite 1 · icon-192.png/)).toBeVisible();
  });
});

test('opens the licensed Moonbot sample after importing its content-addressed artwork', async ({ page }) => {
  await page.goto('/app');
  await showOtherStarters(page);
  await studioButton(page, 'Script to video').click();
  await page.locator('#lyric-paste').fill(JSON.stringify({
    title: 'Temporary art import scene',
    scenes: [{ id: 'asset-holder', text: 'Temporary holder', start: 0, end: 3 }]
  }));
  await page.getByRole('button', { name: 'Apply video spec' }).click();
  await page.getByRole('button', { name: 'Storyboard', exact: true }).click();
  await page.getByRole('button', { name: 'Select scene 1: Temporary holder' }).click();
  await page.getByRole('button', { name: 'Add image', exact: true }).click();
  await page.getByLabel('Add character or prop image').setInputFiles('examples/assets/moonbot.png');
  await expect(page.getByText(/Sprite 1 · moonbot.png/)).toBeVisible();

  await page.locator('input[type=file][aria-label="Open project file"]')
    .setInputFiles('examples/moonbot-explainer.vidlyricsproject');
  await expect(page.getByRole('textbox', { name: 'Project title' })).toHaveValue('Moonbot and the Little Moon Seed');
  await page.getByRole('button', { name: 'Select scene 1: Meet Moonbot, a curious little explorer.' }).click();
  await expect(page.getByText(/Sprite 1 · moonbot.png/)).toBeVisible();
  await expect(page.getByText('Project opened', { exact: true })).toBeVisible();
});

test('trims the focused timeline scene from the keyboard by frame and supports undo', async ({ page }) => {
  await page.goto('/app');
  await showOtherStarters(page);
  await studioButton(page, 'Script to video').click();
  await page.locator('#lyric-paste').fill(JSON.stringify({
    title: 'Keyboard timeline trim',
    scenes: [{ id: 'keyboard_trim', text: 'Keyboard trim beat', start: 1, end: 4 }]
  }));
  await page.getByRole('button', { name: 'Apply video spec' }).click();
  await expect(page.getByText(/Alt\+.*trims the start/)).toBeVisible();

  const readTiming = () => page.evaluate(() => new Promise<{ start: number; end: number }>((resolve, reject) => {
    const request = indexedDB.open('vidlyrics');
    request.onsuccess = () => {
      const db = request.result;
      const read = db.transaction('projects', 'readonly').objectStore('projects').getAll();
      read.onsuccess = () => {
        const entry = read.result.find((item: { project?: { meta?: { title?: string } } }) => item.project?.meta?.title === 'Keyboard timeline trim');
        const line = entry?.project?.lyrics?.lines?.find((item: { id: string }) => item.id === 'keyboard_trim');
        if (!line) { db.close(); reject(new Error('The timeline scene was not saved.')); return; }
        resolve({ start: line.start, end: line.end });
        db.close();
      };
      read.onerror = () => { db.close(); reject(read.error); };
    };
    request.onerror = () => reject(request.error);
  }));

  const frameUs = Math.round(1_000_000 / 30);
  const block = page.locator('.ed-timeline .ed-block[aria-label^="Keyboard trim beat"]');
  await block.focus();
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(readTiming).toEqual({ start: 1_000_000 + frameUs, end: 4_000_000 });
  await block.focus();
  await page.keyboard.press('Alt+Shift+ArrowLeft');
  await expect.poll(readTiming).toEqual({ start: 1_000_000 + frameUs, end: 4_000_000 - frameUs });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(readTiming).toEqual({ start: 1_000_000 + frameUs, end: 4_000_000 });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(readTiming).toEqual({ start: 1_000_000, end: 4_000_000 });
});

test('reorders timed storyboard scenes and preserves durations with undo support', async ({ page }) => {
  await page.goto('/app');
  await showOtherStarters(page);
  await studioButton(page, 'Script to video').click();
  await page.locator('#lyric-paste').fill(JSON.stringify({
    title: 'Storyboard reorder check',
    scenes: [
      { id: 'one', text: 'First shot', start: 0, end: 2 },
      { id: 'two', text: 'Second shot', start: 2, end: 5 },
      { id: 'three', text: 'Third shot', start: 5, end: 6 }
    ]
  }));
  await page.getByRole('button', { name: 'Apply video spec' }).click();
  await page.getByRole('button', { name: 'Move scene earlier: Third shot' }).click();
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible();
  const timings = await page.evaluate(() => new Promise<Array<{ text: string; start: number; end: number }>>((resolve, reject) => {
    const request = indexedDB.open('vidlyrics');
    request.onsuccess = () => {
      const db = request.result;
      const read = db.transaction('projects', 'readonly').objectStore('projects').getAll();
      read.onsuccess = () => {
        const entry = read.result.find((item: { project?: { meta?: { title?: string } } }) => item.project?.meta?.title === 'Storyboard reorder check');
        const lines = entry?.project?.lyrics?.lines ?? [];
        resolve(lines.map((line: { text: string; start: number; end: number }) => ({ text: line.text, start: line.start, end: line.end })).sort((a: { start: number }, b: { start: number }) => a.start - b.start));
        db.close();
      };
      read.onerror = () => { db.close(); reject(read.error); };
    };
    request.onerror = () => reject(request.error);
  }));
  expect(timings.map(cue => cue.text)).toEqual(['First shot', 'Third shot', 'Second shot']);
  expect(timings.map(cue => [cue.start, cue.end])).toEqual([[0, 2_000_000], [2_000_000, 3_000_000], [3_000_000, 6_000_000]]);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible();
  const restored = await page.evaluate(() => new Promise<Array<{ text: string; start: number }>>((resolve, reject) => {
    const request = indexedDB.open('vidlyrics');
    request.onsuccess = () => {
      const db = request.result;
      const read = db.transaction('projects', 'readonly').objectStore('projects').getAll();
      read.onsuccess = () => {
        const entry = read.result.find((item: { project?: { meta?: { title?: string } } }) => item.project?.meta?.title === 'Storyboard reorder check');
        resolve((entry?.project?.lyrics?.lines ?? []).map((line: { text: string; start: number }) => ({ text: line.text, start: line.start })).sort((a: { start: number }, b: { start: number }) => a.start - b.start));
        db.close();
      };
      read.onerror = () => { db.close(); reject(read.error); };
    };
    request.onerror = () => reject(request.error);
  }));
  expect(restored.map(cue => cue.text)).toEqual(['First shot', 'Second shot', 'Third shot']);

  await page.getByRole('button', { name: 'Storyboard', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Frame preview for First shot at 00:00' })).toBeVisible();
  const firstDuration = page.getByRole('spinbutton', { name: 'Scene duration in seconds: First shot' });
  await firstDuration.fill('1.5');
  await firstDuration.press('Enter');
  await page.getByRole('combobox', { name: 'Scene transition: First shot' }).selectOption('wipe');
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible();
  const cardEdits = await page.evaluate(() => new Promise<{ end: number; transition: string }>((resolve, reject) => {
    const request = indexedDB.open('vidlyrics');
    request.onsuccess = () => {
      const db = request.result;
      const read = db.transaction('projects', 'readonly').objectStore('projects').getAll();
      read.onsuccess = () => {
        const entry = read.result.find((item: { project?: { meta?: { title?: string } } }) => item.project?.meta?.title === 'Storyboard reorder check');
        const first = entry?.project?.lyrics?.lines?.find((line: { text: string }) => line.text === 'First shot');
        resolve({ end: first?.end ?? -1, transition: first?.scene?.transition ?? '' });
        db.close();
      };
      read.onerror = () => { db.close(); reject(read.error); };
    };
    request.onerror = () => reject(request.error);
  }));
  expect(cardEdits).toEqual({ end: 1_500_000, transition: 'wipe' });

  await page.getByRole('button', { name: 'Duplicate scene: First shot' }).click();
  const duplicateDurations = page.getByRole('spinbutton', { name: 'Scene duration in seconds: First shot' });
  await expect(duplicateDurations).toHaveCount(2);
  await page.getByRole('button', { name: 'Delete scene: First shot' }).last().click();
  await expect(duplicateDurations).toHaveCount(1);
  const deletionToast = page.locator('.ed-toast').filter({ hasText: '1 scene deleted' });
  await deletionToast.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(duplicateDurations).toHaveCount(2);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(duplicateDurations).toHaveCount(1);
});

test('exports and reopens a reordered storyboard project without changing scene IDs or timing order', async ({ page }) => {
  await page.goto('/app');
  await showOtherStarters(page);
  await studioButton(page, 'Script to video').click();
  await page.locator('#lyric-paste').fill(JSON.stringify({
    title: 'Project scene-order round trip',
    scenes: [
      { id: 'opening', text: 'Opening scene', start: 0, end: 2 },
      { id: 'middle', text: 'Middle scene', start: 2.5, end: 4 },
      { id: 'closing', text: 'Closing scene', start: 5, end: 6 }
    ]
  }));
  await page.getByRole('button', { name: 'Apply video spec' }).click();
  await page.getByRole('button', { name: 'Move scene earlier: Closing scene' }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export project (JSON only)', exact: true }).click();
  const download = await downloadPromise;
  const projectText = readFileSync(await download.path(), 'utf8');
  const file = JSON.parse(projectText) as { project: { lyrics: { lines: Array<{ id: string; text: string; start: number; end: number }> } } };
  const timeline = [...file.project.lyrics.lines].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  expect(timeline.map(line => line.text)).toEqual(['Opening scene', 'Closing scene', 'Middle scene']);
  const exportedIds = timeline.map(line => line.id);
  expect(timeline.map(line => [line.start, line.end])).toEqual([[0, 2_000_000], [2_500_000, 3_500_000], [4_500_000, 6_000_000]]);

  await page.locator('input[type=file][aria-label="Open project file"]').setInputFiles({
    name: download.suggestedFilename(),
    mimeType: 'application/json',
    buffer: Buffer.from(projectText)
  });
  await expect(page.getByRole('textbox', { name: 'Project title' })).toHaveValue('Project scene-order round trip');
  await expect(page.getByText('Project opened', { exact: true })).toBeVisible();
  const savedIds = await page.evaluate(() => new Promise<string[]>((resolve, reject) => {
    const request = indexedDB.open('vidlyrics');
    request.onsuccess = () => {
      const db = request.result;
      const read = db.transaction('projects', 'readonly').objectStore('projects').getAll();
      read.onsuccess = () => {
        const entry = read.result.find((item: { project?: { meta?: { title?: string } } }) => item.project?.meta?.title === 'Project scene-order round trip');
        const lines = entry?.project?.lyrics?.lines ?? [];
        resolve([...lines].sort((a: { start: number }, b: { start: number }) => a.start - b.start).map((line: { id: string }) => line.id));
        db.close();
      };
      read.onerror = () => { db.close(); reject(read.error); };
    };
    request.onerror = () => reject(request.error);
  }));
  expect(savedIds).toEqual(exportedIds);
});

test('exports a pasted portrait scene and outro as an MP4 without an audio track', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/app');
  await showOtherStarters(page);
  await studioButton(page, 'Script to video').click();
  await page.locator('#lyric-paste').fill(JSON.stringify({
    aspect: 'custom', customSize: { width: 320, height: 568 }, fps: 12, codec: 'vp9',
    scenes: [{ layout: 'quote', text: 'A visible quotation.', kicker: 'VERSE', duration: 1 }],
    outro: { title: 'Walk in Grace', subtitle: example.outro.subtitle, duration: 1 }
  }));
  await page.getByRole('button', { name: 'Apply video spec' }).click();
  await page.getByRole('button', { name: 'Storyboard', exact: true }).click();
  await page.getByRole('button', { name: 'Select scene 1: A visible quotation.' }).click();
  await page.getByRole('button', { name: 'Add image', exact: true }).click();
  await page.getByLabel('Add character or prop image').setInputFiles('examples/assets/moonbot.png');
  await expect(page.getByText(/Sprite 1 · moonbot.png/)).toBeVisible();
  await page.getByRole('tab', { name: 'export', exact: true }).click();
  await page.getByRole('button', { name: 'Export video', exact: true }).click();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Render video', exact: true }).click()
  ]);
  expect(file.suggestedFilename()).toMatch(/\.mp4$/);
  const data = readFileSync((await file.path())!);
  expect(data.toString('ascii', 4, 8)).toBe('ftyp');
  expect(data.includes(Buffer.from('mdat'))).toBe(true);

  const player = await page.context().newPage();
  await player.setContent('<input type="file"><video muted playsinline></video>');
  await player.locator('input').setInputFiles((await file.path())!);
  const frame = await player.evaluate(async () => {
    const video = document.querySelector('video')!;
    const file = document.querySelector('input')!.files![0]!;
    const objectUrl = URL.createObjectURL(file);
    const metadata = new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('The exported MP4 could not be decoded by this browser.'));
    });
    video.src = objectUrl;
    await metadata;
    video.currentTime = 0.5;
    await new Promise<void>(resolve => { video.onseeked = () => resolve(); });
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(video, 0, 0);
    const pixels = context.getImageData(100, 320, 120, 180).data;
    let warmSpritePixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i]! > 175 && pixels[i + 1]! > 100 && pixels[i + 2]! < 130) warmSpritePixels += 1;
    }
    URL.revokeObjectURL(objectUrl);
    return { width: video.videoWidth, height: video.videoHeight, warmSpritePixels };
  });
  expect(frame).toMatchObject({ width: 320, height: 568 });
  expect(frame.warmSpritePixels).toBeGreaterThan(100);
});


test('Code panel retains an unapplied draft when clicking Apply with Live off', async ({ page }) => {
  await page.goto('/app?panel=code');
  await page.getByRole('checkbox', { name: 'Live', exact: true }).uncheck();
  const editor = page.getByLabel('Declarative video JSON specification');
  await editor.fill('```json\n' + JSON.stringify(example) + '\n```');
  await page.getByRole('button', { name: 'Apply spec', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Project title' })).toHaveValue(example.title);
});

test('imported audio cues appear as timeline clips with keyboard move and trim editing', async ({ page }) => {
  await page.goto('/app');
  // Audio layer moved into the universal Add menu.
  const add = page.locator('.ed-add-menu');
  await add.locator('summary').click();
  await add.getByRole('button', { name: 'Audio layer' }).click();
  await page.locator('input[accept^="audio/*,application/octet-stream"]').setInputFiles('apps/web/tests/fixtures/audio/alac24-mono.m4a');
  const lane = page.getByRole('group', { name: 'Audio cue clips' });
  const clip = lane.getByRole('button', { name: /sfx audio clip alac24-mono\.m4a/ });
  await expect(clip).toBeVisible();
  const originalLeft = await clip.evaluate(element => Number.parseFloat(getComputedStyle(element).left));
  const originalWidth = await clip.evaluate(element => Number.parseFloat(getComputedStyle(element).width));
  await clip.focus();
  await clip.press('ArrowRight');
  await expect.poll(() => clip.evaluate(element => Number.parseFloat(getComputedStyle(element).left))).toBeGreaterThan(originalLeft);
  await clip.press('Alt+ArrowRight');
  await expect.poll(() => clip.evaluate(element => Number.parseFloat(getComputedStyle(element).width))).toBeLessThan(originalWidth);
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Solo music bus' }).click();
  await expect(clip).toHaveAttribute('data-enabled', 'false');
  await page.getByRole('button', { name: 'Unsolo music bus' }).click();
  await expect(clip).toHaveAttribute('data-enabled', 'true');
  await expect(page.getByRole('slider', { name: 'Music duck amount' })).toHaveValue('0.35');
  await page.getByRole('spinbutton', { name: 'Attack (seconds)' }).fill('0.2');
  await expect(page.getByRole('spinbutton', { name: 'Attack (seconds)' })).toHaveValue('0.2');
});

test('an imported track and its waveform are saved separately and reopen without relinking', async ({ page }) => {
  await page.goto('/app');
  await page.locator('input[type=file][accept^="audio/*,video/*"]').setInputFiles('apps/web/tests/fixtures/audio/alac24-mono.m4a');
  await expect(page.getByText('Audio ready', { exact: true })).toBeVisible();
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible();
  const records = await page.evaluate(() => new Promise<string[]>((resolve, reject) => {
    const req = indexedDB.open('vidlyrics');
    req.onsuccess = () => {
      const db = req.result;
      const read = db.transaction('assets').objectStore('assets').getAllKeys();
      read.onsuccess = () => { resolve(read.result.map(String)); db.close(); };
      read.onerror = () => reject(read.error);
    };
    req.onerror = () => reject(req.error);
  }));
  expect(records.some(id => id.startsWith('aud_'))).toBe(true);
  expect(records.some(id => id.startsWith('pk_'))).toBe(true);
  await page.reload();
  await openProjectMenu(page);
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await page.getByRole('dialog', { name: 'Projects' }).getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByText('Audio ready', { exact: true })).toBeVisible();
});
