import { memo, useMemo } from 'react';
import type { Project } from '../../core/types';
import { isStoryboardSource, type ProductionRenderBlocker } from '../../core/project/production';
import { pendingWords } from '../../core/timing/review';
import { useEditor } from '../../state/store';

const STEPS = [
  ['create', 'Create'], ['timing', 'Timing'], ['design', 'Design'], ['preview', 'Preview'], ['export', 'Export']
] as const;

export type WorkflowStep = typeof STEPS[number][0];
export type WorkflowDestination = WorkflowStep | 'import-lyrics' | 'paste-lyrics' | 'transcription' | 'narration' | 'tap-sync';

type WorkflowAction = [label: string, destination: WorkflowDestination];
interface Guidance {
  message: string;
  action?: WorkflowAction;
  alternative?: WorkflowAction;
  extra?: WorkflowAction;
}

function guide(
  step: WorkflowStep, project: Project, blocker: ProductionRenderBlocker | null,
  trackLoading: boolean, transcriptReady: boolean, pending: number, hasPendingDraft: boolean
): Guidance {
  const hasScenes = project.lyrics.lines.length > 0;
  const needsNarration = blocker === 'STALE_VOICEOVER' || blocker === 'MISSING_VOICEOVER';
  const storyboard = isStoryboardSource(project.lyrics.source);

  if (step === 'create' || step === 'export') {
    if (trackLoading) return { message: 'Decoding and analyzing the track locally…' };
    if (blocker === 'NO_AUDIO_FOR_RENDER') return {
      message: 'The timeline is intact. Re-link the original track to restore playback and rendering.',
      action: ['Re-link options', 'create']
    };
    if (needsNarration) return {
      message: blocker === 'STALE_VOICEOVER' ? 'Narration needs updating after a scene edit.' : 'The generated narration is not available in this browser.',
      action: ['Fix narration', 'narration']
    };
  }

  switch (step) {
    case 'create':
      if (transcriptReady) return {
        message: 'The transcript is ready to inspect before applying it to the timeline.',
        action: ['Open transcript', 'transcription']
      };
      if (!hasScenes && project.audio) return {
        message: 'Track ready. Add timed lyrics or generate a local draft.',
        action: ['Paste lyrics', 'paste-lyrics'],
        alternative: ['Import lyric file', 'import-lyrics'],
        extra: ['Transcription tools', 'transcription']
      };
      if (!hasScenes) return { message: 'Start with a song, a script, a storyboard, or a code template.' };
      return {
        message: `${project.lyrics.lines.length} ${project.lyrics.lines.length === 1 ? 'scene' : 'scenes'} on the shared timeline.`,
        action: ['Review timing', 'timing'],
        alternative: storyboard && !project.voiceover ? ['Add narration', 'narration'] : undefined
      };
    case 'timing':
      if (!hasScenes) return { message: 'Add lyrics or scenes before reviewing timing.', action: ['Back to create', 'create'] };
      return {
        message: storyboard
          ? 'Check scene lengths, gaps and transitions in the storyboard.'
          : pending
            ? `${pending} ${pending === 1 ? 'word has' : 'words have'} estimated or low-confidence timing.`
            : 'Check line timing against the timeline.',
        action: ['Continue to design', 'design'],
        alternative: !storyboard && project.audio && !trackLoading && blocker !== 'NO_AUDIO_FOR_RENDER'
          ? ['Tap-sync lines', 'tap-sync'] : undefined
      };
    case 'design':
      return {
        message: 'Set direction, type, artwork and motion without replacing your cues.',
        action: ['Check preview', 'preview']
      };
    case 'preview':
      return {
        message: hasScenes ? 'Play through the timeline and check the crop before rendering.' : 'Add a scene to preview the video.',
        action: hasScenes ? ['Continue to export', 'export'] : ['Back to create', 'create']
      };
    case 'export':
      return hasScenes
        ? { message: hasPendingDraft ? 'Unapplied drafts are not included. Export uses the last applied scenes.'
          : 'Render here, or download subtitles, a spec or a project backup.' }
        : { message: 'Add scenes to render a video. You can still download a project backup.', action: ['Back to create', 'create'] };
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
  const project = useEditor(state => state.project);
  const transcriptReady = useEditor(state => state.transcription.result !== null);
  const { lines, source } = project.lyrics;
  // Counted on every step so the counter can persist outside Timing.
  const pending = useMemo(() => (!isStoryboardSource(source) ? pendingWords(lines).length : 0), [lines, source]);
  const { message, action, alternative, extra } = guide(step, project, blocker, trackLoading, transcriptReady, pending, hasPendingDraft);

  return (
    <section className="ed-workflow" aria-label="Production workflow">
      <nav className="ed-workflow-nav" aria-label="Production steps">
        <span className="ed-workflow-title" aria-hidden="true">Workflow</span>
        <ol>
          {STEPS.map(([id, label], index) => (
            <li key={id}>
              {/* The step number is CSS content (attr(data-num)) so the button's
                  visible text stays exactly the label: axe requires visible text
                  inside the accessible name, which tests pin as "Step N: Label". */}
              <button type="button" aria-label={`Step ${index + 1}: ${label}`} aria-current={step === id ? 'step' : undefined} onClick={() => onNavigate(id)}>
                <span aria-hidden="true" data-num={`0${index + 1}`} /> {label}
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
            title="Open the word timing review"
            onClick={() => onNavigate('timing')}
          >
            {pending} {pending === 1 ? 'word' : 'words'} to review
          </button>
        ) : null}
        {action || step === 'create' ? <div className="ed-workflow-actions">
          {alternative ? <button className="btn btn-sm btn-ghost" type="button" onClick={() => onNavigate(alternative[1])}>{alternative[0]}</button> : null}
        {extra ? <button className="btn btn-sm btn-ghost" type="button" onClick={() => onNavigate(extra[1])}>{extra[0]}</button> : null}
          {action && <button className={`btn btn-sm ${step === 'create' && !blocker ? 'btn-ghost' : 'btn-primary'}`} type="button" onClick={() => onNavigate(action[1])}>{action[0]}</button>}
          {step === 'create' && <button className="btn btn-sm btn-primary" type="button" disabled={buildBlocked} onClick={onBuild}>Build draft</button>}
        </div> : null}
      </div>
    </section>
  );
});
