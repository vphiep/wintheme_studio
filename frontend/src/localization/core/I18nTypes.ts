export type SupportedLocale = 'en-US' | 'vi-VN';

export type I18nNamespace =
  | 'common'
  | 'settings'
  | 'dynamic-island'
  | 'media'
  | 'library'
  | 'lighting'
  | 'studio'
  | 'player-studio';

export type TranslationDictionary = Record<string, unknown>;

export type LocaleBundle = Record<I18nNamespace, TranslationDictionary>;

export type TranslationParams = Record<string, string | number>;
