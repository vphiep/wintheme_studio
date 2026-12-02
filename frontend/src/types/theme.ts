export type ThemeMode = 'dark' | 'light';
export type WindowCornerPreference = 'rounded' | 'small' | 'square';
export type WallpaperMode = 'fill' | 'fit' | 'stretch' | 'tile' | 'center' | 'span';
export type TaskbarAlignment = 'left' | 'center';
export type TaskbarSearchMode = 'hidden' | 'icon_only' | 'search_box' | 'icon_and_label';
export type MultiMonitorTaskbarMode = 'all' | 'main_and_open' | 'open_only';
export type StartMenuLayout = 'default' | 'more_pins' | 'more_recommendations';
export type ThemeCategory =
  | 'Cyberpunk'
  | 'Minimalist'
  | 'Glassmorphism'
  | 'Productivity'
  | 'Retro'
  | 'Custom';

export interface AppearanceConfig {
  mode: ThemeMode;
  system_mode?: ThemeMode;
  accent_color: string;
  colorize_titlebars: boolean;
  colorize_taskbar: boolean;
  transparency: boolean;
  window_corners?: WindowCornerPreference;
  wallpaper?: string;
  wallpaper_mode?: WallpaperMode;
}

export interface TaskbarConfig {
  alignment: TaskbarAlignment;
  transparency: boolean;
  auto_hide: boolean;
  search_mode?: TaskbarSearchMode;
  show_widgets?: boolean;
  show_task_view?: boolean;
  multi_monitor_mode?: MultiMonitorTaskbarMode;
}

export interface StartMenuConfig {
  layout: StartMenuLayout;
  show_recommendations: boolean;
}

export interface IconsConfig {
  show_this_pc: boolean;
  show_recycle_bin: boolean;
  show_user_files: boolean;
  show_network: boolean;
  show_control_panel: boolean;
  overrides: Record<string, string>;
}

export interface ThemeManifest {
  schema_version: string;
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  category: ThemeCategory;
  tags: string[];
  compatibility: {
    min_windows_build: number;
    recommended_third_party: string[];
  };
  appearance: AppearanceConfig;
  taskbar?: TaskbarConfig;
  start_menu?: StartMenuConfig;
  icons?: IconsConfig;
  preview?: string;
}

export interface ThemeRecord {
  id: string;
  package_dir: string;
  is_builtin: boolean;
  is_active: boolean;
  last_applied_at?: string;
  manifest: ThemeManifest;
}

export interface PlannedChange {
  domain: string;
  setting: string;
  current_value: string;
  target_value: string;
  native_supported: boolean;
}

export interface ThemeApplyPlan {
  theme_id: string;
  theme_name: string;
  changes: PlannedChange[];
  warnings: string[];
  requires_confirmation: boolean;
}
