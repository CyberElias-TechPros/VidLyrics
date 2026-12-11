import { bundledVoice, DEFAULT_VOICE_B } from '../core/audio/voices';
import type { SpectrumEnvelope } from '../core/audio/spectrum';
import type { StylePreset } from '../core/design/savedPresets';
import type { Treatment } from '../core/director/plan';
import { composeDraftCut, layerDraft, MAX_DRAFT_TEXT, refineDraftTiming, type DraftSource } from '../core/project/draft';
import { projectBodyDurationUs, projectTimelineDurationUs } from '../core/project/production';
import { projectSchema } from '../core/project/schema';
import { readProjectVoicePrefs } from '../core/spec/compiler';
import type { Project } from '../core/types';
import { extensionOf } from '../core/validation/files';
import { getAssetPayload, saveAsset } from '../storage/projectRepo';
import {
  attachVoiceover, createAudioCue, prepareAudioAsset, prepareImageAsset, prepareMasterTrack, prepareVoiceoverAsset, releaseImage,
  type PreparedAsset
} from './assets';
import { decodeAudioFile, type DecodeResult } from './audio/decode';
import { recognizeAudio, synthesizeVoiceover, voiceoverRequest, type GeneratedVoiceover } from './generation';

export interface DraftRequest {
  source: DraftSource;
  songFile?: File;
  lyricsFile?: File;
  musicFile?: File;
  artworkFile?: File;
  direction?: Treatment;
  style?: StylePreset;
}

export interface DraftProgress {
  stage: 'input' | 'timing' | 'narration' | 'layers' | 'save';
  message: string;
  fraction?: number;
}

async function readStoredSong(audio: NonNullable<Project['audio']>, signal: AbortSignal): Promise<DecodeResult> {
  const payload = await getAssetPayload(audio.assetId);
  signal.throwIfAborted();
  if (!payload) throw new Error('The original track is unavailable. Re-link it or select a song file.');
  const buffer = payload instanceof ArrayBuffer ? payload : await payload.arrayBuffer();
  return decodeAudioFile(buffer, { signal, formatHint: extensionOf(audio.fileName), mimeType: audio.mimeType });
}

/** Stage a complete cut without editing the project, history or playback. */
export async function stageProductionDraft(base: Project, request: DraftRequest, runtime: {
  signal: AbortSignal;
  report: (progress: DraftProgress) => void;
  loadedSong?: DecodeResult | null;
  spectrum: SpectrumEnvelope | null;
}) {
  const { songFile, lyricsFile, musicFile, artworkFile, direction, style } = request;
  let { source } = request;
  const { signal, report } = runtime;
  const assets: PreparedAsset[] = [];
  const notes: string[] = [];
  let cut = base;
  let master: DecodeResult | undefined;
  let spectrum = runtime.spectrum;
  let voice: GeneratedVoiceover | undefined;
  let artwork: Awaited<ReturnType<typeof prepareImageAsset>> | undefined;
  let keepArtwork = false;
  signal.throwIfAborted();

  try {
    report({ stage: 'input', message: 'Preparing the selected source…' });
    if (source.kind === 'song') {
      if (lyricsFile) {
        if (lyricsFile.size > MAX_DRAFT_TEXT * 4) throw new Error('The lyric file is too large. Use at most 200,000 characters.');
        source = { ...source, text: await lyricsFile.text(), fileName: lyricsFile.name };
        signal.throwIfAborted();
        if (!source.text.trim()) throw new Error('The selected lyric file is empty.');
      }
      if (source.text.length > MAX_DRAFT_TEXT) throw new Error('Use at most 200,000 characters of lyrics.');
      if (!source.text.trim() && !source.transcribe) throw new Error('Add lyrics or select local transcription to generate them from the song.');
      if (songFile) {
        report({ stage: 'input', message: 'Decoding and analyzing the original song…' });
        const song = await prepareAudioAsset(songFile, { signal });
        const track = await prepareMasterTrack(song, base.audio);
        signal.throwIfAborted();
        assets.push(song, track.peaks);
        master = song.audio;
        if (song.warning) notes.push(song.warning);
        cut = { ...cut, audio: track.meta, meta: { ...cut.meta, title: cut.meta.title || track.meta.fileName.replace(/\.[^.]+$/, '') } };
      }
      if (!cut.audio) throw new Error('Choose an original song for this draft.');
      const song = master ?? runtime.loadedSong ?? await readStoredSong(cut.audio, signal);
      signal.throwIfAborted();
      if (!runtime.loadedSong) master = song;
      spectrum = song.spectrum;
      const hasLyrics = !!source.text.trim();
      if (hasLyrics) cut = composeDraftCut(cut, source);
      if (source.transcribe) {
        const transcript = await recognizeAudio(song, { model: 'tiny', language: 'auto' }, signal,
          status => report({ stage: 'timing', message: status.message, fraction: status.progress }));
        signal.throwIfAborted();
        if (hasLyrics) {
          const matched = refineDraftTiming(cut, transcript.cues);
          cut = matched.project;
          notes.push(matched.matched ? `Matched ${matched.matched} lyric ${matched.matched === 1 ? 'line' : 'lines'}. Review the estimated timings.`
            : 'No unconfirmed lyrics matched. The supplied words and timings were kept.');
        } else cut = composeDraftCut(cut, source, transcript.cues);
      }
    } else {
      cut = composeDraftCut(cut, source);
      if ((source.kind === 'script' || source.kind === 'code') && source.narrate) {
        validateDraft(cut);
        const prefs = readProjectVoicePrefs(cut);
        const speech = voiceoverRequest(cut, bundledVoice(prefs?.voiceId ?? base.voiceover?.voiceId), {
          mode: source.kind === 'script' ? 'sequential' : 'timed', pauseMs: prefs?.pauseMs,
          voiceIdB: bundledVoice(prefs?.voiceIdB ?? base.voiceover?.voiceIdB, DEFAULT_VOICE_B)
        });
        voice = await synthesizeVoiceover(speech, signal, status => report({ stage: 'narration', message: status.message, fraction: status.progress }));
        const asset = await prepareVoiceoverAsset(cut, voice, signal);
        assets.push(asset);
        cut = attachVoiceover(cut, voice, asset.record, base.voiceover);
      }
    }

    report({ stage: 'layers', message: 'Applying the selected music, artwork and styling…' });
    const music = musicFile ? await prepareAudioAsset(musicFile, { signal }) : undefined;
    if (music) {
      assets.push(music);
      if (music.warning) notes.push(music.warning);
    }
    if (artworkFile) {
      artwork = await prepareImageAsset(artworkFile, signal);
      assets.push(artwork);
    }
    signal.throwIfAborted();
    cut = layerDraft(cut, {
      artworkId: artwork?.record.id, style, direction, spectrum: cut.audio ? spectrum : null, analyzeSong: source.kind === 'song',
      music: music ? createAudioCue(music, 'music', 0, Math.max(1, projectBodyDurationUs(cut)), 0.3) : undefined
    });
    if (source.kind !== 'current') cut = { ...cut, export: { ...cut.export, rangeStartUs: 0, rangeEndUs: projectTimelineDurationUs(cut) } };
    validateDraft(cut);

    report({ stage: 'save', message: 'Saving draft assets in this browser…' });
    for (const { record, payload } of assets) {
      signal.throwIfAborted();
      await saveAsset(record, payload);
    }
    signal.throwIfAborted();
    keepArtwork = true;
    return { cut, master, voice, music, artwork, notes };
  } finally {
    if (artwork && !keepArtwork) releaseImage(artwork.image);
  }
}

function validateDraft(cut: Project): void {
  const checked = projectSchema.safeParse(cut);
  if (checked.success) return;
  const issue = checked.error.issues[0];
  throw new Error(`This draft does not fit the project format (${issue?.path.join('.') || 'project'}). ${issue?.message ?? ''}`);
}
