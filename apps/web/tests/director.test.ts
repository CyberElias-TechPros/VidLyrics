import { describe, it, expect } from 'vitest';
import { analyzeProject, directSpec } from '../src/core/spec/director';
import { parseVideoSpecJson } from '../src/core/spec/schema';
import { compileVideoSpec } from '../src/core/spec/compiler';
import { validateProject } from '../src/core/project/schema';
import { createProject, createLine } from '../src/core/project/factory';
import { designFromTheme } from '../src/core/design/tokens';
import { usFromSeconds, type Microseconds } from '../src/core/time';
import type { EnergyMarker, Project } from '../src/core/types';

function makeProject(
  texts: string[],
  options: { audio?: boolean; energyMap?: EnergyMarker[]; start?: number; end?: number } = {}
): Project {
  const project = createProject({ title: 'Director' });
  project.design = designFromTheme('nocturne', '16:9');
  if (options.audio !== false) {
    project.audio = {
      assetId: 'a', fileName: 's.mp3', mimeType: 'audio/mpeg', bytes: 1,
      durationUs: usFromSeconds(60), sampleRate: 44100, channels: 2, peaksAssetId: 'p', contentHash: 'h',
      ...(options.energyMap ? { energyMap: options.energyMap } : {})
    };
  }
  const start = options.start ?? 1;
  const end = options.end ?? 3;
  project.lyrics.lines = texts.map((text, index) =>
    createLine(text, {
      start: usFromSeconds(start + index * (end - start)),
      end: usFromSeconds(end + index * (end - start)),
      source: 'human'
    })
  );
  return project;
}

const punchy = () =>
  makeProject(['Big reveal', 'Watch this', 'Do not blink', 'It is live'], { start: 1, end: 2 });

describe('AI creative director (local rules)', () => {
  it('is deterministic and always yields a spec the strict parser accepts', () => {
    const project = punchy();
    const a = directSpec(project);
    const b = directSpec(project);
    expect(JSON.stringify(a.spec)).toBe(JSON.stringify(b.spec));
    const parsed = parseVideoSpecJson(JSON.stringify(a.spec));
    expect(parsed.ok).toBe(true);
  });

  it('keeps the project lyrics and timings intact', () => {
    const project = punchy();
    const { spec } = directSpec(project);
    expect(spec.scenes?.map((scene) => scene.text)).toEqual([
      'Big reveal', 'Watch this', 'Do not blink', 'It is live'
    ]);
    expect(spec.scenes?.[0]?.start).toBeCloseTo(1, 3);
    expect(spec.scenes?.[0]?.end).toBeCloseTo(2, 3);
    const compiled = compileVideoSpec(spec);
    expect(validateProject(compiled).ok).toBe(true);
    expect(compiled.lyrics.lines.map((line) => line.text)).toEqual(project.lyrics.lines.map((line) => line.text));
  });

  it('loads a starter template when the project has no lines', () => {
    const empty = makeProject([]);
    const { spec, analysis } = directSpec(empty);
    expect(spec.scenes?.length).toBeGreaterThan(0);
    expect(analysis.reasons.join(' ')).toContain('starter');
    expect(parseVideoSpecJson(JSON.stringify(spec)).ok).toBe(true);
  });

  it('paces punchy short scenes with word karaoke and an uppercase kick', () => {
    const { spec, analysis } = directSpec(punchy());
    expect(analysis.profileId).toBe('social-reel');
    expect(spec.karaoke).toBe('word');
    expect(spec.motion?.enter).toBe('rise');
    expect(spec.motion?.enterMs).toBe(260);
    expect(spec.typography?.uppercase).toBe(true);
  });

  it('falls back to line karaoke for long narration', () => {
    const long = makeProject([
      'This narration sentence is deliberately long so the director chooses a calmer fill mode for reading.',
      'Another very long sentence that keeps the average comfortably above ninety characters overall here.'
    ]);
    const { spec } = directSpec(long);
    expect(spec.karaoke).toBe('line');
    expect(spec.motion?.enter).toBe('clip');
    expect(spec.typography?.uppercase).toBe(false);
  });

  it('picks the data profile for number-dense scripts', () => {
    const data = makeProject(['Revenue 4.2M', 'Up 37%', '9 of 10 teams', 'Cycle 12 days']);
    expect(analyzeProject(data).profileId).toBe('data-deck');
  });

  it('chooses backgrounds from audio presence and the baked energy map', () => {
    const noAudio = makeProject(['Hello world', 'Second line', 'Third line'], { audio: false });
    expect(directSpec(noAudio).spec.background?.kind).toBe('particles');

    const lift = makeProject(['Hello world', 'Second line', 'Third line'], {
      energyMap: [{ start: 0 as Microseconds, level: 'lift' }]
    });
    expect(directSpec(lift).spec.background?.kind).toBe('visualizer');

    const quiet = makeProject(['Hello world', 'Second line', 'Third line'], {
      energyMap: [{ start: 0 as Microseconds, level: 'quiet' }]
    });
    expect(directSpec(quiet).spec.background?.kind).toBe('mesh');
  });

  it('only adds a vignette when the stack is empty', () => {
    const fresh = punchy();
    expect(directSpec(fresh).spec.effects).toHaveLength(1);

    const authored = punchy();
    authored.design.effects = [{ id: 'fx_keep', effectId: 'filmGrain', enabled: true, params: { amount: 0.4 } }];
    const { spec } = directSpec(authored);
    expect(spec.effects?.map((fx) => fx.id)).toEqual(['fx_keep']);
  });

  it('never picks an entrance the Android cut refuses', () => {
    const refused = new Set(['zoom', 'spring', 'wordCascade']);
    for (const project of [punchy(), makeProject(['A very long narration line that stretches on and on for a while.'])]) {
      const { spec } = directSpec(project);
      expect(refused.has(spec.motion?.enter ?? '')).toBe(false);
    }
  });
});
