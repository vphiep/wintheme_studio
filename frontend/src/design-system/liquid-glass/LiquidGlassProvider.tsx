import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from 'react';
import { useAppStore } from '../../stores/useAppStore';
import {
  DEFAULT_LIQUID_GLASS_THEME,
  LiquidGlassEngine,
  normalizeLiquidGlassTheme,
  type GlassMaterialInput,
  type LiquidGlassMaterial,
  type LiquidGlassThemeConfig,
  type ResolvedLiquidGlass,
} from './LiquidGlassEngine';
import { GLASS_ROLE_PRESETS, type GlassSurfaceRole } from './glass-presets';
import type { LensMaterialEnvironment, LensParams } from './liquidGlassLens';

export interface LiquidGlassContextValue {
  theme: LiquidGlassThemeConfig;
  setTheme: (patch: Partial<LiquidGlassThemeConfig>) => void;
  resetTheme: () => void;
  resolveMaterial: (input?: GlassMaterialInput) => ResolvedLiquidGlass;
  resolveDescriptor: (input?: GlassMaterialInput) => LiquidGlassMaterial;
  resolveWebGLParams: (
    material: LiquidGlassMaterial,
    env: LensMaterialEnvironment,
    shortSidePx: number
  ) => LensParams;
}

const LiquidGlassContext = createContext<LiquidGlassContextValue | null>(null);

export function LiquidGlassProvider({
  children,
  overrideTheme,
}: {
  children: ReactNode;
  overrideTheme?: Partial<LiquidGlassThemeConfig>;
}) {
  const storeTheme = useAppStore((s) => s.liquidGlassTheme);
  const setLiquidGlassTheme = useAppStore((s) => s.setLiquidGlassTheme);
  const resetLiquidGlassTheme = useAppStore((s) => s.resetLiquidGlassTheme);

  // Sync LiquidGlassThemeConfig updates across Tauri multi-window WebViews.
  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== 'wintheme.liquidGlassTheme.v1' || !ev.newValue) return;
      try {
        const parsed = JSON.parse(ev.newValue) as Partial<LiquidGlassThemeConfig>;
        setLiquidGlassTheme(parsed);
      } catch {
        // Ignore malformed external storage updates.
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [setLiquidGlassTheme]);

  const mergedTheme = useMemo<LiquidGlassThemeConfig>(
    () =>
      normalizeLiquidGlassTheme({
        ...storeTheme,
        ...overrideTheme,
        environmentAdaptation: {
          ...storeTheme.environmentAdaptation,
          ...overrideTheme?.environmentAdaptation,
        },
        globalOverrides: {
          ...storeTheme.globalOverrides,
          ...overrideTheme?.globalOverrides,
        },
      }),
    [storeTheme, overrideTheme]
  );

  const value = useMemo<LiquidGlassContextValue>(
    () => ({
      theme: mergedTheme,
      setTheme: setLiquidGlassTheme,
      resetTheme: resetLiquidGlassTheme,
      resolveMaterial: (input) => LiquidGlassEngine.resolve(input, mergedTheme),
      resolveDescriptor: (input) => LiquidGlassEngine.resolveDescriptor(input, mergedTheme),
      resolveWebGLParams: (material, env, shortSidePx) =>
        LiquidGlassEngine.resolveWebGLParams(material, env, shortSidePx),
    }),
    [mergedTheme, setLiquidGlassTheme, resetLiquidGlassTheme]
  );

  // Sync root theme attributes & global material tokens so all subscribed surfaces stay coherent.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const effective =
      mergedTheme.appearance === 'adaptive'
        ? mergedTheme.desktopLuminance > 0.54
          ? 'light'
          : 'dark'
        : mergedTheme.appearance;
    root.dataset.appearance = effective;
    root.dataset.glassFamily = mergedTheme.materialFamily;
    root.style.setProperty('--lg-material-family', mergedTheme.materialFamily);
    root.style.setProperty('--lg-material-intensity', String(mergedTheme.materialIntensity));
    root.style.setProperty('--lg-blur-intensity', String(mergedTheme.blurIntensity));
    root.style.setProperty('--lg-specular-intensity', String(mergedTheme.specularIntensity));
    root.style.setProperty('--lg-refraction-intensity', String(mergedTheme.refractionIntensity));
    root.style.setProperty('--lg-depth-intensity', String(mergedTheme.depthIntensity));
    root.style.setProperty('--lg-glass-tint', mergedTheme.glassTint);
    root.style.setProperty('--lg-tint-strength', String(mergedTheme.tintStrength));
  }, [mergedTheme]);

  return createElement(LiquidGlassContext.Provider, { value }, children);
}

export function useLiquidGlass(): LiquidGlassContextValue {
  const ctx = useContext(LiquidGlassContext);
  if (!ctx) {
    return {
      theme: DEFAULT_LIQUID_GLASS_THEME,
      setTheme: () => {},
      resetTheme: () => {},
      resolveMaterial: (input) =>
        LiquidGlassEngine.resolve(input, DEFAULT_LIQUID_GLASS_THEME),
      resolveDescriptor: (input) =>
        LiquidGlassEngine.resolveDescriptor(input, DEFAULT_LIQUID_GLASS_THEME),
      resolveWebGLParams: (material, env, shortSidePx) =>
        LiquidGlassEngine.resolveWebGLParams(material, env, shortSidePx),
    };
  }
  return ctx;
}

export function useResolvedGlassMaterial(input?: GlassMaterialInput): ResolvedLiquidGlass {
  const { resolveMaterial } = useLiquidGlass();
  return useMemo(() => resolveMaterial(input), [resolveMaterial, input]);
}

export interface UseGlassSurfaceOptions {
  role: GlassSurfaceRole;
  preset?: Extract<GlassMaterialInput, object>['preset'];
  family?: Extract<GlassMaterialInput, object>['family'];
  lockFamily?: boolean;
  appearance?: Extract<GlassMaterialInput, object>['appearance'];
  borderRadius?: number;
  tint?: string;
  tintStrength?: number;
  shadowIntensity?: number;
  backgroundLuminance?: number;
  backgroundColor?: string;
  /** True when rendered inside a transparent desktop overlay HWND (honest fallback behavior). */
  isDesktopOverlay?: boolean;
}

/**
 * Resolves a role-based Liquid Glass surface from the single shared `LiquidGlassEngine` without
 * component-level duplicated opacity/highlight/border overrides. Global theme properties
 * (`materialFamily`, `glassTint`, `materialIntensity`, `blurIntensity`, `specularIntensity`,
 * `depthIntensity`, `performanceQuality`) propagate automatically.
 */
export function useGlassSurface(options: UseGlassSurfaceOptions): ResolvedLiquidGlass {
  const { resolveMaterial } = useLiquidGlass();
  const rolePreset = GLASS_ROLE_PRESETS[options.role];

  return useMemo(
    () =>
      resolveMaterial({
        preset: options.preset ?? rolePreset.variant,
        ...(options.family ? { family: options.family } : {}),
        ...(options.lockFamily ? { lockFamily: true } : {}),
        ...(options.appearance ? { appearance: options.appearance } : {}),
        borderRadius: options.borderRadius ?? rolePreset.radiusPx,
        shadowIntensity: options.shadowIntensity ?? rolePreset.shadowIntensity,
        ...(options.tint ? { tint: options.tint } : {}),
        ...(options.tintStrength !== undefined ? { tintStrength: options.tintStrength } : {}),
        ...(options.backgroundLuminance !== undefined
          ? { backgroundLuminance: options.backgroundLuminance }
          : {}),
        ...(options.backgroundColor ? { backgroundColor: options.backgroundColor } : {}),
        canSampleBackdrop: !options.isDesktopOverlay,
      }),
    [
      resolveMaterial,
      rolePreset.variant,
      rolePreset.radiusPx,
      rolePreset.shadowIntensity,
      options.preset,
      options.family,
      options.lockFamily,
      options.appearance,
      options.borderRadius,
      options.shadowIntensity,
      options.tint,
      options.tintStrength,
      options.backgroundLuminance,
      options.backgroundColor,
      options.isDesktopOverlay,
    ]
  );
}
