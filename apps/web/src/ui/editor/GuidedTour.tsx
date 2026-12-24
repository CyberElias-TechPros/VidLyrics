import { useState } from 'react';
import type { MessageKey } from '../../core/i18n/i18n';
import { useT } from '../useT';

/**
 * One-time guided tour for beginner mode (product gap: "no guided first
 * project"). Four stops mirroring the production workflow — add content,
 * lyrics, timing, export — as a floating, non-modal card: it never traps
 * focus or blocks the UI, and completion is stored in `project.ui.tourCompleted`
 * so it stays dismissed for that project across reloads.
 *
 * Copy is keyed (i18n foundation); `en` values are the literals the e2e
 * suite asserts.
 */

const STEPS = [
  {
    titleKey: 'tour.1.title' satisfies MessageKey,
    bodyKey: 'tour.1.body' satisfies MessageKey
  },
  {
    titleKey: 'tour.2.title' satisfies MessageKey,
    bodyKey: 'tour.2.body' satisfies MessageKey
  },
  {
    titleKey: 'tour.3.title' satisfies MessageKey,
    bodyKey: 'tour.3.body' satisfies MessageKey
  },
  {
    titleKey: 'tour.4.title' satisfies MessageKey,
    bodyKey: 'tour.4.body' satisfies MessageKey
  }
] as const;

export function GuidedTour({ onDone }: { onDone: () => void }) {
  const t = useT();
  const [step, setStep] = useState(0);
  const last = step === STEPS.length - 1;
  const current = STEPS[step]!;
  return (
    <aside className="ed-tour" role="dialog" aria-label={t('tour.aria')}>
      <p className="ed-tour-step" aria-hidden="true">{t('tour.step', { n: step + 1, m: STEPS.length })}</p>
      <h3>{t(current.titleKey)}</h3>
      <p>{t(current.bodyKey)}</p>
      <div className="ed-tour-actions">
        <button type="button" className="btn btn-sm btn-ghost" onClick={onDone}>{t('tour.skip')}</button>
        {last ? (
          <button type="button" className="btn btn-sm btn-primary" onClick={onDone}>{t('tour.finish')}</button>
        ) : (
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setStep((n) => n + 1)}>{t('tour.next')}</button>
        )}
      </div>
    </aside>
  );
}
