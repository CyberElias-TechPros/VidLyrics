// Reproducible, local-only browser export workload. The generated music and
// lyrics are original and dedicated to the public domain under CC0.
import { chromium, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createFile, MP4BoxBuffer } from 'mp4box';
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { cpus, platform, release, totalmem } from 'node:os';
import { join, resolve } from 'node:path';

const args = new Set(process.argv.slice(2));
const fixtureOnly = args.has('--fixture-only');
const preset = args.has('--lightweight') ? 'lightweight' : 'youtube';
const seconds = 180;
const rate = 48_000;
const channels = 2;
const folder = resolve(process.env.VIDLYRICS_BENCH_DIR || 'renders/song-benchmark');
mkdirSync(folder, { recursive: true });
const audio = join(folder, 'night-current-180s.wav');
const lyrics = join(folder, 'night-current-180s.srt');
const cover = join(folder, 'moonbot.png');

function generateFixture() {
  const count = rate * seconds;
  const wave = Buffer.alloc(44 + count * channels * 2);
  wave.write('RIFF', 0); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(channels, 22);
  wave.writeUInt32LE(rate, 24); wave.writeUInt32LE(rate * channels * 2, 28);
  wave.writeUInt16LE(channels * 2, 32); wave.writeUInt16LE(16, 34); wave.write('data', 36);
  wave.writeUInt32LE(wave.length - 44, 40);
  const progression = [110, 130.81, 87.31, 98];
  const tune = [2, 2.5, 3, 2.5, 2, 1.5, 1.25, 1.5];
  for (let n = 0; n < count; n++) {
    const t = n / rate;
    const step = Math.floor(t * 2);
    const beat = t - step * .5;
    const root = progression[Math.floor(t / 4) % progression.length];
    const env = Math.min(1, beat / .012, (.5 - beat) / .04) * Math.exp(-4 * beat);
    const bass = .2 * Math.sin(2 * Math.PI * root * beat);
    const tone = .21 * Math.sin(2 * Math.PI * root * tune[step % 8] * beat);
    const kick = (step % 2 === 0 ? .16 : .06) * Math.sin(2 * Math.PI * (51 * beat + 3 * (1 - Math.exp(-37 * beat)))) * Math.exp(-25 * beat);
    const pan = .25 * Math.sin(2 * Math.PI * t / 7);
    const section = Math.floor(t / 16) % 3 === 1 ? .6 : 1;
    wave.writeInt16LE(Math.round(32767 * section * env * (bass + kick + tone * (1 + pan))), 44 + n * 4);
    wave.writeInt16LE(Math.round(32767 * section * env * (bass + kick + tone * (1 - pan))), 46 + n * 4);
  }
  const words = ['Night starts glowing', 'Carry the light home', 'Night starts glowing', 'Follow the beat'];
  const fmt = t => new Date(t * 1000).toISOString().slice(11, 23).replace('.', ',');
  const cues = Array.from({ length: seconds / 4 }, (_, i) =>
    `${i + 1}\n${fmt(i * 4 + .5)} --> ${fmt(i * 4 + 3.5)}\n${words[i % words.length]}\n`).join('\n');
  writeFileSync(audio, wave);
  writeFileSync(lyrics, cues);
  copyFileSync(new URL('../../examples/assets/moonbot.png', import.meta.url), cover);
}

generateFixture();
console.log(`180 s stereo WAV, 45 timed lines and licensed artwork: ${folder}`);
if (fixtureOnly) process.exit(0);

// Sample PSS across the Chromium process tree. PSS apportions shared pages,
// unlike summed RSS. Binaries/GPU/JS count if resident; this excludes disk and
// the Playwright driver. A sampled peak is a lower bound, not an allocation cap.
function browserMiB(root) {
  if (platform() !== 'linux') return null;
  const children = new Map();
  for (const line of execFileSync('ps', ['-e', '-o', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n')) {
    const [pid, parent] = line.trim().split(/\s+/).map(Number);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(pid);
  }
  const pids = [root];
  let kb = 0;
  for (let i = 0; i < pids.length; i++) {
    const pid = pids[i];
    pids.push(...(children.get(pid) || []));
    try {
      const report = readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
      const pss = /^Pss:\s+(\d+) kB/m.exec(report);
      if (pss) kb += Number(pss[1]);
      else return null;
    } catch (error) { if (!['ENOENT', 'ESRCH'].includes(error.code)) return null; }
  }
  return kb / 1024;
}

const server = await chromium.launchServer({ executablePath: process.env.CHROMIUM_PATH });
const samplerPid = server.process().pid;
let memory = [];
const sample = () => {
  const value = browserMiB(samplerPid);
  if (value !== null) memory.push(value);
};
const peak = () => memory.length ? Math.round(Math.max(...memory)) : null;
const timer = setInterval(sample, 1000);
try {
  const browser = await chromium.connect(server.wsEndpoint());
  const context = await browser.newContext({ baseURL: process.env.VIDLYRICS_BENCH_URL || 'http://127.0.0.1:4173', viewport: { width: 1280, height: 850 } });
  const page = await context.newPage();
  const button = name => page.getByRole('button', { name, exact: true });
  const listen = [];
  page.on('download', file => listen.push(file));
  await page.goto('/app');
  sample();
  const startedImport = performance.now();
  await page.getByLabel('Project title', { exact: true }).fill('Night Current · 180 second benchmark');
  await page.locator('input[type=file][accept^="audio/*,video/*"]').setInputFiles(audio);
  await expect(page.getByText('Audio ready', { exact: true })).toBeVisible({ timeout: 45_000 });
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), button('Import lyric file').click()]);
  await picker.setFiles(lyrics);
  const image = await page.evaluateHandle(encoded => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(encoded), char => char.charCodeAt(0))], 'moonbot.png', { type: 'image/png' }));
    return data;
  }, readFileSync(cover).toString('base64'));
  await page.locator('.ed').dispatchEvent('drop', { dataTransfer: image });
  await expect(page.getByText('Background image imported', { exact: true })).toBeVisible();
  await button('Step 5: Export').click();
  await page.getByLabel('Export preset', { exact: true }).selectOption(preset);
  const render = button('Render video');
  await expect(render).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible({ timeout: 15_000 });
  const plan = await page.getByText(/Planned delivery: MP4/).innerText();
  const importSeconds = (performance.now() - startedImport) / 1000;
  const beforeRenderMiB = browserMiB(samplerPid);
  const preparationPeakMiB = peak();
  const tempFiles = () => page.evaluate(async () => {
    if (!navigator.storage?.getDirectory) return null;
    try {
      const root = await navigator.storage.getDirectory();
      const directory = await root.getDirectoryHandle('vidlyrics-render-output');
      const names = [];
      for await (const name of directory.keys()) names.push(name);
      return names.length;
    } catch (error) { if (error.name === 'NotFoundError') return 0; throw error; }
  });
  console.log(plan);
  await render.click();
  const renderProgress = page.getByText(/RENDERING · [1-9][0-9]+\/[0-9]+ frames/);
  await expect(renderProgress).toBeVisible({ timeout: 40_000 });
  const cancelledAt = await renderProgress.innerText();
  const beforeCancel = performance.now();
  await button('Cancel render').click();
  await expect(page.getByRole('heading', { name: 'Cancelled', exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(render).toBeEnabled();
  const cancelSeconds = (performance.now() - beforeCancel) / 1000;
  const tempFilesAfterCancel = await tempFiles();
  if (listen.length || (tempFilesAfterCancel !== null && tempFilesAfterCancel !== 0)) throw new Error('Cancellation leaked output.');
  console.log(`Cancelled ${cancelledAt}; ready in ${cancelSeconds.toFixed(2)}s, temporary files: ${tempFilesAfterCancel}. Re-rendering same cut.`);

  memory = [];
  sample();
  const start = performance.now();
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 15 * 60_000 }), render.click()]);
  const elapsedToDownload = (performance.now() - start) / 1000;
  if (!file.suggestedFilename().endsWith('.mp4')) throw new Error('Expected a single muxed MP4.');
  const output = join(folder, `${preset}.mp4`);
  await file.saveAs(output);
  const elapsedWithCopy = (performance.now() - start) / 1000;
  const renderPeakMiB = peak();
  const result = await page.locator('.ed-banner[data-kind=success]').filter({ has: page.getByRole('button', { name: 'Download again', exact: true }) }).innerText();
  clearInterval(timer);
  const mp4 = createFile(false);
  let movie;
  mp4.onReady = info => { movie = info; };
  mp4.appendBuffer(MP4BoxBuffer.fromArrayBuffer(Uint8Array.from(readFileSync(output)).buffer, 0));
  mp4.flush();
  const video = movie?.videoTracks[0], track = movie?.audioTracks[0];
  const fps = preset === 'lightweight' ? 24 : 30;
  const [width, height] = preset === 'lightweight' ? [1280, 720] : [1920, 1080];
  if (video?.nb_samples !== seconds * fps || video.video?.width !== width || video.video?.height !== height ||
    movie.audioTracks.length !== 1 || track.audio?.channel_count !== channels || Math.abs(track.duration / track.timescale - seconds) > .12) {
    throw new Error('Downloaded tracks did not match the benchmark.');
  }
  const report = { chromium: browser.version(), kernel: release(), cpu: cpus()[0]?.model, logicalCpus: cpus().length, ramMiB: Math.round(totalmem() / 1024 ** 2),
    preset, plan, result, bytes: statSync(output).size, video, audio: track, seconds: { preparation: importSeconds, toDownload: elapsedToDownload, withDownloadCopy: elapsedWithCopy, cancel: cancelSeconds },
    chromiumPssMiB: { beforeRender: beforeRenderMiB, preparationPeak: preparationPeakMiB, renderPeak: renderPeakMiB, samples: memory.length }, cancelledAt, tempFilesAfterCancel };
  writeFileSync(join(folder, `${preset}.json`), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally {
  clearInterval(timer);
  await server.close();
}
