import type { Ref } from 'react';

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
 * Non-modal in the a11y sense is not enough here: this carries
 * `aria-modal` and a backdrop like the Projects dialog, wired through
 * `useDialogFocus` in the parent.
 */
export function RematchPrompt(props: {
  dialogRef?: Ref<HTMLDivElement>;
  onKeep: () => void;
  onRedistribute: () => void;
  onTranscribe: () => void;
}) {
  return (
    <div className="ed-modal-backdrop" onClick={props.onKeep}>
      <div
        ref={props.dialogRef}
        className="ed-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Re-match cues"
        tabIndex={-1}
        onClick={e => e.stopPropagation()}
      >
        <h2>Track replaced</h2>
        <p className="ed-hint">
          Your cues still follow the previous track's timing. Re-match them to the new track now,
          re-transcribe it, or keep everything as it is — any re-match can be undone.
        </p>
        <div className="ed-row">
          <button className="btn btn-sm btn-primary" type="button" onClick={props.onRedistribute}>Redistribute cues</button>
          <button className="btn btn-sm btn-ghost" type="button" onClick={props.onTranscribe}>Re-transcribe new track</button>
          <button className="btn btn-sm btn-ghost" type="button" onClick={props.onKeep}>Keep current timing</button>
        </div>
      </div>
    </div>
  );
}
