import type {
  AmbientQualityProfile,
  ExtractedPalette,
  SampledPixel,
} from '../core/AmbientColorTypes.ts';
import { buildHarmonicSwatches, shiftHue } from '../processing/ColorHarmony.ts';
import {
  clamp,
  hexToRgb,
  normalizeSwatchColor,
  relativeLuminance,
  rgbToHsl,
} from '../processing/ColorNormalizer.ts';
import {
  computeStableSourceKey,
  sampleImageSourcePixels,
} from './ImageSampling.ts';
import { pickDominantFromSamples } from './DominantColorExtractor.ts';

const MAX_CACHE_ENTRIES = 64;

export class PaletteCache {
  private cache = new Map<string, ExtractedPalette>();

  get(key: string): ExtractedPalette | undefined {
    const existing = this.cache.get(key);
    if (!existing) return undefined;
    // Refresh LRU order
    this.cache.delete(key);
    this.cache.set(key, existing);
    return existing;
  }

  set(key: string, palette: ExtractedPalette): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, palette);
  }

  clear(): void {
    this.cache.clear();
  }

  get size(): number {
    return this.cache.size;
  }
}

export function buildPaletteFromColors(params: {
  sourceKey: string;
  rawColors: string[];
  paletteSize?: number;
  isLightSurface?: boolean;
  saturationMultiplier?: number;
  averageLuminance?: number;
  isFallback?: boolean;
}): ExtractedPalette {
  const isLight = params.isLightSurface ?? false;
  const satMult = clamp(params.saturationMultiplier ?? 1, 0.5, 1.6);
  const count = Math.round(clamp(params.paletteSize ?? 4, 3, 5));

  const swatches = buildHarmonicSwatches(
    params.rawColors,
    count,
    isLight,
    satMult
  );

  const dominant = swatches[0];
  const primary = swatches[0];
  const secondary = swatches[1] ?? shiftHue(primary, 32, 0.04);
  const accent = swatches[2] ?? shiftHue(primary, -42, 0.08, 1.08);
  const muted = normalizeSwatchColor(
    shiftHue(swatches[3] ?? secondary, 12, isLight ? 0.08 : -0.1, 0.55),
    { isLightSurface: isLight, saturationMultiplier: 0.72 }
  );
  const background = normalizeSwatchColor(
    shiftHue(primary, 0, isLight ? 0.14 : -0.18, 0.7),
    { isLightSurface: isLight, saturationMultiplier: 0.85 }
  );

  const avgLum =
    params.averageLuminance ??
    swatches.reduce((sum, hex) => sum + relativeLuminance(hexToRgb(hex)), 0) /
      Math.max(1, swatches.length);

  return {
    sourceKey: params.sourceKey,
    dominant,
    primary,
    secondary,
    accent,
    muted,
    background,
    swatches,
    averageLuminance: avgLum,
    extractedAt: Date.now(),
    isFallback: params.isFallback,
  };
}

export function extractPaletteFromSampledPixels(
  samples: SampledPixel[],
  sourceKey: string,
  options: {
    paletteSize?: number;
    isLightSurface?: boolean;
    saturationMultiplier?: number;
  } = {}
): ExtractedPalette {
  const clusters = pickDominantFromSamples(samples, 5);

  // Pick most vibrant cluster for accent and strongest balanced cluster for primary
  const bySaturation = [...clusters].sort((a, b) => {
    const sa = rgbToHsl(a.rgb).s;
    const sb = rgbToHsl(b.rgb).s;
    return sb - sa;
  });

  const orderedRaw: string[] = [];
  if (clusters[0]) orderedRaw.push(clusters[0].hex);
  if (clusters[1]) orderedRaw.push(clusters[1].hex);
  if (bySaturation[0] && !orderedRaw.includes(bySaturation[0].hex)) {
    orderedRaw.push(bySaturation[0].hex);
  }
  for (const c of clusters) {
    if (!orderedRaw.includes(c.hex)) orderedRaw.push(c.hex);
  }

  let lumSum = 0;
  let wSum = 0;
  for (const px of samples) {
    lumSum += relativeLuminance(px) * px.weight;
    wSum += px.weight;
  }
  const avgLum = wSum > 0 ? lumSum / wSum : 0.35;

  return buildPaletteFromColors({
    sourceKey,
    rawColors: orderedRaw,
    paletteSize: options.paletteSize,
    isLightSurface: options.isLightSurface,
    saturationMultiplier: options.saturationMultiplier,
    averageLuminance: avgLum,
  });
}

const sharedPaletteCache = new PaletteCache();

export function getSharedPaletteCache(): PaletteCache {
  return sharedPaletteCache;
}

export async function extractPaletteFromImage(
  src: string,
  options: {
    paletteSize?: number;
    isLightSurface?: boolean;
    saturationMultiplier?: number;
    quality?: AmbientQualityProfile;
    fallbackColors?: string[];
  } = {}
): Promise<ExtractedPalette> {
  const key = computeStableSourceKey(src);
  const cacheKey = `${key}|n=${options.paletteSize ?? 4}|l=${
    options.isLightSurface ? 1 : 0
  }|s=${(options.saturationMultiplier ?? 1).toFixed(2)}`;

  const cached = sharedPaletteCache.get(cacheKey);
  if (cached) return cached;

  const samples = await sampleImageSourcePixels(src, options.quality ?? 'high');
  if (!samples || samples.length === 0) {
    const fallback = buildPaletteFromColors({
      sourceKey: cacheKey,
      rawColors: options.fallbackColors ?? ['#38BDF8', '#14B8A6', '#818CF8'],
      paletteSize: options.paletteSize,
      isLightSurface: options.isLightSurface,
      saturationMultiplier: options.saturationMultiplier,
      isFallback: true,
    });
    return fallback;
  }

  const extracted = extractPaletteFromSampledPixels(samples, cacheKey, options);
  sharedPaletteCache.set(cacheKey, extracted);
  return extracted;
}
