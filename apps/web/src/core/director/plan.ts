import type { Project, SceneVisual, EnergyMarker, CandidateStatus, StoryboardMark } from '../types';
import type { SpectrumEnvelope } from '../audio/spectrum';

export const treatments = {
  sanctuary: { name: 'Sanctuary', colors: ['#101221', '#643949', '#efae78'], accent: '#ffe2ab' },
  afterglow: { name: 'Afterglow', colors: ['#0b1027', '#422276', '#337697'], accent: '#9cf5ff' },
  editorial: { name: 'Editorial', colors: ['#191a1c', '#353a40', '#535a5f'], accent: '#ffdf99' }
};
export type Treatment = keyof typeof treatments;
export interface ShotCandidate {
  visual: SceneVisual;
  reason: string;
  status: CandidateStatus;
}

export interface Shot {
  id: string;
  text: string;
  reason: string;
  /** The computed base visual — candidate 0's visual. */
  visual: SceneVisual;
  /** Alternatives for the rough-draft review loop; index aligns with `pick`. */
  candidates: ShotCandidate[];
  /** Index of the candidate chosen for the cut (defaults to 0). */
  pick: number;
}

/** Sample each cue's envelope on its own media clock. Bounded even for overlapping/very long cues. */
function strength(env: SpectrumEnvelope | null, start: number, end: number): number | null {
  if (!env || !env.frameCount || env.frameUs <= 0) return null;
  const stride = env.bands.length / env.frameCount;
  if (!Number.isInteger(stride) || stride < 1) return null;
  let sum = 0, count = 0;
  for (let i = 0; i < 24; i++) {
    const f = Math.floor((start + (end - start) * (i + 0.5) / 24) / env.frameUs);
    if (f < 0 || f >= env.frameCount) continue;
    for (let b = 0; b < stride; b++) { sum += env.bands[f * stride + b]!; count++; }
  }
  return count ? sum / (count * 255) : null;
}

export function planShots(project: Project, env: SpectrumEnvelope | null, family: Treatment, still: boolean): Shot[] {
  const palette = treatments[family];
  const sections = new Map(project.sections.map(s => [s.id, s]));
  const energies = project.lyrics.lines.map(l => strength(env, l.start, l.end));
  const sorted = energies.filter((e): e is number => e !== null).sort((a,b) => a-b);
  const upper = sorted[Math.floor(sorted.length * 0.65)] ?? 1;
  const low = sorted[0] ?? 0;
  return project.lyrics.lines.map((line, index) => {
    const energy = energies[index];
    const section = sections.get(line.sectionId ?? '');
    const marker = project.audio?.energyMap?.reduce<EnergyMarker | null>((prev, m) => m.start <= (line.start + line.end) / 2 && (!prev || m.start > prev.start) ? m : prev, null);
    const lift = marker ? marker.level === 'lift' : (energy != null && energy > low + 0.04 && energy >= upper) || ['CHORUS','HOOK','REFRAIN'].includes(section?.kind ?? '');
    const quiet = marker ? marker.level === 'quiet' : energy != null && energy < 0.025;
    const moving = !still && !quiet;
    const world = family === 'afterglow' ? 'horizon' : family === 'sanctuary' ? 'mesh' : 'gradient';
    const reason = [section?.label || `Scene ${index + 1}`, energy == null ? 'no audio analysis' : `${Math.round(energy * 100)}% spectral energy`, marker ? `accepted ${marker.level}` : lift ? 'emphasis' : 'hold'].join(' · ');
    const base: SceneVisual = { accent: palette.accent, enter: moving ? (lift ? 'rise' : 'fade') : 'none', exit: moving ? 'fade' : 'none',
      transition: moving ? (lift && family !== 'editorial' ? 'wipe' : 'fade') : 'none',
      background: { kind: world, colors: [...palette.colors], scrim: lift ? 0.32 : 0.46, motion: moving ? (lift ? 0.7 : 0.24) : 0 } };
    return { id: line.id, text: line.text, reason, visual: base, candidates: candidateVariants(base, reason, family), pick: 0 };
  });
}

/** Three deterministic alternatives per shot: the computed base plus a calmer
 * and a bolder read of the same decision, so the review loop has something to
 * mark without inventing new content. */
function candidateVariants(base: SceneVisual, reason: string, family: Treatment): ShotCandidate[] {
  const scrim = base.background?.scrim ?? 0.46;
  const motion = base.background?.motion ?? 0;
  const soft: SceneVisual = {
    ...base,
    enter: 'fade',
    transition: base.transition === 'none' ? 'none' : 'fade',
    ...(base.background ? { background: { ...base.background, scrim: Math.min(0.72, scrim + 0.08), motion: motion * 0.5 } } : {})
  };
  const bold: SceneVisual = {
    ...base,
    enter: base.enter === 'none' ? 'none' : 'rise',
    transition: base.transition === 'none' || family === 'editorial' ? base.transition : 'wipe',
    ...(base.background ? { background: { ...base.background, scrim: Math.max(0.18, scrim - 0.1), motion: Math.min(1, motion * 1.4) } } : {})
  };
  return [
    { visual: base, reason, status: 'draft' },
    { visual: soft, reason: `${reason} · soft hold`, status: 'draft' },
    { visual: bold, reason: `${reason} · bold lift`, status: 'draft' }
  ];
}

/** Overlay persisted review marks; stale marks (candidate count changed) are dropped. */
export function withMark(shot: Shot, mark?: StoryboardMark): Shot {
  if (!mark || mark.status.length !== shot.candidates.length) return shot;
  const pick = Number.isInteger(mark.pick) && mark.pick >= 0 && mark.pick < shot.candidates.length ? mark.pick : 0;
  return {
    ...shot,
    pick,
    candidates: shot.candidates.map((c, i) => ({ ...c, status: mark.status[i] ?? 'draft' }))
  };
}

/** Mark one candidate draft, usable or rejected (immutable). */
export function markCandidate(shot: Shot, index: number, status: CandidateStatus): Shot {
  if (index < 0 || index >= shot.candidates.length) return shot;
  return { ...shot, candidates: shot.candidates.map((c, i) => (i === index ? { ...c, status } : c)) };
}

/** "Use this one": a rejected candidate can never be picked. */
export function setPick(shot: Shot, index: number): Shot {
  const candidate = shot.candidates[index];
  if (!candidate || candidate.status === 'rejected') return shot;
  return { ...shot, pick: index };
}

/** Resolve the candidate for the cut: a usable pick wins, then the first
 * usable candidate, then the first not rejected. Even when everything is
 * rejected the base still renders — rejection filters choices, it never
 * blanks a scene. */
export function chosenCandidate(shot: Shot): ShotCandidate {
  const candidates = shot.candidates;
  const picked = candidates[shot.pick];
  if (picked?.status === 'usable') return picked;
  const usable = candidates.find(c => c.status === 'usable');
  if (usable) return usable;
  const fallback = picked && picked.status !== 'rejected' ? picked : candidates.find(c => c.status !== 'rejected');
  return fallback ?? candidates[0] ?? { visual: shot.visual, reason: shot.reason, status: 'draft' };
}

/** Keep semantic fields, authored images, narration, word IDs and timing. */
export function applyShots(project: Project, shots: Shot[]): Project {
  const marks = project.ui.storyboard;
  const byId = new Map(shots.map(shot => [shot.id, chosenCandidate(withMark(shot, marks?.[shot.id])).visual]));
  return { ...project, lyrics: { ...project.lyrics, lines: project.lyrics.lines.map(line => {
    const patch = byId.get(line.id);
    if (!patch) return line;
    const hasArt = (line.scene?.background?.kind ?? project.design.background.kind) === 'image';
    const scene = { ...line.scene, ...patch };
    if (hasArt) scene.background = line.scene?.background;
    return { ...line, scene };
  }) } };
}
