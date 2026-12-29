import type { ArtworkPalette } from '../artworkPalette.ts';

/* Colour helpers of the player's look: everything works on sRGB triples, 0..255. */

type Rgb = [number, number, number];

export const hexRgb = (hex: string): Rgb => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
export const mixRgb = (a: Rgb, b: Rgb, k: number): Rgb => a.map((v, i) => Math.round(v + (b[i] - v) * k)) as Rgb;

/** Relative luminance (WCAG), 0..1. */
export function luminance(c: Rgb): number {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** The player is always dark behind its text: this is about as light as it gets there. */
const ROOM = luminance([26, 26, 34]);

/** The colour itself, or as much lighter as it takes to stand out against the player (same hue). */
export function readable(c: Rgb, ratio: number): Rgb {
  for (let k = 0; k <= 1; k += 0.05) {
    const lifted = mixRgb(c, [255, 255, 255], k);
    if (contrast(luminance(lifted), ROOM) >= ratio) return lifted;
  }
  return [255, 255, 255];
}

/** The colour darkened until it can lie behind white text. */
export function deep(c: Rgb, limit = 0.12): Rgb {
  const l = luminance(c);
  return l <= limit ? c : mixRgb([0, 0, 0], c, (limit / l) ** (1 / 2.2));
}

function toHsl([r, g, b]: Rgb): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const d = max - min;
  const l = (max + min) / 2;
  if (d < 1e-6) return [0, 0, l];
  const h = max === R ? ((G - B) / d + 6) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h * 60, d / (1 - Math.abs(2 * l - 1)), l];
}
function fromHsl(h: number, s: number, l: number): Rgb {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255);
  };
  return [f(0), f(8), f(4)];
}

/**
 * How far the colours of a palette lie apart: 0 paints everything in the first one, 1 leaves the
 * palette alone, 2 doubles the distance in hue.
 */
export function spreadPalette(palette: ArtworkPalette, k: number): ArtworkPalette {
  if (k === 1) return palette;
  const [lead] = palette;
  if (k < 1) return palette.map((c) => mixRgb(lead, c, k)) as ArtworkPalette;
  const [h0, s0] = toHsl(lead);
  return palette.map((c, i) => {
    const [h, s, l] = toHsl(c);
    if (i === 0 || s0 < 0.08 || s < 0.08) return c;
    const off = ((h - h0 + 540) % 360) - 180;
    // Colours of the same hue have no distance to double: they fan out to both sides.
    const wide = Math.abs(off) < 12 ? (i % 2 ? 1 : -1) * 28 * i : off;
    const turn = Math.max(-170, Math.min(170, off + wide * (k - 1)));
    return fromHsl((h0 + turn + 360) % 360, s, l);
  }) as ArtworkPalette;
}

export const greyPalette = (palette: ArtworkPalette): ArtworkPalette => {
  const order = palette.map((c) => Math.round(Math.sqrt(luminance(c)) * 255));
  const top = Math.max(...order, 1);
  return order.map((v) => {
    const g = Math.round((v / top) * 215 + 25);
    return [g, g, Math.min(255, g + 4)];
  }) as ArtworkPalette;
};

/** Four steps from one colour to another. */
export const ramp = (a: Rgb, b: Rgb): ArtworkPalette => [a, mixRgb(a, b, 1 / 3), mixRgb(a, b, 2 / 3), b];

/** Northern lights. */
export const AURORA: ArtworkPalette = [
  [64, 224, 170],
  [56, 168, 245],
  [139, 98, 246],
  [226, 104, 200],
];
