import type { CSSProperties } from 'react';
import type { IslandThemeId } from '../../types/liquidGlass';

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
  /** Preview card background swatch gradient. */
  previewBackdrop: string;
  /** Accessory capsule surface override for non-glass themes so pills/dock match the island. */
  accessoryBackground?: string;
  accessoryBorder?: string;
  accessoryTextColor?: string;
}

export const ISLAND_THEME_IDS: IslandThemeId[] = [
  'liquid-glass',
  'obsidian-matte',
  'frosted-slate',
  'arctic-frost',
  'aurora-prism',
  'minimal-ink',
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
    accessoryBorder: '1px solid rgba(255, 255, 255, 0.12)',
    accessoryTextColor: '#FFFFFF',
  },
  'frosted-slate': {
    id: 'frosted-slate',
    surfaceStyle: 'frosted',
    polarity: 'dark',
    visualizerStyle: 'slate',
    solidColor: [14, 18, 28],
    solidAlpha: 0.88,
    usesLiveLens: false,
    suppressAmbientWash: false,
    edgeAlphaScale: 0.52,
    specularAlphaScale: 0.42,
    ambientTintBoost: 0.55,
    dispersionBoost: 0.25,
    previewBackdrop: 'linear-gradient(135deg, #0F172A 0%, #334155 60%, #475569 100%)',
    accessoryBackground: 'rgba(14, 18, 28, 0.90)',
    accessoryBorder: '1px solid rgba(255, 255, 255, 0.16)',
    accessoryTextColor: '#F8FAFC',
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
    accessoryBackground: 'rgba(248, 250, 252, 0.78)',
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
    accessoryBackground: 'rgba(11, 14, 20, 0.96)',
    accessoryBorder: '1px solid rgba(255, 255, 255, 0.14)',
    accessoryTextColor: '#F8FAFC',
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

/** Applies whole-island theme surface styling onto accessory pills, dock, and popovers. */
export function resolveAccessoryThemeOverrides(themeId?: string | null): {
  style?: Pick<
    CSSProperties,
    'background' | 'backgroundImage' | 'border' | 'color' | 'backdropFilter' | 'WebkitBackdropFilter'
  >;
  isMatte: boolean;
  toneOverride?: 'dark' | 'light';
} {
  const theme = getIslandTheme(themeId);
  const isMatte = theme.surfaceStyle === 'matte';
  const toneOverride = theme.polarity === 'auto' ? undefined : theme.polarity;
  if (!theme.accessoryBackground) {
    return { isMatte, toneOverride };
  }
  return {
    isMatte,
    toneOverride,
    style: {
      background: theme.accessoryBackground,
      backgroundImage: 'none',
      border: theme.accessoryBorder,
      color: theme.accessoryTextColor,
      backdropFilter: theme.surfaceStyle === 'matte' ? 'none' : 'blur(18px) saturate(140%)',
      WebkitBackdropFilter: theme.surfaceStyle === 'matte' ? 'none' : 'blur(18px) saturate(140%)',
    },
  };
}
