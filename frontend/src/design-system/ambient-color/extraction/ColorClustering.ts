import type { RgbColor, SampledPixel } from '../core/AmbientColorTypes.ts';
import { rgbToHex, rgbToHsl } from '../processing/ColorNormalizer.ts';

export interface ClusteredSwatch {
  hex: string;
  rgb: RgbColor;
  score: number;
  populationWeight: number;
}

function colorDistanceSq(a: RgbColor, b: RgbColor): number {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return dr * dr + dg * dg + db * db;
}

/**
 * Deterministic k-means color quantization weighted by chroma & pixel population.
 * Never picks random centroids, guaranteeing repeatable cached palettes.
 */
export function clusterSampledPixels(
  pixels: SampledPixel[],
  clusterCount = 5
): ClusteredSwatch[] {
  if (pixels.length === 0) return [];
  const k = Math.max(1, Math.min(clusterCount, pixels.length));

  // Deterministic farthest-first centroid initialization
  const centroids: RgbColor[] = [{ r: pixels[0].r, g: pixels[0].g, b: pixels[0].b }];
  while (centroids.length < k) {
    let bestPixel = pixels[0];
    let bestMinDist = -1;

    for (let i = 0; i < pixels.length; i++) {
      const px = pixels[i];
      let minDist = Infinity;
      for (let c = 0; c < centroids.length; c++) {
        const d = colorDistanceSq(px, centroids[c]);
        if (d < minDist) minDist = d;
      }
      const weightedDist = minDist * (0.7 + px.weight * 0.3);
      if (weightedDist > bestMinDist) {
        bestMinDist = weightedDist;
        bestPixel = px;
      }
    }

    centroids.push({ r: bestPixel.r, g: bestPixel.g, b: bestPixel.b });
  }

  // Run 6 lightweight k-means iterations
  const sumsR = new Float64Array(k);
  const sumsG = new Float64Array(k);
  const sumsB = new Float64Array(k);
  const weights = new Float64Array(k);

  for (let iter = 0; iter < 6; iter++) {
    sumsR.fill(0);
    sumsG.fill(0);
    sumsB.fill(0);
    weights.fill(0);

    for (let i = 0; i < pixels.length; i++) {
      const px = pixels[i];
      let nearest = 0;
      let minD = Infinity;
      for (let c = 0; c < k; c++) {
        const d = colorDistanceSq(px, centroids[c]);
        if (d < minD) {
          minD = d;
          nearest = c;
        }
      }
      sumsR[nearest] += px.r * px.weight;
      sumsG[nearest] += px.g * px.weight;
      sumsB[nearest] += px.b * px.weight;
      weights[nearest] += px.weight;
    }

    for (let c = 0; c < k; c++) {
      if (weights[c] > 0) {
        centroids[c] = {
          r: Math.round(sumsR[c] / weights[c]),
          g: Math.round(sumsG[c] / weights[c]),
          b: Math.round(sumsB[c] / weights[c]),
        };
      }
    }
  }

  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;
  const results: ClusteredSwatch[] = [];

  for (let c = 0; c < k; c++) {
    if (weights[c] <= 0) continue;
    const rgb = centroids[c];
    const hsl = rgbToHsl(rgb);
    const popFraction = weights[c] / totalWeight;
    // Reward vibrant mid-lightness colors alongside population share
    const vibScore =
      popFraction * 0.55 +
      hsl.s * 0.35 +
      (1 - Math.abs(hsl.l - 0.5) * 1.4) * 0.1;

    results.push({
      hex: rgbToHex(rgb),
      rgb,
      score: vibScore,
      populationWeight: popFraction,
    });
  }

  results.sort((a, b) => b.score - a.score);
  return results;
}
