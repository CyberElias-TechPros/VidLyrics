import { useState } from 'react';

/**
 * One-time guided tour for beginner mode (product gap: "no guided first
 * project"). Four stops mirroring the production workflow — add content,
 * lyrics, timing, export — as a floating, non-modal card: it never traps
 * focus or blocks the UI, and completion is stored in `project.ui.tourCompleted`
 * so it stays dismissed for that project across reloads.
 */

const STEPS = [
  {
    title: '1 · Add your content',
    body: 'Start from the Add menu: a song from this device, a lyric file, or a fresh scene. Everything stays on this device.'
  },
  {
    title: '2 · Write or paste lyrics',
    body: 'Drop a script or lyrics into the Script panel and build scenes you can freely edit — nothing is locked in.'
  },
  {
    title: '3 · Review timing',
    body: 'Open the Timing step to check word timing. The confidence counter points at whatever still needs a look.'
  },
  {
    title: '4 · Export',
    body: 'Render an MP4, download subtitles, or save a portable backup with media from the Export step.'
  }
] as const;

export function GuidedTour({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const last = step === STEPS.length - 1;
  const current = STEPS[step]!;
  return (
    <aside className="ed-tour" role="dialog" aria-label="Guided tour">
      <p className="ed-tour-step" aria-hidden="true">Step {step + 1} of {STEPS.length}</p>
      <h3>{current.title}</h3>
      <p>{current.body}</p>
      <div className="ed-tour-actions">
        <button type="button" className="btn btn-sm btn-ghost" onClick={onDone}>Skip tour</button>
        {last ? (
          <button type="button" className="btn btn-sm btn-primary" onClick={onDone}>Finish</button>
        ) : (
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setStep((n) => n + 1)}>Next</button>
        )}
      </div>
    </aside>
  );
}
