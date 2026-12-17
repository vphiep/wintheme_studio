import { create } from 'zustand';
import type {
  AmbientColorConfig,
  AmbientModePreset,
  ExtractedPalette,
} from './AmbientColorTypes.ts';
import {
  AMBIENT_COLOR_PRESETS,
  createDefaultPalette,
  DEFAULT_AMBIENT_COLOR_CONFIG,
  validateAmbientColorConfig,
} from './AmbientColorEngine.ts';

const LEGACY_AMBIENT_COLOR_STORAGE_KEY = 'wintheme.ambientColor.v1';
export const AMBIENT_COLOR_STORAGE_KEY = 'wintheme.ambientColor.v2';

function loadStoredAmbientConfig(): AmbientColorConfig {
  if (typeof window === 'undefined') return DEFAULT_AMBIENT_COLOR_CONFIG;
  try {
    const raw = window.localStorage.getItem(AMBIENT_COLOR_STORAGE_KEY);
    if (raw) {
      return validateAmbientColorConfig(
        JSON.parse(raw) as Partial<AmbientColorConfig>,
        DEFAULT_AMBIENT_COLOR_CONFIG
      );
    }
    // One-time migration from v1: preserve explicit custom user preferences while upgrading
    // untouched legacy 100% cyan youtube-ambient defaults to the calibrated neutral baseline.
    const legacyRaw = window.localStorage.getItem(LEGACY_AMBIENT_COLOR_STORAGE_KEY);
    if (!legacyRaw) return DEFAULT_AMBIENT_COLOR_CONFIG;
    const legacy = JSON.parse(legacyRaw) as Partial<AmbientColorConfig>;
    if (legacy.preset === 'custom') {
      const migrated = validateAmbientColorConfig(legacy, DEFAULT_AMBIENT_COLOR_CONFIG);
      persistAmbientConfig(migrated);
      return migrated;
    }
    const migrated = validateAmbientColorConfig(
      {
        enabled: legacy.enabled ?? DEFAULT_AMBIENT_COLOR_CONFIG.enabled,
        autoExtract: legacy.autoExtract ?? DEFAULT_AMBIENT_COLOR_CONFIG.autoExtract,
        quality: legacy.quality ?? DEFAULT_AMBIENT_COLOR_CONFIG.quality,
      },
      DEFAULT_AMBIENT_COLOR_CONFIG
    );
    persistAmbientConfig(migrated);
    return migrated;
  } catch {
    return DEFAULT_AMBIENT_COLOR_CONFIG;
  }
}

function persistAmbientConfig(config: AmbientColorConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AMBIENT_COLOR_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota / sandbox restrictions.
  }
}

export interface AmbientScopeEntry {
  source: string | null;
  targetPalette: ExtractedPalette;
  currentPalette: ExtractedPalette;
  previousPalette: ExtractedPalette;
  transitionStartedAt: number;
  transitionDurationMs: number;
}

interface AmbientColorStoreState {
  config: AmbientColorConfig;
  scopes: Record<string, AmbientScopeEntry>;

  setEnabled: (enabled: boolean) => void;
  setPreset: (preset: AmbientModePreset) => void;
  updateConfig: (patch: Partial<AmbientColorConfig>) => void;
  resetConfig: () => void;
  replaceStoredConfig: (config: Partial<AmbientColorConfig>) => void;

  setScopeSource: (scopeId: string, source: string | null) => void;
  setScopeTargetPalette: (
    scopeId: string,
    palette: ExtractedPalette,
    durationMs: number
  ) => void;
  updateScopeCurrentPalette: (scopeId: string, palette: ExtractedPalette) => void;
}

const DEFAULT_SCOPE_PALETTE = createDefaultPalette(DEFAULT_AMBIENT_COLOR_CONFIG, false);

export const useAmbientColorStore = create<AmbientColorStoreState>((set, get) => ({
  config: loadStoredAmbientConfig(),
  scopes: {},

  setEnabled: (enabled) => {
    const next = validateAmbientColorConfig({ ...get().config, enabled });
    persistAmbientConfig(next);
    set({ config: next });
  },

  setPreset: (preset) => {
    const cur = get().config;
    const presetPatch =
      preset === 'custom' ? { preset: 'custom' as const } : AMBIENT_COLOR_PRESETS[preset].patch;
    const next = validateAmbientColorConfig({
      ...cur,
      ...presetPatch,
      preset,
    });
    persistAmbientConfig(next);
    set({ config: next });
  },

  updateConfig: (patch) => {
    const cur = get().config;
    const next = validateAmbientColorConfig({
      ...cur,
      ...patch,
      manualColors: patch.manualColors
        ? { ...cur.manualColors, ...patch.manualColors }
        : cur.manualColors,
      preset: patch.preset ?? 'custom',
    });
    persistAmbientConfig(next);
    set({ config: next });
  },

  resetConfig: () => {
    persistAmbientConfig(DEFAULT_AMBIENT_COLOR_CONFIG);
    set({ config: DEFAULT_AMBIENT_COLOR_CONFIG });
  },

  replaceStoredConfig: (raw) => {
    const next = validateAmbientColorConfig({ ...get().config, ...raw });
    set({ config: next });
  },

  setScopeSource: (scopeId, source) => {
    const existing = get().scopes[scopeId];
    if (existing && existing.source === source) return;
    set((state) => ({
      scopes: {
        ...state.scopes,
        [scopeId]: existing
          ? { ...existing, source }
          : {
              source,
              targetPalette: DEFAULT_SCOPE_PALETTE,
              currentPalette: DEFAULT_SCOPE_PALETTE,
              previousPalette: DEFAULT_SCOPE_PALETTE,
              transitionStartedAt: 0,
              transitionDurationMs: state.config.transitionDurationMs,
            },
      },
    }));
  },

  setScopeTargetPalette: (scopeId, targetPalette, durationMs) => {
    const existing = get().scopes[scopeId];
    const previousPalette = existing?.currentPalette ?? DEFAULT_SCOPE_PALETTE;
    if (existing && existing.targetPalette.sourceKey === targetPalette.sourceKey) {
      return;
    }
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    set((state) => ({
      scopes: {
        ...state.scopes,
        [scopeId]: {
          source: existing?.source ?? null,
          targetPalette,
          currentPalette: previousPalette,
          previousPalette,
          transitionStartedAt: now,
          transitionDurationMs: Math.max(150, durationMs),
        },
      },
    }));
  },

  updateScopeCurrentPalette: (scopeId, currentPalette) => {
    const existing = get().scopes[scopeId];
    if (!existing) return;
    set((state) => ({
      scopes: {
        ...state.scopes,
        [scopeId]: {
          ...existing,
          currentPalette,
        },
      },
    }));
  },
}));
