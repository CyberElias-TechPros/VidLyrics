import { afterEach, describe, expect, it } from 'vitest';
import { getLocale, LOCALES, LOCALE_LABELS, setLocale, subscribeLocale, translate } from '../src/core/i18n/i18n';
import { en } from '../src/core/i18n/messages/en';
import { fr } from '../src/core/i18n/messages/fr';

/** The node test environment has no localStorage — stub it for persistence checks. */
const stored = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => { stored.set(key, value); },
  removeItem: (key: string) => { stored.delete(key); },
  clear: () => { stored.clear(); }
};

afterEach(() => {
  setLocale('en');
  stored.clear();
});

describe('i18n foundation', () => {
  it('keeps locale catalogues in exact key parity', () => {
    expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
    for (const [key, value] of Object.entries(en)) {
      expect(fr[key as keyof typeof en], `fr.${key}`).toBeTruthy();
      expect(typeof value).toBe('string');
    }
  });

  it('pins the e2e-critical English literals byte-for-byte', () => {
    setLocale('en');
    expect(translate('start.heading')).toBe('What would you like to create?');
    expect(translate('start.card.music.hint')).toBe('e.g. lyrics with [Verse] / [Chorus] tags');
    expect(translate('tour.step', { n: 3, m: 4 })).toBe('Step 3 of 4');
    expect(translate('rematch.aria')).toBe('Re-match cues');
    expect(translate('rematch.keep')).toBe('Keep current timing');
    // Workflow bar (batch 2) — pinned by build-draft / production-workflow /
    // song-production / studio-discovery specs:
    expect(translate('workflow.region')).toBe('Production workflow');
    expect(translate('workflow.step.timing')).toBe('Timing');
    expect(translate('workflow.msg.trackReady')).toBe('Track ready. Add timed lyrics or generate a local draft.');
    expect(translate('workflow.msg.scenesOne', { n: 1 })).toBe('1 scene on the shared timeline.');
    expect(translate('workflow.msg.scenesMany', { n: 3 })).toBe('3 scenes on the shared timeline.');
    expect(translate('workflow.chip.many', { n: 3 })).toBe('3 words to review');
    expect(translate('workflow.action.pasteLyrics')).toBe('Paste lyrics');
    expect(translate('workflow.build')).toBe('Build draft');
    // Save pill (batch 2) — pinned by persistence specs:
    expect(translate('editor.save.saved')).toBe('Saved locally');
    expect(translate('editor.save.saving')).toBe('Saving…');
    expect(translate('editor.save.fresh')).toBe('New project');
    // Notices (batch 3) — pinned by studio-discovery / song-production /
    // replace-track specs (composed values must match byte-for-byte):
    expect(translate('notice.exampleNotApplied', { name: 'Vertical Social Reel' })).toBe('Vertical Social Reel not applied');
    expect(translate('notice.stylesImportedOne', { n: 1 })).toBe('Imported 1 style');
    expect(translate('notice.cuesRedistributed')).toBe('Cues redistributed');
    expect(translate('notice.linesImported', { n: 2 })).toBe('2 lines imported');
    expect(translate('notice.renderScenes', { n: 3 })).toBe('3 scenes. Undo to restore the previous styling.');
    // Dialog bodies (batch 4) — pinned by build-draft / spec-paste / frame-review /
    // revision-history specs:
    expect(translate('draft.title')).toBe('Build draft');
    expect(translate('draft.build')).toBe('Build draft');
    expect(translate('shortcuts.aria')).toBe('Keyboard shortcuts');
    expect(translate('frame.heading')).toBe('Export frame review');
    expect(translate('frame.proofBtn')).toBe('Render short proof');
    expect(translate('frame.samplesAria')).toBe('Sampled export frames');
    expect(translate('projects.entryMany', { date: 'X', n: 3 })).toBe('X · 3 scenes');
  });

  it('translates and substitutes parameters in French', () => {
    setLocale('fr');
    expect(translate('start.heading')).toBe('Que souhaitez-vous créer ?');
    expect(translate('tour.step', { n: 1, m: 4 })).toBe('Étape 1 sur 4');
    expect(translate('lang.switched', { name: LOCALE_LABELS.fr })).toContain('Français');
  });

  it('persists the choice and notifies subscribers', () => {
    const seen: string[] = [];
    const off = subscribeLocale(() => seen.push(getLocale()));
    setLocale('fr');
    expect(stored.get('vidlyrics.locale.v1')).toBe('fr');
    expect(seen).toEqual(['fr']);
    setLocale('fr'); // no-op, no second notification
    expect(seen).toHaveLength(1);
    off();
    setLocale('en');
    expect(seen).toHaveLength(1);
  });

  it('exposes both locales with native labels', () => {
    expect([...LOCALES]).toEqual(['en', 'fr']);
    expect(LOCALE_LABELS.en).toBe('English');
    expect(LOCALE_LABELS.fr).toBe('Français');
  });
});
