import type { AudioCueRole, Microseconds, Project } from '../types';
import { effectiveAudioBusGain, isAudioBusAudible } from '../audio/buses';
import { narrationStartUs, projectIntroUs } from '../project/clock';
import type { AudioLayerInput } from '../audio/voiceover';

export interface AudioPlacement extends Omit<AudioLayerInput, 'samples' | 'sampleRate' | 'channels' | 'role' | 'durationUs'> {
  kind: 'song' | 'narration' | 'cue';
  role: AudioCueRole;
  assetId: string;
  fileName: string;
  durationUs: Microseconds;
}

/** Immutable mix intent. Muted, zero-gain and out-of-range clips aren't required media. */
export function planAudioPlacements(project: Project, startUs: number, endUs: number): AudioPlacement[] {
  if (!project.export.includeAudio) return [];
  const placements: AudioPlacement[] = [];
  const { audio, audioBuses, voiceover } = project;
  const add = (placement: AudioPlacement) => {
    if (placement.gain > 0 && isAudioBusAudible(audioBuses, placement.role) && placement.timelineStartUs < endUs &&
        placement.timelineStartUs + placement.durationUs > startUs) placements.push(placement);
  };
  if (audio) add({ kind: 'song', role: 'music', assetId: audio.assetId, fileName: audio.fileName,
    timelineStartUs: projectIntroUs(project), durationUs: audio.durationUs,
    gain: effectiveAudioBusGain(voiceover?.enabled ? voiceover.musicGain : 1, audioBuses.music.gain) });
  if (voiceover?.enabled) add({ kind: 'narration', role: 'dialogue', assetId: voiceover.assetId, fileName: 'Generated narration',
    timelineStartUs: narrationStartUs(project), durationUs: voiceover.durationUs,
    gain: effectiveAudioBusGain(voiceover.speechGain, audioBuses.dialogue.gain) });
  for (const cue of project.audioCues) if (cue.enabled) {
    const durationUs = cue.loop ? cue.durationUs : Math.min(cue.durationUs, cue.sourceOutUs - cue.sourceInUs);
    if (durationUs > 0) add({ kind: 'cue', role: cue.role, assetId: cue.assetId, fileName: cue.fileName,
      timelineStartUs: cue.startUs, durationUs, sourceInUs: cue.sourceInUs, sourceOutUs: cue.sourceOutUs,
      fadeInUs: cue.fadeInUs, fadeOutUs: cue.fadeOutUs, loop: cue.loop,
      gain: effectiveAudioBusGain(cue.gain, audioBuses[cue.role].gain) });
  }
  return placements;
}
