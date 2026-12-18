import { Muxer } from 'mp4-muxer';
import { BUFFERED_MP4_LIMIT, openMovieTarget } from './movieTarget';
import { verifyMovie } from './verifyMovie';
import type { Microseconds, RenderState } from '../../core/types';
import type { Scene } from '../../core/render/scene';
import type { MeasureFn } from '../../core/render/frame';
import { outputFrameTimeUs, type VideoFramePlan } from '../../core/export/frames';
import { createOutputCanvas, createOutputPainter, prepareSceneFonts } from './framePainter';
import { loadWebglLayer } from '../../core/render/webglLayer';

/**
 * Offline video export.
 *
 * Non-negotiable rules, each of which fixes a real failure:
 *
 *   1. OFFLINE, CONSTANT FRAME RATE. Frames are rendered one at a time and fed
 *      to the encoder with an exact timestamp. Realtime capture
 *      (canvas.captureStream) drops frames on slow machines and produces VFR
 *      output that drifts out of sync in every player.
 *   2. BACKPRESSURE. `encoder.encodeQueueSize` is respected, or a 4-minute song
 *      buffers thousands of uncompressed frames and the tab dies.
 *   3. Audio is pulled in fixed-size PCM blocks, never as a second full track.
 *   4. FONTS BEFORE FRAME 0. `document.fonts.ready` is awaited, or frame 0
 *      renders in a fallback font and the video opens with the wrong typeface.
 *   5. ONE RENDERER. This calls the same `renderFrame` the preview calls.
 */

export interface ExportProgress {
  state: RenderState;
  framesDone: number;
  framesTotal: number;
  bytesEncoded: number;
  elapsedMs: number;
  etaSeconds: number;
  /** Frames per second actually achieved, shown so the user can trust the ETA. */
  fpsAchieved: number;
}

export interface ExportRequest {
  scene: Scene;
  /** Sequential PCM reader at the resolved range in `sampleRate`/`channels`. */
  audio: { frames: number; read: (frames: number) => Float32Array<ArrayBuffer> } | null;
  sampleRate: number;
  channels: number;
  width: number;
  height: number;
  videoBitrate: number;
  audioBitrate: number;
  codec: 'h264' | 'vp9' | 'av1';
  audioCodec: 'aac' | 'opus' | null;
  frames: VideoFramePlan;
  videoPlan: { codec: ExportRequest['codec']; config: VideoEncoderConfig };
  measure: MeasureFn;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

export class ExportError extends Error {
  constructor(
    message: string,
    readonly code: 'ENCODER_FAILED' | 'OUT_OF_MEMORY' | 'CANCELLED' | 'WEBCODECS_UNAVAILABLE' | 'MISSING_RENDER_MEDIA' | 'MP4_AUDIO_UNAVAILABLE'
  ) {
    super(message);
    this.name = 'ExportError';
  }
}

export function isExportSupported(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof EncodedVideoChunk !== 'undefined';
}

/**
 * H.264 level limits, from Annex A Tables A-1/A-6 of the spec.
 *
 * Both limits are expressed in LUMA SAMPLES so they can be compared directly
 * against `macroblocks * 256`. A macroblock is 256 samples, so MaxFS (given in
 * macroblocks) becomes MaxFS * 256, and MaxMBPS (macroblocks/sec) becomes
 * MaxMBPS * 256.
 *
 * Getting these wrong is not cosmetic: `VideoEncoder` validates the `LL` byte of
 * an `avc1.PPCCLL` string against what the platform can actually do, and a level
 * that is too low for the frame size fails config outright. The export dies at
 * frame zero rather than producing a file.
 */
const AVC_LEVELS: { id: number; maxLumaPerSecond: number; maxFrameSize: number }[] = [
  { id: 0x1e, maxLumaPerSecond: 40_500 * 256, maxFrameSize: 1_620 * 256 },   // 3.0
  { id: 0x1f, maxLumaPerSecond: 108_000 * 256, maxFrameSize: 3_600 * 256 },  // 3.1
  { id: 0x20, maxLumaPerSecond: 216_000 * 256, maxFrameSize: 5_120 * 256 },  // 3.2
  { id: 0x28, maxLumaPerSecond: 245_760 * 256, maxFrameSize: 8_192 * 256 },  // 4.0
  { id: 0x29, maxLumaPerSecond: 245_760 * 256, maxFrameSize: 8_192 * 256 },  // 4.1
  { id: 0x2a, maxLumaPerSecond: 522_240 * 256, maxFrameSize: 8_704 * 256 },  // 4.2
  { id: 0x32, maxLumaPerSecond: 589_824 * 256, maxFrameSize: 22_080 * 256 }, // 5.0
  { id: 0x33, maxLumaPerSecond: 983_040 * 256, maxFrameSize: 36_864 * 256 }, // 5.1
  { id: 0x34, maxLumaPerSecond: 2_073_600 * 256, maxFrameSize: 36_864 * 256 } // 5.2
];

/** Build an `avc1.PPCCLL` string the encoder will actually accept. */
export function avcCodecString(width: number, height: number, fps: number, profile: 'baseline' | 'main' | 'high' = 'high'): string {
  const profileIdc = profile === 'baseline' ? 0x42 : profile === 'main' ? 0x4d : 0x64;
  // constraint_set_flags. Constrained Baseline sets all three of its flags
  // (0xE0); Main and High set none, giving the canonical `avc1.4D40LL` and
  // `avc1.6400LL` forms that platforms recognise.
  const constraint = profile === 'baseline' ? 0xe0 : profile === 'main' ? 0x40 : 0x00;
  const macroblocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  const frameSize = macroblocks * 256;
  const lumaPerSecond = macroblocks * 256 * fps;
  const level = AVC_LEVELS.find((l) => l.maxLumaPerSecond >= lumaPerSecond && l.maxFrameSize >= frameSize) ?? AVC_LEVELS[AVC_LEVELS.length - 1]!;
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  return `avc1.${hex(profileIdc)}${hex(constraint)}${hex(level.id)}`;
}

export function videoCodecString(codec: 'h264' | 'vp9' | 'av1', width: number, height: number, fps: number): string {
  if (codec === 'vp9') return 'vp09.00.10.08';
  if (codec === 'av1') return 'av01.0.08M.08';
  return avcCodecString(width, height, fps);
}

/** Probe the requested resolution and frame rate rather than assuming that a
 * browser exposing WebCodecs has a licensed H.264 encoder. */
export async function selectMp4Video(requested: ExportRequest['codec'], width: number, height: number, fps: number, bitrate: number) {
  const candidates = new Set<ExportRequest['codec']>([requested, 'h264', 'vp9', 'av1']);
  for (const codec of candidates) {
    const profiles = [videoCodecString(codec, width, height, fps)];
    if (codec === 'h264') profiles.push(avcCodecString(width, height, fps, 'baseline'));
    for (const profile of profiles) {
      const config: VideoEncoderConfig = { codec: profile, width, height, framerate: fps, bitrate, latencyMode: 'quality',
        ...(codec === 'h264' ? { avc: { format: 'avc' as const } } : {}) };
      try {
        if ((await VideoEncoder.isConfigSupported(config)).supported) return { codec, config };
      } catch { /* Probe the next MP4-compatible encoding. */ }
    }
  }
  throw new ExportError(`No supported MP4 video encoder for ${width}×${height} at ${fps} fps. Try a smaller export preset.`, 'ENCODER_FAILED');
}

/** Prefer universally playable AAC. Only use MP4/Opus at its 48 kHz clock
 * and with mono/stereo channel mapping supported by the muxer. */
export async function selectMp4Audio(sampleRate: number, channels: number, bitrate: number, canResample = false):
  Promise<{ codec: 'aac' | 'opus'; sampleRate: number } | null> {
  if (typeof AudioEncoder === 'undefined') return null;
  const rates = canResample && sampleRate !== 48_000 ? [sampleRate, 48_000] : [sampleRate];
  for (const codec of ['aac', 'opus'] as const) {
    for (const rate of rates) {
      if (codec === 'opus' && (rate !== 48_000 || channels > 2)) continue;
      try {
        const config = { codec: codec === 'aac' ? 'mp4a.40.2' : 'opus', sampleRate: rate, numberOfChannels: channels, bitrate };
        if ((await AudioEncoder.isConfigSupported(config)).supported) return { codec, sampleRate: rate };
      } catch { /* A rejected probe is not a reason to discard the soundtrack. */ }
    }
  }
  return null;
}

/** AAC-LC encoder delay in samples. Fed as silence ahead of real audio. */
export const AAC_PRIMING_SAMPLES = 1024;

function waitForDrain(encoder: VideoEncoder | AudioEncoder, limit = 8): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (encoder.encodeQueueSize <= limit || encoder.state === 'closed') {
        resolve();
        return;
      }
      setTimeout(check, 4);
    };
    check();
  });
}

/**
 * Encode a WAV container for the audio-only fallback path (browsers without an
 * AAC encoder). Honest degradation: the user gets a valid file plus a note, not
 * a silent failure.
 */
export function encodeWav(interleaved: Float32Array, sampleRate: number, channels: number, startSample = 0, endSample = interleaved.length / Math.max(1, channels)): Blob {
  const frames = Math.max(0, Math.floor(endSample - startSample));
  const bytesPerSample = 2;
  const dataSize = frames * channels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeString = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = startSample; i < endSample; i += 1) {
    for (let c = 0; c < channels; c += 1) {
      const sample = Math.max(-1, Math.min(1, interleaved[i * channels + c] ?? 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Render and mux the video.
 * Throws ExportError with a recovery code; never resolves with a partial file.
 */
export async function exportVideo(request: ExportRequest): Promise<{ blob: Blob; frames: number; bytes: number; durationUs: Microseconds; storage: 'disk' | 'memory'; release: () => Promise<void> }> {
  if (!isExportSupported()) {
    throw new ExportError('WebCodecs is not available in this browser.', 'WEBCODECS_UNAVAILABLE');
  }

  const {
    scene, audio, sampleRate, channels, width, height, videoBitrate, audioBitrate,
    videoPlan, audioCodec, frames, measure, onProgress, signal
  } = request;

  const aborted = () => signal?.aborted === true;
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const { startUs: rangeStartUs, endUs: rangeEndUs, frameCount: framesTotal, firstFrame, range } = frames;
  const { fps } = range;
  const durationUs = rangeEndUs - rangeStartUs;
  const canvas = createOutputCanvas(width, height);
  const paint = createOutputPainter(canvas, scene, measure);
  await prepareSceneFonts(scene);
  // Phase 4: warm the lazy WebGL layer so export and preview share the GPU path.
  await loadWebglLayer();
  if (aborted()) throw new ExportError('Export was cancelled.', 'CANCELLED');

  const sink = await openMovieTarget(Math.ceil(durationUs * (videoBitrate + (audio ? audioBitrate : 0)) / 8_000_000));
  let completed = false;
  let bytesEncoded = 0;
  let framesDone = 0;
  let encoderFailure: ExportError | null = null;
  let videoEncoder: VideoEncoder | null = null;
  let audioEncoder: AudioEncoder | null = null;

  const report = (state: RenderState) => {
    const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
    const fpsAchieved = elapsedMs > 0 ? (framesDone / elapsedMs) * 1000 : 0;
    const remaining = framesTotal - framesDone;
    onProgress?.({
      state,
      framesDone,
      framesTotal,
      bytesEncoded,
      elapsedMs,
      etaSeconds: fpsAchieved > 0 ? remaining / fpsAchieved : 0,
      fpsAchieved
    });
  };

  const closeEncoders = () => {
    if (videoEncoder && videoEncoder.state !== 'closed') videoEncoder.close();
    if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close();
  };
  signal?.addEventListener('abort', closeEncoders, { once: true });
  report('PREPARING');
  try {
    if (aborted()) throw new ExportError('Export was cancelled.', 'CANCELLED');
    const muxer = new Muxer({
      target: sink.target,
      video: { codec: videoPlan.codec === 'h264' ? 'avc' : videoPlan.codec, width, height },
      audio: audioCodec && audio ? { codec: audioCodec, numberOfChannels: channels, sampleRate } : undefined,
      // Sample bytes go straight to the sink; the final index is written at EOF.
      fastStart: false,
      firstTimestampBehavior: 'offset'
    });
    const acceptChunk = (length: number, write: () => void) => {
      if (encoderFailure || aborted()) return;
      bytesEncoded += length;
      try {
        if (sink.mode === 'memory' && bytesEncoded > BUFFERED_MP4_LIMIT) {
          throw new ExportError('The output exceeded the bounded memory fallback. Use the lightweight preset or a shorter range.', 'OUT_OF_MEMORY');
        }
        write();
      } catch (error) {
        encoderFailure = error instanceof ExportError ? error : new ExportError(String(error), 'ENCODER_FAILED');
      }
    };
    videoEncoder = new VideoEncoder({
      output: (chunk, meta) => acceptChunk(chunk.byteLength, () => muxer.addVideoChunk(chunk, meta)),
      error: error => { encoderFailure = new ExportError(`Video encoder failed: ${error.message}`, 'ENCODER_FAILED'); }
    });
    videoEncoder.configure(videoPlan.config);

    if (audioCodec && audio) {
      audioEncoder = new AudioEncoder({
        output: (chunk, meta) => acceptChunk(chunk.byteLength, () => muxer.addAudioChunk(chunk, meta)),
        error: (error) => {
          encoderFailure = new ExportError(`Audio encoder failed: ${error.message}`, 'ENCODER_FAILED');
        }
      });
      audioEncoder.configure({ codec: audioCodec === 'aac' ? 'mp4a.40.2' : 'opus', sampleRate, numberOfChannels: channels, bitrate: audioBitrate });
    }

    const audioFramesTotal = audio?.frames ?? 0;
    // Small packets bound both the mix buffer and the encoder queue.
    const audioBlockSize = Math.max(1, Math.floor(sampleRate * .05));
    let audioCursor = 0;
    const pushAudio = (uptoUs: Microseconds, last: boolean) => {
      if (!audioEncoder || !audio || audioEncoder.state === 'closed') return;
      const target = last ? audioFramesTotal : Math.min(audioFramesTotal, Math.floor((uptoUs / 1_000_000) * sampleRate));
      while (audioCursor < target) {
        const count = Math.min(audioBlockSize, target - audioCursor);
        const data = audio.read(count);
        // Priming compensation: AAC-LC emits 1024 samples of encoder delay.
        // Shifting every audio timestamp back by that amount cancels it, so the
        // audio lands where the video expects it instead of ~23 ms early.
        const timestampUs = Math.max(
          0,
          Math.round((audioCursor / sampleRate) * 1_000_000) - (audioCodec === 'aac' ? Math.round((AAC_PRIMING_SAMPLES / sampleRate) * 1_000_000) : 0)
        );
        const block = new AudioData({
          format: 'f32-planar',
          sampleRate,
          numberOfFrames: count,
          numberOfChannels: channels,
          timestamp: timestampUs,
          data: deinterleavePlanar(data, count, channels)
        });
        try { audioEncoder.encode(block); } finally { block.close(); }
        audioCursor += count;
      }
    };

    for (let frame = 0; frame < framesTotal; frame += 1) {
      if (encoderFailure) throw encoderFailure;
      if (aborted()) throw new ExportError('Export was cancelled.', 'CANCELLED');

      const frameIndex = firstFrame + frame;
      const compositionTimeUs = outputFrameTimeUs(range, frameIndex);
      const outputTimestamp = compositionTimeUs - rangeStartUs;
      const frameDurationUs = outputFrameTimeUs(range, frameIndex + 1) - compositionTimeUs;
      paint(compositionTimeUs);

      const videoFrame = new VideoFrame(canvas, {
        timestamp: outputTimestamp,
        duration: frameDurationUs
      });
      const keyFrame = frame % (fps * 2) === 0;
      try { videoEncoder.encode(videoFrame, { keyFrame }); } finally { videoFrame.close(); }

      framesDone += 1;
      pushAudio(outputTimestamp + frameDurationUs, frame === framesTotal - 1);
      if (audioEncoder && audioEncoder.encodeQueueSize > 16) await waitForDrain(audioEncoder);

      if (videoEncoder.encodeQueueSize > 8) await waitForDrain(videoEncoder, 4);
      await sink.drain();
      if (framesDone % 10 === 0 || framesDone === framesTotal) {
        report('RENDERING');
        // Yield so the progress UI can paint; a tight loop starves the main thread.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }

    report('ENCODING');
    await videoEncoder.flush();
    if (audioEncoder && audioEncoder.state !== 'closed') await audioEncoder.flush();

    if (encoderFailure) throw encoderFailure;
    report('MUXING');
    muxer.finalize();
    const blob = await sink.finish();
    if (aborted()) throw new ExportError('Export was cancelled.', 'CANCELLED');
    report('VALIDATING');
    await verifyMovie(blob, { video: videoPlan.codec, audio: audio ? audioCodec : null, width, height, frames: framesTotal, fps, durationUs, sampleRate, channels });
    if (aborted()) throw new ExportError('Export was cancelled.', 'CANCELLED');
    completed = true;
    return { blob, frames: framesDone, bytes: blob.size, durationUs, storage: sink.mode, release: sink.remove };
  } catch (error) {
    if (encoderFailure) throw encoderFailure;
    if (error instanceof ExportError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    const code = /memory|alloc|heap/i.test(message) ? 'OUT_OF_MEMORY' : 'ENCODER_FAILED';
    throw new ExportError(message, code);
  } finally {
    signal?.removeEventListener('abort', closeEncoders);
    closeEncoders();
    if (!completed) await sink.remove();
  }
}

/** AudioData with 'f32-planar' expects channel-planar data, not interleaved. */
/**
 * Interleaved to planar for `AudioData({ format: 'f32-planar' })`.
 *
 * Returns a freshly allocated `Float32Array` over a plain `ArrayBuffer`. The
 * return type is spelled out because `AudioData.data` accepts `BufferSource`,
 * which excludes views that could be backed by a `SharedArrayBuffer`.
 */
function deinterleavePlanar(
  interleaved: Float32Array<ArrayBuffer>,
  frames: number,
  channels: number
): Float32Array<ArrayBuffer> {
  if (channels === 1) return interleaved;
  const planar: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(frames * channels * 4));
  for (let c = 0; c < channels; c += 1) {
    for (let i = 0; i < frames; i += 1) {
      planar[c * frames + i] = interleaved[i * channels + c] ?? 0;
    }
  }
  return planar;
}

/** Trigger a download without leaving the page. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoking immediately can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
