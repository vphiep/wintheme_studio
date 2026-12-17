import type {
  AmbientAudioLevels,
  AmbientColorConfig,
  AmbientColorPresetSpec,
  AmbientModePreset,
  ExtractedPalette,
  ResolvedAmbientVisuals,
} from './AmbientColorTypes.ts';
import {
  buildPaletteFromColors,
  extractPaletteFromImage,
} from '../extraction/PaletteExtractor.ts';
import { computeSafeContrastBudget } from '../processing/ColorContrast.ts';
import { clamp, rgbaFromHex } from '../processing/ColorNormalizer.ts';
import { interpolatePalette } from '../processing/ColorTransition.ts';
import { APPLE_MUSIC_AMBIENT_PRESET } from '../presets/apple-music-ambient.ts';
import {
  LIQUID_GLASS_AMBIENT_PRESET,
  MINIMAL_AMBIENT_PRESET,
} from '../presets/liquid-glass-ambient.ts';
import { YOUTUBE_AMBIENT_PRESET } from '../presets/youtube-ambient.ts';

export const AMBIENT_COLOR_PRESETS: Record<
  Exclude<AmbientModePreset, 'custom'>,
  AmbientColorPresetSpec
> = {
  'youtube-ambient': YOUTUBE_AMBIENT_PRESET,
  'apple-music-ambient': APPLE_MUSIC_AMBIENT_PRESET,
  'liquid-glass-ambient': LIQUID_GLASS_AMBIENT_PRESET,
  'minimal-ambient': MINIMAL_AMBIENT_PRESET,
};

export const DEFAULT_AMBIENT_COLOR_CONFIG: AmbientColorConfig = {
  enabled: true,
  autoExtract: true,
  preset: 'liquid-glass-ambient',
  paletteSize: 4,
  ambientIntensity: 0.35,
  blurPercentage: 76,
  gradientIntensity: 0.38,
  saturation: 1.04,
  transitionDurationMs: 1100,
  audioReactiveIntensity: 0.48,
  brightnessBoost: 1.0,
  quality: 'high',
  manualColors: {
    primary: '#A1A1AA',
    secondary: '#71717A',
    accent: '#D4D4D8',
  },
};

export function validateAmbientColorConfig(
  raw: Partial<AmbientColorConfig>,
  fallback: AmbientColorConfig = DEFAULT_AMBIENT_COLOR_CONFIG
): AmbientColorConfig {
  const manual = raw.manualColors ?? fallback.manualColors;
  const hexOr = (val: string | undefined, def: string) =>
    val && /^#[0-9A-Fa-f]{6}$/.test(val) ? val : def;

  return {
    enabled: raw.enabled ?? fallback.enabled,
    autoExtract: raw.autoExtract ?? fallback.autoExtract,
    preset:
      raw.preset === 'youtube-ambient' ||
      raw.preset === 'apple-music-ambient' ||
      raw.preset === 'liquid-glass-ambient' ||
      raw.preset === 'minimal-ambient' ||
      raw.preset === 'custom'
        ? raw.preset
        : fallback.preset,
    paletteSize: Math.round(clamp(raw.paletteSize ?? fallback.paletteSize, 3, 5)),
    ambientIntensity: clamp(
      raw.ambientIntensity ?? fallback.ambientIntensity,
      0,
      1
    ),
    blurPercentage: clamp(raw.blurPercentage ?? fallback.blurPercentage, 0, 100),
    gradientIntensity: clamp(
      raw.gradientIntensity ?? fallback.gradientIntensity,
      0,
      1
    ),
    saturation: clamp(raw.saturation ?? fallback.saturation, 0.5, 1.6),
    transitionDurationMs: Math.round(
      clamp(raw.transitionDurationMs ?? fallback.transitionDurationMs, 150, 3000)
    ),
    audioReactiveIntensity: clamp(
      raw.audioReactiveIntensity ?? fallback.audioReactiveIntensity,
      0,
      1
    ),
    brightnessBoost: clamp(
      raw.brightnessBoost ?? fallback.brightnessBoost,
      0.8,
      1.3
    ),
    quality:
      raw.quality === 'low' || raw.quality === 'balanced' || raw.quality === 'high'
        ? raw.quality
        : fallback.quality,
    manualColors: {
      primary: hexOr(manual?.primary, fallback.manualColors.primary),
      secondary: hexOr(manual?.secondary, fallback.manualColors.secondary),
      accent: hexOr(manual?.accent, fallback.manualColors.accent),
    },
  };
}

export function createDefaultPalette(
  config: AmbientColorConfig = DEFAULT_AMBIENT_COLOR_CONFIG,
  isLightSurface = false
): ExtractedPalette {
  return buildPaletteFromColors({
    sourceKey: 'manual-default',
    rawColors: [
      config.manualColors.primary,
      config.manualColors.secondary,
      config.manualColors.accent,
    ],
    paletteSize: config.paletteSize,
    isLightSurface,
    saturationMultiplier: config.saturation,
    isFallback: true,
  });
}

export class AmbientColorEngine {
  /**
   * Resolves a palette from image source (cached + CORS-safe) or falls back cleanly
   * to manual palette colors when autoExtract is off or source fails.
   */
  static async resolvePaletteForSource(
    source: string | null | undefined,
    config: AmbientColorConfig,
    isLightSurface: boolean
  ): Promise<ExtractedPalette> {
    if (!config.autoExtract || !source) {
      return buildPaletteFromColors({
        sourceKey: source ? `manual:${source.slice(0, 32)}` : 'manual-default',
        rawColors: [
          config.manualColors.primary,
          config.manualColors.secondary,
          config.manualColors.accent,
        ],
        paletteSize: config.paletteSize,
        isLightSurface,
        saturationMultiplier: config.saturation,
      });
    }

    return extractPaletteFromImage(source, {
      paletteSize: config.paletteSize,
      isLightSurface,
      saturationMultiplier: config.saturation,
      quality: config.quality,
      fallbackColors: [
        config.manualColors.primary,
        config.manualColors.secondary,
        config.manualColors.accent,
      ],
    });
  }

  static interpolate(
    from: ExtractedPalette,
    to: ExtractedPalette,
    progress: number
  ): ExtractedPalette {
    return interpolatePalette(from, to, progress);
  }

  /**
   * Computes GPU-friendly CSS gradient, blur, brightness, and contrast-safe budgets
   * ready to blend beneath Liquid Glass surfaces without harming foreground contrast.
   */
  static resolveVisuals(params: {
    config: AmbientColorConfig;
    palette: ExtractedPalette;
    isLightSurface: boolean;
    audio?: Partial<AmbientAudioLevels>;
  }): ResolvedAmbientVisuals {
    const { config, palette, isLightSurface } = params;
    const playing = Boolean(params.audio?.playing);
    const bass = clamp(params.audio?.bass ?? 0, 0, 1);
    const rms = clamp(params.audio?.rms ?? 0, 0, 1);
    const treble = clamp(params.audio?.treble ?? 0, 0, 1);
    const beat = clamp(params.audio?.beat ?? 0, 0, 1);

    const budget = computeSafeContrastBudget({
      ambientIntensity: config.ambientIntensity,
      gradientIntensity: config.gradientIntensity,
      audioReactiveIntensity: config.audioReactiveIntensity,
      bass,
      rms,
      beat,
      playing,
      isLightSurface,
      primaryHex: palette.primary,
    });

    // Maps 0..100% blur slider cleanly (76% -> ~38px on high, scaled on low)
    const qualityBlurCap = config.quality === 'low' ? 22 : config.quality === 'balanced' ? 42 : 52;
    const blurPx = Math.round((clamp(config.blurPercentage, 0, 100) / 100) * qualityBlurCap);

    // Preset-aware brightness (YouTube Ambient boosts softly without clipping). Deliberately NOT
    // audio-driven: it feeds the ambient layer's `filter: blur() brightness()`, and changing that
    // filter on every spectrum frame made Chromium re-rasterise the whole large blur ~20x/s.
    // The audio "breathing" lives in AmbientGlow's opacity, which the compositor applies for free.
    const brightnessFactor = clamp(config.brightnessBoost, 0.82, 1.26);

    const c1 = palette.swatches[0] ?? palette.primary;
    const c2 = palette.swatches[1] ?? palette.secondary;
    const c3 = palette.swatches[2] ?? palette.accent;
    const c4 = palette.swatches[3] ?? palette.muted;

    const gradAlphaPrimary = clamp(0.18 + config.gradientIntensity * 0.42, 0.08, 0.62);
    const gradAlphaSecondary = clamp(0.14 + config.gradientIntensity * 0.38, 0.06, 0.54);
    const trebleSparkleAlpha = clamp(
      0.14 + treble * 0.22 * config.audioReactiveIntensity,
      0.08,
      0.44
    );

    // Non-uniform peripheral illumination: keep the optical core transparent so ambient color
    // acts as soft environmental bounce around the curved edges rather than a uniform tint coat.
    const radialSpotlightsGradient = [
      `radial-gradient(circle at 14% 24%, ${rgbaFromHex(c1, gradAlphaPrimary)} 0%, transparent 48%)`,
      `radial-gradient(circle at 86% 22%, ${rgbaFromHex(c3, trebleSparkleAlpha)} 0%, transparent 46%)`,
      `radial-gradient(circle at 54% 92%, ${rgbaFromHex(c2, gradAlphaSecondary)} 0%, transparent 52%)`,
    ].join(', ');

    const ambientBackgroundGradient = `linear-gradient(132deg, ${rgbaFromHex(
      c1,
      gradAlphaPrimary * 0.52
    )} 0%, rgba(0, 0, 0, 0) 48%, ${rgbaFromHex(
      c4,
      gradAlphaSecondary * 0.46
    )} 100%)`;

    return {
      enabled: config.enabled,
      isLightSurface,
      palette,
      blurPx,
      opacity: config.enabled ? budget.layerOpacity : 0,
      gradientOpacity: config.enabled ? budget.gradientOpacity : 0,
      glowOpacity: config.enabled ? budget.glowOpacity : 0,
      brightnessFactor,
      saturationFactor: clamp(config.saturation, 0.6, 1.5),
      scrimOpacity: budget.scrimOpacity,
      ambientBackgroundGradient,
      radialSpotlightsGradient,
    };
  }
}
