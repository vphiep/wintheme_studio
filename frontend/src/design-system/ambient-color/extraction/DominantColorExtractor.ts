import type { SampledPixel } from '../core/AmbientColorTypes.ts';
import { clusterSampledPixels, type ClusteredSwatch } from './ColorClustering.ts';
import { sampleImageSourcePixels } from './ImageSampling.ts';
import type { AmbientQualityProfile } from '../core/AmbientColorTypes.ts';

export function pickDominantFromSamples(
  samples: SampledPixel[],
  clusterCount = 5
): ClusteredSwatch[] {
  return clusterSampledPixels(samples, clusterCount);
}

export async function extractDominantSwatchesFromUrl(
  src: string,
  options: { clusterCount?: number; quality?: AmbientQualityProfile } = {}
): Promise<ClusteredSwatch[] | null> {
  const samples = await sampleImageSourcePixels(src, options.quality ?? 'high');
  if (!samples || samples.length === 0) return null;
  return pickDominantFromSamples(samples, options.clusterCount ?? 5);
}
