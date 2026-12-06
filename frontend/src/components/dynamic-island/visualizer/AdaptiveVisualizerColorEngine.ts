import type {
  LightingStudioConfig,
  VisualizerColorMode,
} from '../../../types/liquidGlass.ts';
import type { ExtractedPalette } from '../../../design-system/ambient-color/core/AmbientColorTypes.ts';
import {
  clamp,
  hexToRgb,
  hslToRgb,
  relativeLuminance,
  rgbToHex,
  rgbToHsl,
} from '../../../design-system/ambient-color/processing/ColorNormalizer.ts';
import { shiftHue } from '../../../design-system/ambient-color/processing/ColorHarmony.ts';

export interface AdaptiveVisualizerPalette {
  primary: string;
  secondary: string;
  accent: string;
  highlight: string;
  glow: string;
  outline: string;
  backgroundLuminance: number;
  contrastRatio: number;
}

export interface VisualizerBackgroundSample {
  /** Base surface color directly under the visualizer (e.g. #06080D Notch or glass fill) */
  baseBgHex: string;
  /** Additional ambient gradient stops composited behind the visualizer */
  gradientStops: string[];
  isLightSurface: boolean;
  isNotchSilhouette?: boolean;
}

export interface BackgroundAnalysis {
  luminance: number;
  hue: number;
  saturation: number;
  isDark: boolean;
  isBright: boolean;
  isWarm: boolean;
  dominantHex: string;
}

export function wcagContrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexToRgb(hexA));
  const lumB = relativeLuminance(hexToRgb(hexB));
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

function contrastAgainstLuminance(hex: string, bgLum: number): number {
  const lum = relativeLuminance(hexToRgb(hex));
  const lighter = Math.max(lum, bgLum);
  const darker = Math.min(lum, bgLum);
  return (lighter + 0.05) / (darker + 0.05);
}

function circularHueDelta(a: number, b: number): number {
  const diff = Math.abs(((a % 360) + 360) % 360 - (((b % 360) + 360) % 360));
  return Math.min(diff, 360 - diff);
}

/**
 * Analyzes multi-stop background colors (surface fill + ambient gradient wash)
 * to compute perceived luminance, hue, saturation, and temperature.
 */
export function analyzeVisualizerBackground(
  sample: VisualizerBackgroundSample
): BackgroundAnalysis {
  const stops = [sample.baseBgHex, ...sample.gradientStops].filter(Boolean);
  const effectiveStops = stops.length > 0 ? stops : [sample.isLightSurface ? '#E2E8F0' : '#080B12'];

  let lumWeighted = 0;
  let totalWeight = 0;
  let sinSum = 0;
  let cosSum = 0;
  let satSum = 0;

  effectiveStops.forEach((hex, idx) => {
    const w = idx === 0 ? 1.4 : 0.85;
    const rgb = hexToRgb(hex);
    const lum = relativeLuminance(rgb);
    const hsl = rgbToHsl(rgb);
    lumWeighted += lum * w;
    satSum += hsl.s * w;
    const rad = (hsl.h * Math.PI) / 180;
    sinSum += Math.sin(rad) * hsl.s * w;
    cosSum += Math.cos(rad) * hsl.s * w;
    totalWeight += w;
  });

  const baseLum = relativeLuminance(hexToRgb(sample.baseBgHex));
  const avgLum = totalWeight > 0 ? lumWeighted / totalWeight : baseLum;
  // Weight actual pixel luminance slightly towards light surface flag on frosted glass overlays
  const luminance = clamp(
    sample.isNotchSilhouette
      ? baseLum * 0.68 + avgLum * 0.32
      : sample.isLightSurface
      ? Math.max(0.55, avgLum)
      : avgLum,
    0,
    1
  );

  const saturation = totalWeight > 0 ? satSum / totalWeight : 0;
  const hue = ((Math.atan2(sinSum, cosSum) * 180) / Math.PI + 360) % 360;
  const isWarm = hue < 65 || hue >= 315;

  return {
    luminance,
    hue,
    saturation,
    isDark: luminance < 0.36,
    isBright: luminance >= 0.48,
    isWarm,
    dominantHex: sample.gradientStops[0] ?? sample.baseBgHex,
  };
}

/**
 * Dynamically lifts/darkens and hue-separates a candidate color against the analyzed
 * multi-stop background until it meets the target WCAG contrast ratio.
 */
function ensureVisualContrast(
  candidateHex: string,
  bg: BackgroundAnalysis,
  minContrast: number,
  contrastStrength: number
): string {
  let hsl = rgbToHsl(hexToRgb(candidateHex));
  const effectiveMin = clamp(minContrast * (0.75 + contrastStrength * 0.35), 2.2, 7.5);

  // If foreground color has nearly identical hue & saturation as a strongly chromatic background,
  // shift hue subtly along an analogous/triadic arc so it separates cleanly without jarring clash.
  if (bg.saturation > 0.28 && hsl.s > 0.25 && circularHueDelta(hsl.h, bg.hue) < 24) {
    // Dark blue -> vibrant sky/cyan (+28..+42°); bright orange -> cool azure/indigo
    const shiftDir = bg.isWarm ? -46 : hsl.h >= 210 && hsl.h <= 270 ? -36 : 34;
    hsl = {
      ...hsl,
      h: (hsl.h + shiftDir + 360) % 360,
      s: clamp(Math.max(hsl.s, 0.58), 0.32, 0.94),
    };
  }

  let hex = rgbToHex(hslToRgb(hsl));
  let curContrast = contrastAgainstLuminance(hex, bg.luminance);

  // Move lightness away from background luminance (brighten on dark/medium bg; deepen on bright bg)
  const step = bg.isBright ? -0.055 : 0.055;
  let guard = 0;
  while (curContrast < effectiveMin && guard < 18) {
    const nextL = clamp(hsl.l + step, 0.08, 0.96);
    if (Math.abs(nextL - hsl.l) < 0.001) break;
    hsl = {
      ...hsl,
      l: nextL,
      s: bg.isBright ? clamp(hsl.s + 0.03, 0.42, 0.96) : hsl.s,
    };
    hex = rgbToHex(hslToRgb(hsl));
    curContrast = contrastAgainstLuminance(hex, bg.luminance);
    guard += 1;
  }

  return hex;
}

/**
 * Generates a 6-layer perceptually contrast-protected visualizer palette from the current
 * AmbientColorEngine palette, Dynamic Island background characteristics, and LightingStudioConfig.
 */
export function resolveAdaptiveVisualizerPalette(params: {
  config: Pick<
    LightingStudioConfig,
    | 'primary_color'
    | 'secondary_color'
    | 'accent_color'
    | 'color_mode'
    | 'ambient_sync_enabled'
    | 'adaptive_contrast_enabled'
    | 'custom_contrast_protection'
    | 'adaptive_palette_intensity'
    | 'contrast_strength'
    | 'highlight_intensity'
  >;
  ambientPalette: Pick<
    ExtractedPalette,
    'primary' | 'secondary' | 'accent' | 'dominant'
  >;
  ambientEnabled: boolean;
  background: VisualizerBackgroundSample;
}): AdaptiveVisualizerPalette {
  const { config, ambientPalette, ambientEnabled, background } = params;
  const colorMode: VisualizerColorMode = config.color_mode ?? 'auto_adaptive';
  const ambientSync = config.ambient_sync_enabled !== false;
  const adaptiveContrast = config.adaptive_contrast_enabled !== false;
  const customProtection = config.custom_contrast_protection !== false;
  const intensity = clamp(config.adaptive_palette_intensity ?? 0.85, 0.1, 1.0);
  const contrastStrength = clamp(config.contrast_strength ?? 0.78, 0.0, 1.0);
  const highlightStrength = clamp(config.highlight_intensity ?? 0.75, 0.0, 1.0);

  const bg = analyzeVisualizerBackground(background);

  const useAmbient = ambientSync && ambientEnabled && colorMode !== 'custom';
  const seedPrimary = useAmbient ? ambientPalette.primary : config.primary_color;
  const seedSecondary = useAmbient ? ambientPalette.secondary : config.secondary_color;
  const seedAccent = useAmbient ? ambientPalette.accent : config.accent_color;

  let rawPrimary = seedPrimary;
  let rawSecondary = seedSecondary;
  let rawAccent = seedAccent;

  if (colorMode === 'complementary') {
    const bgCoolCyan = shiftHue(background.baseBgHex, 175, bg.isBright ? -0.18 : 0.24, 1.15);
    rawPrimary = shiftHue(seedPrimary, 165, bg.isBright ? -0.12 : 0.16, 1.05);
    rawSecondary = shiftHue(bgCoolCyan, 30, 0.05, 1.0);
    rawAccent = shiftHue(rawPrimary, -45, 0.12, 1.1);
  } else if (colorMode === 'auto_adaptive') {
    // When background is vivid & warm (e.g. orange) or deep blue, harmonize & infuse crisp cool counter-accent
    if (bg.isWarm && bg.saturation > 0.35 && bg.luminance > 0.22) {
      rawPrimary = '#0F295C'; // Deep rich navy that cleanly contrasts bright orange/amber
      rawSecondary = '#0284C7';
      rawAccent = '#38BDF8';
    } else if (!bg.isDark && bg.saturation < 0.25) {
      // Bright daylight/white frosted glass: enrich saturation & deepen into vibrant royal sapphire/teal
      rawPrimary = shiftHue(seedPrimary, 0, -0.22 * intensity, 1.2);
      rawSecondary = shiftHue(seedSecondary, 18, -0.24 * intensity, 1.2);
      rawAccent = shiftHue(seedAccent, -24, -0.18 * intensity, 1.25);
    } else {
      // Blend luminous adaptive lift matching ambient hue
      rawPrimary = shiftHue(seedPrimary, bg.isDark ? 12 : -8, bg.isDark ? 0.12 * intensity : -0.14 * intensity, 1.08);
      rawSecondary = shiftHue(seedSecondary, -18, bg.isDark ? 0.08 * intensity : -0.12 * intensity, 1.05);
      rawAccent = shiftHue(seedAccent, 28, bg.isDark ? 0.16 * intensity : -0.08 * intensity, 1.12);
    }
  } else if (colorMode === 'high_contrast') {
    rawPrimary = bg.isBright ? shiftHue(seedPrimary, 180, -0.32, 1.2) : shiftHue(seedPrimary, 20, 0.24, 1.15);
    rawSecondary = bg.isBright ? '#1E3A8A' : '#38BDF8';
    rawAccent = bg.isBright ? '#0F172A' : '#FFFFFF';
  }

  const shouldProtect =
    colorMode === 'custom'
      ? customProtection
      : adaptiveContrast || colorMode === 'high_contrast';

  const minTarget =
    colorMode === 'high_contrast'
      ? 5.2
      : colorMode === 'ambient_match'
      ? 2.8
      : 3.6;

  const primary = shouldProtect
    ? ensureVisualContrast(rawPrimary, bg, minTarget, contrastStrength)
    : rawPrimary;
  const secondary = shouldProtect
    ? ensureVisualContrast(rawSecondary, bg, minTarget * 0.9, contrastStrength)
    : rawSecondary;
  const accent = shouldProtect
    ? ensureVisualContrast(rawAccent, bg, minTarget * 1.1, contrastStrength)
    : rawAccent;

  // Derive 4. Highlight Color (specular reflections), 5. Glow Color (bloom), 6. Outline Color (edge separation)
  const pHsl = rgbToHsl(hexToRgb(primary));
  const highlight = rgbToHex(
    hslToRgb({
      h: pHsl.h,
      s: clamp(pHsl.s * (0.42 - highlightStrength * 0.2), 0.05, 0.65),
      l: bg.isBright
        ? clamp(0.16 - highlightStrength * 0.08, 0.06, 0.25)
        : clamp(0.84 + highlightStrength * 0.14, 0.78, 0.98),
    })
  );

  const glow = shouldProtect
    ? ensureVisualContrast(accent, bg, 3.0, contrastStrength * 0.8)
    : accent;

  const outline = bg.isBright
    ? rgbToHex(hslToRgb({ h: pHsl.h, s: 0.65, l: 0.14 }))
    : rgbToHex(hslToRgb({ h: pHsl.h, s: 0.35, l: 0.92 }));

  return {
    primary,
    secondary,
    accent,
    highlight,
    glow,
    outline,
    backgroundLuminance: bg.luminance,
    contrastRatio: contrastAgainstLuminance(primary, bg.luminance),
  };
}
