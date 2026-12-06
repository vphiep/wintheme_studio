import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from 'react';
import { useMotionEngine } from '../../../animations/motion-provider';
import { useLiquidGlass } from '../../liquid-glass';
import {
  AmbientColorEngine,
  createDefaultPalette,
} from './AmbientColorEngine';
import {
  AMBIENT_COLOR_STORAGE_KEY,
  useAmbientColorStore,
} from './AmbientColorStore';
import type {
  AmbientColorConfig,
  AmbientModePreset,
} from './AmbientColorTypes';

interface AmbientColorContextValue {
  config: AmbientColorConfig;
  setEnabled: (enabled: boolean) => void;
  setPreset: (preset: AmbientModePreset) => void;
  updateConfig: (patch: Partial<AmbientColorConfig>) => void;
  resetConfig: () => void;
}

const AmbientColorContext = createContext<AmbientColorContextValue | null>(null);

export function AmbientColorProvider({ children }: { children: ReactNode }) {
  const { reducedMotion } = useMotionEngine();
  const { theme } = useLiquidGlass();
  const isLightSurface =
    theme.appearance === 'light' ||
    (theme.appearance === 'adaptive' && theme.desktopLuminance > 0.56);

  const config = useAmbientColorStore((s) => s.config);
  const scopes = useAmbientColorStore((s) => s.scopes);
  const setEnabled = useAmbientColorStore((s) => s.setEnabled);
  const setPreset = useAmbientColorStore((s) => s.setPreset);
  const updateConfig = useAmbientColorStore((s) => s.updateConfig);
  const resetConfig = useAmbientColorStore((s) => s.resetConfig);
  const replaceStoredConfig = useAmbientColorStore((s) => s.replaceStoredConfig);
  const setScopeTargetPalette = useAmbientColorStore((s) => s.setScopeTargetPalette);
  const updateScopeCurrentPalette = useAmbientColorStore(
    (s) => s.updateScopeCurrentPalette
  );

  // Sync persisted preferences across multi-window WebViews & restarts
  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== AMBIENT_COLOR_STORAGE_KEY || !ev.newValue) return;
      try {
        replaceStoredConfig(JSON.parse(ev.newValue) as Partial<AmbientColorConfig>);
      } catch {
        // Ignore malformed external storage payloads.
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [replaceStoredConfig]);

  // Extract palettes (debounced & cached) whenever scope sources or palette settings change
  const scopeSourceSignature = Object.entries(scopes)
    .map(([id, s]) => `${id}=${s.source ?? ''}`)
    .join('|');

  useEffect(() => {
    const scopeIds = Object.keys(useAmbientColorStore.getState().scopes);
    if (scopeIds.length === 0) return;

    let cancelled = false;
    const debounceId = window.setTimeout(() => {
      const state = useAmbientColorStore.getState();
      const duration = reducedMotion ? 160 : state.config.transitionDurationMs;

      for (const scopeId of Object.keys(state.scopes)) {
        const entry = state.scopes[scopeId];
        void AmbientColorEngine.resolvePaletteForSource(
          entry.source,
          state.config,
          isLightSurface
        ).then((resolvedPalette) => {
          if (!cancelled) {
            setScopeTargetPalette(scopeId, resolvedPalette, duration);
          }
        });
      }
    }, 45);

    return () => {
      cancelled = true;
      window.clearTimeout(debounceId);
    };
  }, [
    scopeSourceSignature,
    config.enabled,
    config.autoExtract,
    config.paletteSize,
    config.saturation,
    config.quality,
    config.manualColors.primary,
    config.manualColors.secondary,
    config.manualColors.accent,
    config.transitionDurationMs,
    isLightSurface,
    reducedMotion,
    setScopeTargetPalette,
  ]);

  // Single shared interruptible animation driver active ONLY while a transition is running
  const rafRef = useRef<number | null>(null);
  const transitionSignature = Object.entries(scopes)
    .map(([id, s]) => `${id}:${s.transitionStartedAt}:${s.targetPalette.sourceKey}`)
    .join('|');

  useEffect(() => {
    const step = (now: number) => {
      const currentScopes = useAmbientColorStore.getState().scopes;
      let anyPending = false;

      for (const [scopeId, entry] of Object.entries(currentScopes)) {
        if (entry.transitionStartedAt <= 0) continue;
        if (entry.currentPalette.sourceKey === entry.targetPalette.sourceKey) {
          continue;
        }
        const elapsed = Math.max(0, now - entry.transitionStartedAt);
        const progress = Math.min(1, elapsed / Math.max(120, entry.transitionDurationMs));
        const nextPalette =
          progress >= 1
            ? entry.targetPalette
            : AmbientColorEngine.interpolate(
                entry.previousPalette,
                entry.targetPalette,
                progress
              );
        updateScopeCurrentPalette(scopeId, nextPalette);
        if (progress < 1) {
          anyPending = true;
        }
      }

      if (anyPending) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };

    const hasPending = Object.values(useAmbientColorStore.getState().scopes).some(
      (s) =>
        s.transitionStartedAt > 0 &&
        s.currentPalette.sourceKey !== s.targetPalette.sourceKey
    );

    if (hasPending && rafRef.current === null) {
      rafRef.current = requestAnimationFrame(step);
    }

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [transitionSignature, updateScopeCurrentPalette]);

  // Seed default 'dynamic-island' scope once so Studio Lighting Panel previews immediately
  useEffect(() => {
    const state = useAmbientColorStore.getState();
    if (!state.scopes['dynamic-island']) {
      state.setScopeSource('dynamic-island', null);
      state.setScopeTargetPalette(
        'dynamic-island',
        createDefaultPalette(state.config, isLightSurface),
        150
      );
    }
  }, [isLightSurface]);

  return (
    <AmbientColorContext.Provider
      value={{
        config,
        setEnabled,
        setPreset,
        updateConfig,
        resetConfig,
      }}
    >
      {children}
    </AmbientColorContext.Provider>
  );
}

export function useAmbientColorContext(): AmbientColorContextValue {
  const ctx = useContext(AmbientColorContext);
  const config = useAmbientColorStore((s) => s.config);
  const setEnabled = useAmbientColorStore((s) => s.setEnabled);
  const setPreset = useAmbientColorStore((s) => s.setPreset);
  const updateConfig = useAmbientColorStore((s) => s.updateConfig);
  const resetConfig = useAmbientColorStore((s) => s.resetConfig);

  if (ctx) return ctx;
  return {
    config,
    setEnabled,
    setPreset,
    updateConfig,
    resetConfig,
  };
}
