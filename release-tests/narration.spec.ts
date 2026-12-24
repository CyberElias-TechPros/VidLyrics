import { showOtherStarters, openProjectMenu, studioButton } from '../e2e/helpers/starters';
import { expect, test, type Page } from '@playwright/test';

test('default Norman and LJSpeech dialogue survives reopen and is audible inside the exported MP4', async ({ page }, info) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const ready = page.getByRole('heading', { name: 'Voiceover ready' });
  await page.goto('/app');
  await showOtherStarters(page);
  await studioButton(page, 'Script to video').click();
  await page.locator('#lyric-paste').fill(JSON.stringify({
    title: 'Narration release check', aspect: 'custom', customSize: { width: 320, height: 568 },
    fps: 12,
    scenes: [
      { text: 'The turning point', narration: 'The verdict does not have to define you.' },
      { speaker: 'B', layout: 'quote', kicker: 'YOUR NEXT STEP', text: 'Walk in grace.', narration: 'Take the next faithful step.' }
    ], outro: { title: 'Walk in Grace', subtitle: 'Thanks for watching.', duration: 2.5 }
  }));
  await button('Apply & narrate').click();
  // Surface model/storage errors immediately instead of waiting out a timeout.
  await expect(ready.or(page.locator('.ed-generation-error')).first()).toBeVisible({ timeout: 120_000 });
  await expect(ready).toBeVisible();
  await expect(page.getByText(/Generated with en_US-norman-medium \+ en_US-ljspeech-medium/)).toBeVisible();
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible();
  await page.reload();
  await openProjectMenu(page);
  await button('Projects').click();
  await page.getByRole('dialog', { name: 'Projects' }).getByRole('button', { name: 'Open', exact: true }).click();
  await expect(ready).toBeVisible();
  // The WAV control lives in the script panel; Export video switches to the export
  // panel (which unmounts it), so save the restored WAV before leaving this tab.
  const [wav] = await Promise.all([page.waitForEvent('download'), button('Download WAV').click()]);
  await button('Export video').click();
  const [file] = await Promise.all([page.waitForEvent('download'), button('Render video').click()]);
  expect(file.suggestedFilename()).toMatch(/\.mp4$/);

  await page.getByRole('tab',{name:'export',exact:true}).click();
  const [project] = await Promise.all([page.waitForEvent('download'), button('Export project (JSON only)').click()]);
  await wav.saveAs(info.outputPath('narration.wav'));
  await project.saveAs(info.outputPath('narration.vidlyricsproject'));
  // A restored WAV must have the exact content hash referenced by the project.
  const { readFile } = await import('node:fs/promises');
  const { createHash } = await import('node:crypto');
  expect(createHash('sha256').update(await readFile(info.outputPath('narration.wav'))).digest('hex')).toBe(JSON.parse(await readFile(info.outputPath('narration.vidlyricsproject'),'utf8')).project.voiceover.contentHash);

  // Decode the actual download in a browser, independently of editor state.
  const player = await page.context().newPage();
  await player.goto('/');
  await player.setContent('<input type="file"/><video muted></video>');
  await player.locator('input').setInputFiles((await file.path())!);
  const stats = await player.evaluate(async () => {
    const file = document.querySelector('input')!.files![0]!;
    const ctx = new AudioContext();
    const audio = await ctx.decodeAudioData(await file.arrayBuffer());
    const pcm = audio.getChannelData(0);
    let peak = 0;
    for (const s of pcm) peak = Math.max(peak, Math.abs(s));
    await ctx.close();
    const video = document.querySelector('video')!;
    const url = URL.createObjectURL(file);
    try {
      const loaded = new Promise<void>((ok, fail) => { video.onloadedmetadata = () => ok(); video.onerror = fail; });
      video.src = url;
      await loaded;
      const seeked = new Promise<void>(ok => { video.onseeked = () => ok(); });
      video.currentTime = video.duration - 1.25;
      await seeked;
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      const draw = canvas.getContext('2d')!;
      draw.drawImage(video, 0, 0);
      const { data } = draw.getImageData(0, 0, canvas.width, canvas.height);
      let bright = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 170 && data[i + 1] > 170) bright++;
      return { peak, bright, audioDuration: audio.duration, videoDuration: video.duration };
    } finally { URL.revokeObjectURL(url); }
  });
  expect(stats.peak).toBeGreaterThan(0.02);
  expect(stats.videoDuration).toBeGreaterThan(3);
  expect(Math.abs(stats.audioDuration - stats.videoDuration)).toBeLessThan(0.15);
  expect(stats.bright).toBeGreaterThan(100);
});

test('build and narrate generates speech directly from a plain script', async ({ page }) => {
  await page.goto('/app');
  await showOtherStarters(page);
  await studioButton(page, 'Script to video').click();
  await page.locator('#lyric-paste').fill('One voice and no microphone. Each scene gets its own timing.');
  await page.getByRole('button', { name: 'Build & narrate', exact: true }).click();
  const ready = page.getByRole('heading', { name: 'Voiceover ready' });
  await expect(ready.or(page.locator('.ed-generation-error')).first()).toBeVisible({ timeout: 120_000 });
  await expect(ready).toBeVisible();
  await expect(page.getByText(/Generated with en_US-norman-medium/)).toBeVisible();
});

async function openDraftBuilder(page: Page) {
  const workflow = page.getByRole('region', { name: 'Production workflow' });
  await workflow.getByRole('button', { name: 'Step 1: Create' }).click();
  await workflow.getByRole('button', { name: 'Build draft', exact: true }).click();
  return page.getByRole('dialog', { name: 'Build draft' });
}

test('real speech from Build draft can be transcribed into an editable lyric cut', async ({ page, context }) => {
  await page.goto('/app');
  const script = await openDraftBuilder(page);
  await script.getByLabel('Script text').fill('Welcome to the studio. Today we are making a video about music.');
  await script.getByLabel('Generate narration locally').check();
  await script.getByRole('button', { name: 'Build draft', exact: true }).click();
  const ready = page.getByRole('heading', { name: 'Voiceover ready' });
  await expect(ready.or(script.getByRole('alert')).first()).toBeVisible({ timeout: 120_000 });
  await expect(ready).toBeVisible();
  const download = page.getByRole('button', { name: 'Download WAV', exact: true });
  const [wav] = await Promise.all([page.waitForEvent('download'), download.click()]);
  const { readFile } = await import('node:fs/promises');
  const song = await context.newPage();
  await song.goto('/app');
  await song.locator('input[type=file][accept^="audio/*,video/*"]').setInputFiles({
    name: 'spoken-word.wav', mimeType: 'audio/wav', buffer: await readFile((await wav.path())!)
  });
  await expect(song.getByText('Audio ready', { exact: true })).toBeVisible();
  // Exercise the direct transcript review as well as the combined build.
  await song.getByRole('button', { name: 'Transcribe audio', exact: true }).click();
  const accept = song.getByRole('button', { name: 'Use generated subtitles' });
  await expect(accept.or(song.locator('.ed-generation-error')).first()).toBeVisible({ timeout: 120_000 });
  await expect(song.locator('.ed-generated-lines').filter({ hasText: /studio|music|video/i })).toBeVisible();
  await accept.click();
  await expect(song.getByRole('button', { name: 'Review uncertain timings' })).toBeEnabled();
  await song.getByRole('button', { name: 'Undo', exact: true }).click();
  const builder = await openDraftBuilder(song);
  await builder.getByLabel('Use local transcription').check();
  await builder.getByLabel('Scene direction').selectOption('afterglow');
  await builder.getByRole('button', { name: 'Build draft', exact: true }).click();
  const review = song.getByRole('region', { name: 'Word timing review' });
  await expect(review.or(builder.getByRole('alert')).first()).toBeVisible({ timeout: 120_000 });
  await expect(review).toBeFocused();
  await song.getByRole('tab', { name: 'export', exact: true }).click();
  const [draft] = await Promise.all([song.waitForEvent('download'), song.getByRole('button', { name: 'Export project (JSON only)', exact: true }).click()]);
  const json = JSON.parse(await readFile((await draft.path())!, 'utf8'));
  expect(json.project.lyrics.lines.some((line: { text: string }) => /studio|music|video/i.test(line.text))).toBe(true);
  expect(json.project.lyrics.lines[0].scene.background.kind).toBe('horizon');
});

// Console/pageerror trail: CSP blocks and worker crashes print here first,
// and runner log archives expire — mirror the tail into CI annotations.
const consoleTrail: string[] = [];
test.beforeEach(async ({ page }) => {
  consoleTrail.length = 0;
  page.on('console', (message) => {
    if (consoleTrail.length < 300) consoleTrail.push(`${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => consoleTrail.push(`pageerror: ${error.message}`));
});

// Keep the visible failure stage in CI annotations even when runner log archives expire.
test.afterEach(async ({context}, info) => {
  if (info.status === info.expectedStatus) return;
  const states = await Promise.all(context.pages().map(p => p.locator('.ed-generation-error, [role="status"], .ed-banner h3').allTextContents().catch(()=>[])));
  const diagnostic = `${info.title}: ${info.error?.message ?? info.status} Visible states: ${states.flat().join('; ')} Console: ${consoleTrail.slice(-40).join(' | ')}`;
  console.error(`::error title=Speech release check::${diagnostic.replace(/%/g,'%25').replace(/\r/g,'%0D').replace(/\n/g,'%0A')}`);
});
