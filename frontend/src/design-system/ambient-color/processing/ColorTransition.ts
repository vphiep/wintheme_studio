import type { ExtractedPalette } from '../core/AmbientColorTypes.ts';
import { clamp, hexToRgb, rgbToHex } from './ColorNormalizer.ts';

export function lerpHexColor(fromHex: string, toHex: string, t: number): string {
  const k = clamp(t, 0, 1);
  if (k <= 0) return fromHex;
  if (k >= 1) return toHex;
  const a = hexToRgb(fromHex);
  const b = hexToRgb(toHex);
  return rgbToHex({
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k,
  });
}

/**
 * Cubic ease-in-out curve for smooth, flash-free 1100ms ambient palette crossfades.
 */
export function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function interpolatePalette(
  from: ExtractedPalette,
  to: ExtractedPalette,
  progress: number
): ExtractedPalette {
  const t = easeInOutCubic(progress);
  const maxSwatches = Math.max(from.swatches.length, to.swatches.length);
  const swatches: string[] = [];

  for (let i = 0; i < maxSwatches; i++) {
    const a = from.swatches[i] ?? from.primary;
    const b = to.swatches[i] ?? to.primary;
    swatches.push(lerpHexColor(a, b, t));
  }

  return {
    sourceKey: progress >= 1 ? to.sourceKey : `${from.sourceKey}->${to.sourceKey}`,
    dominant: lerpHexColor(from.dominant, to.dominant, t),
    primary: lerpHexColor(from.primary, to.primary, t),
    secondary: lerpHexColor(from.secondary, to.secondary, t),
    accent: lerpHexColor(from.accent, to.accent, t),
    muted: lerpHexColor(from.muted, to.muted, t),
    background: lerpHexColor(from.background, to.background, t),
    swatches,
    averageLuminance:
      from.averageLuminance + (to.averageLuminance - from.averageLuminance) * t,
    extractedAt: to.extractedAt,
    isFallback: to.isFallback,
  };
}
