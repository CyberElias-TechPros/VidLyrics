import { frameToUs, US_PER_SECOND } from '../time';
import type { ExportSettings, Microseconds } from '../types';

export type FrameRange = Pick<ExportSettings, 'rangeStartUs' | 'rangeEndUs' | 'fps'>;
export type FrameOutput = FrameRange & Pick<ExportSettings, 'width' | 'height'>;
export const PROOF_MAX_SECONDS = 10;

export function validateFrameOutput(settings: FrameOutput): string[] {
  const { width, height, fps, rangeStartUs, rangeEndUs } = settings;
  const errors: string[] = [];
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 128 || height < 128) {
    errors.push('Resolution must use whole pixels and be at least 128px on both axes.');
  }
  if (width > 7680 || height > 4320) errors.push('Resolution must be within 7680 × 4320 pixels.');
  if (!Number.isInteger(fps) || fps < 12 || fps > 60) errors.push('Frame rate must be a whole number between 12 and 60 fps.');
  if (!Number.isSafeInteger(rangeStartUs) || !Number.isSafeInteger(rangeEndUs) || rangeStartUs < 0 || rangeEndUs <= rangeStartUs) {
    errors.push('The export range is empty, inverted or invalid.');
  }
  return errors;
}

export function outputFrameCount(range: FrameRange): number {
  const durationUs = range.rangeEndUs - range.rangeStartUs;
  return durationUs > 0 && Number.isFinite(durationUs) && range.fps > 0 && Number.isFinite(range.fps)
    ? Math.max(1, Math.round(durationUs * range.fps / US_PER_SECOND)) : 0;
}

/** A zero-based output index is relative to the selected range, not composition zero. */
export function outputFrameTimeUs(range: FrameRange, frame: number): Microseconds {
  return range.rangeStartUs + frameToUs(frame, range.fps);
}

/** Floor against the actual rounded timestamps (e.g. frame 1 at 30 fps is 33,333µs). */
export function outputFrameAtTime(range: FrameRange, timeUs: Microseconds): number {
  let lo = 0;
  let hi = Math.max(0, outputFrameCount(range) - 1);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (outputFrameTimeUs(range, mid) <= timeUs) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export interface VideoFramePlan {
  range: FrameRange;
  firstFrame: number;
  frameCount: number;
  startUs: Microseconds;
  endUs: Microseconds;
}

/**
 * A proof encodes a contiguous excerpt of the same frame sequence. It starts
 * at the chosen frame, never resets the composition's frame phase, and keeps
 * the original range/settings intact. Validate the range before planning.
 */
export function planVideoFrames(range: FrameRange, proofFromFrame?: number): VideoFramePlan {
  const totalFrames = outputFrameCount(range);
  const isProof = typeof proofFromFrame === 'number' && Number.isFinite(proofFromFrame);
  const firstFrame = isProof ? Math.max(0, Math.min(totalFrames - 1, Math.trunc(proofFromFrame))) : 0;
  const frameCount = isProof ? Math.min(totalFrames - firstFrame, PROOF_MAX_SECONDS * range.fps) : totalFrames;
  return {
    range,
    firstFrame,
    frameCount,
    startUs: outputFrameTimeUs(range, firstFrame),
    endUs: isProof ? Math.min(range.rangeEndUs, outputFrameTimeUs(range, firstFrame + frameCount)) : range.rangeEndUs
  };
}
