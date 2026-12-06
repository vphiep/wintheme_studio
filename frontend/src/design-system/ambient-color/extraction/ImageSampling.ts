import type { AmbientQualityProfile, SampledPixel } from '../core/AmbientColorTypes.ts';
import { relativeLuminance } from '../processing/ColorNormalizer.ts';

export function computeStableSourceKey(src: string): string {
  const trimmed = src.trim();
  if (trimmed.length <= 140 && !trimmed.startsWith('data:')) {
    return trimmed;
  }
  // Fast FNV-1a 64-bit-like dual 32-bit hash for long data URLs
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const step = Math.max(1, Math.floor(trimmed.length / 512));
  for (let i = 0; i < trimmed.length; i += step) {
    const code = trimmed.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `hash:${trimmed.length}:${(h1 >>> 0).toString(16)}-${(h2 >>> 0).toString(16)}`;
}

export function isRemoteCrossOriginUrl(src: string): boolean {
  if (typeof window === 'undefined') return false;
  if (src.startsWith('data:') || src.startsWith('blob:') || src.startsWith('/')) {
    return false;
  }
  try {
    const parsed = new URL(src, window.location.href);
    return parsed.origin !== window.location.origin;
  } catch {
    return false;
  }
}

function loadHtmlImage(src: string, useAnonymousCors: boolean): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);

  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;

    const finish = (value: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      img.onload = null;
      img.onerror = null;
      resolve(value);
    };

    const timer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => finish(null), 4500)
        : undefined;

    if (useAnonymousCors) {
      img.crossOrigin = 'anonymous';
    }
    img.decoding = 'async';

    img.onload = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      finish(img);
    };
    img.onerror = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      finish(null);
    };

    img.src = src;
  });
}

export function sampleImageDataRgba(
  data: Uint8ClampedArray,
  stride = 1
): SampledPixel[] {
  const usable: SampledPixel[] = [];
  const fallback: SampledPixel[] = [];
  const inc = Math.max(1, stride) * 4;

  for (let i = 0; i + 3 < data.length; i += inc) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];

    // Skip transparent pixels
    if (a < 96) continue;

    const lum = relativeLuminance({ r, g, b });
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = (max - min) / 255;

    // Weight slightly toward colorful, non-flat mid-tones
    const weight = 0.4 + chroma * 1.8;

    // Ignore near-black and near-white extremes for primary clustering
    if (lum > 0.045 && lum < 0.94) {
      usable.push({ r, g, b, weight });
    } else {
      fallback.push({ r, g, b, weight: Math.max(0.25, weight * 0.5) });
    }
  }

  return usable.length > 0 ? usable : fallback;
}

/**
 * Safely decodes an image source on a tiny offscreen canvas, respecting CORS boundaries.
 */
export async function sampleImageSourcePixels(
  src: string,
  quality: AmbientQualityProfile = 'high'
): Promise<SampledPixel[] | null> {
  if (!src || typeof document === 'undefined') return null;

  const isRemote = isRemoteCrossOriginUrl(src);
  const img = await loadHtmlImage(src, isRemote);
  if (!img || img.naturalWidth === 0 || img.naturalHeight === 0) {
    return null;
  }

  const targetSize = quality === 'low' ? 24 : 40;
  const canvas = document.createElement('canvas');
  canvas.width = targetSize;
  canvas.height = targetSize;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  try {
    ctx.drawImage(img, 0, 0, targetSize, targetSize);
    const imageData = ctx.getImageData(0, 0, targetSize, targetSize);
    const samples = sampleImageDataRgba(imageData.data, 1);
    return samples.length > 0 ? samples : null;
  } catch {
    // Gracefully fail without throwing when remote canvas is tainted by CORS
    return null;
  }
}
