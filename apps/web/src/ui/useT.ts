import { useSyncExternalStore } from 'react';
import { getLocale, subscribeLocale, translate, type Locale, type MessageKey } from '../core/i18n/i18n';

/** React view of the active locale (re-renders on `setLocale`). */
export function useLocale(): Locale {
  return useSyncExternalStore(subscribeLocale, getLocale, getLocale);
}

/**
 * Component-scoped translator bound to the active locale:
 * `const t = useT(); t('start.heading')`.
 */
export function useT(): (key: MessageKey, params?: Record<string, string | number>) => string {
  useLocale(); // re-render dependency — translate() reads module state directly
  return translate;
}
