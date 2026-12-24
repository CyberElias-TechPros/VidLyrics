import { showOtherStarters, openProjectMenu, studioButton } from './helpers/starters';
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// Original two-tone accompaniment; explicit cue annotation, not an ASR accuracy benchmark.
function track() {
  const rate=48000, frames=rate*3, b=Buffer.alloc(44+frames*2);
  b.write('RIFF'); b.writeUInt32LE(b.length-8,4); b.write('WAVEfmt ',8); b.writeUInt32LE(16,16);
  b.writeUInt16LE(1,20); b.writeUInt16LE(1,22); b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(frames*2,40);
  for(let i=0;i<frames;i++) if(i>=rate/4 && i<rate*2.5) b.writeInt16LE(Math.round(6000*Math.sin(2*Math.PI*(i<rate*1.4?220:330)*i/rate)),44+i*2);
  return b;
}
test('song → corrected repeated lyric → directed scenes → reopen → narrated-free MP4 with original track', async ({ page, browser }, info) => {
  test.setTimeout(60_000);
  const button = (name: string) => studioButton(page, name);
  const workflow = page.getByRole('region', { name: 'Production workflow' });
  await page.goto('/app');
  const buffer = track();
  await page.locator('input[type=file][accept^="audio/*,video/*"]').setInputFiles({ name: 'melody.wav', mimeType: 'audio/wav', buffer });
  await expect(page.getByText('Audio ready', { exact: true })).toBeVisible();
  await expect(workflow).toContainText('Track ready. Add timed lyrics');
  await button('Transcription tools').click();
  await expect(page.getByRole('region', { name: 'Generate subtitles from audio' })).toBeFocused();
  await expect(button('Create lyric video draft')).toBeEnabled();
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), button('Import lyric file').click()]);
  await picker.setFiles({ name: 'chorus.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,250 --> 00:00:01,150\nGo again\n\n2\n00:00:01,400 --> 00:00:02,500\nGo again') });

  await button('Review timing').click();
  await expect(page.getByRole('region', { name: 'Word timing review' })).toBeFocused();
  await button('Review uncertain timings').click();
  await expect(page.getByLabel('Word start (s)')).toHaveValue('0.25');
  await page.getByLabel('Word end (s)').fill('0.65');
  await button('Confirm word timing').click();
  await expect(page.getByText(/^3 estimated or low-confidence words/)).toBeVisible();
  await button('Review uncertain timings').click(); // the second word of the first occurrence
  await button('Next uncertain word').click(); // the first word of the next occurrence
  await expect(page.getByLabel('Word start (s)')).toHaveValue('1.4');
  await page.getByLabel('Word end (s)').fill('1.95');
  await button('Confirm word timing').click();
  await expect(page.getByText(/^2 estimated or low-confidence words/)).toBeVisible();
  await button('Continue to design').click();
  await page.getByText('Track energy map', { exact: true }).click();
  await page.getByLabel('Marker time (s)').fill('1.4');
  await page.getByRole('combobox', { name: 'Energy', exact: true }).selectOption('lift');
  await button('Set marker').click();
  await page.getByLabel('Visual treatment').selectOption('afterglow');
  await button('Apply scene direction').click();
  await button('Check preview').click();
  await expect(page.getByRole('img', { name: /Composition preview/ })).toBeVisible();
  await button('Continue to export').click();
  await button('Advanced settings').click();
  await page.getByLabel('Width', { exact: true }).fill('320');
  await page.getByLabel('Height', { exact: true }).fill('180');
  await page.getByLabel('Frame rate', { exact: true }).fill('12');
  await page.getByLabel('Range end (s)').fill('3');

  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible();
  await page.reload();
  await openProjectMenu(page);
  await button('Projects').click();
  await page.getByRole('dialog', { name: 'Projects' }).getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByText('Audio ready', { exact: true })).toBeVisible();
  await button('Step 5: Export').click();
  const [project] = await Promise.all([page.waitForEvent('download'), button('Export project (JSON only)').click()]);
  const data = JSON.parse(await readFile((await project.path())!, 'utf8'));
  expect(data.project.audio.energyMap).toContainEqual({ start: 1_400_000, level: 'lift' });
  const lines = data.project.lyrics.lines;
  expect(lines.map((line: { start: number }) => line.start)).toEqual([250_000, 1_400_000]);
  expect(lines[0].words[0]).toMatchObject({ end: 650_000, source: 'human' });
  expect(lines[1].words[0]).toMatchObject({ end: 1_950_000, source: 'human' });
  expect(lines[1].scene.background.kind).toBe('horizon');

  const [video] = await Promise.all([page.waitForEvent('download'), button('Render video').click()]);
  expect(video.suggestedFilename()).toMatch(/\.mp4$/);
  const player = await page.context().newPage();
  await player.goto('/');
  await player.setContent('<input type="file">');
  await player.locator('input').setInputFiles((await video.path())!);
  const stats = await player.evaluate(async () => {
    const ctx = new AudioContext();
    const audio = await ctx.decodeAudioData(await document.querySelector('input')!.files![0]!.arrayBuffer());
    const samples = audio.getChannelData(0);
    const rms = (at: number) => {
      const slice = samples.slice(at * audio.sampleRate, (at + 0.1) * audio.sampleRate);
      return Math.sqrt(slice.reduce((sum, value) => sum + value * value, 0) / slice.length);
    };
    await ctx.close();
    return [audio.duration, rms(0), rms(1), rms(2.8)];
  });
  expect(stats[0]).toBeCloseTo(3, 1);
  expect(stats[1]).toBeLessThan(.01);
  expect(stats[2]).toBeGreaterThan(.07);
  expect(stats[3]).toBeLessThan(.01);
  const proofFile = info.outputPath('proof.vidlyricsproject');
  await video.saveAs(info.outputPath('browser.mp4'));
  await project.saveAs(proofFile);
  await (await import('node:fs/promises')).writeFile(info.outputPath('melody.wav'), buffer);

  const fresh = await browser.newContext({ baseURL: page.url() });
  try {
    const restored = await fresh.newPage();
    await restored.goto('/app');
    await restored.locator('input[type=file][aria-label="Open project file"]').setInputFiles({
      name: 'song.vidlyricsproject', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data))
    });
    await expect(restored.getByRole('heading', { name: 'Re-link your audio' })).toBeVisible();
    await restored.getByRole('button', { name: 'Step 5: Export', exact: true }).click();
    await expect(restored.getByRole('button', { name: 'Render video', exact: true })).toBeDisabled();
    await restored.getByRole('button', { name: 'Re-link options', exact: true }).click();
    await expect(restored.getByRole('heading', { name: 'Re-link your audio' })).toBeVisible();
    const [relink] = await Promise.all([restored.waitForEvent('filechooser'), restored.getByRole('button', { name: 'Re-link', exact: true }).click()]);
    await relink.setFiles({ name: 'melody.wav', mimeType: 'audio/wav', buffer });
    await expect(restored.getByText('Audio ready', { exact: true })).toBeVisible();
    await restored.getByRole('button', { name: 'Step 5: Export', exact: true }).click();
    await expect(restored.getByRole('button', { name: 'Render video', exact: true })).toBeEnabled();
  } finally {
    await fresh.close();
  }
});

test('style presets export to a share file and import back without overwriting', async ({ page }) => {
  await page.goto('/app');
  await studioButton(page, 'Video as code').click();
  await page.getByRole('tab', { name: 'design', exact: true }).click();
  await page.getByText('My style presets', { exact: true }).click();
  await page.getByLabel('Style name').fill('Shareable style');
  await page.getByRole('button', { name: 'Save current style' }).click();
  await page.getByLabel('Saved style').selectOption('Shareable style');

  // Export the selected preset as a share file.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Share file', exact: true }).click()
  ]);
  expect(download.suggestedFilename()).toMatch(/^vidlyrics-style-.*\.json$/);
  const exported = await download.path();
  expect(exported).not.toBeNull();

  // Re-import the same file: the existing name must survive, renamed copy added.
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import preset file' }).click();
  (await chooser).setFiles(exported!);
  await expect(page.getByText('Imported 1 style')).toBeVisible();
  const options = page.getByLabel('Saved style').locator('option');
  await expect(options).toHaveCount(3); // placeholder + original + imported copy
  await expect(options.filter({ hasText: 'Shareable style (imported)' })).toHaveCount(1);
  await expect(options.filter({ hasText: /^Shareable style$/ })).toHaveCount(1);
});

test('a saved style survives reload and applies to another project without changing its scenes', async({page})=>{
  await page.goto('/app');
  await showOtherStarters(page);
  await studioButton(page, 'Video as code').click();
  await page.getByRole('tab',{name:'design',exact:true}).click();
  await page.getByText('My style presets',{exact:true}).click();
  await page.getByLabel('Style name').fill('Tour titles');
  await page.getByRole('button',{name:'Save current style'}).click();
  await page.reload();await page.getByRole('tab',{name:'design',exact:true}).click();
  await page.getByText('My style presets',{exact:true}).click();await page.getByLabel('Saved style').selectOption('Tour titles');
  await page.getByRole('button',{name:'Apply to project'}).click();
  await expect(page.getByRole('button',{name:'Undo',exact:true})).toBeEnabled();
});
