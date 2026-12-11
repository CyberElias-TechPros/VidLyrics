// Verify the browser suite's intro/trim/multi-layer fixture against FFmpeg output.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFile, MP4BoxBuffer } from 'mp4box';

const [web, native] = process.argv.slice(2).map(path => resolve(path));
assert(web && native, 'Usage: node tools/native-render/check-parity.mjs browser.mp4 native.mp4');
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const scratch = mkdtempSync(join(tmpdir(), 'vidlyrics-parity-'));
try {
  const ff = options => execFileSync(ffmpeg, ['-hide_banner', '-v', 'error', ...options], { cwd: scratch });
  function movie(path) {
    const parser = createFile(false);
    let tracks;
    parser.onReady = info => { tracks = info; };
    parser.appendBuffer(MP4BoxBuffer.fromArrayBuffer(Uint8Array.from(readFileSync(path)).buffer, 0));
    parser.flush();
    assert(tracks, 'Missing MP4 track table');
    assert.equal(tracks.videoTracks.length, 1);
    assert.equal(tracks.videoTracks[0].nb_samples, 36);
    assert.equal(tracks.audioTracks.length, 1);
    assert(tracks.audioTracks[0].duration / tracks.audioTracks[0].timescale < 1.58);
    return tracks;
  }
  movie(web);
  assert.match(movie(native).audioTracks[0].codec, /^mp4a\.40/);
  ff(['-i', web, '-i', native, '-lavfi', 'ssim=stats_file=compare.log', '-f', 'null', '-']);
  const lines = readFileSync(join(scratch, 'compare.log'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 36);
  const minSsim = Math.min(...lines.map(line => Number(/All:(\S+)/.exec(line)?.[1])));
  assert(minSsim >= .93, `Minimum SSIM ${minSsim} fell below 0.93`);
  function levels(path) {
    const data = ff(['-i', path, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-']);
    return [.1, .8, 1.13, 1.33].map(seconds => {
      const start = Math.round(seconds * 48_000), count = 2880;
      let power = 0;
      for (let i = start; i < start + count; i++) power += data.readFloatLE(i * 4) ** 2;
      return Math.sqrt(power / count);
    });
  }
  const webRms = levels(web), nativeRms = levels(native);
  for (const rms of [webRms, nativeRms]) {
    assert(rms[0] < .01 && rms[1] > .13 && rms[2] < .01 && rms[3] > .07 && rms[3] < .125, `Unexpected mix: ${rms}`);
  }
  nativeRms.forEach((value, i) => assert(Math.abs(value - webRms[i]) < .035, `Audio window ${i} differs across renderers`));
  console.log(JSON.stringify({ frames: lines.length, minSsim, webRms, nativeRms }, null, 2));
} finally { rmSync(scratch, { recursive: true, force: true }); }
