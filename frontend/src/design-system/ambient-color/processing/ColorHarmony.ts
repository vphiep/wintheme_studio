import {
  clamp,
  hexToRgb,
  hslToRgb,
  normalizeSwatchColor,
  rgbToHex,
  rgbToHsl,
} from './ColorNormalizer.ts';

/**
 * Generates harmonious fallback accents when an artwork is monochromatic or grayscale.
 */
export function shiftHue(hex: string, degrees: number, lumOffset = 0, satScale = 1): string {
  const hsl = rgbToHsl(hexToRgb(hex));
  return rgbToHex(
    hslToRgb({
      h: (hsl.h + degrees + 360) % 360,
      s: clamp(hsl.s * satScale, 0.08, 0.84),
      l: clamp(hsl.l + lumOffset, 0.16, 0.8),
    })
  );
}

export function buildHarmonicSwatches(
  rawColors: string[],
  targetCount: number,
  isLightSurface: boolean,
  saturationMultiplier: number
): string[] {
  const count = Math.round(clamp(targetCount, 3, 5));
  const normalized = rawColors
    .map((c) => normalizeSwatchColor(c, { isLightSurface, saturationMultiplier }))
    .filter((c, i, arr) => arr.indexOf(c) === i);

  const seed =
    normalized[0] ??
    normalizeSwatchColor('#38BDF8', { isLightSurface, saturationMultiplier });

  const result = [...normalized];
  const shifts = [28, -32, 64, 145];
  let idx = 0;

  while (result.length < count) {
    const candidate = normalizeSwatchColor(
      shiftHue(seed, shifts[idx % shifts.length], idx % 2 === 0 ? 0.06 : -0.05, 0.94),
      { isLightSurface, saturationMultiplier }
    );
    if (!result.includes(candidate)) {
      result.push(candidate);
    } else {
      result.push(shiftHue(seed, (idx + 1) * 42, 0.04));
    }
    idx += 1;
  }

  return result.slice(0, count);
}
