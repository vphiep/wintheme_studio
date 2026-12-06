import { useCallback, useMemo } from 'react';
import {
  AmbientColorEngine,
  createDefaultPalette,
} from '../core/AmbientColorEngine';
import { useAmbientColorContext } from '../core/AmbientColorProvider';
import { useAmbientColorStore } from '../core/AmbientColorStore';
import type {
  AmbientAudioLevels,
  AmbientColorConfig,
  AmbientModePreset,
  ExtractedPalette,
  ResolvedAmbientVisuals,
} from '../core/AmbientColorTypes';

export interface UseAmbientColorOptions {
  scopeId?: string;
  isLightSurface?: boolean;
  audio?: Partial<AmbientAudioLevels>;
}

export interface UseAmbientColorReturn {
  enabled: boolean;
  preset: AmbientModePreset;
  config: AmbientColorConfig;
  palette: ExtractedPalette;
  source: string | null;
  visuals: ResolvedAmbientVisuals;
  setSource: (source: string | null | undefined) => void;
  setEnabled: (enabled: boolean) => void;
  setPreset: (preset: AmbientModePreset) => void;
  updateConfig: (patch: Partial<AmbientColorConfig>) => void;
  resetConfig: () => void;
}

/**
 * Reusable hook exposing Dynamic Ambient Color controls, live interpolated palettes,
 * and LiquidGlassMaterial-compatible visuals for any desktop component.
 */
export function useAmbientColor(
  options: UseAmbientColorOptions = {}
): UseAmbientColorReturn {
  const scopeId = options.scopeId ?? 'dynamic-island';
  const isLightSurface = options.isLightSurface ?? false;

  const { config, setEnabled, setPreset, updateConfig, resetConfig } =
    useAmbientColorContext();
  const scopeEntry = useAmbientColorStore((s) => s.scopes[scopeId]);
  const setScopeSource = useAmbientColorStore((s) => s.setScopeSource);

  const palette = useMemo(
    () =>
      scopeEntry?.currentPalette ?? createDefaultPalette(config, isLightSurface),
    [scopeEntry?.currentPalette, config, isLightSurface]
  );

  const setSource = useCallback(
    (src: string | null | undefined) => {
      setScopeSource(scopeId, src ?? null);
    },
    [scopeId, setScopeSource]
  );

  const visuals = useMemo(
    () =>
      AmbientColorEngine.resolveVisuals({
        config,
        palette,
        isLightSurface,
        audio: options.audio,
      }),
    [
      config,
      palette,
      isLightSurface,
      options.audio?.bass,
      options.audio?.rms,
      options.audio?.treble,
      options.audio?.beat,
      options.audio?.playing,
    ]
  );

  return {
    enabled: config.enabled,
    preset: config.preset,
    config,
    palette,
    source: scopeEntry?.source ?? null,
    visuals,
    setSource,
    setEnabled,
    setPreset,
    updateConfig,
    resetConfig,
  };
}
