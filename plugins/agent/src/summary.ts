import type { Project } from '../../../apps/web/src/core/types';

/**
 * Shared shape returned by every project-touching agent tool: a compact,
 * human- and model-readable summary plus any migration notes, so an agent can
 * decide what to do next without shipping the whole project back.
 */
export interface ProjectSummary {
  title: string;
  artist: string;
  formatVersion: number;
  source: Project['lyrics']['source'];
  scenes: number;
  timedScenes: number;
  durationSeconds: number;
  audio: { linked: boolean; fileName: string | null; durationSeconds: number | null };
  voiceover: { enabled: boolean; mode: string | null; voiceId: string | null };
  audioLayers: number;
  design: { theme: string; aspect: string };
  export: { codec: string; fps: number; width: number; height: number };
  migration?: { fromVersion: number; steps: string[]; defaultsFilledFields: string[] };
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function summariseProject(
  project: Project,
  migration?: { fromVersion: number; steps: string[]; defaultsFilledFields: string[] }
): ProjectSummary {
  const lines = project.lyrics.lines;
  const durationUs = lines.reduce((max, line) => Math.max(max, line.end), 0);
  const summary: ProjectSummary = {
    title: project.meta.title || '(untitled)',
    artist: project.meta.artist || '',
    formatVersion: project.formatVersion,
    source: project.lyrics.source,
    scenes: lines.length,
    timedScenes: lines.filter((line) => line.start > 0 || line.end > 0).length,
    durationSeconds: round(durationUs / 1_000_000),
    audio: {
      linked: Boolean(project.audio),
      fileName: project.audio?.fileName ?? null,
      durationSeconds: project.audio ? round(project.audio.durationUs / 1_000_000) : null
    },
    voiceover: {
      enabled: Boolean(project.voiceover?.enabled),
      mode: project.voiceover?.mode ?? null,
      voiceId: project.voiceover?.voiceId ?? null
    },
    audioLayers: project.audioCues.length,
    design: { theme: project.design.themeId, aspect: project.design.aspectId },
    export: {
      codec: project.export.codec,
      fps: project.export.fps,
      width: project.export.width,
      height: project.export.height
    }
  };
  if (migration && (migration.steps.length > 0 || migration.defaultsFilledFields.length > 0)) {
    summary.migration = migration;
  }
  return summary;
}
