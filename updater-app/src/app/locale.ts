/**
 * React Native bridge for resolving the OS preferred language and keeping the UI in sync
 * when the user switches system language while the app is backgrounded.
 */
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import OrangeDfu from '../../modules/orange-dfu';
import { Locale, resolveLocale, setLocale, subscribeLocale } from '../core/i18n';

export function readSystemLanguageTags(): string[] {
  try {
    const nativeTags = OrangeDfu.getPreferredLanguages?.();
    if (Array.isArray(nativeTags) && nativeTags.length > 0) {
      return nativeTags;
    }
  } catch {
    // Fall through to Intl when running without the native bridge
  }
  try {
    const intlLocale = Intl.DateTimeFormat().resolvedOptions().locale;
    if (intlLocale) return [intlLocale];
  } catch {
    // Ignore
  }
  return [];
}

export function syncLocale(): Locale {
  const next = resolveLocale(readSystemLanguageTags());
  setLocale(next);
  return next;
}

// Resolve immediately on app startup so the first frame uses the OS language.
syncLocale();

export function useLocale(): Locale {
  const [locale, setLoc] = useState<Locale>(() => syncLocale());

  useEffect(() => {
    const unsubscribe = subscribeLocale(setLoc);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        syncLocale();
      }
    });
    return () => {
      unsubscribe();
      sub.remove();
    };
  }, []);

  return locale;
}
