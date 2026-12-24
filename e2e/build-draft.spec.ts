import { showOtherStarters, openProjectMenu, studioButton } from './helpers/starters';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { presetStorageKey, savePreset } from '../apps/web/src/core/design/savedPresets';
import { createProject } from '../apps/web/src/core/project/factory';
import { encodeWav } from '../apps/web/src/media/export/encoder';
import type { ProjectFile } from '../apps/web/src/core/types';

const workflow = (page: Page) => page.getByRole('region', { name: 'Production workflow' });
const step = (page: Page, name: string) => workflow(page).getByRole('button', { name: new RegExp(`Step [1-5]: ${name}`) });
const button = (page: Page, name: string) => studioButton(page, name);
const build = async (page: Page) => {
  await step(page, 'Create').click();
  await workflow(page).getByRole('button', { name: 'Build draft', exact: true }).click();
  return page.getByRole('dialog', { name: 'Build draft' });
};
const submit = (page: Page) => page.getByRole('dialog', { name: 'Build draft' }).getByRole('button', { name: 'Build draft', exact: true });
const review = async (page: Page, kind: 'Scene boundary review' | 'Word timing review') => {
  await expect(page.getByRole('dialog', { name: 'Build draft' })).toHaveCount(0);
  await expect(step(page, 'Timing')).toHaveAttribute('aria-current', 'step');
  await expect(page.getByRole('region', { name: kind })).toBeFocused();
};

async function wav(name: string, hz: number, seconds = 3) {
  const rate = 24_000;
  const samples = Float32Array.from({ length: rate * seconds }, (_, frame) => Math.sin(frame * hz * 2 * Math.PI / rate) * (frame > rate ? 0.25 : 0.04));
  return { name, mimeType: 'audio/wav', buffer: Buffer.from(await encodeWav(samples, rate, 1).arrayBuffer()) };
}

async function backup(page: Page): Promise<ProjectFile> {
  await step(page, 'Export').click();
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Export project (JSON only)').click()]);
  return JSON.parse(await readFile((await download.path())!, 'utf8'));
}

test('phone: one script build applies artwork, a fitted audio bed and a saved style, then opens review', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const design = createProject().design;
  design.typography.sizeRatio = 0.095;
  await page.addInitScript(({ key, value }) => localStorage.setItem(key, value),
    { key: presetStorageKey, value: JSON.stringify({ version: 1, presets: savePreset([], 'Large type', design) }) });
  await page.goto('/app');
  const dialog = await build(page);
  await expect(dialog.getByRole('radio', { name: /^Script/ })).toBeChecked();
  await dialog.getByLabel('Script text').fill('Look up at the moon. Then watch it rise.');
  await dialog.getByLabel('Background music').setInputFiles(await wav('bed.wav', 130, 9));
  await dialog.getByLabel('Background artwork').setInputFiles({
    name: 'moonbot.png', mimeType: 'image/png', buffer: await readFile('examples/assets/moonbot.png')
  });
  await dialog.getByLabel('Saved style').selectOption('Large type');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await submit(page).click();
  await review(page, 'Scene boundary review');
  await button(page, 'Continue to design').click();
  await button(page, 'Check preview').click();
  await expect(page.getByRole('img', { name: /Composition preview/ })).toBeVisible();
  const { project, assets } = await backup(page);
  expect(project.lyrics.lines.map(line => line.text)).toEqual(['Look up at the moon.', 'Then watch it rise.']);
  expect(project.audio).toBeNull();
  expect(project.voiceover).toBeNull();
  expect(project.design.typography.sizeRatio).toBe(0.095);
  expect(project.design.background.kind).toBe('image');
  expect(project.audioCues).toHaveLength(1);
  expect(project.audioCues[0]).toMatchObject({ fileName: 'bed.wav', role: 'music', startUs: 0, durationUs: project.lyrics.lines.at(-1)?.end });
  expect(assets.map(asset => asset.fileName)).toEqual(expect.arrayContaining(['bed.wav', 'moonbot.png']));
  // The status pill hides on phone widths; the save state still lands on its title.
  await expect(page.locator('.ed-save')).toHaveAttribute('title', /^Saved locally/);
  await page.reload();
  await openProjectMenu(page);
  await button(page, 'Projects').click();
  await page.getByRole('dialog', { name: 'Projects' }).getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('img', { name: /Composition preview/ })).toBeVisible();
  expect((await backup(page)).project.design.background.assetId).toBe(project.design.background.assetId);
});

test('song: timed lyrics and energy-driven direction use the original song and undo together', async ({ page }) => {
  await page.goto('/app');
  await showOtherStarters(page);
  await button(page, 'Start a storyboard').click();
  const dialog = await build(page);
  await expect(dialog.getByRole('radio', { name: /^Current cut/ })).toBeChecked();
  await dialog.getByRole('radio', { name: /^Song/ }).check();
  await dialog.getByLabel('Original song').setInputFiles(await wav('original-song.wav', 220));
  await dialog.getByLabel('Lyric file (optional)', { exact: true }).setInputFiles({
    name: 'two-cues.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,250 --> 00:00:01,250\nOne cue\n\n2\n00:00:01,500 --> 00:00:02,500\nAnother cue')
  });
  await dialog.getByLabel('Scene direction').selectOption('afterglow');
  await expect(submit(page)).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /^Replace the current/ }).check();
  await submit(page).click();
  await review(page, 'Word timing review');
  const { project } = await backup(page);
  expect(project.audio?.fileName).toBe('original-song.wav');
  expect(project.audio?.energyMap?.length).toBeGreaterThan(0);
  expect(project.lyrics.lines.map(line => [line.text, line.start, line.end, line.scene?.background?.kind])).toEqual([
    ['One cue', 250_000, 1_250_000, 'horizon'], ['Another cue', 1_500_000, 2_500_000, 'horizon']
  ]);
  await expect(button(page, 'Undo')).toHaveAttribute('title', 'Build draft');
  await button(page, 'Undo').click();
  const previous = (await backup(page)).project;
  expect(previous.id).toBe(project.id);
  expect(previous.audio).toBeNull();
  expect(previous.lyrics.source).toBe('script');
  expect(previous.lyrics.lines).toHaveLength(1);
  await button(page, 'Redo').click();
  await expect(page.getByText('Audio ready', { exact: true })).toBeVisible();
  expect((await backup(page)).project.lyrics.lines).toEqual(project.lyrics.lines);
});

test('code: a template builds silently; failed and successful layer passes preserve the cut', async ({ page }) => {
  await page.goto('/app');
  const dialog = await build(page);
  await dialog.getByRole('radio', { name: /^Code \/ template/ }).check();
  await dialog.getByLabel('Load a template').selectOption('script-explainer');
  await expect(dialog.getByLabel('Video spec JSON')).toHaveValue(/scn_hook/);
  await submit(page).click();
  await review(page, 'Scene boundary review');
  const { project } = await backup(page);
  expect(project.meta.title).toBe('Video as Code');
  expect(project.lyrics.source).toBe('spec');
  expect(project.lyrics.lines[0]).toMatchObject({ id: 'scn_hook', end: 3_600_000 });
  expect(project.voiceover).toBeNull();

  await build(page);
  await expect(dialog.getByRole('radio', { name: /^Current cut/ })).toBeChecked();
  await dialog.getByLabel('Scene direction').selectOption('editorial');
  await dialog.getByLabel('Background artwork').setInputFiles({ name: 'not-an-image.png', mimeType: 'image/png', buffer: Buffer.from('broken') });
  await submit(page).click();
  await expect(dialog.getByRole('alert')).toContainText('Draft not applied');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  expect((await backup(page)).project).toEqual(project);

  await build(page);
  await dialog.getByLabel('Scene direction').selectOption('editorial');
  await submit(page).click();
  await review(page, 'Scene boundary review');
  const next = (await backup(page)).project;
  expect(next.lyrics.lines.map(line => [line.id, line.text, line.start, line.end, line.words])).toEqual(
    project.lyrics.lines.map(line => [line.id, line.text, line.start, line.end, line.words])
  );
  expect(next.lyrics.lines[0]?.scene?.background?.kind).toBe('gradient');
});

async function modelFixture(page: Page) {
  // Only the workers are replaced. The studio still runs through model
  // selection, source ownership, audio prep, persistence and its undo stack.
  const file = { url: '/models/test.bin', bytes: 1, sha256: 'fixture', contentType: 'application/octet-stream', chunks: [] };
  await page.route('**/models/manifest.json', route => route.fulfill({ json: {
    schemaVersion: 1, bundleId: 'test-model-pack', whisper: { tiny: { ...file, version: 'fixture' } },
    piper: { 'en_US-norman-medium': { version: 'fixture', bytes: 1, onnx: file, config: file, license: file } }, licenses: { whisper: file }
  } }));
}

async function finishWorker(page: Page, channelName: string, outcome: 'ok' | 'error' = 'ok') {
  await page.evaluate(({ channelName, outcome }) => {
    const channel = new BroadcastChannel(channelName);
    channel.postMessage(outcome);
    channel.close();
  }, { channelName, outcome });
}

test('speech: cancel leaves the previous cut, and a retry waits for measured audio before committing', async ({ page }) => {
  await modelFixture(page);
  await page.route(url => url.pathname.endsWith('/voiceover.worker.ts'), route => route.fulfill({ contentType: 'application/javascript', headers: { 'Cross-Origin-Embedder-Policy': 'require-corp' }, body: `
    self.onmessage = ({ data }) => {
      const { id, lines, mode } = data;
      const gate = new BroadcastChannel('test-piper');
      gate.onmessage = () => {
        const cues = lines.map((line, i) => ({ lineId: line.id, startUs: 1000000 * i, endUs: 1000000 * i + 700000 }));
        const durationUs = cues.at(-1).endUs;
        const pcm = new Float32Array(durationUs / 125).fill(0.125);
        postMessage({ type: 'RESULT', id, pcm, sampleRate: 8000, durationUs, cues, lineCount: lines.length }, [pcm.buffer]);
        gate.close();
      };
      postMessage({ type: 'STATUS', id, state: 'SYNTHESIZING', message: 'Test speech waiting · ' + mode });
    };
  ` }));
  await page.goto('/app');
  await showOtherStarters(page);
  await button(page, 'Start a storyboard').click();
  const previous = (await backup(page)).project;
  const dialog = await build(page);
  await dialog.getByRole('radio', { name: /^Script/ }).check();
  await dialog.getByLabel('Script text').fill('Hear the first sentence. Now the second.');
  await dialog.getByLabel('Generate narration locally').check();
  await dialog.getByRole('checkbox', { name: /^Replace the current/ }).check();
  await submit(page).click();
  await expect(dialog.getByRole('status')).toContainText('Test speech waiting · sequential');
  await expect(step(page, 'Create')).toHaveAttribute('aria-current', 'step');
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('status')).toContainText('Build cancelled');
  await finishWorker(page, 'test-piper');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  expect((await backup(page)).project).toEqual(previous);

  await build(page);
  await dialog.getByRole('radio', { name: /^Script/ }).check();
  await dialog.getByLabel('Script text').fill('Hear the first sentence. Now the second.');
  await dialog.getByLabel('Generate narration locally').check();
  await dialog.getByRole('checkbox', { name: /^Replace the current/ }).check();
  await submit(page).click();
  await expect(dialog.getByRole('status')).toContainText('Test speech waiting · sequential');
  await finishWorker(page, 'test-piper');
  await review(page, 'Scene boundary review');
  const { project, assets } = await backup(page);
  expect(project.lyrics.lines.map(line => [line.start, line.end, line.source])).toEqual([[0, 700_000, 'tts'], [1_000_000, 1_700_000, 'tts']]);
  expect(project.voiceover).toMatchObject({ mode: 'sequential', enabled: true, durationUs: 1_700_000 });
  expect(assets.some(asset => asset.id === project.voiceover?.assetId && asset.mimeType === 'audio/wav')).toBe(true);
  await button(page, 'Undo').click();
  expect((await backup(page)).project).toEqual(previous);
});

test('transcription: an error leaves the track unapplied; retry builds lyrics only after Whisper returns', async ({ page }) => {
  await modelFixture(page);
  await page.route(url => url.pathname.endsWith('/transcribe.worker.ts'), route => route.fulfill({ contentType: 'application/javascript', headers: { 'Cross-Origin-Embedder-Policy': 'require-corp' }, body: `
    self.onmessage = ({ data: { id } }) => {
      const gate = new BroadcastChannel('test-whisper');
      gate.onmessage = event => {
        postMessage(event.data === 'error' ? { type: 'ERROR', id, message: 'Test transcription failed' } : {
          type: 'RESULT', id, text: 'Recognized words', language: 'en', segments: [{ text: 'Recognized words', t0: 520, t1: 1620 }]
        });
        gate.close();
      };
      postMessage({ type: 'STATUS', id, state: 'TRANSCRIBING', message: 'Test transcription waiting' });
    };
  ` }));
  await page.goto('/app');
  const dialog = await build(page);
  await dialog.getByRole('radio', { name: /^Song/ }).check();
  await dialog.getByLabel('Original song').setInputFiles(await wav('voice-song.wav', 190));
  await dialog.getByRole('checkbox', { name: 'Use local transcription' }).check();
  await submit(page).click();
  await expect(dialog.getByRole('status')).toContainText('Test transcription waiting');
  await finishWorker(page, 'test-whisper', 'error');
  await expect(dialog.getByRole('alert')).toContainText('Test transcription failed');
  await expect(page.locator('.ed-transport')).toContainText('IDLE');
  await submit(page).click();
  await expect(dialog.getByRole('status')).toContainText('Test transcription waiting');
  await finishWorker(page, 'test-whisper');
  await review(page, 'Word timing review');
  const { project } = await backup(page);
  expect(project.audio?.fileName).toBe('voice-song.wav');
  expect(project.lyrics.source).toBe('asr');
  expect(project.lyrics.lines[0]).toMatchObject({ text: 'Recognized words', start: 520_000, end: 1_620_000 });
});
