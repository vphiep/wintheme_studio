import type { Rgb } from './fullscreenViews.tsx';

/**
 * Four distinct colours that make up a cover, strongest first: what the visualizers and the
 * fluid backdrop are painted with. Clusters the pixels in a simple opponent colour space, then
 * keeps clusters that are common, vivid and different from the ones already picked.
 */
export type ArtworkPalette = [Rgb, Rgb, Rgb, Rgb];

type Vec = [number, number, number];

/** Lightness, red-green, yellow-blue (enough to separate hues evenly, and cheap). */
const toOpponent = (r: number, g: number, b: number): Vec => [
  (r + g + b) / 3,
  (r - g) * 0.9,
  ((r + g) / 2 - b) * 0.8,
];
const dist2 = (a: Vec, b: Vec) =>
  0.45 * (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const chroma = (c: Rgb) => (Math.max(...c) - Math.min(...c)) / 255;

const CLUSTERS = 8;
const PASSES = 7;

/**
 * The palette as light: dark and dull colours are lifted until they glow on a dark screen (same
 * hue), and greys take a little of the cover's most vivid colour so they do not read as fog.
 */
export function luminousPalette(palette: ArtworkPalette): ArtworkPalette {
  const vivid = palette.reduce((a, b) => (chroma(b) > chroma(a) ? b : a));
  const tint = luminous(vivid);
  return palette.map((c) => {
    const lit = luminous(c);
    return chroma(c) < 0.08 ? lit.map((v, i) => Math.round(v * 0.6 + tint[i] * 0.4)) : lit;
  }) as ArtworkPalette;
}

export function luminous(c: Rgb, minPeak = 215): Rgb {
  const peak = Math.max(...c, 1);
  const k = Math.max(1, minPeak / peak);
  const lifted = c.map((v) => v * k);
  const top = Math.max(...lifted);
  const saturation = (top - Math.min(...lifted)) / top;
  // Pull muted colours up to a clear tint; a true grey stays grey.
  const boost = saturation < 0.08 ? 1 : Math.max(1.15, Math.min(2.4, 0.58 / saturation));
  return lifted.map((v) => Math.round(Math.min(255, Math.max(0, top - (top - v) * boost)))) as Rgb;
}

/** Palette of RGBA pixel data (alpha ignored). */
export function paletteFromPixels(data: ArrayLike<number>): ArtworkPalette {
  const n = Math.floor(data.length / 4);
  const points: Vec[] = [];
  for (let i = 0; i < n; i++) points.push(toOpponent(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]));

  // Farthest-point seeding: deterministic, and small accents get a cluster of their own.
  const centers: Vec[] = [points[Math.floor(n / 2)] ?? [0, 0, 0]];
  const nearest = points.map((p) => dist2(p, centers[0]));
  while (centers.length < CLUSTERS) {
    let far = 0;
    for (let i = 1; i < n; i++) if (nearest[i] > nearest[far]) far = i;
    if (!(nearest[far] > 60)) break;
    centers.push(points[far]);
    for (let i = 0; i < n; i++) nearest[i] = Math.min(nearest[i], dist2(points[i], points[far]));
  }

  const sums = centers.map(() => [0, 0, 0, 0]);
  for (let pass = 0; pass < PASSES; pass++) {
    sums.forEach((s) => s.fill(0));
    const acc = centers.map(() => [0, 0, 0]);
    points.forEach((p, i) => {
      let best = 0;
      for (let k = 1; k < centers.length; k++) if (dist2(p, centers[k]) < dist2(p, centers[best])) best = k;
      const s = sums[best];
      s[0] += data[i * 4];
      s[1] += data[i * 4 + 1];
      s[2] += data[i * 4 + 2];
      s[3] += 1;
      acc[best][0] += p[0];
      acc[best][1] += p[1];
      acc[best][2] += p[2];
    });
    centers.forEach((_, k) => {
      const w = sums[k][3];
      if (w > 0) centers[k] = [acc[k][0] / w, acc[k][1] / w, acc[k][2] / w];
    });
  }

  const clusters = sums
    .filter((s) => s[3] > 0)
    .map((s) => {
      const rgb = [s[0] / s[3], s[1] / s[3], s[2] / s[3]].map(Math.round) as Rgb;
      const share = s[3] / n;
      const light = (rgb[0] + rgb[1] + rgb[2]) / 765;
      return { rgb, score: Math.sqrt(share) * (0.18 + chroma(rgb) * 1.6) * (0.35 + Math.min(1, light * 2)) };
    })
    .sort((a, b) => b.score - a.score);

  const picked: Rgb[] = [];
  for (const minGap of [52, 26, 0]) {
    for (const c of clusters) {
      if (picked.length === 4) break;
      const p = toOpponent(...c.rgb);
      if (!picked.includes(c.rgb) && picked.every((q) => Math.sqrt(dist2(p, toOpponent(...q))) >= minGap)) {
        picked.push(c.rgb);
      }
    }
  }
  // Covers with fewer colours: lighter and darker tones of what is there.
  for (let i = 0; picked.length < 4; i++) {
    const base = picked[i % Math.max(1, picked.length)] ?? [128, 128, 128];
    const k = i % 2 ? 0.6 : 1.45;
    picked.push(base.map((v) => Math.round(Math.min(255, v * k))) as Rgb);
  }
  return picked as ArtworkPalette;
}
