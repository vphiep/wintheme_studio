import commonEn from '../locales/en-US/common.json' with { type: 'json' };
import settingsEn from '../locales/en-US/settings.json' with { type: 'json' };
import dynamicIslandEn from '../locales/en-US/dynamic-island.json' with { type: 'json' };
import mediaEn from '../locales/en-US/media.json' with { type: 'json' };
import libraryEn from '../locales/en-US/library.json' with { type: 'json' };
import lightingEn from '../locales/en-US/lighting.json' with { type: 'json' };
import studioEn from '../locales/en-US/studio.json' with { type: 'json' };
import playerStudioEn from '../locales/en-US/player-studio.json' with { type: 'json' };

import commonVi from '../locales/vi-VN/common.json' with { type: 'json' };
import settingsVi from '../locales/vi-VN/settings.json' with { type: 'json' };
import dynamicIslandVi from '../locales/vi-VN/dynamic-island.json' with { type: 'json' };
import mediaVi from '../locales/vi-VN/media.json' with { type: 'json' };
import libraryVi from '../locales/vi-VN/library.json' with { type: 'json' };
import lightingVi from '../locales/vi-VN/lighting.json' with { type: 'json' };
import studioVi from '../locales/vi-VN/studio.json' with { type: 'json' };
import playerStudioVi from '../locales/vi-VN/player-studio.json' with { type: 'json' };

import type {
  LocaleBundle,
  SupportedLocale,
  TranslationParams,
} from './I18nTypes.ts';

export const DEFAULT_LOCALE: SupportedLocale = 'en-US';

export const LOCALE_BUNDLES: Record<SupportedLocale, LocaleBundle> = {
  'en-US': {
    common: commonEn,
    settings: settingsEn,
    'dynamic-island': dynamicIslandEn,
    media: mediaEn,
    library: libraryEn,
    lighting: lightingEn,
    studio: studioEn,
    'player-studio': playerStudioEn,
  },
  'vi-VN': {
    common: commonVi,
    settings: settingsVi,
    'dynamic-island': dynamicIslandVi,
    media: mediaVi,
    library: libraryVi,
    lighting: lightingVi,
    studio: studioVi,
    'player-studio': playerStudioVi,
  },
};

function resolvePath(root: unknown, pathParts: string[]): string | undefined {
  let cursor: unknown = root;
  for (const part of pathParts) {
    if (!cursor || typeof cursor !== 'object' || !(part in cursor)) {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return typeof cursor === 'string' ? cursor : undefined;
}

function interpolateParams(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    const val = params[key];
    return val !== undefined ? String(val) : `{{${key}}}`;
  });
}

export class I18nEngine {
  /**
   * Translates keys formatted as "namespace:nested.key" or "common.key" (default common).
   * Always falls back cleanly to en-US if a translation is missing in vi-VN.
   */
  static translate(
    locale: SupportedLocale,
    key: string,
    params?: TranslationParams
  ): string {
    const [nsRaw, pathRaw] = key.includes(':')
      ? (key.split(':', 2) as [keyof LocaleBundle, string])
      : (['common' as keyof LocaleBundle, key]);

    const parts = pathRaw.split('.');
    const primaryBundle = LOCALE_BUNDLES[locale] ?? LOCALE_BUNDLES[DEFAULT_LOCALE];
    const fallbackBundle = LOCALE_BUNDLES[DEFAULT_LOCALE];

    const resolved =
      resolvePath(primaryBundle[nsRaw], parts) ??
      resolvePath(fallbackBundle[nsRaw], parts) ??
      key;

    return interpolateParams(resolved, params);
  }

  static formatNumber(
    locale: SupportedLocale,
    value: number,
    options?: Intl.NumberFormatOptions
  ): string {
    try {
      return new Intl.NumberFormat(locale, options).format(value);
    } catch {
      return String(value);
    }
  }

  static formatTime(
    locale: SupportedLocale,
    date: Date | number | string,
    options?: Intl.DateTimeFormatOptions
  ): string {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return '';
    try {
      return new Intl.DateTimeFormat(locale, options ?? {
        hour: '2-digit',
        minute: '2-digit',
      }).format(d);
    } catch {
      return d.toLocaleTimeString();
    }
  }

  static formatDate(
    locale: SupportedLocale,
    date: Date | number | string,
    options?: Intl.DateTimeFormatOptions
  ): string {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return '';
    try {
      return new Intl.DateTimeFormat(locale, options ?? {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }).format(d);
    } catch {
      return d.toLocaleDateString();
    }
  }

  static formatRelativeTime(
    locale: SupportedLocale,
    deltaSeconds: number
  ): string {
    try {
      const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
      const abs = Math.abs(deltaSeconds);
      if (abs < 60) return rtf.format(Math.round(deltaSeconds), 'second');
      if (abs < 3600) return rtf.format(Math.round(deltaSeconds / 60), 'minute');
      if (abs < 86400) return rtf.format(Math.round(deltaSeconds / 3600), 'hour');
      return rtf.format(Math.round(deltaSeconds / 86400), 'day');
    } catch {
      return `${Math.round(deltaSeconds)}s`;
    }
  }

  static formatMediaTime(seconds: number): string {
    const clamped = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
    const hrs = Math.floor(clamped / 3600);
    const mins = Math.floor((clamped % 3600) / 60);
    const secs = clamped % 60;
    if (hrs > 0) {
      return `${hrs}:${mins.toString().padStart(2, '0')}:${secs
        .toString()
        .padStart(2, '0')}`;
    }
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  }
}
