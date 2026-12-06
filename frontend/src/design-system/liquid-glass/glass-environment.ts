import { createContext, createElement, useContext, useMemo, type ReactNode } from 'react';

export interface GlassEnvironmentState {
  appearance: 'dark' | 'light';
  wallpaperBrightness: number; // 0.0 (deep dark) .. 1.0 (bright daylight)
  dominantColor: string;
  accentColor: string;
  adaptiveContrast: boolean;
}

export const DEFAULT_GLASS_ENVIRONMENT: GlassEnvironmentState = {
  appearance: 'dark',
  wallpaperBrightness: 0.22,
  dominantColor: '#38BDF8',
  accentColor: '#00E5FF',
  adaptiveContrast: true,
};

const GlassEnvironmentContext = createContext<GlassEnvironmentState>(DEFAULT_GLASS_ENVIRONMENT);

export function GlassEnvironmentProvider({
  value,
  children,
}: {
  value: Partial<GlassEnvironmentState>;
  children: ReactNode;
}) {
  const merged = useMemo<GlassEnvironmentState>(
    () => ({
      ...DEFAULT_GLASS_ENVIRONMENT,
      ...value,
    }),
    [value]
  );

  return createElement(GlassEnvironmentContext.Provider, { value: merged }, children);
}

export function useGlassEnvironment(): GlassEnvironmentState {
  return useContext(GlassEnvironmentContext);
}

/**
 * Resolves effective light/dark text polarity and subtle wallpaper tint alpha
 * so text stays readable on both bright daylight and deep obsidian wallpapers.
 *
 * Technical capability note:
 * WebView2 CSS `backdrop-filter` applies Gaussian blur + saturation + brightness
 * to HTML behind the surface, combined with layered specular gradients (it does
 * not simulate physical ray-traced index-of-refraction lens bending).
 */
export function resolveAdaptiveGlassPolarity(
  env: GlassEnvironmentState,
  explicitMode?: 'dark' | 'light'
): { isLightSurface: boolean; textColor: string; mutedTextColor: string; tintAlphaHex: string } {
  const isLight =
    explicitMode !== undefined
      ? explicitMode === 'light'
      : env.appearance === 'light' || (env.adaptiveContrast && env.wallpaperBrightness > 0.65);

  return {
    isLightSurface: isLight,
    textColor: isLight ? '#0F172A' : '#F8FAFC',
    mutedTextColor: isLight ? '#475569' : '#CBD5E1',
    tintAlphaHex: isLight ? '18' : '1F',
  };
}
