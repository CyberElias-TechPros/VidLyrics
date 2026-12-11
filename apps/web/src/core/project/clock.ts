import type { Microseconds, Project } from '../types';

/** Editable cue times are relative to the song/body, not the video or its trim. */
export function projectIntroUs(project: Project): Microseconds {
  return project.design.intro.enabled ? project.design.intro.durationUs : 0;
}

export function projectOutroUs(project: Project): Microseconds {
  return project.design.outro.enabled ? project.design.outro.durationUs : 0;
}

export function lyricCompositionTime(project: Project, bodyUs: Microseconds): Microseconds {
  return projectIntroUs(project) + Math.max(0, bodyUs + project.export.globalOffsetUs);
}

export function compositionToLyricTime(project: Project, timeUs: Microseconds): Microseconds {
  return Math.max(0, timeUs - projectIntroUs(project) - project.export.globalOffsetUs);
}

/** Generated narration follows authored cues; the master song only follows the intro. */
export function narrationStartUs(project: Project): Microseconds {
  return projectIntroUs(project) + project.export.globalOffsetUs;
}
