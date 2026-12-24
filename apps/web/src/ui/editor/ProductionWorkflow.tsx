import { memo, useMemo } from 'react';
import type { Project } from '../../core/types';
import { isStoryboardSource, type ProductionRenderBlocker } from '../../core/project/production';
import { pendingWords } from '../../core/timing/review';
import { translate, type MessageKey } from '../../core/i18n/i18n';
import { useEditor } from '../../state/store';
import { useLocale } from '../useT';

const STEPS = [
  ['create', 'workflow.step.create'], ['timing', 'workflow.step.timing'], ['design', 'workflow.step.design'],
  ['preview', 'workflow.step.preview'], ['export', 'workflow.step.export']
] as const satisfies readonly (readonly [WorkflowStepKey, MessageKey])[];

type WorkflowStepKey = 'create' | 'timing' | 'design' | 'preview' | 'export';

export type WorkflowStep = WorkflowStepKey;
export type WorkflowDestination = WorkflowStep | 'import-lyrics' | 'paste-lyrics' | 'transcription' | 'narration' | 'tap-sync';

type WorkflowAction = [labelKey: MessageKey, destination: WorkflowDestination];
interface Guidance {
  message: string;
  action?: WorkflowAction;
  alternative?: WorkflowAction;
  extra?: WorkflowAction;
}

/**
 * Guide copy is keyed (i18n foundation); `en` values are byte-identical to
 * the literals the e2e suite pins. `translate` reads the active locale at
 * render time — the component subscribes via `useLocale` so a language
 * switch re-renders even through `memo`.
 */
function guide(
  step: WorkflowStep, project: Project, blocker: ProductionRenderBlocker | null,
  trackLoading: boolean, transcriptReady: boolean, pending: number, hasPendingDraft: boolean
): Guidance {
  const hasScenes = project.lyrics.lines.length > 0;
  const needsNarration = blocker === 'STALE_VOICEOVER' || blocker === 'MISSING_VOICEOVER';
  const storyboard = isStoryboardSource(project.lyrics.source);
  const message = (key: MessageKey, params?: Record<string, string | number>) => translate(key, params);

  if (step === 'create' || step === 'export') {
    if (trackLoading) return { message: message('workflow.msg.loading') };
    if (blocker === 'NO_AUDIO_FOR_RENDER') return {
      message: message('workflow.msg.noAudio'),
      action: ['workflow.action.relink', 'create']
    };
    if (needsNarration) return {
      message: blocker === 'STALE_VOICEOVER' ? message('workflow.msg.narrationStale') : message('workflow.msg.narrationMissing'),
      action: ['workflow.action.fixNarration', 'narration']
    };
  }

  switch (step) {
    case 'create':
      if (transcriptReady) return {
        message: message('workflow.msg.transcriptReady'),
        action: ['workflow.action.openTranscript', 'transcription']
      };
      if (!hasScenes && project.audio) return {
        message: message('workflow.msg.trackReady'),
        action: ['workflow.action.pasteLyrics', 'paste-lyrics'],
        alternative: ['workflow.action.importLyrics', 'import-lyrics'],
        extra: ['workflow.action.transcription', 'transcription']
      };
      if (!hasScenes) return { message: message('workflow.msg.startAnywhere') };
      return {
        message: message(project.lyrics.lines.length === 1 ? 'workflow.msg.scenesOne' : 'workflow.msg.scenesMany', { n: project.lyrics.lines.length }),
        action: ['workflow.action.reviewTiming', 'timing'],
        alternative: storyboard && !project.voiceover ? ['workflow.action.addNarration', 'narration'] : undefined
      };
    case 'timing':
      if (!hasScenes) return { message: message('workflow.msg.timingNoScenes'), action: ['workflow.action.backToCreate', 'create'] };
      return {
        message: storyboard
          ? message('workflow.msg.storyboardTiming')
          : pending
            ? message(pending === 1 ? 'workflow.msg.pendingOne' : 'workflow.msg.pendingMany', { n: pending })
            : message('workflow.msg.lineTiming'),
        action: ['workflow.action.continueDesign', 'design'],
        alternative: !storyboard && project.audio && !trackLoading && blocker !== 'NO_AUDIO_FOR_RENDER'
          ? ['workflow.action.tapSync', 'tap-sync'] : undefined
      };
    case 'design':
      return {
        message: message('workflow.msg.design'),
        action: ['workflow.action.checkPreview', 'preview']
      };
    case 'preview':
      return {
        message: hasScenes ? message('workflow.msg.preview') : message('workflow.msg.previewNoScenes'),
        action: hasScenes ? ['workflow.action.continueExport', 'export'] : ['workflow.action.backToCreate', 'create']
      };
    case 'export':
      return hasScenes
        ? { message: hasPendingDraft ? message('workflow.msg.draftPending') : message('workflow.msg.exportReady') }
        : { message: message('workflow.msg.exportNoScenes'), action: ['workflow.action.backToCreate', 'create'] };
  }
}

export const ProductionWorkflow = memo(function ProductionWorkflow({ step, blocker, trackLoading, hasPendingDraft, onNavigate, onBuild, buildBlocked }: {
  step: WorkflowStep;
  blocker: ProductionRenderBlocker | null;
  trackLoading: boolean;
  hasPendingDraft: boolean;
  onNavigate: (destination: WorkflowDestination) => void;
  onBuild: () => void;
  buildBlocked: boolean;
}) {
  useLocale(); // language switch re-renders this memoized component
  const project = useEditor(state => state.project);
  const transcriptReady = useEditor(state => state.transcription.result !== null);
  const { lines, source } = project.lyrics;
  // Counted on every step so the counter can persist outside Timing.
  const pending = useMemo(() => (!isStoryboardSource(source) ? pendingWords(lines).length : 0), [lines, source]);
  const { message, action, alternative, extra } = guide(step, project, blocker, trackLoading, transcriptReady, pending, hasPendingDraft);

  return (
    <section className="ed-workflow" aria-label={translate('workflow.region')}>
      <nav className="ed-workflow-nav" aria-label={translate('workflow.nav')}>
        <span className="ed-workflow-title" aria-hidden="true">{translate('workflow.title')}</span>
        <ol>
          {STEPS.map(([id, labelKey], index) => (
            <li key={id}>
              {/* The step number is CSS content (attr(data-num)) so the button's
                  visible text stays exactly the label: axe requires visible text
                  inside the accessible name, which tests pin as "Step N: Label". */}
              <button type="button" aria-label={translate('workflow.stepAria', { n: index + 1, label: translate(labelKey) })} aria-current={step === id ? 'step' : undefined} onClick={() => onNavigate(id)}>
                <span aria-hidden="true" data-num={`0${index + 1}`} /> {translate(labelKey)}
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <div className="ed-workflow-guide">
        <p role="status">{message}</p>
        {pending > 0 && step !== 'timing' ? (
          <button
            type="button"
            className="btn btn-sm btn-ghost ed-workflow-pending"
            title={translate('workflow.chip.title')}
            onClick={() => onNavigate('timing')}
          >
            {translate(pending === 1 ? 'workflow.chip.one' : 'workflow.chip.many', { n: pending })}
          </button>
        ) : null}
        {action || step === 'create' ? <div className="ed-workflow-actions">
          {alternative ? <button className="btn btn-sm btn-ghost" type="button" onClick={() => onNavigate(alternative[1])}>{translate(alternative[0])}</button> : null}
        {extra ? <button className="btn btn-sm btn-ghost" type="button" onClick={() => onNavigate(extra[1])}>{translate(extra[0])}</button> : null}
          {action && <button className={`btn btn-sm ${step === 'create' && !blocker ? 'btn-ghost' : 'btn-primary'}`} type="button" onClick={() => onNavigate(action[1])}>{translate(action[0])}</button>}
          {step === 'create' && <button className="btn btn-sm btn-primary" type="button" disabled={buildBlocked} onClick={onBuild}>{translate('workflow.build')}</button>}
        </div> : null}
      </div>
    </section>
  );
});
