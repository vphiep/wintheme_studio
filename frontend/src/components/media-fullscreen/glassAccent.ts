export type Rgb = [number, number, number];

/**
 * The artwork accent made vivid enough to read on glass: the player's accent is lifted towards
 * white for dark backdrops, which turns pale over a bright thumbnail.
 */
export function vividAccent([r, g, b]: Rgb): Rgb {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 0.02) return [94, 234, 212]; // grey artwork: a fixed teal, like the reference
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  const [R, G, B] = [r / 255, g / 255, b / 255];
  if (max === R) h = ((G - B) / d) % 6;
  else if (max === G) h = (B - R) / d + 2;
  else h = (R - G) / d + 4;
  h *= 60;
  // Saturated, mid-light: visible on both the glass and the white play button's glow.
  const S = Math.max(0.68, s);
  const L = 0.6;
  const C = (1 - Math.abs(2 * L - 1)) * S;
  const X = C * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = L - C / 2;
  const [r1, g1, b1] =
    h < 60 ? [C, X, 0] : h < 120 ? [X, C, 0] : h < 180 ? [0, C, X] : h < 240 ? [0, X, C] : h < 300 ? [X, 0, C] : [C, 0, X];
  return [Math.round((r1 + m) * 255), Math.round((g1 + m) * 255), Math.round((b1 + m) * 255)];
}
