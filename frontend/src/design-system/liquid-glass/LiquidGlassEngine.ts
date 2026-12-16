import type React from 'react';
import type { MotionStyle } from 'framer-motion';
import {
  resolveGlassAppearance,
  type ResolvedGlassAppearance,
  type SemanticForegroundTokens,
} from './foregroundContrast.ts';

export type GlassAppearanceMode = 'dark' | 'light' | 'adaptive';
export type GlassPerformanceQuality = 'low' | 'balanced' | 'high' | 'ultra';
export type GlassMaterialPresetId =
  | 'clear'
  | 'ultra_thin'
  | 'thin'
  | 'regular'
  | 'thick'
  | 'dark'
  | 'light'
  | 'adaptive';

export type GlassMaterialInput =
  | GlassMaterialPresetId
  | 'ultra-thin'
  | (Partial<GlassMaterialConfig> & {
      preset?: GlassMaterialPresetId | 'ultra-thin';
      backgroundLuminance?: number;
      backgroundColor?: string;
      highContrast?: boolean;
    });

export interface GlassMaterialConfig {
  opacity: number;              // 0.0 .. 1.0
  blur: number;                 // 0 .. 64 px
  saturation: number;           // 100 .. 260 %
  brightness: number;           // 0.6 .. 1.5
  tint: string;                 // #RRGGBB
  borderOpacity: number;        // 0.0 .. 1.0
  borderRadius: number;         // 0 .. 9999 px
  shadowIntensity: number;      // 0.0 .. 1.0
  highlightIntensity: number;   // 0.0 .. 1.0
  reflectionIntensity: number;  // 0.0 .. 1.0
  depth: number;                // 0.0 .. 1.0
  appearance: GlassAppearanceMode;
  performanceQuality: GlassPerformanceQuality;
}

export interface LiquidGlassThemeConfig {
  appearance: GlassAppearanceMode;
  desktopLuminance: number; // 0 (dark wallpaper) .. 1 (bright wallpaper)
  accentColor: string;
  glassTint: string;
  materialIntensity: number; // 0.4 .. 1.6
  blurIntensity: number;     // 0.4 .. 1.6
  transparency: boolean;
  performanceQuality: GlassPerformanceQuality;
  globalOverrides: Partial<GlassMaterialConfig>;
}

export interface ResolvedLiquidGlass {
  presetId: GlassMaterialPresetId;
  config: GlassMaterialConfig;
  isLightSurface: boolean;
  appearanceInfo: ResolvedGlassAppearance;
  foregroundTokens: SemanticForegroundTokens;
  foregroundCssVars: Record<string, string>;
  effectiveBlurPx: number;
  renderSpecularLayer: boolean;
  renderEdgeRing: boolean;
  textColor: string;
  mutedTextColor: string;
  containerStyle: MotionStyle & React.CSSProperties;
  specularStyle: React.CSSProperties;
  edgeRingStyle: React.CSSProperties;
}

export const DEFAULT_LIQUID_GLASS_THEME: LiquidGlassThemeConfig = {
  appearance: 'adaptive',
  desktopLuminance: 0.24,
  accentColor: '#38BDF8',
  glassTint: '#FFFFFF',
  materialIntensity: 1.0,
  blurIntensity: 1.0,
  transparency: true,
  performanceQuality: 'high',
  globalOverrides: {},
};

export const GLASS_MATERIAL_PRESETS: Record<GlassMaterialPresetId, GlassMaterialConfig> = {
  clear: {
    opacity: 0.04,
    blur: 12,
    saturation: 172,
    brightness: 1.05,
    tint: '#FFFFFF',
    borderOpacity: 0.24,
    borderRadius: 22,
    shadowIntensity: 0,
    highlightIntensity: 0.34,
    reflectionIntensity: 0.28,
    depth: 0.32,
    appearance: 'adaptive',
    performanceQuality: 'high',
  },
  ultra_thin: {
    opacity: 0.07,
    blur: 18,
    saturation: 165,
    brightness: 1.04,
    tint: '#FFFFFF',
    borderOpacity: 0.18,
    borderRadius: 18,
    shadowIntensity: 0.18,
    highlightIntensity: 0.22,
    reflectionIntensity: 0.16,
    depth: 0.25,
    appearance: 'adaptive',
    performanceQuality: 'high',
  },
  thin: {
    opacity: 0.12,
    blur: 26,
    saturation: 180,
    brightness: 1.07,
    tint: '#FFFFFF',
    borderOpacity: 0.24,
    borderRadius: 22,
    shadowIntensity: 0.26,
    highlightIntensity: 0.30,
    reflectionIntensity: 0.22,
    depth: 0.45,
    appearance: 'adaptive',
    performanceQuality: 'high',
  },
  regular: {
    opacity: 0.17,
    blur: 35,
    saturation: 188,
    brightness: 1.08,
    tint: '#FFFFFF',
    borderOpacity: 0.30,
    borderRadius: 26,
    shadowIntensity: 0.34,
    highlightIntensity: 0.36,
    reflectionIntensity: 0.28,
    depth: 0.65,
    appearance: 'adaptive',
    performanceQuality: 'high',
  },
  thick: {
    opacity: 0.34,
    blur: 44,
    saturation: 196,
    brightness: 1.06,
    tint: '#F8FAFC',
    borderOpacity: 0.36,
    borderRadius: 28,
    shadowIntensity: 0.48,
    highlightIntensity: 0.44,
    reflectionIntensity: 0.34,
    depth: 0.85,
    appearance: 'adaptive',
    performanceQuality: 'high',
  },
  dark: {
    opacity: 0.28,
    blur: 36,
    saturation: 185,
    brightness: 1.04,
    tint: '#0F172A',
    borderOpacity: 0.26,
    borderRadius: 26,
    shadowIntensity: 0.42,
    highlightIntensity: 0.28,
    reflectionIntensity: 0.24,
    depth: 0.7,
    appearance: 'dark',
    performanceQuality: 'high',
  },
  light: {
    opacity: 0.36,
    blur: 34,
    saturation: 182,
    brightness: 1.12,
    tint: '#FFFFFF',
    borderOpacity: 0.68,
    borderRadius: 26,
    shadowIntensity: 0.22,
    highlightIntensity: 0.68,
    reflectionIntensity: 0.38,
    depth: 0.55,
    appearance: 'light',
    performanceQuality: 'high',
  },
  adaptive: {
    opacity: 0.16,
    blur: 34,
    saturation: 188,
    brightness: 1.08,
    tint: '#FFFFFF',
    borderOpacity: 0.30,
    borderRadius: 26,
    shadowIntensity: 0.34,
    highlightIntensity: 0.36,
    reflectionIntensity: 0.28,
    depth: 0.65,
    appearance: 'adaptive',
    performanceQuality: 'high',
  },
};

export function normalizePresetId(id?: GlassMaterialPresetId | 'ultra-thin'): GlassMaterialPresetId {
  if (!id) return 'regular';
  return id === 'ultra-thin' ? 'ultra_thin' : id;
}

function clamp(n: number, min: number, max: number, fallback: number): number {
  if (typeof n !== 'number' || Number.isNaN(n) || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function isValidHexColor(hex: string): boolean {
  return /^#[0-9A-Fa-f]{6}$/.test(hex);
}

export function hexToRgbTuple(hex: string): [number, number, number] {
  if (!isValidHexColor(hex)) return [255, 255, 255];
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return [r, g, b];
}

export function validateGlassMaterialConfig(
  raw: Partial<GlassMaterialConfig>,
  fallback: GlassMaterialConfig = GLASS_MATERIAL_PRESETS.regular
): GlassMaterialConfig {
  return {
    opacity: clamp(raw.opacity ?? fallback.opacity, 0.02, 0.96, fallback.opacity),
    blur: clamp(raw.blur ?? fallback.blur, 0, 64, fallback.blur),
    saturation: clamp(raw.saturation ?? fallback.saturation, 100, 260, fallback.saturation),
    brightness: clamp(raw.brightness ?? fallback.brightness, 0.6, 1.5, fallback.brightness),
    tint: raw.tint && isValidHexColor(raw.tint) ? raw.tint : fallback.tint,
    borderOpacity: clamp(raw.borderOpacity ?? fallback.borderOpacity, 0, 1, fallback.borderOpacity),
    borderRadius: clamp(raw.borderRadius ?? fallback.borderRadius, 0, 9999, fallback.borderRadius),
    shadowIntensity: clamp(raw.shadowIntensity ?? fallback.shadowIntensity, 0, 1, fallback.shadowIntensity),
    highlightIntensity: clamp(
      raw.highlightIntensity ?? fallback.highlightIntensity,
      0,
      1,
      fallback.highlightIntensity
    ),
    reflectionIntensity: clamp(
      raw.reflectionIntensity ?? fallback.reflectionIntensity,
      0,
      1,
      fallback.reflectionIntensity
    ),
    depth: clamp(raw.depth ?? fallback.depth, 0, 1, fallback.depth),
    appearance:
      raw.appearance === 'dark' || raw.appearance === 'light' || raw.appearance === 'adaptive'
        ? raw.appearance
        : fallback.appearance,
    performanceQuality:
      raw.performanceQuality === 'low' ||
      raw.performanceQuality === 'balanced' ||
      raw.performanceQuality === 'high' ||
      raw.performanceQuality === 'ultra'
        ? raw.performanceQuality
        : fallback.performanceQuality,
  };
}

const QUALITY_MODIFIERS: Record<
  GlassPerformanceQuality,
  { blurMultiplier: number; maxBlur: number; specular: boolean; edgeRing: boolean }
> = {
  low: { blurMultiplier: 0.5, maxBlur: 14, specular: false, edgeRing: false },
  balanced: { blurMultiplier: 0.85, maxBlur: 32, specular: true, edgeRing: false },
  high: { blurMultiplier: 1.0, maxBlur: 48, specular: true, edgeRing: true },
  ultra: { blurMultiplier: 1.15, maxBlur: 64, specular: true, edgeRing: true },
};

export class LiquidGlassEngine {
  /**
   * Resolves a preset or partial override + global LiquidGlassThemeConfig into
   * validated 7-layer optical CSS descriptors.
   */
  static resolve(
    input: GlassMaterialInput | undefined,
    theme: LiquidGlassThemeConfig = DEFAULT_LIQUID_GLASS_THEME
  ): ResolvedLiquidGlass {
    const presetId: GlassMaterialPresetId =
      typeof input === 'string'
        ? normalizePresetId(input)
        : normalizePresetId(input?.preset);

    const presetBase = GLASS_MATERIAL_PRESETS[presetId];
    const localOverrides = typeof input === 'object' && input !== null ? input : {};

    const mergedRaw: Partial<GlassMaterialConfig> = {
      ...presetBase,
      ...theme.globalOverrides,
      ...localOverrides,
      performanceQuality:
        localOverrides.performanceQuality ??
        theme.globalOverrides.performanceQuality ??
        theme.performanceQuality,
    };

    if (
      localOverrides.tint === undefined &&
      theme.globalOverrides.tint === undefined &&
      theme.glassTint !== DEFAULT_LIQUID_GLASS_THEME.glassTint
    ) {
      mergedRaw.tint = theme.glassTint;
    }

    const config = validateGlassMaterialConfig(mergedRaw, presetBase);

    // Apply quality profile & global theme intensity multipliers before contrast sampling
    const q = QUALITY_MODIFIERS[config.performanceQuality];
    const effectiveOpacity = theme.transparency
      ? clamp(config.opacity * theme.materialIntensity, 0.03, 0.92, config.opacity)
      : 0.94;
    const effectiveBlurPx = theme.transparency
      ? Math.round(clamp(config.blur * theme.blurIntensity * q.blurMultiplier, 0, q.maxBlur, config.blur))
      : 0;
    const effectiveSat = Math.round(
      config.performanceQuality === 'ultra'
        ? Math.min(240, config.saturation * 1.08)
        : config.saturation
    );

    const [tr, tg, tb] = hexToRgbTuple(config.tint);
    const [ar, ag, ab] = hexToRgbTuple(theme.accentColor);

    const localBgLum =
      typeof input === 'object' && input !== null ? input.backgroundLuminance : undefined;
    const localBgCol =
      typeof input === 'object' && input !== null ? input.backgroundColor : undefined;
    const localHighContrast =
      typeof input === 'object' && input !== null ? input.highContrast : undefined;

    // Determine light vs dark surface polarity via contrast engine + surface optics
    const effectiveAppearance =
      localOverrides.appearance ??
      (presetId === 'dark' || presetId === 'light' ? presetBase.appearance : theme.appearance);

    const surfaceSampleRgb: [number, number, number] =
      effectiveAppearance === 'light'
        ? [Math.round((tr + 255) / 2), Math.round((tg + 255) / 2), Math.round((tb + 255) / 2)]
        : effectiveAppearance === 'dark'
        ? [Math.round(tr * 0.14), Math.round(tg * 0.18), Math.round(tb * 0.24)]
        : (localBgLum ?? theme.desktopLuminance) > 0.54
        ? [Math.round((tr + 255) / 2), Math.round((tg + 255) / 2), Math.round((tb + 255) / 2)]
        : [Math.round(tr * 0.14), Math.round(tg * 0.18), Math.round(tb * 0.24)];

    const surfaceRgbCss = `rgb(${surfaceSampleRgb[0]}, ${surfaceSampleRgb[1]}, ${surfaceSampleRgb[2]})`;
    const fgBundle = resolveGlassAppearance({
      material: presetId,
      appAppearance: theme.appearance === 'light' ? 'light' : 'dark',
      explicitSurfaceMode: effectiveAppearance,
      backgroundLuminance: localBgLum ?? theme.desktopLuminance,
      backgroundColor: localBgCol,
      surfaceColor: surfaceRgbCss,
      surfaceAlpha: effectiveOpacity,
      highContrast: localHighContrast,
    });

    const isLightSurface = fgBundle.appearanceInfo.foregroundScheme === 'dark-content';

    // Layer 1: Base translucent surface
    const baseBg = isLightSurface
      ? `rgba(${Math.round((tr + 255) / 2)}, ${Math.round((tg + 255) / 2)}, ${Math.round(
          (tb + 255) / 2
        )}, ${effectiveOpacity.toFixed(3)})`
      : `rgba(${Math.round(tr * 0.14)}, ${Math.round(tg * 0.18)}, ${Math.round(
          tb * 0.24
        )}, ${effectiveOpacity.toFixed(3)})`;

    // Layer 2: Background blur + saturation + brightness
    const backdropFilter =
      effectiveBlurPx > 0
        ? `blur(${effectiveBlurPx}px) saturate(${effectiveSat}%) brightness(${config.brightness})`
        : 'none';

    // Layer 3 & 4: Tint layer + diagonal specular gradient overlay
    const topSpecAlpha = (isLightSurface ? 0.58 : 0.22) * (0.4 + config.highlightIntensity * 0.8);
    const midAlpha = (isLightSurface ? 0.14 : 0.035) * (0.5 + config.highlightIntensity * 0.5);
    const bottomSpecAlpha = (isLightSurface ? 0.30 : 0.09) * (0.4 + config.reflectionIntensity * 0.8);

    const specularGradient = `linear-gradient(142deg, rgba(255,255,255,${topSpecAlpha.toFixed(
      3
    )}) 0%, rgba(255,255,255,${midAlpha.toFixed(
      3
    )}) 44%, rgba(255,255,255,${bottomSpecAlpha.toFixed(3)}) 100%)`;

    const tintGradient = `radial-gradient(circle at 16% 18%, rgba(${tr},${tg},${tb},${(
      0.16 * theme.materialIntensity
    ).toFixed(3)}), transparent 56%), radial-gradient(circle at 86% 84%, rgba(${ar},${ag},${ab},${(
      0.10 * config.depth
    ).toFixed(3)}), transparent 60%)`;

    // Layer 5: Outer edge reflection border
    const borderCol = isLightSurface
      ? `rgba(255, 255, 255, ${Math.min(0.92, config.borderOpacity + 0.28).toFixed(3)})`
      : `rgba(255, 255, 255, ${config.borderOpacity.toFixed(3)})`;

    // Layer 6 & 7: Inner highlight/depth bevel + outer ambient shadow
    const topRimAlpha = Math.min(0.92, (isLightSurface ? 0.72 : 0.34) * (0.45 + config.highlightIntensity));
    const bottomRimAlpha = Math.min(0.45, (isLightSurface ? 0.24 : 0.08) * (0.5 + config.reflectionIntensity));
    const innerDepthAlpha = (isLightSurface ? 0.08 : 0.26) * config.depth;

    const innerShadow = `inset 0 1px 1px rgba(255,255,255,${topRimAlpha.toFixed(
      3
    )}), inset 0 -1px 1px rgba(255,255,255,${bottomRimAlpha.toFixed(
      3
    )}), inset 0 0 ${Math.round(14 + config.depth * 18)}px rgba(0,0,0,${innerDepthAlpha.toFixed(
      3
    )})`;

    const shadowBlur = Math.round(20 + config.depth * 32);
    const shadowY = Math.round(8 + config.depth * 14);
    const outerShadowAlpha = (isLightSurface ? 0.16 : 0.34) * (0.4 + config.shadowIntensity * 0.8);
    const outerAmbientShadow =
      config.shadowIntensity > 0.001
        ? `0 ${shadowY}px ${shadowBlur}px -6px rgba(0,0,0,${outerShadowAlpha.toFixed(3)})`
        : null;

    const containerStyle: MotionStyle & React.CSSProperties = {
      ...(fgBundle.cssVars as unknown as MotionStyle & React.CSSProperties),
      backgroundColor: baseBg,
      backgroundImage: `${specularGradient}, ${tintGradient}`,
      backdropFilter,
      WebkitBackdropFilter: backdropFilter,
      border: `1px solid ${borderCol}`,
      borderRadius: `${config.borderRadius}px`,
      boxShadow: outerAmbientShadow ? `${innerShadow}, ${outerAmbientShadow}` : innerShadow,
      color: fgBundle.tokens.primary,
    };

    const specularStyle: React.CSSProperties = {
      opacity: Math.min(0.42, 0.08 + config.reflectionIntensity * 0.36),
      background:
        'linear-gradient(124deg, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0.04) 36%, transparent 56%, rgba(255,255,255,0.10) 100%)',
    };

    const edgeRingStyle: React.CSSProperties = {
      borderRadius: `${Math.max(4, config.borderRadius - 1)}px`,
      border: `1px solid rgba(255, 255, 255, ${(config.borderOpacity * 0.38).toFixed(3)})`,
      boxShadow: `inset 0 1px 0 rgba(255, 255, 255, ${(
        config.highlightIntensity * 0.35
      ).toFixed(3)})`,
    };

    return {
      presetId,
      config,
      isLightSurface,
      appearanceInfo: fgBundle.appearanceInfo,
      foregroundTokens: fgBundle.tokens,
      foregroundCssVars: fgBundle.cssVars,
      effectiveBlurPx,
      renderSpecularLayer: q.specular && config.reflectionIntensity > 0.02,
      renderEdgeRing: q.edgeRing && config.borderOpacity > 0.02,
      textColor: fgBundle.tokens.primary,
      mutedTextColor: fgBundle.tokens.secondary,
      containerStyle,
      specularStyle,
      edgeRingStyle,
    };
  }
}
