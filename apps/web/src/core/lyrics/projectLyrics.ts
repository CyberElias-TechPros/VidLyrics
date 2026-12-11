import type { Project } from '../types';
import { createLine } from '../project/factory';
import { usFromMs } from '../time';
import { postProcess } from '../timing/postprocess';
import { importLines } from './importLines';
import { normalizeDisplay } from './normalize';
import type { ParsedLyrics } from './parse';
import { inferSections } from './structure';
import type { TranscriptCue } from './transcript';

type ProjectLyrics = Pick<Project, 'lyrics' | 'sections'>;

export function lyricsFromImport(
  parsed: ParsedLyrics, text: string, durationUs: number | null, source: Project['lyrics']['source'], fileName: string | null
): ProjectLyrics {
  const lines = importLines(parsed, durationUs);
  const structure = inferSections(lines);
  for (const line of lines) line.sectionId = structure.assignment.get(line.id) ?? null;
  return { lyrics: { source, originalText: text, originalFileName: fileName, lines }, sections: structure.sections };
}

export function lyricsFromTranscript(cues: TranscriptCue[], durationUs: number | null): ProjectLyrics {
  const lines = cues.map(cue => createLine(normalizeDisplay(cue.text), {
    start: Math.max(0, Math.round(cue.startUs)),
    end: Math.max(0, Math.round(cue.startUs), Math.round(cue.endUs)),
    source: 'asr', confidence: 0.65
  })).filter(line => line.text.length > 0);
  const originalText = lines.map(line => line.text).join('\n');
  const structure = inferSections(lines);
  for (const line of lines) line.sectionId = structure.assignment.get(line.id) ?? null;
  const processed = postProcess(lines, { durationUs, applyLeadIn: false, minLineUs: usFromMs(250), gapFillUs: usFromMs(150) });
  return { lyrics: { source: 'asr', originalText, originalFileName: null, lines: processed }, sections: structure.sections };
}
