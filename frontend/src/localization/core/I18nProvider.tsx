import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from 'react';
import { I18nEngine } from './I18nEngine';
import {
  I18N_STORAGE_KEY,
  isSupportedLocale,
  useI18nStore,
} from './I18nStore';
import type { SupportedLocale, TranslationParams } from './I18nTypes';
import { tauriClient } from '../../services/tauriClient';

export interface I18nContextValue {
  locale: SupportedLocale;
  setLocale: (locale: SupportedLocale) => void;
  t: (key: string, params?: TranslationParams) => string;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  formatTime: (date: Date | number | string, options?: Intl.DateTimeFormatOptions) => string;
  formatDate: (date: Date | number | string, options?: Intl.DateTimeFormatOptions) => string;
  formatRelativeTime: (deltaSeconds: number) => string;
  formatMediaTime: (seconds: number) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const locale = useI18nStore((s) => s.locale);
  const setLocale = useI18nStore((s) => s.setLocale);
  const replaceStoredLocale = useI18nStore((s) => s.replaceStoredLocale);

  useEffect(() => {
    document.documentElement.lang = locale;
    void tauriClient.setTrayLanguage(locale);
  }, [locale]);

  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === I18N_STORAGE_KEY && isSupportedLocale(ev.newValue)) {
        replaceStoredLocale(ev.newValue);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [replaceStoredLocale]);

  const t = useCallback(
    (key: string, params?: TranslationParams) =>
      I18nEngine.translate(locale, key, params),
    [locale]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      t,
      formatNumber: (val, opts) => I18nEngine.formatNumber(locale, val, opts),
      formatTime: (d, opts) => I18nEngine.formatTime(locale, d, opts),
      formatDate: (d, opts) => I18nEngine.formatDate(locale, d, opts),
      formatRelativeTime: (delta) => I18nEngine.formatRelativeTime(locale, delta),
      formatMediaTime: (secs) => I18nEngine.formatMediaTime(secs),
    }),
    [locale, setLocale, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  const locale = useI18nStore((s) => s.locale);
  const setLocale = useI18nStore((s) => s.setLocale);

  if (ctx) return ctx;
  return {
    locale,
    setLocale,
    t: (key, params) => I18nEngine.translate(locale, key, params),
    formatNumber: (val, opts) => I18nEngine.formatNumber(locale, val, opts),
    formatTime: (d, opts) => I18nEngine.formatTime(locale, d, opts),
    formatDate: (d, opts) => I18nEngine.formatDate(locale, d, opts),
    formatRelativeTime: (delta) => I18nEngine.formatRelativeTime(locale, delta),
    formatMediaTime: (secs) => I18nEngine.formatMediaTime(secs),
  };
}
