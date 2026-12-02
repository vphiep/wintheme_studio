export type GlassMaterialVariant =
  | 'ultra-thin'
  | 'thin'
  | 'regular'
  | 'thick'
  | 'dark'
  | 'light';

export type DynamicIslandMode =
  | 'compact'
  | 'expanded'
  | 'interactive'
  | 'notification'
  | 'media'
  | 'system_status';

export type IslandHorizontalAnchor = 'left' | 'center' | 'right';

export interface DynamicIslandConfig {
  enabled: boolean;
  overlay_window_open: boolean;
  material: GlassMaterialVariant;
  monitor_index: number;
  anchor: IslandHorizontalAnchor;
  top_offset_px: number;
  auto_collapse_seconds: number;
  respect_fullscreen: boolean;
  audio_visualization_enabled: boolean;
  visualization_fps: number;
}

export interface IslandNotification {
  id: string;
  title: string;
  body: string;
  app_name: string;
  severity: string;
  timestamp: string;
}

export interface MediaSessionInfo {
  has_session: boolean;
  is_playing: boolean;
  title: string;
  artist: string;
  album: string;
  artwork_data_url?: string;
  progress_seconds: number;
  duration_seconds: number;
}

export interface AudioSpectrumFrame {
  rms: number;
  bass: number;
  mid: number;
  treble: number;
  bands: number[];
}

export interface SystemTelemetry {
  battery_percent?: number;
  on_ac_power: boolean;
  volume_percent: number;
  muted: boolean;
  mic_active: boolean;
  network_connected: boolean;
  network_label: string;
  cpu_usage_percent: number;
  memory_usage_percent: number;
  reduced_motion: boolean;
}

export interface DynamicIslandState {
  mode: DynamicIslandMode;
  config: DynamicIslandConfig;
  active_notification?: IslandNotification;
  media: MediaSessionInfo;
  telemetry: SystemTelemetry;
}

export interface DisplayBounds {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  is_primary: boolean;
}

export interface DockShortcutItem {
  id: string;
  label: string;
  target: string;
  accent: string;
  icon_key: string;
}

export interface DockConfig {
  enabled: boolean;
  material: GlassMaterialVariant;
  position: string;
  icon_size: number;
  icon_spacing: number;
  magnification_scale: number;
  auto_hide: boolean;
  monitor_index: number;
  shortcuts: DockShortcutItem[];
}

export interface InstalledAppShortcut {
  name: string;
  target: string;
}

export interface WidgetLayoutItem {
  id: string;
  kind: string;
  title: string;
  enabled: boolean;
  material: GlassMaterialVariant;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LiquidGlassWorkspace {
  active_material: GlassMaterialVariant;
  adaptive_wallpaper_tint: boolean;
  island: DynamicIslandConfig;
  dock: DockConfig;
  widgets: WidgetLayoutItem[];
}
