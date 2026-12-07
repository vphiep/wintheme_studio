import type {
  IconsConfig,
  StartMenuConfig,
  TaskbarConfig,
  ThemeMode,
  WallpaperMode,
  WindowCornerPreference,
} from './theme';

export type NavSection =
  | 'dashboard'
  | 'liquid-glass'
  | 'glass-playground'
  | 'dynamic-island'
  | 'animations'
  | 'themes'
  | 'taskbar'
  | 'start-menu'
  | 'appearance'
  | 'wallpapers'
  | 'icons'
  | 'settings';

export interface WindowsVersionInfo {
  os_name: string;
  display_version: string;
  build_number: number;
  edition: string;
  is_windows_11: boolean;
  supports_start_layout: boolean;
  supports_system_backdrop: boolean;
  taskbar_icon_size_native: boolean;
}

export interface ThirdPartyToolStatus {
  id: string;
  name: string;
  installed: boolean;
  running: boolean;
  role: string;
  conflicts_with: string[];
}

export interface SystemDiagnostics {
  windows: WindowsVersionInfo;
  third_party_tools: ThirdPartyToolStatus[];
  conflicts: string[];
  active_theme_id?: string;
  has_baseline_backup: boolean;
}

export interface MonitorWallpaperInfo {
  monitor_id: string;
  device_name: string;
  wallpaper_path?: string;
  width: number;
  height: number;
  is_primary: boolean;
}

export interface CurrentAppearanceSnapshot {
  app_mode: ThemeMode;
  system_mode: ThemeMode;
  accent_color: string;
  transparency_enabled: boolean;
  colorize_titlebars: boolean;
  colorize_taskbar: boolean;
  window_corners: WindowCornerPreference;
  wallpaper_path?: string;
  wallpaper_mode: WallpaperMode;
  taskbar: TaskbarConfig;
  start_menu: StartMenuConfig;
  icons: IconsConfig;
}

export interface BackupRecord {
  id: string;
  label: string;
  scope: string;
  is_baseline: boolean;
  created_at: string;
  snapshot: CurrentAppearanceSnapshot;
}

export interface AuditLogEntry {
  id: number;
  action: string;
  target: string;
  status: string;
  details: string;
  backup_id?: string;
  created_at: string;
}

export interface AppPreferences {
  auto_backup_before_apply: boolean;
  confirm_risky_operations: boolean;
  live_preview_enabled: boolean;
  third_party_warnings_enabled: boolean;
  start_with_windows: boolean;
  start_minimized: boolean;
  minimize_to_tray: boolean;
  close_to_tray: boolean;
  show_tray_icon: boolean;
}
