export type NavSection =
  | 'home'
  | 'appearance'
  | 'lighting'
  | 'media'
  | 'library'
  | 'behavior'
  | 'preferences'
  | 'glass-lab';

export type ThemeMode = 'dark' | 'light';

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

export interface SystemDiagnostics {
  app_version: string;
  app_license: string;
  windows: WindowsVersionInfo;
}

/** Windows light/dark + accent state (read for the island, toggled from its Control Center). */
export interface CurrentAppearanceSnapshot {
  app_mode: ThemeMode;
  system_mode: ThemeMode;
  accent_color: string;
  transparency_enabled: boolean;
}

export interface AppPreferences {
  start_with_windows: boolean;
  start_minimized: boolean;
  minimize_to_tray: boolean;
  close_to_tray: boolean;
  show_tray_icon: boolean;
}
