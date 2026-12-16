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
  type GlassMaterialInput,
  type LiquidGlassThemeConfig,
  type ResolvedLiquidGlass,
} from './LiquidGlassEngine';

export interface LiquidGlassContextValue {
  theme: LiquidGlassThemeConfig;
  setTheme: (patch: Partial<LiquidGlassThemeConfig>) => void;
  resetTheme: () => void;
  resolveMaterial: (input?: GlassMaterialInput) => ResolvedLiquidGlass;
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
    () => ({
      ...storeTheme,
      ...overrideTheme,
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
    }),
    [mergedTheme, setLiquidGlassTheme, resetLiquidGlassTheme]
  );

  // Sync root theme attributes cleanly with merged LiquidGlassThemeConfig appearance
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
  }, [mergedTheme.appearance, mergedTheme.desktopLuminance]);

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
    };
  }
  return ctx;
}

export function useResolvedGlassMaterial(input?: GlassMaterialInput): ResolvedLiquidGlass {
  const { resolveMaterial } = useLiquidGlass();
  return useMemo(() => resolveMaterial(input), [resolveMaterial, input]);
}
