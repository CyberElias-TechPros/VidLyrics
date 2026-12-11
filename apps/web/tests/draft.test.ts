import { describe, expect, it } from 'vitest';
import { savePreset } from '../src/core/design/savedPresets';
import { composeDraftCut, layerDraft, refineDraftTiming } from '../src/core/project/draft';
import { createProject } from '../src/core/project/factory';
import type { AudioCue } from '../src/core/types';
import { attachVoiceover } from '../src/media/assets';
import { isVoiceoverCurrent } from '../src/core/audio/voiceover';
import type { GeneratedVoiceover } from '../src/media/generation';

const track = {
  assetId: 'song', fileName: 'song.wav', mimeType: 'audio/wav', bytes: 1024,
  durationUs: 6_000_000, sampleRate: 48_000, channels: 1, peaksAssetId: 'peaks', contentHash: 'song-hash'
};

const music: AudioCue = {
  id: 'bed', assetId: 'bg-music', fileName: 'bed.wav', role: 'music', startUs: 0, durationUs: 2_000_000,
  sourceInUs: 0, sourceOutUs: 2_000_000, gain: 0.3, fadeInUs: 0, fadeOutUs: 0, loop: false, enabled: true
};

const sceneCode = JSON.stringify({ title: 'Authored cut', scenes: [
  { id: 'scene-one', text: 'Keep me', start: 1, end: 3, layout: 'bullets', items: ['One', 'Two'],
    narration: 'Spoken words', locked: true, background: { kind: 'image', assetId: 'scene-art' } },
  { id: 'scene-two', text: 'Keep me too', start: 4, end: 5 }
] });

const sampleVoice: GeneratedVoiceover = {
  pcm: new Float32Array([0.1, 0.2]), sampleRate: 16_000, durationUs: 2_300_000, lineCount: 2,
  cues: [{ lineId: 'a', startUs: 0, endUs: 1_000_000 }, { lineId: 'b', startUs: 1_300_000, endUs: 2_300_000 }],
  mode: 'sequential', pauseMs: 300, voiceId: 'voice', voiceIdB: null
};
const voiceRecord = { id: 'voice', kind: 'audio' as const, fileName: 'voice.wav', mimeType: 'audio/wav', bytes: 48, contentHash: 'voice-hash', createdAt: 1 };

describe('unified draft cut', () => {
  it('selects exactly one content source and uses the song clock for timed text', () => {
    const base = { ...createProject(), audio: track };
    const script = composeDraftCut(base, { kind: 'script', text: 'Clouds move. Stars appear.', narrate: false });
    const song = composeDraftCut(script, { kind: 'song', text: '[00:00.42]First line\n[00:02.15]Second line', transcribe: false });
    const transcript = composeDraftCut(song, { kind: 'song', text: '', transcribe: true }, [{ text: 'New cue', startUs: 700_000, endUs: 1_600_000 }]);
    const code = composeDraftCut(song, { kind: 'code', text: sceneCode, narrate: false });
    expect(script.lyrics.lines.map(line => line.text)).toEqual(['Clouds move.', 'Stars appear.']);
    expect(song.lyrics.lines.map(line => [line.text, line.start, line.source])).toEqual([
      ['First line', 420_000, 'human'], ['Second line', 2_150_000, 'human']
    ]);
    expect(transcript.lyrics.lines[0]).toMatchObject({ text: 'New cue', start: 700_000, end: 1_600_000, source: 'asr' });
    expect(code.lyrics.lines[0]).toMatchObject({ text: 'Keep me', start: 1_000_000, end: 3_000_000 });
    expect(code.audio).toBe(track);
    expect(code.voiceover).toBe(null);
  });

  it('matches supplied lyrics without retiming explicit cues', () => {
    const base = { ...createProject(), audio: track };
    const authored = composeDraftCut(base, { kind: 'song', text: '[00:00.10]Keep this', transcribe: true });
    const estimated = composeDraftCut(base, { kind: 'song', text: 'Keep this', transcribe: true });
    const cues = [{ text: 'keep this', startUs: 900_000, endUs: 1_800_000 }];
    expect(refineDraftTiming(authored, cues)).toEqual({ matched: 0, project: authored });
    expect(refineDraftTiming(estimated, cues).project.lyrics.lines[0]).toMatchObject({ text: 'Keep this', start: 900_000, end: 1_800_000, source: 'align' });
  });

  it('layers art, style, music and direction without losing identity, timing or scene overrides', () => {
    const base = { ...createProject(), audio: track };
    const seed = composeDraftCut(base, { kind: 'code', text: sceneCode, narrate: false });
    const authored = attachVoiceover(seed, { ...sampleVoice, mode: 'timed' }, voiceRecord);
    const style = savePreset([], 'Quiet', { ...base.design, typography: { ...base.design.typography, sizeRatio: 0.1 } })[0]!;
    const cut = layerDraft(composeDraftCut(authored, { kind: 'current' }), { music, artworkId: 'global-art', style, direction: 'afterglow' });
    expect(cut.id).toBe(base.id);
    expect(cut.audio).toBe(track);
    expect(cut.audioCues).toEqual([music]);
    expect(cut.voiceover).toBe(authored.voiceover);
    expect(isVoiceoverCurrent(cut)).toBe(true);
    expect(cut.design.background).toMatchObject({ kind: 'image', assetId: 'global-art' });
    expect(cut.design.typography.sizeRatio).toBe(0.1);
    expect(cut.lyrics.lines[0]).toMatchObject({ id: 'scene-one', start: 1_000_000, end: 3_000_000, text: 'Keep me', locked: true,
      scene: { layout: 'bullets', items: ['One', 'Two'], narration: 'Spoken words', background: { kind: 'image', assetId: 'scene-art' } } });
    expect(cut.lyrics.lines[0]?.words).toBe(authored.lyrics.lines[0]?.words);
    expect(cut.lyrics.lines[1]?.scene?.background).toBeUndefined();
    expect(cut.export).toBe(authored.export);
    expect(authored.audioCues).toHaveLength(0);
  });

  it('waits for measured speech timing only for sequential narration', () => {
    const base = composeDraftCut(createProject(), { kind: 'script', text: 'First sentence. Second sentence.', narrate: true });
    const voice = { ...sampleVoice, cues: sampleVoice.cues.map((cue, index) => ({ ...cue, lineId: base.lyrics.lines[index]!.id })) };
    const sequential = attachVoiceover(base, voice, voiceRecord);
    expect(sequential.lyrics.lines.map(line => [line.start, line.end, line.source])).toEqual([[0, 1_000_000, 'tts'], [1_300_000, 2_300_000, 'tts']]);
    expect(isVoiceoverCurrent(sequential)).toBe(true);
    expect(attachVoiceover(base, { ...voice, mode: 'timed' }, voiceRecord).lyrics).toBe(base.lyrics);
  });

  it('refuses invalid code, empty songs or a current cut with no scenes', () => {
    const base = createProject();
    expect(() => composeDraftCut(base, { kind: 'code', text: '{oops', narrate: false })).toThrow();
    expect(() => composeDraftCut(base, { kind: 'song', text: '', transcribe: true })).toThrow('Choose an original song');
    expect(() => composeDraftCut(base, { kind: 'current' })).toThrow('Add scenes or lyrics');
  });
});
