import { isVoiceoverCurrent } from '../audio/voiceover';
import { planAudioPlacements } from '../export/audioPlan';
import { projectIntroUs, projectOutroUs } from './clock';
import { usFromSeconds } from '../time';
import type { ExportSettings, LyricSource, Project, RenderState } from '../types';

export function isStoryboardSource(source: LyricSource): boolean {
  return source === 'script' || source === 'spec';
}

export function isRenderInProgress(state: RenderState): boolean {
  return state === 'QUEUED' || state === 'PREPARING' || state === 'RENDERING' ||
    state === 'ENCODING' || state === 'MUXING' || state === 'VALIDATING';
}

export function exportSettingsForTimeline(settings: ExportSettings, durationUs: number): ExportSettings {
  const startUs = Math.max(0, settings.rangeStartUs);
  const endUs = settings.rangeEndUs > startUs ? settings.rangeEndUs : durationUs;
  // Keep the encoder's historical 200 ms minimum and explicit output tails.
  const resolvedEndUs = endUs > startUs ? Math.max(endUs, startUs + 200_000) : endUs;
  if (startUs === settings.rangeStartUs && resolvedEndUs === settings.rangeEndUs) return settings;
  return { ...settings, rangeStartUs: startUs, rangeEndUs: resolvedEndUs };
}

export type ProductionRenderBlocker = 'NO_AUDIO_FOR_RENDER' | 'LYRICS_EMPTY' | 'STALE_VOICEOVER' | 'MISSING_VOICEOVER';

/** Shared by the workflow, the export controls and the actual browser render. */
export function productionRenderBlocker(
  project: Project,
  runtime: { audioMissing: boolean; voiceoverAvailable: boolean; startUs?: number; endUs?: number }
): ProductionRenderBlocker | null {
  const full = exportSettingsForTimeline(project.export, projectTimelineDurationUs(project));
  const placements = planAudioPlacements(project, runtime.startUs ?? full.rangeStartUs, runtime.endUs ?? full.rangeEndUs);
  if (runtime.audioMissing && placements.some(p => p.kind === 'song')) return 'NO_AUDIO_FOR_RENDER';
  if (!project.lyrics.lines.length) return 'LYRICS_EMPTY';

  if (placements.some(p => p.kind === 'narration')) {
    if (!isVoiceoverCurrent(project)) return 'STALE_VOICEOVER';
    if (!runtime.voiceoverAvailable) return 'MISSING_VOICEOVER';
  }
  return null;
}

/** Shared clock for the ruler, preview, export and a music bed fitted to the cut. */
export function projectBodyDurationUs(project: Project, offsetUs = project.export.globalOffsetUs): number {
  const lastLine = project.lyrics.lines.reduce((max, line) => Math.max(max, line.end), 0);
  const voiceDur = project.voiceover?.enabled ? project.voiceover.durationUs + offsetUs : 0;
  const cueEndUs = (project.audioCues ?? []).reduce((end, cue) => cue.enabled ? Math.max(end, cue.startUs + cue.durationUs) : end, 0);
  // Layer cues are placed on the composition ruler, not the body clock.
  const introUs = projectIntroUs(project);
  return Math.max(project.audio?.durationUs ?? 0, voiceDur, cueEndUs - introUs, lastLine + offsetUs);
}

export function projectTimelineDurationUs(project: Project): number {
  const introUs = projectIntroUs(project);
  const outroUs = projectOutroUs(project);
  return Math.max(introUs + projectBodyDurationUs(project) + outroUs, usFromSeconds(1));
}
