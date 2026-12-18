import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { create } from 'zustand';
import {
  DEFAULT_LIQUID_GLASS_THEME,
  normalizeLiquidGlassTheme,
  type LiquidGlassThemeConfig,
} from '../design-system/liquid-glass/LiquidGlassEngine';
import {
  createLiquidGlassSyncWatermark,
  shouldAcceptRemoteThemeSync,
  type LiquidGlassSyncMessage,
} from '../design-system/liquid-glass/materialQuickAdjust';
import { acceptNewestIslandState } from '../media/playbackTimelineStore';
import { isTauriRuntime, tauriClient } from '../services/tauriClient';
import { createPatchReconciler } from './patchReconciler';
import type {
  AppPreferences,
  CurrentAppearanceSnapshot,
  NavSection,
  SystemDiagnostics,
  ThemeMode,
} from '../types/settings';
import type {
  DisplayBounds,
  DynamicIslandConfig,
  DynamicIslandMode,
  DynamicIslandState,
  LightingStudioConfig,
  LiquidGlassWorkspace,
  MediaSessionInfo,
} from '../types/liquidGlass';
import { MUSIC_LIBRARY_ENABLED } from '../constants/features';

interface AppStoreState {
  activeNav: NavSection;
  loading: boolean;
  busyAction: string | null;
  errorBanner: string | null;
  toastMessage: string | null;
  diagnostics: SystemDiagnostics | null;
  appearance: CurrentAppearanceSnapshot | null;
  preferences: AppPreferences | null;
  workspace: LiquidGlassWorkspace | null;
  islandState: DynamicIslandState | null;
  displays: DisplayBounds[];
  liquidGlassTheme: LiquidGlassThemeConfig;
  requestedIslandTab: 'stage' | 'lighting' | null;

  setActiveNav: (nav: NavSection) => void;
  setRequestedIslandTab: (tab: 'stage' | 'lighting' | null) => void;
  clearError: () => void;
  clearToast: () => void;
  bootstrap: () => Promise<void>;
  setThemeMode: (mode: ThemeMode) => Promise<void>;
  savePreferences: (prefs: AppPreferences) => Promise<void>;
  /** Sends a partial lighting change; the backend merges it and broadcasts the result. */
  updateLighting: (patch: Partial<LightingStudioConfig>) => Promise<void>;
  /** Replaces local copies with the backend's authoritative objects (from events). */
  applyBackendWorkspace: (workspace: LiquidGlassWorkspace) => void;
  setIslandMode: (mode: DynamicIslandMode) => Promise<void>;
  updateIslandConfig: (config: DynamicIslandConfig) => Promise<void>;
  pushIslandNotification: (title: string, body: string) => Promise<void>;
  dismissIslandNotification: (notificationId?: string | null) => Promise<void>;
  updateIslandMedia: (media: MediaSessionInfo) => Promise<void>;
  controlMediaSession: (action: 'play' | 'pause' | 'toggle' | 'next' | 'previous') => Promise<void>;
  seekMediaSession: (positionSeconds: number) => Promise<boolean>;
  selectMediaSession: (sessionId: string | null) => Promise<void>;
  setSystemVolume: (percent: number) => Promise<void>;
  setSystemMute: (muted: boolean) => Promise<void>;
  setSystemBrightness: (percent: number) => Promise<void>;
  setLiquidGlassTheme: (patch: Partial<LiquidGlassThemeConfig>) => void;
  /** Live in-memory preview update across WebViews via BroadcastChannel (zero localStorage/IPC writes). */
  previewLiquidGlassTheme: (patch: Partial<LiquidGlassThemeConfig>) => void;
  /** Applies an incoming remote theme sync without re-broadcasting or rewriting storage. */
  applyRemoteLiquidGlassTheme: (next: LiquidGlassThemeConfig) => void;
  resetLiquidGlassTheme: () => void;
}

const LG_THEME_STORAGE_KEY = 'wintheme.liquidGlassTheme.v1';
const LG_THEME_META_STORAGE_KEY = 'wintheme.liquidGlassTheme.meta.v1';
const LG_THEME_CHANNEL_NAME = 'wintheme.liquidGlassTheme.v1';
const LG_WINDOW_SENDER_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `win-${Math.random().toString(36).slice(2)}`;

let sharedThemeChannel: BroadcastChannel | null = null;
let localThemeSeq = 0;

function loadStoredThemeMeta(): { commitVersion: number; lastCommitAtMs: number } {
  if (typeof window === 'undefined') return { commitVersion: 0, lastCommitAtMs: 0 };
  try {
    const raw = window.localStorage.getItem(LG_THEME_META_STORAGE_KEY);
    if (!raw) return { commitVersion: 0, lastCommitAtMs: 0 };
    const parsed = JSON.parse(raw) as { commitVersion?: number; lastCommitAtMs?: number };
    return {
      commitVersion:
        typeof parsed.commitVersion === 'number' && Number.isFinite(parsed.commitVersion)
          ? Math.max(0, Math.floor(parsed.commitVersion))
          : 0,
      lastCommitAtMs:
        typeof parsed.lastCommitAtMs === 'number' && Number.isFinite(parsed.lastCommitAtMs)
          ? Math.max(0, parsed.lastCommitAtMs)
          : 0,
    };
  } catch {
    return { commitVersion: 0, lastCommitAtMs: 0 };
  }
}

function persistThemeMeta(commitVersion: number, lastCommitAtMs: number) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      LG_THEME_META_STORAGE_KEY,
      JSON.stringify({ commitVersion, lastCommitAtMs })
    );
  } catch {
    // Ignore storage quota errors
  }
}

const initialMeta = loadStoredThemeMeta();
const localSyncWatermark = createLiquidGlassSyncWatermark(
  initialMeta.commitVersion,
  initialMeta.lastCommitAtMs
);

function broadcastLiquidGlassTheme(kind: 'preview' | 'commit', theme: LiquidGlassThemeConfig) {
  const sentAtMs = Date.now();
  localThemeSeq += 1;
  if (kind === 'commit') {
    const storedMeta = loadStoredThemeMeta();
    const nextVersion = Math.max(localSyncWatermark.commitVersion, storedMeta.commitVersion) + 1;
    localSyncWatermark.commitVersion = nextVersion;
    localSyncWatermark.lastCommitAtMs = sentAtMs;
    localSyncWatermark.lastPreviewSeqBySender = {};
    persistThemeMeta(nextVersion, sentAtMs);
  }
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    if (!sharedThemeChannel) {
      sharedThemeChannel = new BroadcastChannel(LG_THEME_CHANNEL_NAME);
    }
    const payload: LiquidGlassSyncMessage = {
      sender: LG_WINDOW_SENDER_ID,
      kind,
      commitVersion: localSyncWatermark.commitVersion,
      seq: localThemeSeq,
      sentAtMs,
      theme,
    };
    sharedThemeChannel.postMessage(payload);
  } catch {
    // Ignore channel errors in restricted contexts
  }
}

export function acceptIncomingLiquidGlassBroadcast(
  msg: Partial<LiquidGlassSyncMessage> | null | undefined
): LiquidGlassThemeConfig | null {
  if (!shouldAcceptRemoteThemeSync(msg, localSyncWatermark, LG_WINDOW_SENDER_ID)) {
    return null;
  }
  return normalizeLiquidGlassTheme(msg!.theme);
}

export function acceptIncomingLiquidGlassStorage(
  rawJson: string
): LiquidGlassThemeConfig | null {
  try {
    const parsed = JSON.parse(rawJson) as Partial<LiquidGlassThemeConfig>;
    const meta = loadStoredThemeMeta();
    const nextVersion = Math.max(localSyncWatermark.commitVersion, meta.commitVersion);
    localSyncWatermark.commitVersion = nextVersion;
    localSyncWatermark.lastCommitAtMs = Math.max(
      localSyncWatermark.lastCommitAtMs,
      meta.lastCommitAtMs || Date.now()
    );
    localSyncWatermark.lastPreviewSeqBySender = {};
    return normalizeLiquidGlassTheme(parsed);
  } catch {
    return null;
  }
}

export function getLiquidGlassSenderId(): string {
  return LG_WINDOW_SENDER_ID;
}

function loadStoredLiquidGlassTheme(): LiquidGlassThemeConfig {
  if (typeof window === 'undefined') return DEFAULT_LIQUID_GLASS_THEME;
  try {
    const raw = window.localStorage.getItem(LG_THEME_STORAGE_KEY);
    if (!raw) return DEFAULT_LIQUID_GLASS_THEME;
    const parsed = JSON.parse(raw) as Partial<LiquidGlassThemeConfig>;
    return normalizeLiquidGlassTheme(parsed);
  } catch {
    return DEFAULT_LIQUID_GLASS_THEME;
  }
}

function persistLiquidGlassTheme(cfg: LiquidGlassThemeConfig) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LG_THEME_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore storage quota errors
  }
}

// Lighting patches sent from this window whose responses have not arrived yet.
const pendingLighting = createPatchReconciler<LightingStudioConfig>();

function formatError(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'message' in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

export function normalizeNavSection(
  section?: string | null,
  tab?: string | null
): NavSection {
  if (tab === 'lighting') return 'lighting';
  switch (section) {
    case 'home':
    case 'appearance':
    case 'lighting':
    case 'library':
      // Hidden for now: a saved 'library' section falls back to Home.
      return MUSIC_LIBRARY_ENABLED ? section : 'home';
    case 'media':
    case 'behavior':
    case 'preferences':
    case 'glass-lab':
      return section;
    case 'settings':
      return 'preferences';
    case 'dynamic-island':
      return 'appearance';
    default:
      return 'home';
  }
}

export const useAppStore = create<AppStoreState>((set, get) => ({
  activeNav: 'home',
  loading: true,
  busyAction: null,
  errorBanner: null,
  toastMessage: null,
  diagnostics: null,
  appearance: null,
  preferences: null,
  workspace: null,
  islandState: null,
  displays: [],
  liquidGlassTheme: loadStoredLiquidGlassTheme(),
  requestedIslandTab: null,

  setActiveNav: (activeNav) => set({ activeNav }),
  setRequestedIslandTab: (requestedIslandTab) => set({ requestedIslandTab }),
  clearError: () => set({ errorBanner: null }),
  clearToast: () => set({ toastMessage: null }),

  bootstrap: async () => {
    set({ loading: true, errorBanner: null });
    try {
      const [diagnostics, appearance, preferences, workspace, islandState, displays] =
        await Promise.all([
          tauriClient.getSystemDiagnostics(),
          tauriClient.getCurrentAppearance(),
          tauriClient.getPreferences(),
          tauriClient.getLiquidGlassWorkspace(),
          tauriClient.getIslandState(),
          tauriClient.listDisplayBounds(),
        ]);
      set({
        diagnostics,
        appearance,
        preferences,
        workspace,
        islandState: acceptNewestIslandState(get().islandState, islandState),
        displays,
        loading: false,
      });
    } catch (err) {
      set({ loading: false, errorBanner: formatError(err) });
    }
  },

  setThemeMode: async (mode) => {
    try {
      const appearance = await tauriClient.setThemeMode({ app_mode: mode, system_mode: mode });
      set({ appearance });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  savePreferences: async (prefs) => {
    try {
      const preferences = await tauriClient.savePreferences(prefs);
      set({ preferences, toastMessage: 'Preferences saved.' });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  updateLighting: async (patch) => {
    const current = get().workspace;
    if (current) {
      set({ workspace: { ...current, lighting: { ...current.lighting, ...patch } } });
    }
    const id = pendingLighting.begin(patch);
    try {
      const saved = await tauriClient.updateLightingConfig(patch);
      pendingLighting.end(id);
      get().applyBackendWorkspace(saved);
    } catch (err) {
      pendingLighting.end(id);
      set({ errorBanner: formatError(err) });
      // Roll the optimistic value back to what the backend actually holds.
      void tauriClient
        .getLiquidGlassWorkspace()
        .then((ws) => get().applyBackendWorkspace(ws))
        .catch(() => undefined);
    }
  },

  applyBackendWorkspace: (workspace) => {
    set({
      workspace: { ...workspace, lighting: pendingLighting.overlay(workspace.lighting) },
    });
  },

  setIslandMode: async (mode) => {
    try {
      const islandState = await tauriClient.setIslandMode(mode);
      set({ islandState: acceptNewestIslandState(get().islandState, islandState) });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  updateIslandConfig: async (config) => {
    try {
      const islandState = await tauriClient.updateIslandConfig(config);
      const ws = get().workspace;
      set({
        islandState: acceptNewestIslandState(get().islandState, islandState),
        workspace: ws ? { ...ws, island: config } : ws,
        toastMessage: config.enabled && config.overlay_window_open
          ? 'Dynamic Island floating overlay active.'
          : 'Dynamic Island settings saved.',
      });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  pushIslandNotification: async (title, body) => {
    try {
      const islandState = await tauriClient.pushIslandNotification(title, body);
      set({ islandState: acceptNewestIslandState(get().islandState, islandState) });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  dismissIslandNotification: async (notificationId) => {
    try {
      const islandState = await tauriClient.dismissIslandNotification(notificationId);
      set({ islandState: acceptNewestIslandState(get().islandState, islandState) });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  updateIslandMedia: async (media) => {
    try {
      const islandState = await tauriClient.updateIslandMedia(media);
      set({ islandState: acceptNewestIslandState(get().islandState, islandState) });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  controlMediaSession: async (action) => {
    try {
      const islandState = await tauriClient.controlMediaSession(action);
      set({ islandState: acceptNewestIslandState(get().islandState, islandState) });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  seekMediaSession: async (positionSeconds) => {
    try {
      const islandState = await tauriClient.seekMediaSession(positionSeconds);
      set({ islandState: acceptNewestIslandState(get().islandState, islandState) });
      return true;
    } catch {
      return false;
    }
  },

  selectMediaSession: async (sessionId) => {
    try {
      const islandState = await tauriClient.selectMediaSession(sessionId);
      set({ islandState: acceptNewestIslandState(get().islandState, islandState) });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  setSystemVolume: async (percent) => {
    try {
      const telemetry = await tauriClient.setSystemVolume(percent);
      const isSt = get().islandState;
      if (isSt) set({ islandState: { ...isSt, telemetry } });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  setSystemMute: async (muted) => {
    try {
      const telemetry = await tauriClient.setSystemMute(muted);
      const isSt = get().islandState;
      if (isSt) set({ islandState: { ...isSt, telemetry } });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  setSystemBrightness: async (percent) => {
    try {
      const telemetry = await tauriClient.setSystemBrightness(percent);
      const isSt = get().islandState;
      if (isSt) set({ islandState: { ...isSt, telemetry } });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  setLiquidGlassTheme: (patch) => {
    const cur = get().liquidGlassTheme;
    const next = normalizeLiquidGlassTheme({
      ...cur,
      ...patch,
      environmentAdaptation:
        patch.environmentAdaptation !== undefined
          ? { ...cur.environmentAdaptation, ...patch.environmentAdaptation }
          : cur.environmentAdaptation,
      globalOverrides:
        patch.globalOverrides !== undefined
          ? patch.globalOverrides
          : cur.globalOverrides,
    });
    persistLiquidGlassTheme(next);
    broadcastLiquidGlassTheme('commit', next);
    set({ liquidGlassTheme: next });
  },

  previewLiquidGlassTheme: (patch) => {
    const cur = get().liquidGlassTheme;
    const next = normalizeLiquidGlassTheme({
      ...cur,
      ...patch,
      environmentAdaptation:
        patch.environmentAdaptation !== undefined
          ? { ...cur.environmentAdaptation, ...patch.environmentAdaptation }
          : cur.environmentAdaptation,
      globalOverrides:
        patch.globalOverrides !== undefined
          ? patch.globalOverrides
          : cur.globalOverrides,
    });
    broadcastLiquidGlassTheme('preview', next);
    set({ liquidGlassTheme: next });
  },

  applyRemoteLiquidGlassTheme: (next) => {
    set({ liquidGlassTheme: normalizeLiquidGlassTheme(next) });
  },

  resetLiquidGlassTheme: () => {
    persistLiquidGlassTheme(DEFAULT_LIQUID_GLASS_THEME);
    broadcastLiquidGlassTheme('commit', DEFAULT_LIQUID_GLASS_THEME);
    set({ liquidGlassTheme: DEFAULT_LIQUID_GLASS_THEME });
  },
}));

/**
 * Keeps the Studio's copies of island state, workspace, appearance and preferences in step with
 * the backend, which is the single writer. Without this, the island or tray could change a
 * setting and the next Studio save would write the stale copy back.
 */
export function subscribeToBackendState(): () => void {
  if (!isTauriRuntime()) return () => undefined;
  const pending: Array<Promise<UnlistenFn>> = [
    listen<DynamicIslandState>('island:state-changed', (ev) => {
      useAppStore.setState((state) => ({
        islandState: acceptNewestIslandState(state.islandState, ev.payload),
      }));
    }),
    listen<LiquidGlassWorkspace>('workspace:changed', (ev) => {
      useAppStore.getState().applyBackendWorkspace(ev.payload);
    }),
    listen<CurrentAppearanceSnapshot>('appearance:changed', (ev) => {
      useAppStore.setState({ appearance: ev.payload });
    }),
    listen<AppPreferences>('preferences:changed', (ev) => {
      useAppStore.setState({ preferences: ev.payload });
    }),
  ];
  return () => {
    for (const p of pending) {
      void p.then((unlisten) => unlisten()).catch(() => undefined);
    }
  };
}
