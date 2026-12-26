import type { ProductionRenderBlocker } from '../../core/project/production';
import { translate, type MessageKey } from '../../core/i18n/i18n';

/**
 * Export delivery preflight (Phase 4 of the redesign).
 *
 * Turns the render pipeline's scattered readiness signals — scenes, settings,
 * encoder probe, blockers, WAV consent — into one ordered checklist the Export
 * centre renders verbatim. Labels are translated at call time (global locale),
 * so re-running the pure function after a language switch refreshes every
 * string without the panel re-deriving readiness itself.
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

const BLOCKER_DETAILS: Partial<Record<ProductionRenderBlocker, MessageKey>> = {
  NO_AUDIO_FOR_RENDER: 'export.detail.relinkTrack',
  STALE_VOICEOVER: 'export.detail.narrationStale',
  MISSING_VOICEOVER: 'export.detail.narrationMissing'
};

export function exportPreflight(input: PreflightInput): PreflightItem[] {
  const items: PreflightItem[] = [];

  items.push(input.sceneCount > 0
    ? { id: 'scenes', label: translate('export.label.scenes'), state: 'ok', detail: translate('export.detail.scenesOnTimeline', { n: input.sceneCount }) }
    : { id: 'scenes', label: translate('export.label.scenes'), state: 'blocked', detail: translate('export.detail.noScenes') });

  items.push(input.settingsErrors.length === 0
    ? { id: 'settings', label: translate('export.label.settings'), state: 'ok', detail: translate('export.detail.settingsValid') }
    : { id: 'settings', label: translate('export.label.settings'), state: 'blocked', detail: input.settingsErrors[0]! });

  if (input.trackLoading) {
    items.push({ id: 'encoder', label: translate('export.label.encoder'), state: 'pending', detail: translate('export.detail.decodingTrack') });
  } else if (!input.encoderProbed) {
    items.push({ id: 'encoder', label: translate('export.label.encoder'), state: 'pending', detail: translate('export.detail.checkingCodec') });
  } else if (input.encoderError) {
    items.push({ id: 'encoder', label: translate('export.label.encoder'), state: 'blocked', detail: input.encoderError });
  } else {
    items.push({ id: 'encoder', label: translate('export.label.encoder'), state: 'ok', detail: translate('export.detail.encoderOk') });
  }

  if (input.blocker && input.blocker !== 'LYRICS_EMPTY') {
    items.push({
      id: 'audio',
      label: translate('export.label.audio'),
      state: 'blocked',
      detail: translate(BLOCKER_DETAILS[input.blocker] ?? 'export.detail.cutNeedsAttention')
    });
  } else if (input.sceneCount > 0) {
    items.push({ id: 'audio', label: translate('export.label.audio'), state: 'ok', detail: translate('export.detail.audioOk') });
  } else {
    items.push({ id: 'audio', label: translate('export.label.audio'), state: 'pending', detail: translate('export.detail.waitingScenes') });
  }

  if (input.wantsWav) {
    items.push(input.separateWav
      ? { id: 'consent', label: translate('export.label.wavConsent'), state: 'ok', detail: translate('export.detail.wavApproved') }
      : { id: 'consent', label: translate('export.label.wavConsent'), state: 'blocked', detail: translate('export.detail.wavNeedApproval') });
  }

  items.push(input.busy
    ? { id: 'render', label: translate('export.label.render'), state: 'pending', detail: translate('export.detail.rendering') }
    : { id: 'render', label: translate('export.label.render'), state: 'ok', detail: translate('export.detail.readyRender') });

  return items;
}

/** True when nothing blocks starting a render. */
export function preflightReady(items: PreflightItem[]): boolean {
  return items.every((item) => item.state !== 'blocked');
}
