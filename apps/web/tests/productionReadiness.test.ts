import { describe, expect, it } from 'vitest';
import { voiceoverSourceSignature } from '../src/core/audio/voiceover';
import { createLine, createProject } from '../src/core/project/factory';
import { exportSettingsForTimeline, isRenderInProgress, productionRenderBlocker } from '../src/core/project/production';
import type { VoiceoverMeta } from '../src/core/types';

const localMedia = { audioMissing: false, voiceoverAvailable: true };

function sceneProject() {
  const project = createProject();
  project.lyrics = {
    ...project.lyrics, source: 'script',
    lines: [createLine('Hello there.', { start: 0, end: 2_000_000 })]
  };
  return project;
}

function narratedProject() {
  const project = sceneProject();
  const voice: VoiceoverMeta = {
    assetId: 'generated_wav', fileName: 'narration.wav', mimeType: 'audio/wav', bytes: 90,
    contentHash: 'a'.repeat(64), sampleRate: 48_000, durationUs: 2_000_000, voiceId: 'en_US-norman-medium',
    sourceSignature: voiceoverSourceSignature(project.lyrics.lines), enabled: true, musicGain: 1, speechGain: 1, createdAt: 0
  };
  return { ...project, voiceover: voice };
}

describe('shared production readiness', () => {
  it('requires scenes to render but does not require audio for a silent composition', () => {
    expect(productionRenderBlocker(createProject(), localMedia)).toBe('LYRICS_EMPTY');
    expect(productionRenderBlocker(sceneProject(), { audioMissing: false, voiceoverAvailable: false })).toBeNull();
  });

  it('requires the original track only in a project that references it', () => {
    const project = sceneProject();
    project.audio = {
      assetId: 'aud_master', peaksAssetId: 'pk_master', fileName: 'song.wav', mimeType: 'audio/wav',
      bytes: 160, durationUs: 3_000_000, sampleRate: 48_000, channels: 1, contentHash: 'a'.repeat(64)
    };
    expect(productionRenderBlocker(project, { ...localMedia, audioMissing: true })).toBe('NO_AUDIO_FOR_RENDER');
    expect(productionRenderBlocker(project, localMedia)).toBeNull();
  });

  it('distinguishes missing narration from stale narration and accepts current local speech', () => {
    const project = narratedProject();
    expect(productionRenderBlocker(project, localMedia)).toBeNull();
    expect(productionRenderBlocker(project, { ...localMedia, voiceoverAvailable: false })).toBe('MISSING_VOICEOVER');
    const [line] = project.lyrics.lines;
    project.lyrics.lines = [{ ...line!, scene: { narration: 'Revised spoken words.' } }];
    expect(productionRenderBlocker(project, localMedia)).toBe('STALE_VOICEOVER');
  });

  it('allows deliberate omission of unavailable speech without rewriting scenes', () => {
    const project = narratedProject();
    const missing = { ...localMedia, voiceoverAvailable: false };
    project.export.includeAudio = false;
    expect(productionRenderBlocker(project, missing)).toBeNull();
    project.export.includeAudio = true;
    project.audioBuses.music.solo = true;
    expect(productionRenderBlocker(project, missing)).toBeNull();
    project.audioBuses.music.solo = false;
    project.voiceover.enabled = false;
    expect(productionRenderBlocker(project, missing)).toBeNull();
  });

  it('keeps explicit trim ranges and only defaults an unset end to the timeline', () => {
    const trimmed = { ...createProject().export, rangeStartUs: 1_000_000, rangeEndUs: 2_000_000 };
    expect(exportSettingsForTimeline(trimmed, 3_000_000)).toBe(trimmed);
    expect(exportSettingsForTimeline({ ...trimmed, rangeEndUs: 0 }, 3_000_000)).toMatchObject({ rangeStartUs: 1_000_000, rangeEndUs: 3_000_000 });
    expect(isRenderInProgress('VALIDATING')).toBe(true);
    expect(isRenderInProgress('COMPLETE')).toBe(false);
  });
});
