import { en, type MessageKey } from './messages/en';
import { fr } from './messages/fr';

/**
 * Tiny locale runtime for the i18n foundation — no dependency, no bundler
 * magic: catalogues are plain objects, the active locale is module state
 * persisted in `localStorage`, and React re-renders through
 * `useSyncExternalStore` (`ui/useT.ts`).
 *
 * Scope: this layer translates **keys that exist in the catalogue**. Strings
 * not yet converted stay literal English in their components until their
 * batch lands — there is no runtime fallback guessing, and `en` values are
 * the exact pre-i18n literals the e2e suite asserts.
 */
export type { MessageKey };
export type Locale = 'en' | 'fr';

export const LOCALES: readonly Locale[] = ['en', 'fr'];
export const LOCALE_LABELS: Record<Locale, string> = { en: 'English', fr: 'Français' };

/** Writing direction for each locale — drives the document `dir` attribute. */
export type Direction = 'ltr' | 'rtl';
export const DIRECTIONS: Record<Locale, Direction> = { en: 'ltr', fr: 'ltr' };

const DICTS: Record<Locale, Record<MessageKey, string>> = { en, fr };
const STORAGE_KEY = 'vidlyrics.locale.v1';

function detectLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved !== null && saved in DICTS) return saved as Locale;
  } catch {
    // Storage blocked or absent (SSR/node) — fall through to navigator.
  }
  const nav = typeof navigator !== 'undefined' ? navigator.language : 'en';
  return nav.toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

let current: Locale = detectLocale();
const listeners = new Set<() => void>();

export function getLocale(): Locale {
  return current;
}

export function setLocale(locale: Locale): void {
  if (!(locale in DICTS) || locale === current) return;
  current = locale;
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // Storage blocked — the locale still applies for this session.
  }
  applyDocumentAttributes(locale);
  for (const listener of [...listeners]) listener();
}

/** Subscribe to locale changes; returns the unsubscribe function. */
export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Sync the document's `lang` and `dir` attributes to the active locale. */
export function applyDocumentAttributes(locale: Locale = current): void {
  if (typeof document === 'undefined') return;
  const dir = DIRECTIONS[locale];
  const root = document.documentElement;
  root.setAttribute('lang', locale);
  root.setAttribute('dir', dir);
}

/** Translate a catalogue key in the active locale, substituting `{param}` slots. */
export function translate(key: MessageKey, params?: Record<string, string | number>): string {
  const table = DICTS[current] ?? en;
  let text: string = table[key] ?? en[key] ?? key;
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      text = text.split(`{${name}}`).join(String(value));
    }
  }
  return text;
}

// Sync the document's lang/dir to the detected locale on first load.
applyDocumentAttributes();
