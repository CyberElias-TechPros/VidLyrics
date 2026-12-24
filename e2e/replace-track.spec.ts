import { test, expect } from '@playwright/test';

/**
 * product-gaps 34: "Multi-song / re-edits with a different track" — replacing
 * the audio while cues exist must offer the re-match wizard (keep /
 * redistribute / re-transcribe), while keeping timing remains one click away.
 */
function track(baseHz: number) {
  const rate = 48_000, frames = rate * 3, b = Buffer.alloc(44 + frames * 2);
  b.write('RIFF'); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    if (i >= rate / 4 && i < rate * 2.5) b.writeInt16LE(Math.round(6000 * Math.sin(2 * Math.PI * (i < rate * 1.4 ? baseHz : baseHz * 1.5) * i / rate)), 44 + i * 2);
  }
  return b;
}

test('replacing the track offers keep / redistribute / re-transcribe', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/app');
  const audio = page.locator('input[type=file][accept^="audio/*,video/*"]');
  const workflow = page.getByRole('region', { name: 'Production workflow' });

  // First track, then existing cues (no wizard on first import).
  await audio.setInputFiles({ name: 'first.wav', mimeType: 'audio/wav', buffer: track(220) });
  await expect(page.getByText('Audio ready', { exact: true })).toBeVisible();
  await workflow.getByRole('button', { name: 'Paste lyrics', exact: true }).click();
  await page.locator('#lyric-paste').fill('First line of the song lands here. Second line follows it closely.');
  await page.getByRole('button', { name: 'Use these lyrics', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Re-match cues' })).toHaveCount(0);

  // A *different* track under those cues → wizard, keep the timing.
  await audio.setInputFiles({ name: 'second.wav', mimeType: 'audio/wav', buffer: track(330) });
  const dialog = page.getByRole('dialog', { name: 'Re-match cues' });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('button', { name: 'Keep current timing', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Another different track → redistribute path commits an undoable change.
  await audio.setInputFiles({ name: 'third.wav', mimeType: 'audio/wav', buffer: track(440) });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('button', { name: 'Redistribute cues', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Cues redistributed', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
});
