import { clamp, hexToRgb, relativeLuminance } from './ColorNormalizer.ts';

export interface SafeAmbientOpacityBudget {
  layerOpacity: number;
  gradientOpacity: number;
  glowOpacity: number;
  scrimOpacity: number;
}

/**
 * Guarantees that even at 100% ambient intensity + peak audio beat, colors never clip
 * into whiteout/overexposure and typography over Liquid Glass stays readable.
 */
export function computeSafeContrastBudget(params: {
  ambientIntensity: number;
  gradientIntensity: number;
  audioReactiveIntensity: number;
  bass: number;
  rms: number;
  beat: number;
  playing: boolean;
  isLightSurface: boolean;
  primaryHex: string;
}): SafeAmbientOpacityBudget {
  const intensity = clamp(params.ambientIntensity, 0, 1);
  const gradIntensity = clamp(params.gradientIntensity, 0, 1);
  const audioStrength = params.playing ? clamp(params.audioReactiveIntensity, 0, 1) : 0;

  // Gentle music energy boost without clipping
  const dynamicLift =
    audioStrength * (params.bass * 0.14 + params.rms * 0.1 + params.beat * 0.08);
  const pausedAttenuation = params.playing ? 1.0 : 0.62;

  // Soft luminance compensation when primary tint itself is bright
  const primaryLum = relativeLuminance(hexToRgb(params.primaryHex));
  const brightTintHeadroom = primaryLum > 0.55 ? 0.82 : 1.0;

  const layerOpacity = clamp(
    (0.18 + intensity * 0.42 + dynamicLift * 0.28) * pausedAttenuation * brightTintHeadroom,
    0.05,
    0.66
  );

  const gradientOpacity = clamp(
    (0.16 + gradIntensity * 0.48 + dynamicLift * 0.24) * pausedAttenuation * brightTintHeadroom,
    0.04,
    0.68
  );

  const glowOpacity = clamp(
    (0.08 + intensity * 0.26 + dynamicLift * 0.34) * pausedAttenuation,
    0.02,
    0.54
  );

  // Protective contrast veil scaling subtly as intensity approaches 100%
  const scrimOpacity = params.isLightSurface
    ? clamp(0.12 + intensity * 0.14, 0.1, 0.28)
    : clamp(0.14 + intensity * 0.18, 0.12, 0.34);

  return {
    layerOpacity,
    gradientOpacity,
    glowOpacity,
    scrimOpacity,
  };
}
