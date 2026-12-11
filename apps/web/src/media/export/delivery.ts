import { planAudioPlacements, type AudioPlacement } from '../../core/export/audioPlan';
import { planVideoFrames, type VideoFramePlan } from '../../core/export/frames';
import { estimateOutputBytes, validateExportSettings } from '../../core/design/tokens';
import type { ExportSettings, Project } from '../../core/types';
import { ExportError, isExportSupported, selectMp4Audio, selectMp4Video } from './encoder';
import { BUFFERED_MP4_LIMIT, canUseDiskTarget } from './movieTarget';

export interface DeliveryPlan {
  /** The exact immutable snapshot and frame range presented before rendering. */
  project: Project;
  settings: ExportSettings;
  frames: VideoFramePlan;
  video: Awaited<ReturnType<typeof selectMp4Video>>;
  audio: Awaited<ReturnType<typeof selectMp4Audio>>;
  placements: AudioPlacement[];
  sampleRate: number;
  channels: number;
  format: string;
}

export function deliveryWarnings(settings: ExportSettings, frames: VideoFramePlan): string[] {
  const durationUs = frames.endUs - frames.startUs;
  const estimated = estimateOutputBytes({ ...settings, rangeStartUs: frames.startUs, rangeEndUs: frames.endUs });
  const warnings: string[] = [];
  if (estimated > BUFFERED_MP4_LIMIT) warnings.push(canUseDiskTarget()
    ? 'This cut needs the disk writer if the file exceeds 128 MiB. Keep browser storage available, or choose the lightweight preset.'
    : 'This browser has no disk writer and the estimated file exceeds 128 MiB. Use the lightweight preset or a shorter range.');
  if (settings.width * settings.height >= 3840 * 2160 && durationUs > 60_000_000) warnings.push('Long 4K renders can exhaust encoder resources even when the file is written to disk.');
  if (frames.frameCount > 18_000) warnings.push('This cut has many frames. Try a short proof and keep the tab in the foreground.');
  return warnings;
}

export async function probeDelivery(project: Project, settings: ExportSettings, frames = planVideoFrames(settings)): Promise<DeliveryPlan> {
  const errors = validateExportSettings(settings);
  if (errors.length) throw new ExportError(errors.join(' '), 'ENCODER_FAILED');
  if (!isExportSupported()) throw new ExportError('This browser does not expose the video encoder needed for MP4.', 'WEBCODECS_UNAVAILABLE');
  const placements = planAudioPlacements(project, frames.startUs, frames.endUs);
  // A common clock for AAC/Opus; the local mixer resamples each source as needed.
  const sampleRate = 48_000;
  const channels = placements.some(p => p.kind === 'song') ? Math.max(1, Math.min(2, project.audio?.channels || 1)) : 1;
  const [video, audio] = await Promise.all([
    selectMp4Video(settings.codec, settings.width, settings.height, settings.fps, settings.videoBitrate),
    placements.length ? selectMp4Audio(sampleRate, channels, settings.audioBitrate) : null
  ]);
  const label = { h264: 'H.264', vp9: 'VP9', av1: 'AV1' }[video.codec];
  return { project, settings, frames, video, audio, placements, sampleRate, channels,
    format: audio ? `MP4 · ${label} + ${audio.codec === 'aac' ? 'AAC' : 'Opus'}`
      : placements.length ? `MP4 · ${label}, video only + separate WAV` : `MP4 · ${label}, no audio planned` };
}
