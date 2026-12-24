import type { Ref } from 'react';
import { useT } from '../useT';

/**
 * Post-import prompt for product gap 34 ("replace track and re-match cues
 * wizard"): after a *different* track replaces the current one while cues
 * exist, the user decides whether the old timing survives.
 *
 * - Keep current timing — today's behaviour, nothing changes.
 * - Redistribute cues — re-estimates unlocked lines across the new duration
 *   (confirmed/locked timings are preserved by the estimator).
 * - Re-transcribe new track — hands off to the local Whisper tools.
 *
 * Copy is keyed (i18n foundation); `en` values are asserted by the static
 * markup tests.
 */
export function RematchPrompt(props: {
  dialogRef?: Ref<HTMLDivElement>;
  onKeep: () => void;
  onRedistribute: () => void;
  onTranscribe: () => void;
}) {
  const t = useT();
  return (
    <div className="ed-modal-backdrop" onClick={props.onKeep}>
      <div
        ref={props.dialogRef}
        className="ed-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('rematch.aria')}
        tabIndex={-1}
        onClick={e => e.stopPropagation()}
      >
        <h2>{t('rematch.title')}</h2>
        <p className="ed-hint">{t('rematch.body')}</p>
        <div className="ed-row">
          <button className="btn btn-sm btn-primary" type="button" onClick={props.onRedistribute}>{t('rematch.redistribute')}</button>
          <button className="btn btn-sm btn-ghost" type="button" onClick={props.onTranscribe}>{t('rematch.transcribe')}</button>
          <button className="btn btn-sm btn-ghost" type="button" onClick={props.onKeep}>{t('rematch.keep')}</button>
        </div>
      </div>
    </div>
  );
}
