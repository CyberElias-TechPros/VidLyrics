import type { ReactNode } from 'react';
import { LOCALES, LOCALE_LABELS, setLocale, type Locale } from '../../core/i18n/i18n';
import { useLocale, useT } from '../useT';

/**
 * The Create landing screen — the first thing an empty project shows.
 *
 * Four entry points into the same production engine (music video, script,
 * storyboard, video-as-code) plus project-level actions. Every capability this
 * screen offers also exists inside the studio; this is a routing surface, not
 * a separate application. Handlers are injected so the component stays free of
 * session/media logic and easy to test.
 *
 * Copy is fully keyed (i18n foundation); the language picker persists the
 * choice for the whole app, not just this screen.
 */

export type StarterId = 'music' | 'script' | 'storyboard' | 'code';

interface StarterCard {
  id: StarterId;
  titleKey: `start.card.${StarterId}.title`;
  descriptionKey: `start.card.${StarterId}.description`;
  ctaKey: `start.card.${StarterId}.cta`;
  /** Example input shown on the card — answers "I don't know what to type". */
  hintKey: `start.card.${StarterId}.hint`;
  primary?: boolean;
  icon: ReactNode;
}

const CARDS: StarterCard[] = [
  {
    id: 'music',
    titleKey: 'start.card.music.title',
    descriptionKey: 'start.card.music.description',
    ctaKey: 'start.card.music.cta',
    hintKey: 'start.card.music.hint',
    primary: true,
    icon: (
      <>
        <path d="M9 18V6l10-2v11" />
        <circle cx="6.5" cy="18" r="2.5" />
        <circle cx="16.5" cy="15" r="2.5" />
      </>
    )
  },
  {
    id: 'script',
    titleKey: 'start.card.script.title',
    descriptionKey: 'start.card.script.description',
    ctaKey: 'start.card.script.cta',
    hintKey: 'start.card.script.hint',
    icon: (
      <>
        <path d="M5 6h14M5 12h14M5 18h9" />
      </>
    )
  },
  {
    id: 'storyboard',
    titleKey: 'start.card.storyboard.title',
    descriptionKey: 'start.card.storyboard.description',
    ctaKey: 'start.card.storyboard.cta',
    hintKey: 'start.card.storyboard.hint',
    icon: (
      <>
        <rect x="3.5" y="5" width="7" height="6" rx="1" />
        <rect x="13.5" y="5" width="7" height="6" rx="1" />
        <rect x="3.5" y="14" width="7" height="6" rx="1" />
        <rect x="13.5" y="14" width="7" height="6" rx="1" />
      </>
    )
  },
  {
    id: 'code',
    titleKey: 'start.card.code.title',
    descriptionKey: 'start.card.code.description',
    ctaKey: 'start.card.code.cta',
    hintKey: 'start.card.code.hint',
    icon: (
      <>
        <path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16" />
      </>
    )
  }
];

export function StartScreen({ onStarter, onContinue, onExample, onOpenFile, busy }: {
  onStarter: (id: StarterId) => void;
  onContinue: () => void;
  onExample: () => void;
  onOpenFile: () => void;
  busy?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  return (
    <div className="ed-empty" style={{ gridRow: '1 / 3', placeSelf: 'center' }}>
      <h2 id="ed-start" tabIndex={-1}>{t('start.heading')}</h2>
      <p>{t('start.sub')}</p>
      <div className="ed-start-paths ed-start-cards" aria-label={t('start.starterCards')}>
        {CARDS.map((card) => (
          <button
            key={card.id}
            type="button"
            className="ed-start-card"
            data-starter={card.id}
            data-primary={card.primary ? 'true' : undefined}
            disabled={busy}
            onClick={() => onStarter(card.id)}
          >
            <svg className="ed-start-card-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"
              fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              {card.icon}
            </svg>
            <span className="ed-start-card-title">{t(card.titleKey)}</span>
            <span className="ed-start-card-desc">{t(card.descriptionKey)}</span>
            <span className="ed-start-card-cta">{t(card.ctaKey)}</span>
            <span className="ed-start-card-hint">{t(card.hintKey)}</span>
          </button>
        ))}
      </div>
      <div className="ed-start-secondary" role="group" aria-label={t('start.otherWays')}>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onContinue} disabled={busy}>{t('start.continue')}</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onExample} disabled={busy}>{t('start.demo')}</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onOpenFile} disabled={busy}>{t('start.openFile')}</button>
      </div>
      <div className="ed-start-locale" style={{ marginTop: 14, display: 'flex', justifyContent: 'center' }}>
        <select
          className="ed-select"
          aria-label={t('start.language')}
          value={locale}
          onChange={(e) => setLocale(e.target.value as Locale)}
          style={{ width: 'auto', fontSize: 12 }}
        >
          {LOCALES.map((code) => (
            <option key={code} value={code}>{LOCALE_LABELS[code]}</option>
          ))}
        </select>
      </div>
    </div>
  );
}
