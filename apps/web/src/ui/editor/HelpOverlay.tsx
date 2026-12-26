import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { MessageKey } from '../../core/i18n/i18n';
import { useT } from '../useT';

/**
 * Contextual Help & Explainer overlay.
 *
 * The "explanations everywhere" surface: instead of leaving users to infer
 * what a rail button, panel or workflow step does, this overlay explains each
 * tool in plain language — what it is, what it is for, and what to do next.
 * It opens from the Help rail button and the command palette, and stays a
 * non-blocking reference: closing it never discards work.
 *
 * Copy is fully keyed (i18n foundation); `en` values are the literals.
 */

interface ExplainerItem {
  icon: ReactNode;
  titleKey: MessageKey;
  whatKey: MessageKey;
  useKey: MessageKey;
  nextKey: MessageKey;
}

const ICON_PATHS: Record<string, ReactNode> = {
  script: <><path d="M5 6h14M5 12h14M5 18h9" /></>,
  assets: <><rect x="3.5" y="5" width="7" height="6" rx="1" /><rect x="13.5" y="5" width="7" height="6" rx="1" /><rect x="3.5" y="14" width="7" height="6" rx="1" /><rect x="13.5" y="14" width="7" height="6" rx="1" /></>,
  code: <><path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16" /></>,
  design: <><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z" /><path d="M12 2v20M2 12h20" /></>,
  export: <><path d="M12 3v12m0 0 4-4m-4 4-4-4" /><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></>,
  sync: <><path d="M5 12a7 7 0 0 1 12-5l2 2" /><path d="M19 12a7 7 0 0 1-12 5l-2-2" /><path d="M19 5v4h-4M5 19v-4h4" /></>,
  steps: <><path d="M9 6h11M9 12h11M9 18h7" /><circle cx="4" cy="6" r="1.4" /><circle cx="4" cy="12" r="1.4" /><circle cx="4" cy="18" r="1.4" /></>
};

const EXPLANATIONS: ExplainerItem[] = [
  {
    icon: ICON_PATHS.script,
    titleKey: 'help.explain.script.title',
    whatKey: 'help.explain.script.what',
    useKey: 'help.explain.script.use',
    nextKey: 'help.explain.script.next'
  },
  {
    icon: ICON_PATHS.assets,
    titleKey: 'help.explain.assets.title',
    whatKey: 'help.explain.assets.what',
    useKey: 'help.explain.assets.use',
    nextKey: 'help.explain.assets.next'
  },
  {
    icon: ICON_PATHS.code,
    titleKey: 'help.explain.code.title',
    whatKey: 'help.explain.code.what',
    useKey: 'help.explain.code.use',
    nextKey: 'help.explain.code.next'
  },
  {
    icon: ICON_PATHS.design,
    titleKey: 'help.explain.design.title',
    whatKey: 'help.explain.design.what',
    useKey: 'help.explain.design.use',
    nextKey: 'help.explain.design.next'
  },
  {
    icon: ICON_PATHS.export,
    titleKey: 'help.explain.export.title',
    whatKey: 'help.explain.export.what',
    useKey: 'help.explain.export.use',
    nextKey: 'help.explain.export.next'
  },
  {
    icon: ICON_PATHS.sync,
    titleKey: 'help.explain.sync.title',
    whatKey: 'help.explain.sync.what',
    useKey: 'help.explain.sync.use',
    nextKey: 'help.explain.sync.next'
  },
  {
    icon: ICON_PATHS.steps,
    titleKey: 'help.explain.workflow.title',
    whatKey: 'help.explain.workflow.what',
    useKey: 'help.explain.workflow.use',
    nextKey: 'help.explain.workflow.next'
  }
];

export function HelpOverlay({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <div className="ed-modal-backdrop" onClick={onClose}>
      <div className="ed-modal ed-help" role="dialog" aria-modal="true" aria-label={t('help.aria')} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <h2>{t('help.title')}</h2>
        <p className="ed-hint">{t('help.sub')}</p>
        <p className="ed-hint">{t('help.guideLinkHint')}{' '}<Link to="/guide" onClick={onClose} style={{ textDecoration: 'underline' }}>{t('help.guideLink')}</Link></p>
        <div className="ed-help-list">
          {EXPLANATIONS.map((item) => (
            <div className="ed-help-item" key={item.titleKey}>
              <svg className="ed-help-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"
                fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                {item.icon}
              </svg>
              <div className="ed-help-item-body">
                <h3>{t(item.titleKey)}</h3>
                <p className="ed-help-what">{t(item.whatKey)}</p>
                <p className="ed-help-use"><span className="ed-help-label">{t('help.use')}</span>{t(item.useKey)}</p>
                <p className="ed-help-next"><span className="ed-help-label">{t('help.next')}</span>{t(item.nextKey)}</p>
              </div>
            </div>
          ))}
        </div>
        <div className="ed-help-actions">
          <Link to="/guide" className="btn btn-sm btn-ghost" onClick={onClose}>{t('help.openGuide')}</Link>
          <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>{t('help.gotIt')}</button>
        </div>
      </div>
    </div>
  );
}
