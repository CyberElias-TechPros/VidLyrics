import type { Line, Project } from '../../core/types';
import type { EditorState } from '../../state/store';

/**
 * Contextual inspector helpers.
 *
 * The inspector must always explain *why* it is showing what it shows: when the
 * user selects an object on the timeline, the panel offers the controls that
 * belong to that object instead of leaving the selection silent. These helpers
 * are pure so the mapping from selection → inspector affordance is unit
 * testable without a DOM.
 */

export type InspectorPanel = EditorState['panel'];

export interface InspectorContext {
  /** Number of timeline objects in the current selection. */
  count: number;
  /** Short excerpt of the first selected scene for the context bar. */
  label: string | null;
  /** Panel that owns the selected object's controls. */
  ownerPanel: 'lyrics';
  /** True when the inspector is already showing the owning panel. */
  resolved: boolean;
  /** Human-readable description of what is selected. */
  description: string;
}

const EXCERPT_LENGTH = 48;

export function excerptLine(line: Line): string {
  const text = (line.text || line.scene?.kicker || line.scene?.subtext || '').replace(/\s+/g, ' ').trim();
  if (!text) return 'empty scene';
  return text.length > EXCERPT_LENGTH ? `${text.slice(0, EXCERPT_LENGTH - 1)}…` : text;
}

/**
 * Describe the current timeline selection for the inspector.
 *
 * Returns null when nothing is selected — the context bar only exists to make
 * a selection actionable, so it disappears with the selection.
 */
export function describeSelection(
  lines: Line[],
  selectedIds: string[],
  panel: InspectorPanel
): InspectorContext | null {
  if (selectedIds.length === 0) return null;
  const selected = selectedIds
    .map((id) => lines.find((line) => line.id === id))
    .filter((line): line is Line => Boolean(line));
  if (selected.length === 0) return null;
  const first = selected[0]!;
  const count = selected.length;
  return {
    count,
    label: excerptLine(first),
    ownerPanel: 'lyrics',
    resolved: panel === 'lyrics',
    description: count === 1 ? '1 scene selected' : `${count} scenes selected`
  };
}

/** Which workflow step owns a panel — used by deep links and the palette. */
export function workflowStepForPanel(panel: InspectorPanel): 'create' | 'design' | 'export' {
  if (panel === 'design') return 'design';
  if (panel === 'export') return 'export';
  return 'create';
}

/**
 * A one-line status used by the header status pill and the command palette:
 * save state, audio readiness, narration and transcription state in a single
 * glanceable string. Kept pure so tests can assert the copy.
 */
export function studioStatusText(input: {
  save: string;
  audioReady: boolean;
  hasAudio: boolean;
  audioMissing: boolean;
  sceneCount: number;
  transcriptionState: string;
  voiceoverState: string;
}): string {
  const parts: string[] = [input.save];
  if (input.audioMissing) parts.push('audio needs re-link');
  else if (input.audioReady) parts.push('audio ready');
  else if (input.hasAudio) parts.push('audio linked');
  if (input.voiceoverState !== 'IDLE') parts.push(`narration ${input.voiceoverState.toLowerCase()}`);
  if (input.transcriptionState !== 'IDLE') parts.push(`transcription ${input.transcriptionState.toLowerCase()}`);
  if (input.sceneCount > 0) parts.push(`${input.sceneCount} scene${input.sceneCount === 1 ? '' : 's'}`);
  return parts.join(' · ');
}

/** Convenience wrapper over the live project used by the header. */
export function studioStatusForProject(
  project: Project,
  input: { save: string; audioReady: boolean; audioMissing: boolean; transcriptionState: string; voiceoverState: string }
): string {
  return studioStatusText({
    save: input.save,
    audioReady: input.audioReady,
    hasAudio: Boolean(project.audio),
    audioMissing: input.audioMissing,
    sceneCount: project.lyrics.lines.length,
    transcriptionState: input.transcriptionState,
    voiceoverState: input.voiceoverState
  });
}
