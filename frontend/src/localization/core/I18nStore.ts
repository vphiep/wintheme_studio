import { create } from 'zustand';
import { DEFAULT_LOCALE } from './I18nEngine.ts';
import type { SupportedLocale } from './I18nTypes.ts';

export const I18N_STORAGE_KEY = 'wintheme.locale.v1';

export function isSupportedLocale(val: unknown): val is SupportedLocale {
  return val === 'en-US' || val === 'vi-VN';
}

function loadStoredLocale(): SupportedLocale {
  if (typeof window === 'undefined') return DEFAULT_LOCALE;
  try {
    const raw = window.localStorage.getItem(I18N_STORAGE_KEY);
    return isSupportedLocale(raw) ? raw : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

function persistLocale(locale: SupportedLocale): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(I18N_STORAGE_KEY, locale);
  } catch {
    // Ignore storage quota / sandbox restrictions.
  }
}

interface I18nStoreState {
  locale: SupportedLocale;
  setLocale: (locale: SupportedLocale) => void;
  replaceStoredLocale: (locale: SupportedLocale) => void;
}

export const useI18nStore = create<I18nStoreState>((set) => ({
  locale: loadStoredLocale(),

  setLocale: (locale) => {
    const safe = isSupportedLocale(locale) ? locale : DEFAULT_LOCALE;
    persistLocale(safe);
    if (typeof document !== 'undefined') {
      document.documentElement.lang = safe;
    }
    set({ locale: safe });
  },

  replaceStoredLocale: (locale) => {
    const safe = isSupportedLocale(locale) ? locale : DEFAULT_LOCALE;
    if (typeof document !== 'undefined') {
      document.documentElement.lang = safe;
    }
    set({ locale: safe });
  },
}));
