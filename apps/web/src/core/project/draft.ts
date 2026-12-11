import { suggestEnergyMap } from '../audio/energyMap';
import type { SpectrumEnvelope } from '../audio/spectrum';
import { applyPreset, type StylePreset } from '../design/savedPresets';
import { applyShots, planShots, type Treatment } from '../director/plan';
import { parseLyrics } from '../lyrics/parse';
import { lyricsFromImport, lyricsFromTranscript } from '../lyrics/projectLyrics';
import { splitScriptToTimedScenes } from '../lyrics/script';
import type { TranscriptCue } from '../lyrics/transcript';
import { compileVideoSpec } from '../spec/compiler';
import { parseVideoSpecJson } from '../spec/schema';
import { matchTranscript } from '../timing/transcriptMatch';
import type { AudioCue, Project } from '../types';

export const MAX_DRAFT_TEXT = 200_000;

export type DraftSource =
  | { kind: 'current' }
  | { kind: 'song'; text: string; fileName?: string; transcribe: boolean }
  | { kind: 'script'; text: string; narrate: boolean }
  | { kind: 'code'; text: string; narrate: boolean };

/** One source owns the cut. Optional layers never re-import its content. */
export function composeDraftCut(base: Project, source: DraftSource, cues?: TranscriptCue[]): Project {
  if (source.kind === 'current') {
    if (!base.lyrics.lines.length) throw new Error('Add scenes or lyrics before styling the current cut.');
    return base;
  }
  if (source.text.length > MAX_DRAFT_TEXT) throw new Error('Use at most 200,000 characters in a draft.');
  // New content gets new narration, if requested; never leave stale audio
  // enabled from an unrelated cut. Existing original audio and cues stay linked.
  const fresh = { ...base, voiceover: null };
  switch (source.kind) {
    case 'script': {
      const { lines } = splitScriptToTimedScenes(source.text, { mode: 'sentences' });
      if (!lines.length) throw new Error('Enter a script with at least one readable scene.');
      return { ...fresh, lyrics: { source: 'script', originalText: source.text, originalFileName: null, lines }, sections: [] };
    }
    case 'code': {
      const parsed = parseVideoSpecJson(source.text);
      if (!parsed.spec) {
        const issue = parsed.issues[0];
        throw new Error(issue ? `${issue.path ? `${issue.path}: ` : ''}${issue.message}` : 'Enter a valid VidLyrics JSON specification.');
      }
      if (!parsed.spec.scenes.length) throw new Error('The video specification needs at least one scene.');
      return compileVideoSpec(parsed.spec, { baseProject: fresh });
    }
    case 'song': {
      const durationUs = fresh.audio?.durationUs;
      if (!durationUs) throw new Error('Choose an original song for this draft.');
      if (source.text.trim()) {
        const parsed = parseLyrics(source.text, source.fileName ?? 'lyrics.txt');
        if (!parsed.lines.length) throw new Error(parsed.warnings[0] ?? 'Enter readable lyrics or choose local transcription.');
        return { ...fresh, ...lyricsFromImport(parsed, source.text, durationUs, source.fileName ? 'file' : 'user', source.fileName ?? null) };
      }
      if (cues?.length) return { ...fresh, ...lyricsFromTranscript(cues, durationUs) };
      throw new Error('Add lyrics or select local transcription to generate them from the song.');
    }
  }
}

export function refineDraftTiming(project: Project, cues: TranscriptCue[]) {
  const patches = matchTranscript(project.lyrics.lines, cues);
  return {
    matched: patches.size,
    project: patches.size ? { ...project, lyrics: { ...project.lyrics, lines: project.lyrics.lines.map(line => patches.get(line.id) ?? line) } } : project
  };
}

export function layerDraft(project: Project, options: {
  artworkId?: string;
  music?: AudioCue;
  style?: StylePreset;
  direction?: Treatment;
  spectrum?: SpectrumEnvelope | null;
  analyzeSong?: boolean;
}): Project {
  let cut = project;
  const { artworkId, music, style, direction, spectrum, analyzeSong } = options;
  if (analyzeSong && cut.audio && spectrum && !cut.audio.energyMap?.length) {
    cut = { ...cut, audio: { ...cut.audio, energyMap: suggestEnergyMap(spectrum, cut.audio.durationUs) } };
  }
  if (style) cut = { ...cut, design: applyPreset(cut.design, style) };
  if (artworkId) cut = { ...cut, design: { ...cut.design, background: {
    ...cut.design.background, kind: 'image', assetId: artworkId, scrim: Math.max(0.3, cut.design.background.scrim)
  } } };
  if (direction) cut = applyShots(cut, planShots(cut, spectrum ?? null, direction, false));
  if (music) cut = { ...cut, audioCues: [...cut.audioCues, music] };
  return cut;
}
