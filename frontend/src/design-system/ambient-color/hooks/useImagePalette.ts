import { useEffect, useState } from 'react';
import { AmbientColorEngine, createDefaultPalette } from '../core/AmbientColorEngine';
import type { ExtractedPalette } from '../core/AmbientColorTypes';
import { useAmbientColorContext } from '../core/AmbientColorProvider';

export function useImagePalette(
  source: string | null | undefined,
  isLightSurface = false
): { palette: ExtractedPalette; loading: boolean } {
  const { config } = useAmbientColorContext();
  const [palette, setPalette] = useState<ExtractedPalette>(() =>
    createDefaultPalette(config, isLightSurface)
  );
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void AmbientColorEngine.resolvePaletteForSource(
      source,
      config,
      isLightSurface
    ).then((next) => {
      if (!cancelled) {
        setPalette(next);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    source,
    config.autoExtract,
    config.paletteSize,
    config.saturation,
    config.quality,
    config.manualColors.primary,
    config.manualColors.secondary,
    config.manualColors.accent,
    isLightSurface,
  ]);

  return { palette, loading };
}
