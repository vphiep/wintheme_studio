import type { HslColor, RgbColor } from '../core/AmbientColorTypes.ts';

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function hexToRgb(hex: string): RgbColor {
  const cleaned = hex.trim().replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return { r: 161, g: 161, b: 170 };
  }
  return {
    r: parseInt(cleaned.slice(0, 2), 16),
    g: parseInt(cleaned.slice(2, 4), 16),
    b: parseInt(cleaned.slice(4, 6), 16),
  };
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const toHex = (n: number) =>
    Math.round(clamp(n, 0, 255))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

export function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;

  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) {
    return { h: 0, s: 0, l };
  }

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);

  let h = 0;
  switch (max) {
    case rn:
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
      break;
    case gn:
      h = (bn - rn) / d + 2;
      break;
    default:
      h = (rn - gn) / d + 4;
      break;
  }

  return { h: (h * 60) % 360, s, l };
}

export function hslToRgb({ h, s, l }: HslColor): RgbColor {
  const hn = (((h % 360) + 360) % 360) / 360;
  const sn = clamp(s, 0, 1);
  const ln = clamp(l, 0, 1);

  if (sn === 0) {
    const v = Math.round(ln * 255);
    return { r: v, g: v, b: v };
  }

  const hue2rgb = (p: number, q: number, tInput: number) => {
    let t = tInput;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };

  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;

  return {
    r: Math.round(hue2rgb(p, q, hn + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, hn) * 255),
    b: Math.round(hue2rgb(p, q, hn - 1 / 3) * 255),
  };
}

export function relativeLuminance(rgb: RgbColor): number {
  const lin = (c: number) => {
    const v = clamp(c, 0, 255) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
}

/**
 * Normalizes a swatch color so it never collapses to dead black, washed-out white,
 * or overly garish neon that compromises Liquid Glass text readability.
 */
export function normalizeSwatchColor(
  hex: string,
  options: { isLightSurface: boolean; saturationMultiplier?: number }
): string {
  const hsl = rgbToHsl(hexToRgb(hex));
  const satMult = clamp(options.saturationMultiplier ?? 1, 0.4, 1.6);

  // Soft-compress extreme saturation to prevent neon blowout while keeping true neutrals achromatic.
  const normalizedSat =
    hsl.s < 0.04
      ? hsl.s
      : clamp(
          hsl.s < 0.08 ? hsl.s * 1.05 : Math.min(0.8, hsl.s * satMult),
          0.04,
          0.8
        );

  // Keep luminance within pleasant ambient bounds calibrated per surface polarity.
  const minLum = options.isLightSurface ? 0.34 : 0.24;
  const maxLum = options.isLightSurface ? 0.74 : 0.64;
  const normalizedLum = clamp(hsl.l, minLum, maxLum);

  return rgbToHex(
    hslToRgb({
      h: hsl.h,
      s: normalizedSat,
      l: normalizedLum,
    })
  );
}

export function rgbaFromHex(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1).toFixed(3)})`;
}
