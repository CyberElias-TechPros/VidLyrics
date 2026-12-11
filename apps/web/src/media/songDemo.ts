import { createLine, createProject } from '../core/project/factory';
import { exportSettingsFromPreset } from '../core/design/tokens';
import { prepareAudioAsset, prepareImageAsset, prepareMasterTrack, releaseImage } from './assets';
import { encodeWav } from './export/encoder';

// Original, CC0 demo music, lyric and graphics. No recorded voice or external assets.
const beat = .5;
const rate = 48_000;
const lines = ['Night starts glowing', 'Follow the beat', 'Night starts glowing', 'Under our feet'];
const melody = [69, 72, 76, 76, 67, 71, 74, 74, 69, 72, 76, 79, 76, 74, 72, 69];
const bass = [45, 43, 45, 41];
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);

function instrumental(): File {
  const pcm = new Float32Array(rate * 8.25);
  for (let n = 0; n < melody.length; n++) {
    const tone = hz(melody[n]!);
    const low = hz(bass[Math.floor(n / 4)]!);
    for (let f = 0; f < rate * beat; f++) {
      const t = f / rate;
      const lead = (.22 * Math.sin(2 * Math.PI * tone * t) + .05 * Math.sin(4 * Math.PI * tone * t)) * Math.exp(-5 * t);
      const pad = .12 * Math.sin(2 * Math.PI * low * t) * Math.exp(-2.7 * t);
      const kick = (n % 2 === 0 ? .21 : .09) * Math.sin(2 * Math.PI * (53 * t + 4 * (1 - Math.exp(-32 * t)))) * Math.exp(-24 * t);
      pcm[n * (rate * beat) + f] = (lead + pad + kick) * Math.min(1, t / .012, (beat - t) / .022);
    }
  }
  return new File([encodeWav(pcm, rate, 1)], 'follow-the-beat.wav', { type: 'audio/wav' });
}

async function artwork(): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = 640; canvas.height = 360;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser could not draw the demo artwork.');
  const sky = ctx.createLinearGradient(0, 0, 580, 360);
  sky.addColorStop(0, '#0a102c'); sky.addColorStop(.58, '#1e204c'); sky.addColorStop(1, '#431b42');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, 640, 360);
  const sun = ctx.createRadialGradient(495, 232, 8, 495, 232, 105);
  sun.addColorStop(0, '#eecb8c'); sun.addColorStop(.53, '#b36962'); sun.addColorStop(1, '#45234b00');
  ctx.fillStyle = sun; ctx.fillRect(370, 114, 250, 246);
  for (let row = 0; row < 13; row++) {
    ctx.beginPath();
    ctx.strokeStyle = row % 3 === 0 ? '#e999765e' : '#9b8cd04a';
    for (let x = 0; x <= 640; x += 4) {
      const y = 223 + row * 11 + 17 * Math.sin(x * .009 + row * .36) + 7 * Math.sin(x * .025 + row * .1);
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not encode the demo artwork.');
  return new File([blob], 'night-current.png', { type: 'image/png' });
}

export async function prepareSongDemo(signal: AbortSignal) {
  const track = await prepareAudioAsset(instrumental(), { signal });
  const { meta, peaks } = await prepareMasterTrack(track, null);
  const picture = await prepareImageAsset(await artwork(), signal);
  try {
    const project = createProject({ title: 'Follow the Beat', artist: 'VidLyrics demo' });
    project.audio = meta;
    project.lyrics = {
      source: 'file', originalFileName: null, originalText: lines.join('\n'),
      lines: lines.map((text, i) => {
        const start = i * 2_000_000;
        const line = createLine(text, { start, end: start + 1_875_000, source: 'human' });
        return { ...line, words: line.words.map((word, j) => ({ ...word, start: start + j * 500_000,
          end: start + (j + 1) * 500_000, source: 'human' as const, confidence: 1 })) };
      })
    };
    project.design.background = { ...project.design.background, kind: 'image', assetId: picture.record.id, scrim: .2, motion: .04 };
    project.meta.notes = 'An original CC0 instrumental with editable practice lyrics. The synth melody marks each word; there is no sung vocal.';
    project.export = { ...exportSettingsFromPreset('custom', meta.durationUs), width: 640, height: 360, fps: 24, videoBitrate: 2_000_000 };
    return { project, assets: [track, peaks, picture], master: track.audio };
  } finally { releaseImage(picture.image); }
}
