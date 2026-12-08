import { create } from 'zustand';
import {
  DEFAULT_LIQUID_GLASS_THEME,
  type LiquidGlassThemeConfig,
} from '../design-system/liquid-glass/LiquidGlassEngine';
import { tauriClient } from '../services/tauriClient';
import type {
  AppPreferences,
  AuditLogEntry,
  BackupRecord,
  CurrentAppearanceSnapshot,
  MonitorWallpaperInfo,
  NavSection,
  SystemDiagnostics,
} from '../types/settings';
import type {
  DisplayBounds,
  DynamicIslandConfig,
  DynamicIslandMode,
  DynamicIslandState,
  LiquidGlassWorkspace,
  MediaSessionInfo,
} from '../types/liquidGlass';
import type {
  IconsConfig,
  StartMenuConfig,
  TaskbarConfig,
  ThemeApplyPlan,
  ThemeMode,
  ThemeRecord,
  WallpaperMode,
} from '../types/theme';

interface AppStoreState {
  activeNav: NavSection;
  loading: boolean;
  busyAction: string | null;
  errorBanner: string | null;
  toastMessage: string | null;
  diagnostics: SystemDiagnostics | null;
  appearance: CurrentAppearanceSnapshot | null;
  themes: ThemeRecord[];
  monitors: MonitorWallpaperInfo[];
  backups: BackupRecord[];
  auditLogs: AuditLogEntry[];
  preferences: AppPreferences | null;
  pendingPlan: ThemeApplyPlan | null;
  workspace: LiquidGlassWorkspace | null;
  islandState: DynamicIslandState | null;
  displays: DisplayBounds[];
  desktopShellOpen: boolean;
  liquidGlassTheme: LiquidGlassThemeConfig;
  requestedIslandTab: 'stage' | 'lighting' | null;

  setActiveNav: (nav: NavSection) => void;
  setRequestedIslandTab: (tab: 'stage' | 'lighting' | null) => void;
  clearError: () => void;
  clearToast: () => void;
  clearPendingPlan: () => void;
  bootstrap: () => Promise<void>;
  previewTheme: (themeId: string) => Promise<void>;
  applyTheme: (themeId: string) => Promise<void>;
  updateAppearance: (payload: {
    app_mode: ThemeMode;
    system_mode: ThemeMode;
    accent_color: string;
    transparency_enabled: boolean;
    colorize_titlebars: boolean;
    colorize_taskbar: boolean;
  }) => Promise<void>;
  updateTaskbar: (config: TaskbarConfig) => Promise<void>;
  updateStartMenu: (config: StartMenuConfig) => Promise<void>;
  setWallpaper: (path: string, monitorId: string | undefined, mode: WallpaperMode) => Promise<void>;
  updateDesktopIcons: (icons: IconsConfig) => Promise<void>;
  createBackup: (label: string) => Promise<void>;
  restoreBackup: (backupId: string) => Promise<void>;
  restoreDefaults: () => Promise<void>;
  savePreferences: (prefs: AppPreferences) => Promise<void>;
  saveWorkspace: (workspace: LiquidGlassWorkspace) => Promise<void>;
  setIslandMode: (mode: DynamicIslandMode) => Promise<void>;
  updateIslandConfig: (config: DynamicIslandConfig) => Promise<void>;
  pushIslandNotification: (title: string, body: string) => Promise<void>;
  dismissIslandNotification: (notificationId?: string | null) => Promise<void>;
  updateIslandMedia: (media: MediaSessionInfo) => Promise<void>;
  controlMediaSession: (action: 'play' | 'pause' | 'toggle' | 'next' | 'previous') => Promise<void>;
  seekMediaSession: (positionSeconds: number) => Promise<boolean>;
  selectMediaSession: (sessionId: string | null) => Promise<void>;
  launchDesktopShell: (monitorIndex?: number) => Promise<void>;
  closeDesktopShell: () => Promise<void>;
  setSystemVolume: (percent: number) => Promise<void>;
  setSystemMute: (muted: boolean) => Promise<void>;
  setSystemBrightness: (percent: number) => Promise<void>;
  pickWallpaperFile: () => Promise<string | null>;
  setLiquidGlassTheme: (patch: Partial<LiquidGlassThemeConfig>) => void;
  resetLiquidGlassTheme: () => void;
}

const LG_THEME_STORAGE_KEY = 'wintheme.liquidGlassTheme.v1';

function loadStoredLiquidGlassTheme(): LiquidGlassThemeConfig {
  if (typeof window === 'undefined') return DEFAULT_LIQUID_GLASS_THEME;
  try {
    const raw = window.localStorage.getItem(LG_THEME_STORAGE_KEY);
    if (!raw) return DEFAULT_LIQUID_GLASS_THEME;
    const parsed = JSON.parse(raw) as Partial<LiquidGlassThemeConfig>;
    return {
      ...DEFAULT_LIQUID_GLASS_THEME,
      ...parsed,
      globalOverrides: {
        ...DEFAULT_LIQUID_GLASS_THEME.globalOverrides,
        ...parsed.globalOverrides,
      },
    };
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

function formatError(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'message' in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

export const useAppStore = create<AppStoreState>((set, get) => ({
  activeNav: 'dashboard',
  loading: true,
  busyAction: null,
  errorBanner: null,
  toastMessage: null,
  diagnostics: null,
  appearance: null,
  themes: [],
  monitors: [],
  backups: [],
  auditLogs: [],
  preferences: null,
  pendingPlan: null,
  workspace: null,
  islandState: null,
  displays: [],
  desktopShellOpen: false,
  liquidGlassTheme: loadStoredLiquidGlassTheme(),
  requestedIslandTab: null,

  setActiveNav: (activeNav) => set({ activeNav }),
  setRequestedIslandTab: (requestedIslandTab) => set({ requestedIslandTab }),
  clearError: () => set({ errorBanner: null }),
  clearToast: () => set({ toastMessage: null }),
  clearPendingPlan: () => set({ pendingPlan: null }),

  bootstrap: async () => {
    set({ loading: true, errorBanner: null });
    try {
      const [
        diagnostics,
        appearance,
        themes,
        monitors,
        backups,
        auditLogs,
        preferences,
        workspace,
        islandState,
        displays,
        desktopShellOpen,
      ] = await Promise.all([
        tauriClient.getSystemDiagnostics(),
        tauriClient.getCurrentAppearance(),
        tauriClient.listThemes(),
        tauriClient.listMonitors(),
        tauriClient.listBackups(),
        tauriClient.listAuditLogs(),
        tauriClient.getPreferences(),
        tauriClient.getLiquidGlassWorkspace(),
        tauriClient.getIslandState(),
        tauriClient.listDisplayBounds(),
        tauriClient.getDesktopShellStatus(),
      ]);
      set({
        diagnostics,
        appearance,
        themes,
        monitors,
        backups,
        auditLogs,
        preferences,
        workspace,
        islandState,
        displays,
        desktopShellOpen,
        loading: false,
      });
    } catch (err) {
      set({ loading: false, errorBanner: formatError(err) });
    }
  },

  previewTheme: async (themeId) => {
    set({ busyAction: 'Previewing theme plan...', errorBanner: null });
    try {
      const pendingPlan = await tauriClient.previewTheme(themeId);
      set({ pendingPlan, busyAction: null });
    } catch (err) {
      set({ busyAction: null, errorBanner: formatError(err) });
    }
  },

  applyTheme: async (themeId) => {
    set({ busyAction: 'Backing up & applying theme...', errorBanner: null });
    try {
      await tauriClient.applyTheme(themeId);
      await get().bootstrap();
      set({
        busyAction: null,
        pendingPlan: null,
        toastMessage: 'Theme applied safely with automatic snapshot backup.',
      });
    } catch (err) {
      set({ busyAction: null, errorBanner: formatError(err) });
    }
  },

  updateAppearance: async (payload) => {
    set({ busyAction: 'Updating Windows appearance...', errorBanner: null });
    try {
      const appearance = await tauriClient.updateAppearance(payload);
      const [backups, auditLogs] = await Promise.all([
        tauriClient.listBackups(),
        tauriClient.listAuditLogs(),
      ]);
      set({
        appearance,
        backups,
        auditLogs,
        busyAction: null,
        toastMessage: 'Appearance updated.',
      });
    } catch (err) {
      set({ busyAction: null, errorBanner: formatError(err) });
    }
  },

  updateTaskbar: async (config) => {
    set({ busyAction: 'Updating taskbar configuration...', errorBanner: null });
    try {
      const result = await tauriClient.updateTaskbar(config);
      const current = get().appearance;
      const [backups, auditLogs] = await Promise.all([
        tauriClient.listBackups(),
        tauriClient.listAuditLogs(),
      ]);
      set({
        appearance: current ? { ...current, taskbar: result.config } : current,
        backups,
        auditLogs,
        busyAction: null,
        toastMessage:
          result.warnings.length > 0
            ? `Taskbar applied with note: ${result.warnings[0]}`
            : 'Taskbar configuration applied.',
      });
    } catch (err) {
      set({ busyAction: null, errorBanner: formatError(err) });
    }
  },

  updateStartMenu: async (config) => {
    set({ busyAction: 'Updating Start Menu settings...', errorBanner: null });
    try {
      const updated = await tauriClient.updateStartMenu(config);
      const current = get().appearance;
      set({
        appearance: current ? { ...current, start_menu: updated } : current,
        busyAction: null,
        toastMessage: 'Start Menu layout updated.',
      });
    } catch (err) {
      set({ busyAction: null, errorBanner: formatError(err) });
    }
  },

  setWallpaper: async (path, monitorId, mode) => {
    set({ busyAction: 'Setting desktop wallpaper...', errorBanner: null });
    try {
      const monitors = await tauriClient.setWallpaper(path, monitorId, mode);
      const current = get().appearance;
      set({
        monitors,
        appearance: current ? { ...current, wallpaper_path: path, wallpaper_mode: mode } : current,
        busyAction: null,
        toastMessage: 'Wallpaper updated.',
      });
    } catch (err) {
      set({ busyAction: null, errorBanner: formatError(err) });
    }
  },

  updateDesktopIcons: async (icons) => {
    set({ busyAction: 'Updating desktop icons...', errorBanner: null });
    try {
      const updated = await tauriClient.updateDesktopIcons(icons);
      const current = get().appearance;
      set({
        appearance: current ? { ...current, icons: updated } : current,
        busyAction: null,
        toastMessage: 'Desktop icons updated.',
      });
    } catch (err) {
      set({ busyAction: null, errorBanner: formatError(err) });
    }
  },

  createBackup: async (label) => {
    set({ busyAction: 'Creating snapshot...', errorBanner: null });
    try {
      await tauriClient.createBackup(label);
      const [backups, auditLogs] = await Promise.all([
        tauriClient.listBackups(),
        tauriClient.listAuditLogs(),
      ]);
      set({
        backups,
        auditLogs,
        busyAction: null,
        toastMessage: `Snapshot '${label}' created.`,
      });
    } catch (err) {
      set({ busyAction: null, errorBanner: formatError(err) });
    }
  },

  restoreBackup: async (backupId) => {
    set({ busyAction: 'Restoring backup snapshot...', errorBanner: null });
    try {
      const appearance = await tauriClient.restoreBackup(backupId);
      const [backups, auditLogs] = await Promise.all([
        tauriClient.listBackups(),
        tauriClient.listAuditLogs(),
      ]);
      set({
        appearance,
        backups,
        auditLogs,
        busyAction: null,
        toastMessage: 'Snapshot restored safely.',
      });
    } catch (err) {
      set({ busyAction: null, errorBanner: formatError(err) });
    }
  },

  restoreDefaults: async () => {
    set({ busyAction: 'Restoring Windows 11 defaults...', errorBanner: null });
    try {
      const appearance = await tauriClient.restoreWindowsDefaults();
      const [backups, auditLogs] = await Promise.all([
        tauriClient.listBackups(),
        tauriClient.listAuditLogs(),
      ]);
      set({
        appearance,
        backups,
        auditLogs,
        busyAction: null,
        toastMessage: 'Windows 11 default appearance restored.',
      });
    } catch (err) {
      set({ busyAction: null, errorBanner: formatError(err) });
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

  saveWorkspace: async (workspace) => {
    set({ workspace });
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('wintheme.workspace.v1', JSON.stringify(workspace));
      } catch {
        // Ignore storage write errors.
      }
    }
    try {
      const saved = await tauriClient.saveLiquidGlassWorkspace(workspace);
      set({ workspace: saved, toastMessage: 'Liquid Glass workspace updated.' });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  setIslandMode: async (mode) => {
    try {
      const islandState = await tauriClient.setIslandMode(mode);
      set({ islandState });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  updateIslandConfig: async (config) => {
    try {
      const islandState = await tauriClient.updateIslandConfig(config);
      const ws = get().workspace;
      set({
        islandState,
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
      set({ islandState });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  dismissIslandNotification: async (notificationId) => {
    try {
      const islandState = await tauriClient.dismissIslandNotification(notificationId);
      set({ islandState });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  updateIslandMedia: async (media) => {
    try {
      const islandState = await tauriClient.updateIslandMedia(media);
      set({ islandState });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  controlMediaSession: async (action) => {
    try {
      const islandState = await tauriClient.controlMediaSession(action);
      set({ islandState });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  seekMediaSession: async (positionSeconds) => {
    try {
      const islandState = await tauriClient.seekMediaSession(positionSeconds);
      set({ islandState });
      return true;
    } catch {
      return false;
    }
  },

  selectMediaSession: async (sessionId) => {
    try {
      const islandState = await tauriClient.selectMediaSession(sessionId);
      set({ islandState });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  launchDesktopShell: async (monitorIndex = 0) => {
    try {
      const open = await tauriClient.launchDesktopShell(monitorIndex);
      set({ desktopShellOpen: open, toastMessage: 'Liquid Glass Desktop Environment launched.' });
    } catch (err) {
      set({ errorBanner: formatError(err) });
    }
  },

  closeDesktopShell: async () => {
    try {
      const open = await tauriClient.closeDesktopShell();
      set({ desktopShellOpen: open, toastMessage: 'Returned to standard Windows desktop.' });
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

  pickWallpaperFile: async () => {
    try {
      return await tauriClient.pickWallpaperFile();
    } catch (err) {
      set({ errorBanner: formatError(err) });
      return null;
    }
  },

  setLiquidGlassTheme: (patch) => {
    const cur = get().liquidGlassTheme;
    const next: LiquidGlassThemeConfig = {
      ...cur,
      ...patch,
      globalOverrides:
        patch.globalOverrides !== undefined
          ? patch.globalOverrides
          : cur.globalOverrides,
    };
    persistLiquidGlassTheme(next);
    set({ liquidGlassTheme: next });
  },

  resetLiquidGlassTheme: () => {
    persistLiquidGlassTheme(DEFAULT_LIQUID_GLASS_THEME);
    set({ liquidGlassTheme: DEFAULT_LIQUID_GLASS_THEME });
  },
}));
