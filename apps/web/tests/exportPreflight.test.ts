import { describe, expect, it } from 'vitest';
import { exportPreflight, preflightReady, type PreflightInput } from '../src/ui/editor/exportPreflight';

const base: PreflightInput = {
  sceneCount: 3,
  blocker: null,
  trackLoading: false,
  settingsErrors: [],
  encoderError: null,
  encoderProbed: true,
  wantsWav: false,
  separateWav: false,
  busy: false
};

describe('exportPreflight', () => {
  it('is fully ready for a healthy cut', () => {
    const items = exportPreflight(base);
    expect(items.every((item) => item.state === 'ok')).toBe(true);
    expect(preflightReady(items)).toBe(true);
    expect(items.map((item) => item.id)).toEqual(['scenes', 'settings', 'encoder', 'audio', 'render']);
  });

  it('blocks when there are no scenes', () => {
    const items = exportPreflight({ ...base, sceneCount: 0 });
    expect(items.find((item) => item.id === 'scenes')?.state).toBe('blocked');
    expect(preflightReady(items)).toBe(false);
  });

  it('surfaces the first settings error as the blocked detail', () => {
    const items = exportPreflight({ ...base, settingsErrors: ['Range end is before the start.', 'Second problem.'] });
    const settings = items.find((item) => item.id === 'settings');
    expect(settings?.state).toBe('blocked');
    expect(settings?.detail).toBe('Range end is before the start.');
  });

  it('waits while the encoder probe or track loading is pending', () => {
    expect(exportPreflight({ ...base, encoderProbed: false }).find((item) => item.id === 'encoder')?.state).toBe('pending');
    expect(exportPreflight({ ...base, trackLoading: true }).find((item) => item.id === 'encoder')?.state).toBe('pending');
    expect(preflightReady(exportPreflight({ ...base, encoderProbed: false }))).toBe(true);
  });

  it('blocks on an encoder failure with the reason', () => {
    const items = exportPreflight({ ...base, encoderError: 'No H.264 encoder on this device.' });
    expect(items.find((item) => item.id === 'encoder')).toMatchObject({ state: 'blocked', detail: 'No H.264 encoder on this device.' });
    expect(preflightReady(items)).toBe(false);
  });

  it('maps render blockers onto the audio row', () => {
    const relink = exportPreflight({ ...base, blocker: 'NO_AUDIO_FOR_RENDER' });
    expect(relink.find((item) => item.id === 'audio')).toMatchObject({ state: 'blocked' });
    expect(relink.find((item) => item.id === 'audio')?.detail).toContain('Re-link');

    const stale = exportPreflight({ ...base, blocker: 'STALE_VOICEOVER' });
    expect(stale.find((item) => item.id === 'audio')?.detail).toContain('updating');
  });

  it('treats LYRICS_EMPTY as the scenes row, not an audio failure', () => {
    const items = exportPreflight({ ...base, sceneCount: 0, blocker: 'LYRICS_EMPTY' });
    expect(items.find((item) => item.id === 'audio')?.state).toBe('pending');
    expect(items.find((item) => item.id === 'scenes')?.state).toBe('blocked');
  });

  it('requires consent before the WAV fallback renders', () => {
    const waiting = exportPreflight({ ...base, wantsWav: true, separateWav: false });
    expect(waiting.find((item) => item.id === 'consent')?.state).toBe('blocked');
    expect(preflightReady(waiting)).toBe(false);

    const approved = exportPreflight({ ...base, wantsWav: true, separateWav: true });
    expect(approved.find((item) => item.id === 'consent')?.state).toBe('ok');
    expect(preflightReady(approved)).toBe(true);
  });

  it('shows render as pending while a render is running', () => {
    const items = exportPreflight({ ...base, busy: true });
    expect(items.find((item) => item.id === 'render')?.state).toBe('pending');
  });
});
