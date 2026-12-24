import type { ProductionRenderBlocker } from '../../core/project/production';

/**
 * Export delivery preflight (Phase 4 of the redesign).
 *
 * Turns the render pipeline's scattered readiness signals — scenes, settings,
 * encoder probe, blockers, WAV consent — into one ordered checklist the Export
 * centre renders verbatim. Pure so every state combination is unit-testable;
 * the panel never re-derives readiness itself.
 */

export type PreflightState = 'ok' | 'warn' | 'blocked' | 'pending';

export interface PreflightItem {
  id: 'scenes' | 'settings' | 'encoder' | 'audio' | 'consent' | 'render';
  label: string;
  state: PreflightState;
  detail?: string;
}

export interface PreflightInput {
  sceneCount: number;
  blocker: ProductionRenderBlocker | null;
  trackLoading: boolean;
  settingsErrors: string[];
  /** Null while the encoder probe is still running. */
  encoderError: string | null;
  encoderProbed: boolean;
  wantsWav: boolean;
  separateWav: boolean;
  busy: boolean;
}

const BLOCKER_DETAILS: Partial<Record<ProductionRenderBlocker, string>> = {
  NO_AUDIO_FOR_RENDER: 'Re-link the original track so playback and rendering restore.',
  STALE_VOICEOVER: 'Narration needs updating after a scene edit.',
  MISSING_VOICEOVER: 'The generated narration is not available in this browser.'
};

export function exportPreflight(input: PreflightInput): PreflightItem[] {
  const items: PreflightItem[] = [];

  items.push(input.sceneCount > 0
    ? { id: 'scenes', label: 'Scenes', state: 'ok', detail: `${input.sceneCount} on the timeline` }
    : { id: 'scenes', label: 'Scenes', state: 'blocked', detail: 'Add lyrics or scenes before rendering.' });

  items.push(input.settingsErrors.length === 0
    ? { id: 'settings', label: 'Output settings', state: 'ok', detail: 'Preset and range are valid.' }
    : { id: 'settings', label: 'Output settings', state: 'blocked', detail: input.settingsErrors[0]! });

  if (input.trackLoading) {
    items.push({ id: 'encoder', label: 'Encoder', state: 'pending', detail: 'Decoding and analysing the track…' });
  } else if (!input.encoderProbed) {
    items.push({ id: 'encoder', label: 'Encoder', state: 'pending', detail: 'Checking this browser’s codec support…' });
  } else if (input.encoderError) {
    items.push({ id: 'encoder', label: 'Encoder', state: 'blocked', detail: input.encoderError });
  } else {
    items.push({ id: 'encoder', label: 'Encoder', state: 'ok', detail: 'MP4 encoding available on this device.' });
  }

  if (input.blocker && input.blocker !== 'LYRICS_EMPTY') {
    items.push({
      id: 'audio',
      label: 'Audio & narration',
      state: 'blocked',
      detail: BLOCKER_DETAILS[input.blocker] ?? 'This cut needs attention before rendering.'
    });
  } else if (input.sceneCount > 0) {
    items.push({ id: 'audio', label: 'Audio & narration', state: 'ok', detail: 'Original track, layers and narration mix as configured.' });
  } else {
    items.push({ id: 'audio', label: 'Audio & narration', state: 'pending', detail: 'Waiting for scenes.' });
  }

  if (input.wantsWav) {
    items.push(input.separateWav
      ? { id: 'consent', label: 'WAV consent', state: 'ok', detail: 'Video-only MP4 plus separate WAV approved.' }
      : { id: 'consent', label: 'WAV consent', state: 'blocked', detail: 'Approve the video-only MP4 + WAV fallback to render.' });
  }

  items.push(input.busy
    ? { id: 'render', label: 'Render', state: 'pending', detail: 'Rendering now…' }
    : { id: 'render', label: 'Render', state: 'ok', detail: 'Ready to render.' });

  return items;
}

/** True when nothing blocks starting a render. */
export function preflightReady(items: PreflightItem[]): boolean {
  return items.every((item) => item.state !== 'blocked');
}
