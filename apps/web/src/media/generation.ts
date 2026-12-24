import { spokenTextForScene, type MeasuredVoiceCue } from '../core/lyrics/script';
import { untimedTranscriptCue, whisperSegmentsToCues, type TranscriptCue } from '../core/lyrics/transcript';
import { formatBytes } from '../core/design/tokens';
import { newId } from '../core/project/factory';
import { usFromMs } from '../core/time';
import type { Project, VoiceoverMode } from '../core/types';
import type { DecodeResult } from './audio/decode';
import { rememberInstalledModel, selectBundledPiperModel, selectBundledWhisperModel } from './modelBundle';
import type { WhisperMessage, WhisperRequest } from './workers/transcribe.worker';
import type { VoiceoverMessage, VoiceoverRequest } from './workers/voiceover.worker';

export interface GenerateVoiceoverOptions {
  mode?: VoiceoverMode;
  pauseMs?: number;
  voiceIdB?: string | null;
}

export type GenerationProgress = {
  state: 'PREPARING' | 'DOWNLOADING' | 'LOADING' | 'RUNNING';
  progress: number;
  message: string;
};

type ProgressReporter = (status: GenerationProgress) => void;
type SpeechAudio = Pick<DecodeResult, 'pcm' | 'interleaved' | 'sampleRate' | 'channels' | 'durationUs'>;

function progressReporter(report: ProgressReporter) {
  let progress = 0;
  return (state: GenerationProgress['state'], message: string, next = 0) => {
    progress = Math.max(progress, Math.min(1, next));
    report({ state, progress, message });
  };
}

// The manifest is shared with other jobs. Stop waiting on cancellation, and
// let model selection itself check the signal before showing an update prompt.
function waitUnlessAborted<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    void task.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** Resolve only on RESULT. All terminal paths detach and terminate the worker. */
function runWorker<M extends { id: string; type: string; message?: string }, R>(
  worker: Worker, request: { id: string }, transfer: Transferable[], signal: AbortSignal,
  onMessage: (message: M) => R | undefined, failed: string
): Promise<R> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
      signal.removeEventListener('abort', abort);
    };
    const fail = (error: unknown) => { stop(); reject(error); };
    const abort = () => fail(signal.reason);
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = event => fail(new Error(event.message || `${event.filename || 'worker'}:${event.lineno || 0} — ${failed}`));
    worker.onmessageerror = () => fail(new Error(failed));
    worker.onmessage = (event: MessageEvent<M>) => {
      const message = event.data;
      if (message.id !== request.id || signal.aborted) return;
      if (message.type === 'ERROR') { fail(new Error(message.message || failed)); return; }
      if (message.type === 'CANCELLED') { fail(new DOMException('Cancelled', 'AbortError')); return; }
      try {
        const result = onMessage(message);
        if (result !== undefined) { stop(); resolve(result); }
      } catch (error) { fail(error); }
    };
    try { worker.postMessage(request, transfer); }
    catch (error) { fail(error); }
  });
}

function downloadProgress(loaded: number, total: number): string {
  return `${formatBytes(loaded)} of ${formatBytes(total)}`;
}

export interface GeneratedTranscript { cues: TranscriptCue[]; language: string | null }

export async function recognizeAudio(
  audio: SpeechAudio, options: { model: 'tiny' | 'base'; language: string; centre?: boolean },
  signal: AbortSignal, report: ProgressReporter
): Promise<GeneratedTranscript> {
  signal.throwIfAborted();
  const update = progressReporter(report);
  update('PREPARING', 'Preparing local transcription…');
  const { model, language } = options;
  const modelBundle = await waitUnlessAborted(selectBundledWhisperModel(model, signal), signal);
  signal.throwIfAborted();
  const id = newId('asr');
  const samples = audio.pcm.slice();
  const side = options.centre && audio.channels === 2 ? new Float32Array(samples.length) : undefined;
  if (side) for (let i = 0; i < side.length; i++) side[i] = (audio.interleaved[i * 2]! - audio.interleaved[i * 2 + 1]!) / 2;
  const request: WhisperRequest = { type: 'TRANSCRIBE', id, samples, side, sampleRate: audio.sampleRate, model, modelBundle, language };
  const worker = new Worker(new URL('./workers/transcribe.worker.ts', import.meta.url), { type: 'module' });
  return runWorker<WhisperMessage, GeneratedTranscript>(worker, request, side ? [samples.buffer, side.buffer] : [samples.buffer], signal, message => {
    switch (message.type) {
      case 'MODEL_READY':
        rememberInstalledModel('whisper', model, message);
        break;
      case 'STATUS':
        update(message.state === 'TRANSCRIBING' ? 'RUNNING' : message.state, message.message, message.state === 'LOADING' ? 0.72 : 0);
        break;
      case 'DOWNLOAD_PROGRESS':
        update('DOWNLOADING', message.total > 1 ? `Loading bundled Whisper model · ${downloadProgress(message.loaded, message.total)}` : 'Whisper model is cached locally.',
          message.total > 1 ? 0.68 * message.loaded / message.total : 0.68);
        break;
      case 'TRANSCRIBE_PROGRESS':
        update('RUNNING', `Transcribing · ${Math.round(message.progress * 100)}%`, 0.72 + 0.28 * message.progress);
        break;
      case 'RESULT': {
        const cues = whisperSegmentsToCues(message.segments, audio.durationUs);
        if (!cues.length && message.text) {
          const fallback = untimedTranscriptCue(message.text, audio.durationUs);
          if (fallback) cues.push(fallback);
        }
        if (!cues.length) throw new Error('Whisper returned no readable lyric lines. Try supplying the lyrics instead.');
        return { cues, language: message.language };
      }
    }
  }, 'The local Whisper worker stopped unexpectedly.');
}

export function voiceoverRequest(project: Project, voiceId: string, options: GenerateVoiceoverOptions) {
  const lines = project.lyrics.lines.map(line => ({
    id: line.id, text: spokenTextForScene(line), startUs: Math.max(0, line.start), speaker: line.speaker
  })).filter(line => line.text.length > 0);
  if (!lines.length) throw new Error('There are no readable script or lyric lines to speak.');
  const mode = options.mode ?? (project.audio ? 'timed' : 'sequential');
  const pauseMs = Math.max(0, Math.min(5000, Math.round(options.pauseMs ?? 300)));
  const voiceIdB = options.voiceIdB && options.voiceIdB !== voiceId && lines.some(line => line.speaker === 'B') ? options.voiceIdB : null;
  const durationUs = project.lyrics.lines.reduce((end, line) => Math.max(end, line.end), project.audio?.durationUs ?? 0);
  return { voiceId, voiceIdB, lines, mode, pauseMs, durationUs };
}

export interface GeneratedVoiceover {
  pcm: Float32Array;
  sampleRate: number;
  durationUs: number;
  lineCount: number;
  cues: MeasuredVoiceCue[];
  mode: VoiceoverMode;
  pauseMs: number;
  voiceId: string;
  voiceIdB: string | null;
}

export async function synthesizeVoiceover(
  prepared: ReturnType<typeof voiceoverRequest>, signal: AbortSignal, report: ProgressReporter
): Promise<GeneratedVoiceover> {
  signal.throwIfAborted();
  const update = progressReporter(report);
  update('PREPARING', 'Preparing local speech generation…');
  const { voiceId, voiceIdB, mode, pauseMs, lines, durationUs } = prepared;
  const modelBundle = await waitUnlessAborted(selectBundledPiperModel(voiceId, signal), signal);
  signal.throwIfAborted();
  const modelBundleB = voiceIdB ? await waitUnlessAborted(selectBundledPiperModel(voiceIdB, signal), signal) : null;
  signal.throwIfAborted();
  const id = newId('tts');
  const request: VoiceoverRequest = { type: 'SPEAK', id, voiceId, voiceIdB, mode, pauseUs: usFromMs(pauseMs), lines, durationUs, modelBundle, modelBundleB };
  const worker = new Worker(new URL('./workers/voiceover.worker.ts', import.meta.url), { type: 'module' });
  return runWorker<VoiceoverMessage, GeneratedVoiceover>(worker, request, [], signal, message => {
    switch (message.type) {
      case 'MODEL_READY':
        if ((message.voiceId === voiceIdB ? modelBundleB : modelBundle)?.allowFetch) {
          rememberInstalledModel('piper', message.voiceId, message);
        }
        break;
      case 'STATUS':
        update(message.state === 'SYNTHESIZING' ? 'RUNNING' : message.state, message.message, message.state === 'SYNTHESIZING' ? 0.25 : 0);
        break;
      case 'MODEL_PROGRESS':
        update('DOWNLOADING', message.total > 1 ? `Downloading voice model · ${downloadProgress(message.loaded, message.total)}` : 'Loading the cached voice model…',
          message.total > 1 ? 0.25 * message.loaded / message.total : 0.08);
        break;
      case 'LINE_PROGRESS':
        update('RUNNING', `Generating line ${message.completed} of ${message.total}…`, 0.25 + 0.7 * message.completed / Math.max(1, message.total));
        break;
      case 'RESULT':
        if (!message.pcm?.length || !message.sampleRate) throw new Error('Speech generation returned no audio.');
        if (mode === 'sequential' && !message.cues?.length) throw new Error('Speech generation returned no scene timings.');
        return {
          pcm: message.pcm, sampleRate: message.sampleRate,
          durationUs: message.durationUs ?? Math.round(message.pcm.length / message.sampleRate * 1e6),
          lineCount: message.lineCount ?? lines.length, cues: message.cues ?? [], mode, pauseMs, voiceId, voiceIdB
        };
    }
  }, 'The local speech worker stopped unexpectedly.');
}
