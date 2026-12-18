/**
 * AI Creative Director (audit §G): turn a project into a validated
 * `vidlyrics.spec` document through the strict schema — no code execution,
 * no network, no model required. The deterministic rules below are the
 * always-available fallback; `buildAiSpecPrompt()` (templates.ts) hands the
 * same spec format to any external model, which only ever chooses
 * parameters — the browser keeps rendering. Every run is reproducible:
 * same project in, same spec out.
 */

import type { Project } from '../types';
import { projectToVideoSpec } from './compiler';
import { parseVideoSpecJson, type VideoSpec } from './schema';
import { getVideoTemplate } from './templates';

/** Entrances the Android cut accepts — the director never picks a refused one. */
const CUT_SAFE_ENTERS = new Set(['fade', 'rise', 'clip', 'blur', 'typewriter', 'drop', 'wordPop', 'none']);

export interface DirectorAnalysis {
  /** Style profile chosen (named after the starter templates). */
  profileId: 'social-reel' | 'script-explainer' | 'data-deck';
  /** Human-readable rule outcomes, surfaced in the UI notification. */
  reasons: string[];
}

function averageLineChars(project: Project): number {
  const lines = project.lyrics.lines.filter((line) => line.text.trim().length > 0);
  if (lines.length === 0) return 0;
  const chars = lines.reduce((sum, line) => sum + line.text.trim().length, 0);
  return chars / lines.length;
}

function totalDurationMs(project: Project): number {
  return project.lyrics.lines.reduce((max, line) => Math.max(max, line.end), 0) / 1000;
}

function digitHeavyRatio(project: Project): number {
  const lines = project.lyrics.lines.filter((line) => line.text.trim().length > 0);
  if (lines.length === 0) return 0;
  const withDigits = lines.filter((line) => /\d/.test(line.text)).length;
  return withDigits / lines.length;
}

function energyLevel(project: Project): 'quiet' | 'steady' | 'lift' {
  const map = project.audio?.energyMap;
  if (!map || map.length === 0) return 'steady';
  const counts = { quiet: 0, steady: 0, lift: 0 };
  for (const marker of map) counts[marker.level] += 1;
  if (counts.lift > counts.quiet && counts.lift >= counts.steady) return 'lift';
  if (counts.quiet > counts.lift && counts.quiet > counts.steady) return 'quiet';
  return 'steady';
}

/**
 * Deterministic rule pass over the project. Picks pacing, karaoke mode,
 * background family and a first effect — never touching lyrics, timings,
 * aspect or theme identity.
 */
export function analyzeProject(project: Project): DirectorAnalysis {
  const reasons: string[] = [];
  const avgChars = averageLineChars(project);
  const durationMs = totalDurationMs(project);
  const digitRatio = digitHeavyRatio(project);

  let profileId: DirectorAnalysis['profileId'];
  if (digitRatio >= 0.3) {
    profileId = 'data-deck';
    reasons.push(`${Math.round(digitRatio * 100)}% of scenes carry numbers — data-deck pacing`);
  } else if (durationMs > 0 && durationMs <= 60_000 && avgChars > 0 && avgChars <= 60 && project.lyrics.lines.length >= 3) {
    profileId = 'social-reel';
    reasons.push(`short cut (${Math.round(durationMs / 1000)}s, ${Math.round(avgChars)} chars/scene) — social-reel pacing`);
  } else {
    profileId = 'script-explainer';
    reasons.push('long-form narration — explainer pacing');
  }
  return { profileId, reasons };
}

/**
 * Produce a validated spec for the current project: the project's own
 * scenes and timings, restyled by the rule pass. An empty project returns
 * the chosen starter template wholesale (the mode entry point from §F).
 * The result always round-trips through `parseVideoSpecJson`.
 */
export function directSpec(project: Project): { spec: VideoSpec; analysis: DirectorAnalysis } {
  const analysis = analyzeProject(project);
  const hasLines = project.lyrics.lines.some((line) => line.text.trim().length > 0);

  if (!hasLines) {
    const template = getVideoTemplate(analysis.profileId);
    const parsed = parseVideoSpecJson(JSON.stringify(template.spec));
    if (!parsed.ok || !parsed.spec) throw new Error('Director template failed spec validation.');
    return { spec: parsed.spec, analysis: { ...analysis, reasons: [...analysis.reasons, `empty project — loaded the ${template.name} starter`] } };
  }

  const base = projectToVideoSpec(project);
  const avgChars = averageLineChars(project);
  const energy = energyLevel(project);
  const spec: VideoSpec = { ...base };

  // Pacing: punchy for short scenes, calmer for long ones. Only entrances
  // the Android cut accepts are ever chosen.
  const enter = avgChars > 0 && avgChars <= 28 ? 'rise' : 'clip';
  const enterMs = avgChars > 0 && avgChars <= 28 ? 260 : 420;
  const exitMs = avgChars > 0 && avgChars <= 28 ? 180 : 280;
  spec.motion = { ...spec.motion, enter, exit: 'fade', enterMs, exitMs };
  analysis.reasons.push(`motion: ${enter} in ${enterMs}ms / fade out ${exitMs}ms for ${Math.round(avgChars)}-char scenes`);

  // Karaoke follows scene length: word-level for punchy lines, line fill
  // only for very long narration.
  const karaoke = avgChars > 0 && avgChars <= 36 ? 'word' : avgChars <= 90 ? 'progressive' : 'line';
  spec.karaoke = karaoke;
  analysis.reasons.push(`karaoke: ${karaoke}`);

  // Background family follows the baked energy map (or goes playful when
  // there is no music at all).
  if (!project.audio) {
    spec.background = { ...spec.background, kind: 'particles', particles: { seed: 104_729, formation: 'sphere' } };
    analysis.reasons.push('no audio track — seeded particle background');
  } else if (energy === 'lift') {
    spec.background = { ...spec.background, kind: 'visualizer', scrim: Math.max(0.4, spec.background?.scrim ?? 0) };
    analysis.reasons.push('energy map lifts — reactive visualizer with a readability scrim');
  } else if (energy === 'quiet') {
    spec.background = { ...spec.background, kind: 'mesh', scrim: Math.max(0.35, spec.background?.scrim ?? 0) };
    analysis.reasons.push('quiet energy map — calm mesh background');
  } else {
    analysis.reasons.push('steady energy — keep the theme gradient');
  }

  // Typography: uppercase punch for short scenes, standard case otherwise.
  spec.typography = { ...spec.typography, uppercase: avgChars > 0 && avgChars <= 28 };

  // A first effect only when the stack is empty — never clobber authoring.
  if (!spec.effects || spec.effects.length === 0) {
    spec.effects = [
      { id: 'fx_directed_vignette', effectId: 'vignette', enabled: true, params: { strength: 0.35 } }
    ];
    analysis.reasons.push('empty effect stack — added a subtle vignette');
  }

  // Guard the contract: only cut-safe entrances, and the whole document
  // must survive the strict parser before it reaches the editor.
  if (spec.motion?.enter && !CUT_SAFE_ENTERS.has(spec.motion.enter)) {
    spec.motion.enter = 'rise';
  }
  const parsed = parseVideoSpecJson(JSON.stringify(spec));
  if (!parsed.ok || !parsed.spec) throw new Error('Director produced a spec that failed validation.');
  return { spec: parsed.spec, analysis };
}
