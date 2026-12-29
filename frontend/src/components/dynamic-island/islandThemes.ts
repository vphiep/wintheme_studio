import type { CSSProperties } from 'react';
import type { IslandThemeId } from '../../types/liquidGlass';
import type { OpticalSurfaceProfile } from '../../design-system/liquid-glass/LiquidGlassOptics.ts';
import {
  contrastRatio,
  parseColorRgb,
  rgbToHex,
  type RgbTuple,
} from '../../design-system/liquid-glass/foregroundContrast.ts';

export type IslandSurfaceStyle = 'glass' | 'matte' | 'frosted';
export type ThemeVisualizerStyle = 'chromatic' | 'slate' | 'monochrome' | 'obsidian';

export interface IslandThemeDefinition {
  id: IslandThemeId;
  surfaceStyle: IslandSurfaceStyle;
  polarity: 'auto' | 'dark' | 'light';
  /** Recommended visualizer tonal strategy for this whole-island surface. */
  visualizerStyle: ThemeVisualizerStyle;
  solidColor?: [number, number, number];
  solidAlpha?: number;
  usesLiveLens: boolean;
  suppressAmbientWash: boolean;
  edgeAlphaScale: number;
  specularAlphaScale: number;
  ambientTintBoost: number;
  dispersionBoost: number;
  /** Optional specialty optical glass parameters resolved inside the shared LiquidGlassEngine. */
  opticalProfile?: OpticalSurfaceProfile;
  /** Predefined living artwork surface rendered inside the Liquid Glass shell. */
  artworkTheme?: 'cosmic-fluid' | 'starry-night-3d';
  /** Preview card background swatch gradient. */
  previewBackdrop: string;
  /** Accessory capsule surface override for non-glass themes so pills/dock match the island. */
  accessoryBackground?: string;
  accessoryBorder?: string;
  accessoryTextColor?: string;
}

/**
 * Shared adaptive material tokens for surrounding Dynamic Island controls
 * (Recenter, Notification Count, Hide 15s, Side HUDs, Up Next chip, Dock & Popovers).
 * Derived directly from the active Surface Profile so the Island body and every surrounding
 * control belong to one coherent material identity.
 */
export interface IslandControlMaterialTokens {
  themeId: IslandThemeId;
  surfaceStyle: IslandSurfaceStyle;
  polarity: 'light' | 'dark';
  isMatte: boolean;
  controlBackground: string;
  controlBackgroundHover: string;
  controlBackgroundActive: string;
  controlSecondaryBackground: string;
  controlBorder: string;
  controlHighlight: string;
  controlHighlightBackground: string;
  controlShadow: string;
  controlBackdropFilter: string;
  controlText: string;
  controlIcon: string;
  controlIconAccent: string;
  controlBrightnessAccent: string;
  controlBrightnessTrackGradient: string;
  controlSliderTrack: string;
  controlSliderThumbBackground: string;
  controlSliderThumbBorder: string;
  controlDangerColor: string;
  controlMutedText: string;
  controlBadgeBackground: string;
  controlBadgeBorder: string;
  controlBadgeText: string;
  controlFocusRing: string;
  controlDisabledOpacity: number;
  cssVars: Record<string, string>;
}

export interface IslandControlTokenOptions {
  /** Fallback appearance when profile polarity is `'auto'` (e.g. `liquid-glass`). */
  tone?: 'dark' | 'light' | 'adaptive';
  /** Active accent color (calibrated automatically so icons remain contrast-safe on light profiles). */
  accentHex?: string;
}

export const ISLAND_THEME_IDS: IslandThemeId[] = [
  'liquid-glass',
  'obsidian-matte',
  'frosted-slate',
  'arctic-frost',
  'aurora-prism',
  'minimal-ink',
  'opaline-milk',
  'cosmic-fluid',
  'starry-night-3d',
];

export const ISLAND_THEMES: Record<IslandThemeId, IslandThemeDefinition> = {
  'liquid-glass': {
    id: 'liquid-glass',
    surfaceStyle: 'glass',
    polarity: 'auto',
    visualizerStyle: 'chromatic',
    usesLiveLens: true,
    suppressAmbientWash: false,
    edgeAlphaScale: 1,
    specularAlphaScale: 1,
    ambientTintBoost: 1,
    dispersionBoost: 1,
    previewBackdrop: 'linear-gradient(135deg, #1E3A8A 0%, #0EA5E9 55%, #14B8A6 100%)',
  },
  'obsidian-matte': {
    id: 'obsidian-matte',
    surfaceStyle: 'matte',
    polarity: 'dark',
    visualizerStyle: 'obsidian',
    solidColor: [0, 0, 0],
    solidAlpha: 1,
    usesLiveLens: false,
    suppressAmbientWash: true,
    edgeAlphaScale: 0.16,
    specularAlphaScale: 0.08,
    ambientTintBoost: 0,
    dispersionBoost: 0,
    previewBackdrop: 'linear-gradient(135deg, #4338CA 0%, #6D28D9 52%, #EC4899 100%)',
    accessoryBackground: '#000000',
    accessoryBorder: '1px solid rgba(255, 255, 255, 0.14)',
    accessoryTextColor: '#FFFFFF',
  },
  'frosted-slate': {
    id: 'frosted-slate',
    surfaceStyle: 'frosted',
    polarity: 'dark',
    visualizerStyle: 'slate',
    solidColor: [20, 21, 26],
    solidAlpha: 0.88,
    usesLiveLens: false,
    suppressAmbientWash: false,
    edgeAlphaScale: 0.52,
    specularAlphaScale: 0.42,
    ambientTintBoost: 0.55,
    dispersionBoost: 0.25,
    previewBackdrop: 'linear-gradient(135deg, #0F172A 0%, #334155 60%, #475569 100%)',
    accessoryBackground: 'rgba(24, 27, 35, 0.88)',
    accessoryBorder: '1px solid rgba(226, 232, 240, 0.16)',
    accessoryTextColor: '#F1F5F9',
  },
  'arctic-frost': {
    id: 'arctic-frost',
    surfaceStyle: 'glass',
    polarity: 'light',
    visualizerStyle: 'chromatic',
    usesLiveLens: true,
    suppressAmbientWash: false,
    edgeAlphaScale: 1.05,
    specularAlphaScale: 1.15,
    ambientTintBoost: 0.75,
    dispersionBoost: 0.9,
    previewBackdrop: 'linear-gradient(135deg, #BAE6FD 0%, #E0E7FF 52%, #FCE7F3 100%)',
    accessoryBackground: 'rgba(244, 248, 253, 0.78)',
    accessoryBorder: '1px solid rgba(15, 23, 42, 0.14)',
    accessoryTextColor: '#0F172A',
  },
  'aurora-prism': {
    id: 'aurora-prism',
    surfaceStyle: 'glass',
    polarity: 'dark',
    visualizerStyle: 'chromatic',
    usesLiveLens: true,
    suppressAmbientWash: false,
    edgeAlphaScale: 1.2,
    specularAlphaScale: 1.1,
    ambientTintBoost: 1.55,
    dispersionBoost: 1.65,
    previewBackdrop: 'linear-gradient(135deg, #06B6D4 0%, #6366F1 50%, #EC4899 100%)',
  },
  'minimal-ink': {
    id: 'minimal-ink',
    surfaceStyle: 'matte',
    polarity: 'dark',
    visualizerStyle: 'monochrome',
    solidColor: [11, 14, 20],
    solidAlpha: 0.96,
    usesLiveLens: false,
    suppressAmbientWash: true,
    edgeAlphaScale: 0.24,
    specularAlphaScale: 0.14,
    ambientTintBoost: 0,
    dispersionBoost: 0,
    previewBackdrop: 'linear-gradient(135deg, #18181B 0%, #27272A 55%, #3F3F46 100%)',
    accessoryBackground: 'rgba(15, 18, 24, 0.96)',
    accessoryBorder: '1px solid rgba(255, 255, 255, 0.11)',
    accessoryTextColor: '#E4E4E7',
  },
  'opaline-milk': {
    id: 'opaline-milk',
    surfaceStyle: 'glass',
    polarity: 'light',
    visualizerStyle: 'chromatic',
    usesLiveLens: true,
    suppressAmbientWash: false,
    edgeAlphaScale: 1.35,
    specularAlphaScale: 1.32,
    ambientTintBoost: 0.36,
    dispersionBoost: 0.26,
    opticalProfile: {
      baseRgb: [246, 244, 239],
      pearlRgb: [255, 254, 250],
      shadeRgb: [228, 226, 220],
      cssOpacity: 0.52,
      webglVeilBase: 0.48,
      cssBlurPx: 18,
      webglBlurPx: 7.0,
      scatter: 0.24,
      refractionScale: 0.96,
      outerShadow: {
        color: 'rgb(15, 23, 42)',
        alpha: 0.14,
        blur: 28,
        dx: 0,
        dy: 10,
      },
      edgeHairlineColor: 'rgba(24, 24, 28, 0.09)',
    },
    previewBackdrop: 'linear-gradient(135deg, #334155 0%, #64748B 46%, #CBD5E1 100%)',
    accessoryBackground: 'rgba(248, 246, 241, 0.44)',
    accessoryBorder: '1px solid rgba(255, 255, 255, 0.68)',
    accessoryTextColor: '#16171A',
  },
  'cosmic-fluid': {
    id: 'cosmic-fluid',
    surfaceStyle: 'glass',
    polarity: 'dark',
    visualizerStyle: 'chromatic',
    usesLiveLens: false,
    suppressAmbientWash: true,
    edgeAlphaScale: 1.24,
    specularAlphaScale: 1.18,
    ambientTintBoost: 0.25,
    dispersionBoost: 0.45,
    artworkTheme: 'cosmic-fluid',
    previewBackdrop:
      'linear-gradient(125deg, #0B1222 0%, #3E1848 34%, #D96822 64%, #0E4D6B 100%)',
    accessoryBackground: 'rgba(12, 18, 36, 0.60)',
    accessoryBorder: '1px solid rgba(253, 198, 128, 0.34)',
    accessoryTextColor: '#FFFBEB',
  },
  'starry-night-3d': {
    id: 'starry-night-3d',
    surfaceStyle: 'glass',
    polarity: 'dark',
    visualizerStyle: 'chromatic',
    usesLiveLens: false,
    suppressAmbientWash: true,
    // Restrained specular & edge glow prevent the SVG Liquid Glass veil from washing out
    // Van Gogh's ultramarine sky & golden stars while preserving crisp glass rim highlights.
    edgeAlphaScale: 0.72,
    specularAlphaScale: 0.28,
    ambientTintBoost: 0.22,
    dispersionBoost: 0.42,
    artworkTheme: 'starry-night-3d',
    previewBackdrop:
      'linear-gradient(125deg, #0D1935 0%, #1C3A6B 38%, #3B6B9E 68%, #D8B44B 100%)',
    accessoryBackground: 'rgba(14, 24, 52, 0.64)',
    accessoryBorder: '1px solid rgba(246, 217, 128, 0.34)',
    accessoryTextColor: '#FEFCE8',
  },
};

export function normalizeIslandThemeId(raw?: string | null): IslandThemeId {
  if (raw && raw in ISLAND_THEMES) {
    return raw as IslandThemeId;
  }
  return 'liquid-glass';
}

export function getIslandTheme(raw?: string | null): IslandThemeDefinition {
  return ISLAND_THEMES[normalizeIslandThemeId(raw)];
}

export function getThemeSolidHex(theme: IslandThemeDefinition): string | null {
  if (!theme.solidColor) return null;
  return `#${theme.solidColor
    .map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
}

export function isDarkMatteTheme(raw?: string | null): boolean {
  const id = normalizeIslandThemeId(raw);
  return id === 'obsidian-matte' || id === 'minimal-ink' || id === 'frosted-slate';
}

/**
 * Formats a notification or item badge count safely for compact Island controls:
 * preserves zero (`0`), single-digit (`3` / `+3`), multi-digit (`42` / `+42`), and caps
 * large counts (`99+`) so long values never overflow or break pill layout.
 */
export function formatNotificationCount(
  rawCount: number,
  options?: { prefixPlus?: boolean; max?: number }
): string {
  const safe = Number.isFinite(rawCount) ? Math.max(0, Math.floor(rawCount)) : 0;
  const max = Math.max(9, Math.floor(options?.max ?? 99));
  if (safe === 0) return '0';
  if (safe > max) return `${max}+`;
  return options?.prefixPlus ? `+${safe}` : String(safe);
}

/**
 * Calibrates an accent color against `surfaceRgb` so icons (e.g. Recenter beacon, Notification
 * Bell) never lose legibility on bright profiles like Opaline Milk or Arctic Frost.
 */
function calibrateControlAccent(
  accentHex: string | undefined,
  surfaceRgb: RgbTuple,
  isLight: boolean,
  fallbackHex: string
): string {
  if (!accentHex) return fallbackHex;
  const rgb = parseColorRgb(accentHex);
  if (contrastRatio(rgb, surfaceRgb) >= 4.5) return accentHex;
  const target: RgbTuple = isLight ? [18, 20, 26] : [248, 250, 252];
  for (let step = 1; step <= 8; step++) {
    const t = step / 8;
    const candidate: RgbTuple = [
      Math.round(rgb[0] + (target[0] - rgb[0]) * t),
      Math.round(rgb[1] + (target[1] - rgb[1]) * t),
      Math.round(rgb[2] + (target[2] - rgb[2]) * t),
    ];
    if (contrastRatio(candidate, surfaceRgb) >= 4.5) {
      return rgbToHex(candidate);
    }
  }
  return fallbackHex;
}

/**
 * Resolves the canonical adaptive material tokens for all surrounding Dynamic Island controls
 * (Recenter, Notification Count, Hide 15s, Side HUDs, Up Next chip, Dock & Quick Settings).
 */
export function resolveIslandControlTokens(
  themeId?: string | null,
  options?: IslandControlTokenOptions
): IslandControlMaterialTokens {
  const theme = getIslandTheme(themeId);
  const resolvedPolarity: 'light' | 'dark' =
    theme.polarity === 'light'
      ? 'light'
      : theme.polarity === 'dark'
      ? 'dark'
      : options?.tone === 'light'
      ? 'light'
      : 'dark';
  const isLight = resolvedPolarity === 'light';
  const isMatte = theme.surfaceStyle === 'matte';

  let spec: Omit<
    IslandControlMaterialTokens,
    | 'themeId'
    | 'surfaceStyle'
    | 'polarity'
    | 'isMatte'
    | 'controlIconAccent'
    | 'controlSecondaryBackground'
    | 'controlBrightnessAccent'
    | 'controlBrightnessTrackGradient'
    | 'controlSliderTrack'
    | 'controlSliderThumbBackground'
    | 'controlSliderThumbBorder'
    | 'controlDangerColor'
    | 'cssVars'
  > & {
    surfaceSampleRgb: RgbTuple;
    accentFallback: string;
    secondaryBackground: string;
    secondaryBackgroundHover: string;
    secondaryBackgroundActive: string;
  };

  switch (theme.id) {
    case 'opaline-milk':
      spec = {
        surfaceSampleRgb: [246, 244, 239],
        accentFallback: '#1D1F25',
        // Genuine translucent opalescent glass (44% primary, 34% secondary) with a restrained
        // pearlescent specular streak so stacked layers never turn into opaque white plastic.
        controlBackground: 'rgba(248, 246, 241, 0.44)',
        controlBackgroundHover: 'rgba(253, 252, 248, 0.58)',
        controlBackgroundActive: 'rgba(238, 236, 230, 0.66)',
        secondaryBackground: 'rgba(248, 246, 241, 0.34)',
        secondaryBackgroundHover: 'rgba(253, 252, 248, 0.50)',
        secondaryBackgroundActive: 'rgba(238, 236, 230, 0.60)',
        controlBorder: 'rgba(255, 255, 255, 0.68)',
        controlHighlight:
          'inset 0 1px 0.5px rgba(255, 255, 255, 0.92), inset 0 -1px 0.5px rgba(255, 255, 255, 0.38)',
        controlHighlightBackground:
          'linear-gradient(135deg, rgba(255, 255, 255, 0.30) 0%, rgba(255, 254, 250, 0.04) 44%, rgba(255, 255, 255, 0.14) 100%)',
        controlShadow:
          '0 10px 24px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.09), 0 0 0 0.5px rgba(20, 21, 25, 0.10)',
        controlBackdropFilter: 'blur(16px) saturate(142%) brightness(1.06)',
        controlText: '#141519',
        controlIcon: '#1A1C22',
        controlMutedText: 'rgba(20, 21, 25, 0.68)',
        // Integrated dark-ink pill badge so Notification Count pops crisply inside milky glass.
        controlBadgeBackground: 'rgba(20, 21, 25, 0.86)',
        controlBadgeBorder: 'rgba(255, 255, 255, 0.24)',
        controlBadgeText: '#FAF9F6',
        controlFocusRing: 'rgba(20, 21, 25, 0.48)',
        controlDisabledOpacity: 0.42,
      };
      break;
    case 'obsidian-matte':
      spec = {
        surfaceSampleRgb: [0, 0, 0],
        accentFallback: '#FFFFFF',
        controlBackground: '#000000',
        controlBackgroundHover: '#141418',
        controlBackgroundActive: '#1F1F26',
        secondaryBackground: 'rgba(8, 8, 10, 0.92)',
        secondaryBackgroundHover: '#16161B',
        secondaryBackgroundActive: '#22222A',
        controlBorder: 'rgba(255, 255, 255, 0.14)',
        controlHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.08)',
        controlHighlightBackground: 'none',
        controlShadow: '0 8px 20px rgba(0, 0, 0, 0.58), 0 2px 6px rgba(0, 0, 0, 0.42)',
        controlBackdropFilter: 'none',
        controlText: '#FFFFFF',
        controlIcon: '#FFFFFF',
        controlMutedText: 'rgba(255, 255, 255, 0.68)',
        controlBadgeBackground: 'rgba(255, 255, 255, 0.18)',
        controlBadgeBorder: 'rgba(255, 255, 255, 0.22)',
        controlBadgeText: '#FFFFFF',
        controlFocusRing: 'rgba(255, 255, 255, 0.65)',
        controlDisabledOpacity: 0.38,
      };
      break;
    case 'frosted-slate':
      spec = {
        surfaceSampleRgb: [24, 27, 35],
        accentFallback: '#E2E8F0',
        controlBackground: 'rgba(24, 27, 35, 0.82)',
        controlBackgroundHover: 'rgba(34, 39, 51, 0.90)',
        controlBackgroundActive: 'rgba(45, 51, 66, 0.95)',
        secondaryBackground: 'rgba(24, 27, 35, 0.72)',
        secondaryBackgroundHover: 'rgba(34, 39, 51, 0.84)',
        secondaryBackgroundActive: 'rgba(45, 51, 66, 0.92)',
        controlBorder: 'rgba(226, 232, 240, 0.18)',
        controlHighlight: 'inset 0 1px 0 rgba(248, 250, 252, 0.14)',
        controlHighlightBackground:
          'linear-gradient(145deg, rgba(248, 250, 252, 0.10) 0%, transparent 55%)',
        controlShadow: '0 8px 20px rgba(2, 6, 23, 0.42), 0 2px 5px rgba(2, 6, 23, 0.28)',
        controlBackdropFilter: 'blur(20px) saturate(130%)',
        controlText: '#F1F5F9',
        controlIcon: '#E2E8F0',
        controlMutedText: 'rgba(226, 232, 240, 0.68)',
        controlBadgeBackground: 'rgba(148, 163, 184, 0.24)',
        controlBadgeBorder: 'rgba(226, 232, 240, 0.22)',
        controlBadgeText: '#F8FAFC',
        controlFocusRing: 'rgba(226, 232, 240, 0.55)',
        controlDisabledOpacity: 0.4,
      };
      break;
    case 'arctic-frost':
      spec = {
        surfaceSampleRgb: [244, 248, 253],
        accentFallback: '#0F172A',
        controlBackground: 'rgba(240, 247, 254, 0.58)',
        controlBackgroundHover: 'rgba(248, 252, 255, 0.72)',
        controlBackgroundActive: 'rgba(228, 239, 251, 0.80)',
        secondaryBackground: 'rgba(240, 247, 254, 0.46)',
        secondaryBackgroundHover: 'rgba(248, 252, 255, 0.64)',
        secondaryBackgroundActive: 'rgba(228, 239, 251, 0.74)',
        controlBorder: 'rgba(255, 255, 255, 0.72)',
        controlHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.90), inset 0 -1px 0 rgba(186, 230, 253, 0.38)',
        controlHighlightBackground:
          'linear-gradient(135deg, rgba(255, 255, 255, 0.34) 0%, rgba(224, 242, 254, 0.08) 52%, rgba(255, 255, 255, 0.16) 100%)',
        controlShadow: '0 8px 20px rgba(15, 23, 42, 0.14), 0 1.5px 4px rgba(15, 23, 42, 0.08)',
        controlBackdropFilter: 'blur(20px) saturate(165%)',
        controlText: '#0F172A',
        controlIcon: '#1E293B',
        controlMutedText: 'rgba(15, 23, 42, 0.64)',
        controlBadgeBackground: 'rgba(15, 23, 42, 0.14)',
        controlBadgeBorder: 'rgba(15, 23, 42, 0.18)',
        controlBadgeText: '#0F172A',
        controlFocusRing: 'rgba(15, 23, 42, 0.48)',
        controlDisabledOpacity: 0.42,
      };
      break;
    case 'aurora-prism':
      spec = {
        surfaceSampleRgb: [28, 24, 54],
        accentFallback: '#DDD6FE',
        controlBackground: 'rgba(26, 24, 52, 0.56)',
        controlBackgroundHover: 'rgba(42, 32, 78, 0.68)',
        controlBackgroundActive: 'rgba(54, 38, 98, 0.78)',
        secondaryBackground: 'rgba(26, 24, 52, 0.44)',
        secondaryBackgroundHover: 'rgba(42, 32, 78, 0.60)',
        secondaryBackgroundActive: 'rgba(54, 38, 98, 0.72)',
        controlBorder: 'rgba(196, 181, 253, 0.38)',
        controlHighlight:
          'inset 0 1px 0 rgba(224, 231, 255, 0.36), inset 0 -1px 0 rgba(244, 114, 182, 0.24)',
        controlHighlightBackground:
          'linear-gradient(132deg, rgba(56, 189, 248, 0.18) 0%, rgba(167, 139, 250, 0.12) 48%, rgba(244, 114, 182, 0.16) 100%)',
        controlShadow: '0 8px 22px rgba(30, 27, 75, 0.42), 0 0 14px rgba(139, 92, 246, 0.16)',
        controlBackdropFilter: 'blur(20px) saturate(185%)',
        controlText: '#F8FAFC',
        controlIcon: '#F1F5F9',
        controlMutedText: 'rgba(226, 232, 240, 0.72)',
        controlBadgeBackground: 'rgba(167, 139, 250, 0.26)',
        controlBadgeBorder: 'rgba(221, 214, 254, 0.34)',
        controlBadgeText: '#FFFFFF',
        controlFocusRing: 'rgba(196, 181, 253, 0.72)',
        controlDisabledOpacity: 0.4,
      };
      break;
    case 'cosmic-fluid':
      spec = {
        surfaceSampleRgb: [14, 20, 38],
        accentFallback: '#FDE68A',
        controlBackground: 'rgba(12, 18, 36, 0.62)',
        controlBackgroundHover: 'rgba(22, 30, 56, 0.74)',
        controlBackgroundActive: 'rgba(32, 42, 72, 0.84)',
        secondaryBackground: 'rgba(12, 18, 36, 0.48)',
        secondaryBackgroundHover: 'rgba(22, 30, 56, 0.64)',
        secondaryBackgroundActive: 'rgba(32, 42, 72, 0.76)',
        controlBorder: 'rgba(253, 198, 128, 0.34)',
        controlHighlight:
          'inset 0 1px 0 rgba(255, 237, 213, 0.34), inset 0 -1px 0 rgba(56, 189, 248, 0.22)',
        controlHighlightBackground:
          'linear-gradient(132deg, rgba(255, 224, 150, 0.20) 0%, rgba(217, 104, 34, 0.08) 46%, rgba(56, 189, 248, 0.16) 100%)',
        controlShadow: '0 8px 22px rgba(7, 11, 24, 0.50), 0 0 14px rgba(245, 158, 11, 0.14)',
        controlBackdropFilter: 'blur(18px) saturate(165%)',
        controlText: '#FFFBEB',
        controlIcon: '#FEF3C7',
        controlMutedText: 'rgba(254, 243, 199, 0.72)',
        controlBadgeBackground: 'rgba(217, 119, 6, 0.36)',
        controlBadgeBorder: 'rgba(253, 211, 130, 0.42)',
        controlBadgeText: '#FFFBEB',
        controlFocusRing: 'rgba(253, 211, 130, 0.72)',
        controlDisabledOpacity: 0.4,
      };
      break;
    case 'starry-night-3d':
      spec = {
        surfaceSampleRgb: [15, 25, 54],
        accentFallback: '#FEF08A',
        controlBackground: 'rgba(14, 24, 52, 0.64)',
        controlBackgroundHover: 'rgba(22, 38, 76, 0.76)',
        controlBackgroundActive: 'rgba(30, 52, 98, 0.86)',
        secondaryBackground: 'rgba(14, 24, 52, 0.50)',
        secondaryBackgroundHover: 'rgba(22, 38, 76, 0.66)',
        secondaryBackgroundActive: 'rgba(30, 52, 98, 0.78)',
        controlBorder: 'rgba(246, 217, 128, 0.34)',
        controlHighlight:
          'inset 0 1px 0 rgba(254, 249, 195, 0.32), inset 0 -1px 0 rgba(125, 182, 244, 0.24)',
        controlHighlightBackground:
          'linear-gradient(132deg, rgba(254, 240, 138, 0.16) 0%, rgba(44, 86, 152, 0.10) 48%, rgba(125, 182, 244, 0.18) 100%)',
        controlShadow: '0 8px 22px rgba(7, 14, 34, 0.52), 0 0 14px rgba(234, 179, 8, 0.14)',
        controlBackdropFilter: 'blur(18px) saturate(160%)',
        controlText: '#FEFCE8',
        controlIcon: '#FEF9C3',
        controlMutedText: 'rgba(224, 236, 255, 0.76)',
        controlBadgeBackground: 'rgba(37, 74, 138, 0.54)',
        controlBadgeBorder: 'rgba(250, 224, 132, 0.44)',
        controlBadgeText: '#FEFCE8',
        controlFocusRing: 'rgba(250, 224, 132, 0.72)',
        controlDisabledOpacity: 0.4,
      };
      break;
    case 'minimal-ink':
      spec = {
        surfaceSampleRgb: [15, 18, 24],
        accentFallback: '#D4D4D8',
        controlBackground: 'rgba(15, 18, 24, 0.96)',
        controlBackgroundHover: 'rgba(26, 30, 39, 0.98)',
        controlBackgroundActive: 'rgba(35, 40, 52, 0.99)',
        secondaryBackground: 'rgba(15, 18, 24, 0.88)',
        secondaryBackgroundHover: 'rgba(26, 30, 39, 0.94)',
        secondaryBackgroundActive: 'rgba(35, 40, 52, 0.98)',
        controlBorder: 'rgba(255, 255, 255, 0.10)',
        controlHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.05)',
        controlHighlightBackground: 'none',
        controlShadow: '0 4px 12px rgba(0, 0, 0, 0.38)',
        controlBackdropFilter: 'none',
        controlText: '#E4E4E7',
        controlIcon: '#D4D4D8',
        controlMutedText: 'rgba(212, 212, 216, 0.62)',
        controlBadgeBackground: 'rgba(255, 255, 255, 0.12)',
        controlBadgeBorder: 'rgba(255, 255, 255, 0.14)',
        controlBadgeText: '#F4F4F5',
        controlFocusRing: 'rgba(228, 228, 231, 0.48)',
        controlDisabledOpacity: 0.38,
      };
      break;
    case 'liquid-glass':
    default:
      spec = isLight
        ? {
            surfaceSampleRgb: [248, 250, 252],
            accentFallback: '#0F172A',
            controlBackground: 'rgba(250, 251, 253, 0.48)',
            controlBackgroundHover: 'rgba(255, 255, 255, 0.64)',
            controlBackgroundActive: 'rgba(241, 245, 249, 0.74)',
            secondaryBackground: 'rgba(250, 251, 253, 0.36)',
            secondaryBackgroundHover: 'rgba(255, 255, 255, 0.54)',
            secondaryBackgroundActive: 'rgba(241, 245, 249, 0.66)',
            controlBorder: 'rgba(255, 255, 255, 0.62)',
            controlHighlight:
              'inset 0 1px 0 rgba(255, 255, 255, 0.84), inset 0 -1px 0 rgba(255, 255, 255, 0.32)',
            controlHighlightBackground:
              'linear-gradient(132deg, rgba(255, 255, 255, 0.32) 0%, rgba(255, 255, 255, 0.04) 52%, rgba(255, 255, 255, 0.14) 100%)',
            controlShadow: '0 6px 18px rgba(15, 23, 42, 0.14)',
            controlBackdropFilter: 'blur(18px) saturate(165%)',
            controlText: 'rgba(15, 23, 42, 0.94)',
            controlIcon: 'rgba(15, 23, 42, 0.88)',
            controlMutedText: 'rgba(15, 23, 42, 0.62)',
            controlBadgeBackground: 'rgba(15, 23, 42, 0.12)',
            controlBadgeBorder: 'rgba(15, 23, 42, 0.16)',
            controlBadgeText: '#0F172A',
            controlFocusRing: 'rgba(15, 23, 42, 0.45)',
            controlDisabledOpacity: 0.42,
          }
        : {
            surfaceSampleRgb: [22, 24, 30],
            accentFallback: '#FFFFFF',
            controlBackground: 'rgba(22, 24, 30, 0.50)',
            controlBackgroundHover: 'rgba(34, 38, 46, 0.64)',
            controlBackgroundActive: 'rgba(46, 52, 62, 0.74)',
            secondaryBackground: 'rgba(22, 24, 30, 0.38)',
            secondaryBackgroundHover: 'rgba(34, 38, 46, 0.54)',
            secondaryBackgroundActive: 'rgba(46, 52, 62, 0.66)',
            controlBorder: 'rgba(255, 255, 255, 0.22)',
            controlHighlight:
              'inset 0 1px 0 rgba(255, 255, 255, 0.28), inset 0 -1px 0 rgba(255, 255, 255, 0.10)',
            controlHighlightBackground:
              'linear-gradient(128deg, rgba(255, 255, 255, 0.22) 0%, rgba(255, 255, 255, 0.03) 40%, rgba(255, 255, 255, 0.09) 100%)',
            controlShadow: '0 8px 22px rgba(0, 0, 0, 0.34)',
            controlBackdropFilter: 'blur(18px) saturate(165%)',
            controlText: 'rgba(255, 255, 255, 0.95)',
            controlIcon: 'rgba(255, 255, 255, 0.92)',
            controlMutedText: 'rgba(255, 255, 255, 0.68)',
            controlBadgeBackground: 'rgba(255, 255, 255, 0.16)',
            controlBadgeBorder: 'rgba(255, 255, 255, 0.22)',
            controlBadgeText: '#FFFFFF',
            controlFocusRing: 'rgba(255, 255, 255, 0.62)',
            controlDisabledOpacity: 0.4,
          };
      break;
  }

  // Minimal Ink & Opaline Milk keep icons and progress bars in restrained neutral ink
  // (never allowing neon cyan system accents to clash with opalescent warm-white glass).
  const controlIconAccent =
    theme.id === 'minimal-ink' || theme.id === 'opaline-milk'
      ? spec.controlIcon
      : calibrateControlAccent(
          options?.accentHex,
          spec.surfaceSampleRgb,
          isLight,
          spec.accentFallback
        );

  const controlBrightnessAccent =
    theme.id === 'opaline-milk'
      ? '#8F5110'
      : theme.id === 'minimal-ink'
      ? '#D4D4D8'
      : theme.id === 'aurora-prism' || theme.id === 'cosmic-fluid' || theme.id === 'starry-night-3d'
      ? '#FDE68A'
      : isLight
      ? '#92400E'
      : '#FCD34D';

  const controlBrightnessTrackGradient =
    theme.id === 'opaline-milk'
      ? 'linear-gradient(90deg, rgba(143, 81, 16, 0.80) 0%, rgba(180, 114, 34, 0.96) 100%)'
      : theme.id === 'minimal-ink'
      ? 'linear-gradient(90deg, rgba(161, 161, 170, 0.74) 0%, rgba(228, 228, 231, 0.96) 100%)'
      : theme.id === 'cosmic-fluid'
      ? 'linear-gradient(90deg, #EA580C 0%, #FBBF24 62%, #FEF3C7 100%)'
      : theme.id === 'starry-night-3d'
      ? 'linear-gradient(90deg, #2563EB 0%, #FACC15 66%, #FEF9C3 100%)'
      : theme.id === 'aurora-prism'
      ? 'linear-gradient(90deg, #F59E0B 0%, #FDE68A 100%)'
      : isLight
      ? 'linear-gradient(90deg, #92400E 0%, #B45309 100%)'
      : 'linear-gradient(90deg, #F59E0B 0%, #FDE68A 100%)';

  const controlSliderTrack = isLight
    ? 'rgba(20, 21, 25, 0.14)'
    : 'rgba(255, 255, 255, 0.16)';
  const controlSliderThumbBackground = isLight ? '#FAF9F6' : '#FFFFFF';
  const controlSliderThumbBorder = isLight
    ? 'rgba(20, 21, 25, 0.44)'
    : 'rgba(255, 255, 255, 0.42)';
  const controlDangerColor = isLight ? '#BE123C' : '#FB7185';

  const combinedShadow =
    spec.controlHighlight && spec.controlHighlight !== 'none'
      ? `${spec.controlShadow}, ${spec.controlHighlight}`
      : spec.controlShadow;

  const cssVars: Record<string, string> = {
    '--island-ctrl-bg': spec.controlBackground,
    '--island-ctrl-bg-hover': spec.controlBackgroundHover,
    '--island-ctrl-bg-active': spec.controlBackgroundActive,
    '--island-ctrl-bg-secondary': spec.secondaryBackground,
    '--island-ctrl-bg-secondary-hover': spec.secondaryBackgroundHover,
    '--island-ctrl-bg-secondary-active': spec.secondaryBackgroundActive,
    '--island-ctrl-border': spec.controlBorder,
    '--island-ctrl-highlight': spec.controlHighlight,
    '--island-ctrl-highlight-bg': spec.controlHighlightBackground,
    '--island-ctrl-shadow': combinedShadow,
    '--island-ctrl-backdrop': spec.controlBackdropFilter,
    '--island-ctrl-text': spec.controlText,
    '--island-ctrl-icon': spec.controlIcon,
    '--island-ctrl-accent': controlIconAccent,
    '--island-ctrl-brightness-accent': controlBrightnessAccent,
    '--island-ctrl-slider-track': controlSliderTrack,
    '--island-ctrl-slider-thumb-bg': controlSliderThumbBackground,
    '--island-ctrl-slider-thumb-border': controlSliderThumbBorder,
    '--island-ctrl-danger': controlDangerColor,
    '--island-ctrl-muted': spec.controlMutedText,
    '--island-ctrl-badge-bg': spec.controlBadgeBackground,
    '--island-ctrl-badge-border': spec.controlBadgeBorder,
    '--island-ctrl-badge-text': spec.controlBadgeText,
    '--island-ctrl-focus-ring': spec.controlFocusRing,
    '--island-ctrl-disabled-opacity': String(spec.controlDisabledOpacity),
  };

  return {
    themeId: theme.id,
    surfaceStyle: theme.surfaceStyle,
    polarity: resolvedPolarity,
    isMatte,
    controlBackground: spec.controlBackground,
    controlBackgroundHover: spec.controlBackgroundHover,
    controlBackgroundActive: spec.controlBackgroundActive,
    controlSecondaryBackground: spec.secondaryBackground,
    controlBorder: spec.controlBorder,
    controlHighlight: spec.controlHighlight,
    controlHighlightBackground: spec.controlHighlightBackground,
    controlShadow: combinedShadow,
    controlBackdropFilter: spec.controlBackdropFilter,
    controlText: spec.controlText,
    controlIcon: spec.controlIcon,
    controlIconAccent,
    controlBrightnessAccent,
    controlBrightnessTrackGradient,
    controlSliderTrack,
    controlSliderThumbBackground,
    controlSliderThumbBorder,
    controlDangerColor,
    controlMutedText: spec.controlMutedText,
    controlBadgeBackground: spec.controlBadgeBackground,
    controlBadgeBorder: spec.controlBadgeBorder,
    controlBadgeText: spec.controlBadgeText,
    controlFocusRing: spec.controlFocusRing,
    controlDisabledOpacity: spec.controlDisabledOpacity,
    cssVars,
  };
}

/** Applies whole-island theme surface styling onto accessory pills, dock, and popovers. */
export function resolveAccessoryThemeOverrides(
  themeId?: string | null,
  options?: IslandControlTokenOptions
): {
  style?: Pick<
    CSSProperties,
    'background' | 'backgroundImage' | 'border' | 'color' | 'backdropFilter' | 'WebkitBackdropFilter' | 'boxShadow'
  >;
  isMatte: boolean;
  toneOverride?: 'dark' | 'light';
  controlTokens: IslandControlMaterialTokens;
} {
  const theme = getIslandTheme(themeId);
  const controlTokens = resolveIslandControlTokens(themeId, options);
  const isMatte = theme.surfaceStyle === 'matte';
  const toneOverride = theme.polarity === 'auto' ? undefined : theme.polarity;
  if (!theme.accessoryBackground) {
    return { isMatte, toneOverride, controlTokens };
  }
  return {
    isMatte,
    toneOverride,
    controlTokens,
    style: {
      background: controlTokens.controlBackground,
      backgroundImage: 'none',
      border: `1px solid ${controlTokens.controlBorder}`,
      color: controlTokens.controlText,
      backdropFilter: controlTokens.controlBackdropFilter,
      WebkitBackdropFilter: controlTokens.controlBackdropFilter,
      boxShadow: controlTokens.controlShadow,
    },
  };
}

export type MaterialQuickSliderKey =
  | 'opacity'
  | 'blur'
  | 'refraction'
  | 'specular_intensity'
  | 'edge_lighting_intensity'
  | 'inner_shadow_intensity'
  | 'dispersion'
  | 'depth'
  | 'ambient_tint'
  | 'thickness'
  | 'light_angle'
  | 'fluid_motion';

export interface ProfileMaterialCapabilities {
  themeId: IslandThemeId;
  supportsRefraction: boolean;
  supportsBlur: boolean;
  supportsDispersion: boolean;
  supportsAmbientTint: boolean;
  /** Curated user-facing controls visible immediately when expanding Adjust Material. */
  simpleKeys: MaterialQuickSliderKey[];
  /** Technical tuning controls tucked behind the expandable Advanced section. */
  advancedKeys: MaterialQuickSliderKey[];
}

/**
 * Returns only the optical parameters that are meaningful and safe for the active Surface Profile
 * (e.g. Solid Matte profiles omit meaningless refraction/blur/dispersion; Opaline Milk emphasizes
 * transmission, diffusion, specular & edge highlights; Aurora Prism emphasizes dispersion & rim).
 */
export function getProfileMaterialCapabilities(themeId?: string | null): ProfileMaterialCapabilities {
  const theme = getIslandTheme(themeId);
  switch (theme.id) {
    case 'obsidian-matte':
    case 'minimal-ink':
      return {
        themeId: theme.id,
        supportsRefraction: false,
        supportsBlur: false,
        supportsDispersion: false,
        supportsAmbientTint: false,
        simpleKeys: ['edge_lighting_intensity', 'specular_intensity', 'depth'],
        advancedKeys: ['inner_shadow_intensity', 'light_angle', 'fluid_motion'],
      };
    case 'frosted-slate':
      return {
        themeId: theme.id,
        supportsRefraction: true,
        supportsBlur: true,
        supportsDispersion: false,
        supportsAmbientTint: true,
        simpleKeys: ['opacity', 'blur', 'edge_lighting_intensity', 'depth'],
        advancedKeys: [
          'specular_intensity',
          'refraction',
          'inner_shadow_intensity',
          'ambient_tint',
          'thickness',
          'light_angle',
        ],
      };
    case 'opaline-milk':
      return {
        themeId: theme.id,
        supportsRefraction: true,
        supportsBlur: true,
        supportsDispersion: false,
        supportsAmbientTint: true,
        simpleKeys: [
          'opacity',
          'blur',
          'refraction',
          'specular_intensity',
          'edge_lighting_intensity',
        ],
        advancedKeys: [
          'depth',
          'inner_shadow_intensity',
          'ambient_tint',
          'thickness',
          'light_angle',
        ],
      };
    case 'aurora-prism':
      return {
        themeId: theme.id,
        supportsRefraction: true,
        supportsBlur: true,
        supportsDispersion: true,
        supportsAmbientTint: true,
        simpleKeys: ['opacity', 'dispersion', 'edge_lighting_intensity', 'ambient_tint'],
        advancedKeys: [
          'blur',
          'refraction',
          'specular_intensity',
          'depth',
          'inner_shadow_intensity',
          'light_angle',
        ],
      };
    case 'cosmic-fluid':
    case 'starry-night-3d':
      return {
        themeId: theme.id,
        supportsRefraction: true,
        supportsBlur: false,
        supportsDispersion: true,
        supportsAmbientTint: false,
        simpleKeys: ['refraction', 'specular_intensity', 'edge_lighting_intensity', 'depth'],
        advancedKeys: ['inner_shadow_intensity', 'dispersion', 'light_angle', 'fluid_motion'],
      };
    case 'arctic-frost':
    case 'liquid-glass':
    default:
      return {
        themeId: theme.id,
        supportsRefraction: true,
        supportsBlur: true,
        supportsDispersion: true,
        supportsAmbientTint: true,
        simpleKeys: ['opacity', 'blur', 'refraction', 'edge_lighting_intensity'],
        advancedKeys: [
          'specular_intensity',
          'depth',
          'inner_shadow_intensity',
          'dispersion',
          'ambient_tint',
          'thickness',
          'light_angle',
          'fluid_motion',
        ],
      };
  }
}
