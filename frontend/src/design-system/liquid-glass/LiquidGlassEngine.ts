import type React from 'react';
import type { MotionStyle } from 'framer-motion';
import {
  resolveGlassAppearance,
  type ResolvedGlassAppearance,
  type SemanticForegroundTokens,
} from './foregroundContrast.ts';
import {
  createGlassMaterial,
  hexToRgbTuple,
  isValidHexColor,
  MATERIAL_FAMILY_PRESETS,
  normalizeMaterialFamily,
  validateLiquidGlassMaterial,
  type GlassMaterialFamily,
  type LiquidGlassEnvironmentAdaptation,
  type LiquidGlassMaterial,
  type PartialLiquidGlassMaterial,
} from './LiquidGlassMaterialModel.ts';
import {
  materialConfigFromUnified,
  resolveLiquidGlassOptics,
  type IslandGlassMaterialSettings,
  type OpticsEnvironment,
  type ResolvedLiquidGlassOptics,
} from './LiquidGlassOptics.ts';
import {
  resolveLensParamsFromMaterial,
  type LensMaterialEnvironment,
  type LensParams,
} from './liquidGlassLens.ts';
import {
  blurAxisToWebGLBlurPx,
  blurIntensityToBlurAxis,
  clarityAxisToOptics,
  cssOpacityToOpacityAxis,
  opacityAxisToWebGLVeilBase,
} from './materialQuickAdjust.ts';

export {
  createGlassMaterial,
  hexToRgbTuple,
  isValidHexColor,
  MATERIAL_FAMILY_PRESETS,
  normalizeMaterialFamily,
  validateLiquidGlassMaterial,
  type GlassMaterialFamily,
  type LiquidGlassEnvironmentAdaptation,
  type LiquidGlassMaterial,
  type PartialLiquidGlassMaterial,
};

export type GlassAppearanceMode = 'dark' | 'light' | 'adaptive';
export type GlassPerformanceQuality = 'low' | 'balanced' | 'high' | 'ultra';
export type GlassRenderBackend = 'webgl' | 'css' | 'css-fallback';
export type GlassMaterialPresetId =
  | 'clear'
  | 'ultra_thin'
  | 'thin'
  | 'regular'
  | 'frosted'
  | 'tinted'
  | 'thick'
  | 'dark'
  | 'light'
  | 'adaptive';

export type GlassMaterialInput =
  | GlassMaterialPresetId
  | 'ultra-thin'
  | (Partial<GlassMaterialConfig> &
      PartialLiquidGlassMaterial & {
        preset?: GlassMaterialPresetId | 'ultra-thin';
        /** True when explicit component family should override global `theme.materialFamily`. */
        lockFamily?: boolean;
        backgroundLuminance?: number;
        backgroundColor?: string;
        highContrast?: boolean;
        /**
         * False on transparent desktop overlay surfaces without a live pixel backdrop:
         * avoids claiming CSS `backdrop-filter` samples desktop windows behind a native HWND.
         */
        canSampleBackdrop?: boolean;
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
  /** Global family override (`'auto'` lets each component role use its designed family). */
  materialFamily: GlassMaterialFamily | 'auto';
  /**
   * Continuous optical clarity (`0.0` = Frosted .. `1.0` = Clear) driven by Material Mode.
   * `null` preserves legacy discrete per-family presets.
   */
  clarity: number | null;
  materialIntensity: number;   // 0.15 .. 2.5 (scales fill density / inverse transmission)
  blurIntensity: number;       // 0.0 .. 2.0 (scales diffusion & blur radius)
  specularIntensity: number;   // 0.0 .. 1.5 (scales specular & edge highlights)
  refractionIntensity: number; // 0.0 .. 1.5 (scales optical bezel refraction)
  depthIntensity: number;      // 0.0 .. 1.5 (scales optical depth & inner shadows)
  tintStrength: number;        // 0.0 .. 0.65 (controlled tint contribution)
  /** Material veil brightness adaptation (OFF by default; Adaptive Typography is independent). */
  environmentAdaptation: LiquidGlassEnvironmentAdaptation;
  transparency: boolean;
  performanceQuality: GlassPerformanceQuality;
  globalOverrides: Partial<GlassMaterialConfig>;
}

export interface ResolvedLiquidGlass {
  presetId: GlassMaterialPresetId;
  /** Canonical foundational material family (`clear` | `regular` | `frosted` | `tinted`). */
  family: GlassMaterialFamily;
  /** Canonical validated optical material shared across WebGL2 and CSS fallback backends. */
  material: LiquidGlassMaterial;
  /** Active CSS backend (`css` when backdrop is sampleable, `css-fallback` on overlay fallback). */
  backend: Exclude<GlassRenderBackend, 'webgl'>;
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
  /** Full style including static semantic foreground CSS variables (for non-transitioning mounts). */
  containerStyle: MotionStyle & React.CSSProperties;
  /** Material paint styles only (no `--foreground-*` vars), for elements driven by `useForegroundTransition`. */
  surfaceStyle: MotionStyle & React.CSSProperties;
  specularStyle: React.CSSProperties;
  edgeRingStyle: React.CSSProperties;
}

export const DEFAULT_LIQUID_GLASS_THEME: LiquidGlassThemeConfig = {
  appearance: 'adaptive',
  desktopLuminance: 0.24,
  accentColor: '#38BDF8',
  glassTint: '#FFFFFF',
  materialFamily: 'auto',
  clarity: null,
  materialIntensity: 1.0,
  blurIntensity: 1.0,
  specularIntensity: 1.0,
  refractionIntensity: 1.0,
  depthIntensity: 1.0,
  tintStrength: 0.14,
  environmentAdaptation: { enabled: false, intensity: 0 },
  transparency: true,
  performanceQuality: 'high',
  globalOverrides: {},
};

export const GLASS_MATERIAL_PRESETS: Record<GlassMaterialPresetId, GlassMaterialConfig> = {
  clear: {
    opacity: 0.06,
    blur: 12,
    saturation: 122,
    brightness: 1.03,
    tint: '#FFFFFF',
    borderOpacity: 0.24,
    borderRadius: 22,
    shadowIntensity: 0,
    highlightIntensity: 0.34,
    reflectionIntensity: 0.28,
    depth: 0.48,
    appearance: 'adaptive',
    performanceQuality: 'high',
  },
  ultra_thin: {
    opacity: 0.08,
    blur: 16,
    saturation: 124,
    brightness: 1.03,
    tint: '#FFFFFF',
    borderOpacity: 0.18,
    borderRadius: 18,
    shadowIntensity: 0.14,
    highlightIntensity: 0.24,
    reflectionIntensity: 0.18,
    depth: 0.32,
    appearance: 'adaptive',
    performanceQuality: 'high',
  },
  thin: {
    opacity: 0.12,
    blur: 22,
    saturation: 130,
    brightness: 1.04,
    tint: '#FFFFFF',
    borderOpacity: 0.24,
    borderRadius: 22,
    shadowIntensity: 0.22,
    highlightIntensity: 0.3,
    reflectionIntensity: 0.24,
    depth: 0.46,
    appearance: 'adaptive',
    performanceQuality: 'high',
  },
  regular: {
    opacity: 0.18,
    blur: 28,
    saturation: 134,
    brightness: 1.04,
    tint: '#FFFFFF',
    borderOpacity: 0.28,
    borderRadius: 24,
    shadowIntensity: 0.28,
    highlightIntensity: 0.36,
    reflectionIntensity: 0.28,
    depth: 0.62,
    appearance: 'adaptive',
    performanceQuality: 'high',
  },
  frosted: {
    opacity: 0.34,
    blur: 40,
    saturation: 126,
    brightness: 1.04,
    tint: '#FAFAFA',
    borderOpacity: 0.34,
    borderRadius: 24,
    shadowIntensity: 0.34,
    highlightIntensity: 0.36,
    reflectionIntensity: 0.24,
    depth: 0.74,
    appearance: 'adaptive',
    performanceQuality: 'high',
  },
  tinted: {
    opacity: 0.2,
    blur: 28,
    saturation: 144,
    brightness: 1.04,
    tint: '#60A5FA',
    borderOpacity: 0.3,
    borderRadius: 24,
    shadowIntensity: 0.28,
    highlightIntensity: 0.38,
    reflectionIntensity: 0.3,
    depth: 0.64,
    appearance: 'adaptive',
    performanceQuality: 'high',
  },
  thick: {
    opacity: 0.34,
    blur: 44,
    saturation: 136,
    brightness: 1.04,
    tint: '#FAFAFA',
    borderOpacity: 0.36,
    borderRadius: 28,
    shadowIntensity: 0.42,
    highlightIntensity: 0.42,
    reflectionIntensity: 0.32,
    depth: 0.82,
    appearance: 'adaptive',
    performanceQuality: 'high',
  },
  dark: {
    opacity: 0.26,
    blur: 32,
    saturation: 130,
    brightness: 1.03,
    tint: '#141418',
    borderOpacity: 0.26,
    borderRadius: 26,
    shadowIntensity: 0.36,
    highlightIntensity: 0.28,
    reflectionIntensity: 0.24,
    depth: 0.68,
    appearance: 'dark',
    performanceQuality: 'high',
  },
  light: {
    opacity: 0.34,
    blur: 32,
    saturation: 132,
    brightness: 1.08,
    tint: '#FFFFFF',
    borderOpacity: 0.62,
    borderRadius: 26,
    shadowIntensity: 0.2,
    highlightIntensity: 0.64,
    reflectionIntensity: 0.36,
    depth: 0.55,
    appearance: 'light',
    performanceQuality: 'high',
  },
  adaptive: {
    opacity: 0.16,
    blur: 30,
    saturation: 132,
    brightness: 1.04,
    tint: '#FFFFFF',
    borderOpacity: 0.28,
    borderRadius: 26,
    shadowIntensity: 0.28,
    highlightIntensity: 0.36,
    reflectionIntensity: 0.28,
    depth: 0.62,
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

export function normalizeLiquidGlassTheme(
  raw?: Partial<LiquidGlassThemeConfig> | null
): LiquidGlassThemeConfig {
  const d = DEFAULT_LIQUID_GLASS_THEME;
  const r = raw ?? {};
  const familyValid =
    r.materialFamily === 'auto' ||
    r.materialFamily === 'clear' ||
    r.materialFamily === 'regular' ||
    r.materialFamily === 'frosted' ||
    r.materialFamily === 'tinted';

  return {
    appearance:
      r.appearance === 'dark' || r.appearance === 'light' || r.appearance === 'adaptive'
        ? r.appearance
        : d.appearance,
    desktopLuminance: clamp(r.desktopLuminance ?? d.desktopLuminance, 0, 1, d.desktopLuminance),
    accentColor: r.accentColor && isValidHexColor(r.accentColor) ? r.accentColor : d.accentColor,
    glassTint: r.glassTint && isValidHexColor(r.glassTint) ? r.glassTint : d.glassTint,
    materialFamily: familyValid ? r.materialFamily! : d.materialFamily,
    clarity:
      typeof r.clarity === 'number' && Number.isFinite(r.clarity)
        ? clamp(r.clarity, 0, 1, 0.5)
        : null,
    materialIntensity: clamp(r.materialIntensity ?? d.materialIntensity, 0.15, 2.5, d.materialIntensity),
    blurIntensity: clamp(r.blurIntensity ?? d.blurIntensity, 0, 2.0, d.blurIntensity),
    specularIntensity: clamp(r.specularIntensity ?? d.specularIntensity, 0, 1.5, d.specularIntensity),
    refractionIntensity: clamp(r.refractionIntensity ?? d.refractionIntensity, 0, 1.5, d.refractionIntensity),
    depthIntensity: clamp(r.depthIntensity ?? d.depthIntensity, 0, 1.5, d.depthIntensity),
    tintStrength: clamp(r.tintStrength ?? d.tintStrength, 0, 0.65, d.tintStrength),
    environmentAdaptation: {
      enabled: Boolean(r.environmentAdaptation?.enabled ?? d.environmentAdaptation.enabled),
      intensity: clamp(
        r.environmentAdaptation?.intensity ?? d.environmentAdaptation.intensity,
        0,
        1,
        d.environmentAdaptation.intensity
      ),
    },
    transparency: r.transparency !== undefined ? r.transparency : d.transparency,
    performanceQuality:
      r.performanceQuality === 'low' ||
      r.performanceQuality === 'balanced' ||
      r.performanceQuality === 'high' ||
      r.performanceQuality === 'ultra'
        ? r.performanceQuality
        : d.performanceQuality,
    globalOverrides: {
      ...d.globalOverrides,
      ...(r.globalOverrides ?? {}),
    },
  };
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

function isChromaticHex(hex: string): boolean {
  const [r, g, b] = hexToRgbTuple(hex);
  const spread = Math.max(r, g, b) - Math.min(r, g, b);
  return spread >= 18;
}

export class LiquidGlassEngine {
  /**
   * Resolves ONE canonical, validated `LiquidGlassMaterial` descriptor from a preset/override
   * input plus the global `LiquidGlassThemeConfig`. All rendering backends (WebGL2, overlay
   * optics, CSS component surfaces) derive from this single descriptor.
   */
  static resolveDescriptor(
    input?: GlassMaterialInput,
    rawTheme: LiquidGlassThemeConfig = DEFAULT_LIQUID_GLASS_THEME
  ): LiquidGlassMaterial {
    const theme = normalizeLiquidGlassTheme(rawTheme);
    const local = typeof input === 'object' && input !== null ? input : {};
    const rawPreset = typeof input === 'string' ? input : local.preset;
    const presetFamily = normalizeMaterialFamily(local.family ?? rawPreset);

    // Global theme family applies unless the component explicitly locked its family.
    const family: GlassMaterialFamily =
      local.lockFamily && local.family
        ? local.family
        : !local.family && theme.materialFamily !== 'auto'
        ? theme.materialFamily
        : presetFamily;

    const base = MATERIAL_FAMILY_PRESETS[family];

    const hasCustomGlobalTint =
      theme.glassTint.toUpperCase() !== DEFAULT_LIQUID_GLASS_THEME.glassTint.toUpperCase();
    const resolvedTint =
      local.tint && isValidHexColor(local.tint)
        ? local.tint
        : hasCustomGlobalTint
        ? theme.glassTint
        : family === 'tinted'
        ? theme.accentColor
        : base.tint;

    const hasContinuousClarity = theme.clarity !== null && !local.lockFamily;
    const clarityOptics = hasContinuousClarity ? clarityAxisToOptics(theme.clarity!) : null;
    const directOpacityOverride =
      hasContinuousClarity && typeof theme.globalOverrides.opacity === 'number'
        ? clamp(theme.globalOverrides.opacity, 0.04, 0.78, 0.24)
        : null;

    const baseTransmission = local.transmission ?? base.transmission;
    const scaledTransmission =
      directOpacityOverride !== null
        ? clamp(1 - directOpacityOverride, 0.18, 0.96, baseTransmission)
        : clamp(
            1 - (1 - baseTransmission) * theme.materialIntensity,
            0.08,
            1,
            baseTransmission
          );
    const scaledDiffusion = hasContinuousClarity
      ? clamp(blurIntensityToBlurAxis(theme.blurIntensity), 0, 1, base.diffusion)
      : clamp(
          (local.diffusion ?? base.diffusion) * theme.blurIntensity,
          0,
          1,
          base.diffusion
        );
    const scaledRefraction = clarityOptics
      ? clamp(clarityOptics.pullFactor, 0, 1, base.refraction)
      : clamp(
          (local.refraction ?? base.refraction) * theme.refractionIntensity,
          0,
          1,
          base.refraction
        );
    const scaledSpecular = clarityOptics
      ? clamp(clarityOptics.specular * 0.85, 0, 1, base.specular)
      : clamp(
          (local.specular ?? base.specular) * theme.specularIntensity,
          0,
          1,
          base.specular
        );
    const scaledDepth = clarityOptics
      ? clamp(0.45 + (1 - theme.clarity!) * 0.35, 0, 1, base.depth)
      : clamp(
          (local.depth ?? base.depth) * theme.depthIntensity,
          0,
          1,
          base.depth
        );
    const baseTintStrength =
      local.tintStrength ??
      (family === 'tinted'
        ? Math.max(base.tintStrength, theme.tintStrength)
        : hasCustomGlobalTint
        ? Math.max(base.tintStrength, theme.tintStrength * 0.75)
        : base.tintStrength);

    const adaptEnabled =
      local.environmentAdaptation?.enabled ?? theme.environmentAdaptation.enabled;
    const adaptIntensity =
      local.environmentAdaptation?.intensity ?? theme.environmentAdaptation.intensity;

    return validateLiquidGlassMaterial(
      {
        id: local.id ?? `${family}`,
        family,
        transmission: local.transmission !== undefined ? local.transmission : scaledTransmission,
        refraction: local.refraction !== undefined ? local.refraction : scaledRefraction,
        diffusion: local.diffusion !== undefined ? local.diffusion : scaledDiffusion,
        specular: local.specular !== undefined ? local.specular : scaledSpecular,
        tint: resolvedTint,
        tintStrength: baseTintStrength,
        depth: local.depth !== undefined ? local.depth : scaledDepth,
        environmentAdaptation: {
          enabled: adaptEnabled,
          intensity: adaptEnabled ? adaptIntensity : 0,
        },
      },
      base
    );
  }

  /**
   * Projects a canonical `LiquidGlassMaterial` into WebGL2 shader `LensParams`.
   * When `rawTheme` has active Material Mode overrides (`clarity !== null`), forwards the
   * independent clarity / blur / opacity parameters directly into the shared shader model.
   */
  static resolveWebGLParams(
    material: LiquidGlassMaterial,
    env: LensMaterialEnvironment,
    shortSidePx: number,
    rawTheme?: LiquidGlassThemeConfig
  ): LensParams {
    if (rawTheme && rawTheme.clarity !== null && env.clarity === undefined) {
      const theme = normalizeLiquidGlassTheme(rawTheme);
      const yAxis =
        typeof theme.globalOverrides.opacity === 'number'
          ? cssOpacityToOpacityAxis(theme.globalOverrides.opacity)
          : 0.46;
      const blurAxis =
        typeof theme.globalOverrides.blur === 'number'
          ? clamp(theme.globalOverrides.blur / 48, 0, 1, 0.5)
          : blurIntensityToBlurAxis(theme.blurIntensity);
      return resolveLensParamsFromMaterial(
        material,
        {
          ...env,
          clarity: theme.clarity,
          directBlurPx: blurAxisToWebGLBlurPx(blurAxis),
          directVeilBase: opacityAxisToWebGLVeilBase(yAxis, env.isLightSurface),
        },
        shortSidePx
      );
    }
    return resolveLensParamsFromMaterial(material, env, shortSidePx);
  }

  /**
   * Projects a canonical `LiquidGlassMaterial` into SVG/CSS overlay optics.
   */
  static resolveOptics(
    material: LiquidGlassMaterial,
    env: OpticsEnvironment,
    baseSettings?: Partial<IslandGlassMaterialSettings> | null,
    ambientOverride?: string | null
  ): ResolvedLiquidGlassOptics {
    const cfg = materialConfigFromUnified(material, baseSettings, ambientOverride);
    return resolveLiquidGlassOptics(cfg, {
      ...env,
      variant: env.variant ?? material.family,
    });
  }

  /**
   * Resolves a preset or partial override + global LiquidGlassThemeConfig into
   * validated canonical `LiquidGlassMaterial` + optical CSS / CSS-fallback descriptors.
   */
  static resolve(
    input: GlassMaterialInput | undefined,
    rawTheme: LiquidGlassThemeConfig = DEFAULT_LIQUID_GLASS_THEME
  ): ResolvedLiquidGlass {
    const theme = normalizeLiquidGlassTheme(rawTheme);
    const localOverrides = typeof input === 'object' && input !== null ? input : {};
    const material = this.resolveDescriptor(input, theme);

    const explicitPresetId: GlassMaterialPresetId =
      typeof input === 'string'
        ? normalizePresetId(input)
        : localOverrides.preset
        ? normalizePresetId(localOverrides.preset)
        : material.family;

    // If global theme family is explicitly forced (not 'auto') and caller didn't pass a fixed
    // appearance preset ('dark'/'light') or lockFamily, align preset base with the resolved family.
    const presetId: GlassMaterialPresetId =
      !localOverrides.lockFamily &&
      theme.materialFamily !== 'auto' &&
      explicitPresetId !== 'dark' &&
      explicitPresetId !== 'light'
        ? material.family
        : explicitPresetId;

    const presetBase = GLASS_MATERIAL_PRESETS[presetId];

    // Project optical overrides onto legacy GlassMaterialConfig fields when provided.
    const opticalOpacityOverride =
      localOverrides.opacity === undefined && localOverrides.transmission !== undefined
        ? clamp(1 - material.transmission * 0.88, 0.04, 0.72, presetBase.opacity)
        : undefined;
    const opticalBlurOverride =
      localOverrides.blur === undefined && localOverrides.diffusion !== undefined
        ? Math.round(clamp(material.diffusion * 46, 0, 56, presetBase.blur))
        : undefined;
    const opticalSpecOverride =
      localOverrides.highlightIntensity === undefined && localOverrides.specular !== undefined
        ? clamp(material.specular * 0.56, 0, 1, presetBase.highlightIntensity)
        : undefined;
    const opticalReflOverride =
      localOverrides.reflectionIntensity === undefined && localOverrides.specular !== undefined
        ? clamp(material.specular * 0.44, 0, 1, presetBase.reflectionIntensity)
        : undefined;

    const mergedRaw: Partial<GlassMaterialConfig> = {
      ...presetBase,
      ...theme.globalOverrides,
      ...(opticalOpacityOverride !== undefined ? { opacity: opticalOpacityOverride } : {}),
      ...(opticalBlurOverride !== undefined ? { blur: opticalBlurOverride } : {}),
      ...(opticalSpecOverride !== undefined ? { highlightIntensity: opticalSpecOverride } : {}),
      ...(opticalReflOverride !== undefined ? { reflectionIntensity: opticalReflOverride } : {}),
      ...localOverrides,
      depth: localOverrides.depth ?? material.depth,
      performanceQuality:
        localOverrides.performanceQuality ??
        theme.globalOverrides.performanceQuality ??
        theme.performanceQuality,
    };

    if (localOverrides.tint === undefined && theme.globalOverrides.tint === undefined) {
      if (
        theme.glassTint.toUpperCase() !== DEFAULT_LIQUID_GLASS_THEME.glassTint.toUpperCase() ||
        material.family === 'tinted'
      ) {
        mergedRaw.tint = material.tint;
      }
    }

    const config = validateGlassMaterialConfig(mergedRaw, presetBase);

    // Apply quality profile & global theme intensity multipliers before contrast sampling.
    const q = QUALITY_MODIFIERS[config.performanceQuality];
    const canSample = localOverrides.canSampleBackdrop !== false;
    const backend: Exclude<GlassRenderBackend, 'webgl'> = canSample ? 'css' : 'css-fallback';

    // On transparent desktop overlays without live pixel sampling, nudge opacity slightly up
    // for legibility while keeping a luminous glass identity (never an opaque dark slab).
    const hasGlobalOpacityOverride =
      localOverrides.opacity === undefined &&
      !localOverrides.lockFamily &&
      typeof theme.globalOverrides.opacity === 'number';
    const hasGlobalBlurOverride =
      localOverrides.blur === undefined &&
      !localOverrides.lockFamily &&
      typeof theme.globalOverrides.blur === 'number';
    const clarityOptics =
      theme.clarity !== null && !localOverrides.lockFamily
        ? clarityAxisToOptics(theme.clarity)
        : null;

    const fallbackOpacityFloor =
      hasGlobalOpacityOverride
        ? 0.08
        : material.family === 'clear'
        ? 0.16
        : material.family === 'frosted'
        ? 0.38
        : material.family === 'tinted'
        ? 0.24
        : 0.26;
    const rawEffectiveOpacity = theme.transparency
      ? hasGlobalOpacityOverride
        ? clamp(config.opacity, 0.03, 0.92, config.opacity)
        : clamp(config.opacity * theme.materialIntensity, 0.03, 0.92, config.opacity)
      : 0.94;
    const effectiveOpacity =
      !canSample && theme.transparency
        ? clamp(
            Math.max(rawEffectiveOpacity, fallbackOpacityFloor),
            0.08,
            0.78,
            rawEffectiveOpacity
          )
        : rawEffectiveOpacity;

    const effectiveBlurPx =
      theme.transparency && canSample
        ? Math.round(
            clamp(
              hasGlobalBlurOverride
                ? config.blur * q.blurMultiplier
                : config.blur * theme.blurIntensity * q.blurMultiplier,
              0,
              q.maxBlur,
              config.blur
            )
          )
        : 0;
    const effectiveSat = Math.round(
      config.performanceQuality === 'ultra'
        ? Math.min(240, config.saturation * 1.08)
        : config.saturation
    );

    const [tr, tg, tb] = hexToRgbTuple(config.tint);
    const [ar, ag, ab] = hexToRgbTuple(theme.accentColor);
    const chromaticTint = material.family === 'tinted' || isChromaticHex(config.tint);

    const localBgLum = localOverrides.backgroundLuminance;
    const localBgCol = localOverrides.backgroundColor;
    const localHighContrast = localOverrides.highContrast;

    // Determine light vs dark surface polarity via contrast engine + surface optics.
    const effectiveAppearance =
      localOverrides.appearance ??
      (presetId === 'dark' || presetId === 'light' ? presetBase.appearance : theme.appearance);

    const preferLightBase =
      effectiveAppearance === 'light' ||
      (effectiveAppearance === 'adaptive' && (localBgLum ?? theme.desktopLuminance) > 0.54);

    // Keep chromatic tint luminous & faithful in Tinted Glass while keeping neutral glass truly neutral.
    const tintMixFactor = material.family === 'tinted' ? 0.44 : chromaticTint ? 0.28 : 0.16;
    const neutralLight: [number, number, number] = [248, 248, 250];
    const neutralDark: [number, number, number] = [24, 24, 28];
    const baseNeutral = preferLightBase ? neutralLight : neutralDark;

    const surfaceSampleRgb: [number, number, number] =
      material.family === 'tinted' || chromaticTint
        ? [
            Math.round(baseNeutral[0] * (1 - tintMixFactor) + tr * tintMixFactor),
            Math.round(baseNeutral[1] * (1 - tintMixFactor) + tg * tintMixFactor),
            Math.round(baseNeutral[2] * (1 - tintMixFactor) + tb * tintMixFactor),
          ]
        : preferLightBase
        ? [Math.round((tr + 255) / 2), Math.round((tg + 255) / 2), Math.round((tb + 255) / 2)]
        : [Math.round(tr * 0.14), Math.round(tg * 0.14), Math.round(tb * 0.15)];

    const effectiveBgLuminance =
      localBgLum ??
      (localOverrides.appearance === 'light'
        ? 0.86
        : localOverrides.appearance === 'dark'
        ? 0.14
        : theme.desktopLuminance);

    const surfaceRgbCss = `rgb(${surfaceSampleRgb[0]}, ${surfaceSampleRgb[1]}, ${surfaceSampleRgb[2]})`;
    const fgBundle = resolveGlassAppearance({
      material: material.family,
      appAppearance: theme.appearance === 'light' ? 'light' : 'dark',
      explicitSurfaceMode: effectiveAppearance,
      backgroundLuminance: effectiveBgLuminance,
      backgroundColor: localBgCol,
      surfaceColor: surfaceRgbCss,
      surfaceAlpha: effectiveOpacity,
      highContrast: localHighContrast,
    });

    const isLightSurface = fgBundle.appearanceInfo.foregroundScheme === 'dark-content';

    // Layer 1: Base translucent surface (never shifts darker based on active app brightness).
    const paintRgb: [number, number, number] =
      material.family === 'tinted' || chromaticTint
        ? [
            Math.round((isLightSurface ? 248 : 24) * (1 - tintMixFactor) + tr * tintMixFactor),
            Math.round((isLightSurface ? 248 : 24) * (1 - tintMixFactor) + tg * tintMixFactor),
            Math.round((isLightSurface ? 250 : 28) * (1 - tintMixFactor) + tb * tintMixFactor),
          ]
        : isLightSurface
        ? [Math.round((tr + 255) / 2), Math.round((tg + 255) / 2), Math.round((tb + 255) / 2)]
        : [Math.round(tr * 0.14), Math.round(tg * 0.14), Math.round(tb * 0.15)];

    const baseBg = `rgba(${paintRgb[0]}, ${paintRgb[1]}, ${paintRgb[2]}, ${effectiveOpacity.toFixed(3)})`;

    // Layer 2: Background diffusion (only when content behind the surface is actually sampleable).
    // Even at blur=0, keep saturate/brightness active if clarity or saturation is non-neutral.
    const backdropFilter =
      theme.transparency && canSample
        ? effectiveBlurPx > 0
          ? `blur(${effectiveBlurPx}px) saturate(${effectiveSat}%) brightness(${config.brightness})`
          : clarityOptics
          ? `saturate(${effectiveSat}%) brightness(${config.brightness})`
          : 'none'
        : 'none';

    // Layer 3 & 4: Controlled specular highlight + frosted surface scatter + tint wash.
    const specMul = clamp(theme.specularIntensity, 0, 1.5, 1);
    const hiEff = clamp(config.highlightIntensity * specMul, 0, 1, config.highlightIntensity);
    const reflEff = clamp(config.reflectionIntensity * specMul, 0, 1, config.reflectionIntensity);

    const topSpecAlpha = (isLightSurface ? 0.52 : 0.2) * (0.35 + hiEff * 0.78);
    const midAlpha =
      (isLightSurface ? 0.12 : 0.03) * (0.45 + hiEff * 0.5) +
      (clarityOptics ? clarityOptics.cssFrostHazeAlpha * (isLightSurface ? 0.9 : 0.52) : 0);
    const bottomSpecAlpha = (isLightSurface ? 0.26 : 0.08) * (0.35 + reflEff * 0.78);

    const specularGradient = `linear-gradient(142deg, rgba(255,255,255,${topSpecAlpha.toFixed(
      3
    )}) 0%, rgba(255,255,255,${midAlpha.toFixed(
      3
    )}) 44%, rgba(255,255,255,${bottomSpecAlpha.toFixed(3)}) 100%)`;

    const tintWashAlpha =
      material.family === 'tinted'
        ? clamp(material.tintStrength * 0.52, 0.06, 0.28, 0.16)
        : chromaticTint
        ? clamp(0.1 * theme.materialIntensity, 0.03, 0.16, 0.08)
        : clamp(0.06 * theme.materialIntensity, 0.02, 0.1, 0.05);
    const accentWashAlpha =
      material.family === 'tinted'
        ? clamp(material.tintStrength * 0.28, 0.03, 0.16, 0.08)
        : chromaticTint
        ? clamp(0.05 * config.depth, 0.01, 0.09, 0.04)
        : clamp(0.04 * config.depth, 0.01, 0.07, 0.03);

    // Neutral families reflect silver-white grazing light rather than injecting global accent cyan.
    const secondaryWashRgb: [number, number, number] =
      material.family === 'tinted' || chromaticTint ? [ar, ag, ab] : [255, 255, 255];

    const tintGradient = `radial-gradient(circle at 16% 18%, rgba(${tr},${tg},${tb},${tintWashAlpha.toFixed(
      3
    )}), transparent 56%), radial-gradient(circle at 86% 84%, rgba(${secondaryWashRgb[0]},${secondaryWashRgb[1]},${secondaryWashRgb[2]},${accentWashAlpha.toFixed(
      3
    )}), transparent 58%)`;

    // Layer 5: Controlled outer glass edge (avoids permanent stark white borders).
    const borderAlpha = clamp(
      config.borderOpacity * (0.65 + specMul * 0.35),
      0.06,
      isLightSurface ? 0.76 : 0.56,
      config.borderOpacity
    );
    const borderCol = isLightSurface
      ? `rgba(255, 255, 255, ${Math.min(0.84, borderAlpha + 0.18).toFixed(3)})`
      : `rgba(255, 255, 255, ${borderAlpha.toFixed(3)})`;

    // Layer 6 & 7: Inner bevel highlight/depth + restrained outer elevation shadow.
    const topRimAlpha = Math.min(0.84, (isLightSurface ? 0.64 : 0.32) * (0.4 + hiEff));
    const bottomRimAlpha = Math.min(0.4, (isLightSurface ? 0.22 : 0.08) * (0.45 + reflEff));
    const innerDepthAlpha = (isLightSurface ? 0.06 : 0.22) * config.depth;

    const innerShadow = `inset 0 1px 1px rgba(255,255,255,${topRimAlpha.toFixed(
      3
    )}), inset 0 -1px 1px rgba(255,255,255,${bottomRimAlpha.toFixed(
      3
    )}), inset 0 0 ${Math.round(12 + config.depth * 16)}px rgba(0,0,0,${innerDepthAlpha.toFixed(
      3
    )})`;

    const shadowBlur = Math.round(16 + config.depth * 26);
    const shadowY = Math.round(6 + config.depth * 12);
    const outerShadowAlpha = (isLightSurface ? 0.12 : 0.28) * (0.35 + config.shadowIntensity * 0.75);
    const outerAmbientShadow =
      config.shadowIntensity > 0.001
        ? `0 ${shadowY}px ${shadowBlur}px -6px rgba(0,0,0,${outerShadowAlpha.toFixed(3)})`
        : null;

    const surfaceStyle: MotionStyle & React.CSSProperties = {
      backgroundColor: baseBg,
      backgroundImage: `${specularGradient}, ${tintGradient}`,
      backdropFilter,
      WebkitBackdropFilter: backdropFilter,
      border: `1px solid ${borderCol}`,
      borderRadius: `${config.borderRadius}px`,
      boxShadow: outerAmbientShadow ? `${innerShadow}, ${outerAmbientShadow}` : innerShadow,
      color: 'var(--foreground-primary)',
    };

    const containerStyle: MotionStyle & React.CSSProperties = {
      ...(fgBundle.cssVars as unknown as MotionStyle & React.CSSProperties),
      ...surfaceStyle,
      color: fgBundle.tokens.primary,
    };

    const specularStyle: React.CSSProperties = {
      opacity: Math.min(0.38, 0.06 + reflEff * 0.32),
      background:
        'linear-gradient(124deg, rgba(255,255,255,0.24) 0%, rgba(255,255,255,0.03) 36%, transparent 56%, rgba(255,255,255,0.09) 100%)',
    };

    const edgeRingStyle: React.CSSProperties = {
      borderRadius: `${Math.max(4, config.borderRadius - 1)}px`,
      border: `1px solid rgba(255, 255, 255, ${(borderAlpha * 0.36).toFixed(3)})`,
      boxShadow: `inset 0 1px 0 rgba(255, 255, 255, ${(hiEff * 0.32).toFixed(3)})`,
    };

    return {
      presetId,
      family: material.family,
      material,
      backend,
      config,
      isLightSurface,
      appearanceInfo: fgBundle.appearanceInfo,
      foregroundTokens: fgBundle.tokens,
      foregroundCssVars: fgBundle.cssVars,
      effectiveBlurPx,
      renderSpecularLayer: q.specular && reflEff > 0.02,
      renderEdgeRing: q.edgeRing && borderAlpha > 0.02,
      textColor: fgBundle.tokens.primary,
      mutedTextColor: fgBundle.tokens.secondary,
      containerStyle,
      surfaceStyle,
      specularStyle,
      edgeRingStyle,
    };
  }
}
