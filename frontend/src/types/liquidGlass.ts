export type GlassMaterialVariant =
  | 'ultra-thin'
  | 'thin'
  | 'regular'
  | 'thick'
  | 'dark'
  | 'light';

export type IslandThemeId =
  | 'liquid-glass'
  | 'obsidian-matte'
  | 'frosted-slate'
  | 'arctic-frost'
  | 'aurora-prism'
  | 'minimal-ink';

export type DynamicIslandMode =
  | 'compact'
  | 'expanded'
  | 'interactive'
  | 'notification'
  | 'media'
  | 'system_status';

export type IslandHorizontalAnchor = 'left' | 'center' | 'right';
export type IslandAppearanceMode = 'notch' | 'dynamic_island' | 'adaptive';
export type DefaultMediaPresentation =
  | 'compact_pill'
  | 'compact_bar'
  | 'lyrics_card'
  | 'radial_studio'
  | 'vinyl_deck'
  | 'artwork_hero';

export interface DynamicIslandConfig {
  enabled: boolean;
  overlay_window_open: boolean;
  material: GlassMaterialVariant;
  theme_id?: IslandThemeId;
  monitor_index: number;
  anchor: IslandHorizontalAnchor;
  top_offset_px: number;
  auto_collapse_seconds: number;
  respect_fullscreen: boolean;
  audio_visualization_enabled: boolean;
  visualization_fps: number;
  system_hud_enabled: boolean;
  hide_windows_osd: boolean;
  appearance_mode?: IslandAppearanceMode;
  enable_hover_expansion?: boolean;
  hover_delay_ms?: number;
  notification_duration_ms?: number;
  animation_speed?: number;
  idle_width?: number;
  idle_height?: number;
  expanded_width?: number;
  expanded_height?: number;
  corner_radius?: number;
  auto_activity_switching?: boolean;
  default_media_presentation?: DefaultMediaPresentation;
  /** Shared LiquidGlassMaterial optics for BOTH Notch and Dynamic Island. */
  glass_material?: import('../design-system/liquid-glass/LiquidGlassOptics').IslandGlassMaterialSettings;
  /** Entrance animation for Notch / Dynamic Island creation. */
  entrance_animation?: import('../animations/entrance/entrance-presets').EntranceAnimationSettings;
  temporary_dismiss?: IslandTemporaryDismissSettings;
  timer_activity?: IslandTimerActivitySettings;
  pinned_media?: IslandPinnedMediaSettings;
  page_dock?: IslandPageDockSettings;
  /** Smart Island: occlusion-aware positioning and fullscreen auto-hide. */
  smart_positioning?: IslandSmartPositioning;
  follow_active_monitor?: boolean;
  global_hotkey_enabled?: boolean;
  global_hotkey_shortcut?: string;
  global_hotkey_action?: 'toggle_expand' | 'toggle_visibility';
}

export interface IslandHudEvent {
  kind: 'volume' | 'brightness';
  value: number;
  muted: boolean;
}

export interface IslandNotification {
  id: string;
  title: string;
  body: string;
  app_name: string;
  severity: string;
  timestamp: string;
}

export type SmtcPlaybackType = 'unknown' | 'music' | 'video' | 'image';

export interface MediaSessionSummary {
  session_id: string;
  source_app_id: string;
  source_app_name: string;
  title: string;
  artist: string;
  album: string;
  is_playing: boolean;
  playback_type_hint?: SmtcPlaybackType;
  has_artwork?: boolean;
}

export interface BrowserMediaContext {
  source: string;
  host: string;
  page_url: string;
  title: string;
  artist: string;
  has_video_element: boolean;
  video_width: number;
  video_height: number;
  duration_seconds?: number | null;
  duration_is_infinite: boolean;
  seekable_start?: number | null;
  seekable_end?: number | null;
  current_time?: number | null;
  paused: boolean;
  is_live_explicit: boolean;
  adapter_hint: string;
  updated_at_ms: number;
}

export interface MediaSessionInfo {
  has_session: boolean;
  is_playing: boolean;
  is_paused?: boolean;
  track_id?: string;
  active_session_id?: string;
  source_app_id?: string;
  source_app_name?: string;
  playback_type_hint?: SmtcPlaybackType;
  can_play_pause?: boolean;
  can_seek?: boolean;
  can_skip_next?: boolean;
  can_skip_previous?: boolean;
  /** Source app accepts shuffle / repeat changes via Windows media controls. */
  can_shuffle?: boolean;
  can_repeat?: boolean;
  shuffle_active?: boolean;
  repeat_mode?: 'none' | 'track' | 'list';
  min_seek_seconds?: number;
  max_seek_seconds?: number;
  title: string;
  artist: string;
  album: string;
  artwork_data_url?: string;
  progress_seconds: number;
  duration_seconds: number;
  position_seconds?: number;
  duration_precise_seconds?: number;
  playback_rate?: number;
  timestamp_ms?: number;
  sessions?: MediaSessionSummary[];
  selected_session_id?: string | null;
  browser_context?: BrowserMediaContext | null;
  /** undefined/null = nothing pinned; false = the pinned session disappeared. */
  pinned_session_available?: boolean | null;
}

export interface AudioSpectrumFrame {
  playing: boolean;
  amplitude: number;
  peak: number;
  sub_bass?: number;
  bass: number;
  mid: number;
  high_mid?: number;
  treble: number;
  beat: number;
  transient?: number;
  energy?: number;
  spectrum: number[];
  waveform?: number[];
}

export type VisualizerMode =
  | 'orb'
  | 'wave'
  | 'spectrum'
  | 'particles'
  | 'aurora'
  | 'duo'
  | 'silk_wave';
export type VisualizerColorMode =
  | 'auto_adaptive'
  | 'ambient_match'
  | 'complementary'
  | 'high_contrast'
  | 'custom';
export type AnimationQuality = 'low' | 'balanced' | 'high' | 'ultra';
export type LightingPresetId =
  | 'liquid-energy'
  | 'ocean-flow'
  | 'aurora'
  | 'minimal-glass'
  | 'custom';

export interface LightingStudioConfig {
  preset: LightingPresetId;
  mode: VisualizerMode;
  palette_id: string;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  audio_sensitivity: number;
  bass_sensitivity: number;
  mid_sensitivity: number;
  treble_sensitivity: number;
  noise_threshold: number;
  depth_3d: number;
  distortion: number;
  glow_intensity: number;
  particle_density: number;
  quality: AnimationQuality;
  fps_limit: number;
  audio_reactivity_enabled: boolean;
  beat_detection_enabled?: boolean;
  beat_threshold?: number;
  attack_speed?: number;
  release_speed?: number;
  smoothing?: number;
  color_mode?: VisualizerColorMode;
  ambient_sync_enabled?: boolean;
  adaptive_contrast_enabled?: boolean;
  custom_contrast_protection?: boolean;
  adaptive_palette_intensity?: number;
  color_transition_ms?: number;
  contrast_strength?: number;
  highlight_intensity?: number;
}

export interface SystemTelemetry {
  battery_percent?: number;
  on_ac_power: boolean;
  volume_percent: number;
  muted: boolean;
  mic_active: boolean;
  /** An app is currently capturing from the microphone. */
  mic_in_use?: boolean;
  network_connected: boolean;
  network_label: string;
  network_type?: 'wifi' | 'ethernet' | 'cellular' | 'none';
  cpu_usage_percent: number;
  memory_usage_percent: number;
  reduced_motion: boolean;
  brightness_percent?: number;
  brightness_supported?: boolean;
}

export interface DynamicIslandState {
  mode: DynamicIslandMode;
  config: DynamicIslandConfig;
  active_notification?: IslandNotification;
  notification_queue?: IslandNotification[];
  media: MediaSessionInfo;
  telemetry: SystemTelemetry;
}

/** A Start-menu app for the island's Quick Apps tab. */
export interface InstalledAppShortcut {
  name: string;
  target: string;
}

export interface DisplayBounds {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  is_primary: boolean;
}

export interface LiquidGlassWorkspace {
  active_material: GlassMaterialVariant;
  adaptive_wallpaper_tint: boolean;
  island: DynamicIslandConfig;
  lighting: LightingStudioConfig;
}

export interface IslandTemporaryDismissSettings {
  enabled: boolean;
  duration_ms: number;
  /** Entrance preset used to restore; '' = the configured entrance. */
  restore_preset: string;
}

export interface IslandTimerActivitySettings {
  show_on_island: boolean;
  compact_style: 'digits' | 'ring';
  completion_hold_ms: number;
  completion_notification: boolean;
  completion_chime: boolean;
}

export interface IslandMediaPin {
  session_id: string;
  source_app_id: string;
  provider: string;
  title: string;
  artist: string;
  pinned_at_ms: number;
}

export interface IslandPinnedMediaSettings {
  pin_activity_enabled: boolean;
  always_visible: boolean;
  pin: IslandMediaPin | null;
}

export interface IslandPageDockSettings {
  enabled: boolean;
  /** NotchHubPage ids in display order. */
  items: string[];
  show_quick_settings: boolean;
  show_collapse: boolean;
  open_by_default: boolean;
}

// ---- Smart Island (occlusion-aware positioning) -------------------------------------------------

export type SmartFullscreenBehavior = 'auto_hide' | 'compact' | 'keep';
export type SmartCollisionFallback = 'reposition' | 'compact' | 'auto_hide';
export type SmartSensitivity = 'low' | 'medium' | 'high';
export type SmartAppKind =
  | 'browser'
  | 'ide'
  | 'design'
  | 'music_player'
  | 'video_player'
  | 'game'
  | 'generic';

export interface SmartAppProfile {
  id: string;
  name: string;
  kind: SmartAppKind;
  process_names: string[];
  enabled: boolean;
  builtin: boolean;
  fullscreen_behavior: SmartFullscreenBehavior | null;
  collision_fallback: SmartCollisionFallback | null;
}

export interface SmartProtectedRegion {
  id: string;
  label: string;
  process_name: string | null;
  x_start: number;
  x_end: number;
  height_dip: number;
  enabled: boolean;
}

export interface IslandSmartPositioning {
  enabled: boolean;
  occlusion_awareness: boolean;
  use_ui_automation: boolean;
  fullscreen_behavior: SmartFullscreenBehavior;
  reveal_on_top_edge: boolean;
  collision_fallback: SmartCollisionFallback;
  prefer_center: boolean;
  allow_left: boolean;
  allow_right: boolean;
  safe_spacing_dip: number;
  sensitivity: SmartSensitivity;
  debounce_ms: number;
  restore_delay_ms: number;
  debug_diagnostics: boolean;
  app_profiles: SmartAppProfile[];
  protected_regions: SmartProtectedRegion[];
}

export type SmartIslandPosition = 'default' | 'compact' | 'left' | 'right';
export type SmartIslandVisibility = 'visible' | 'auto_hidden';

/** `island:smart-placement` payload (native `SmartPlacementEvent`). */
export interface SmartPlacementEvent {
  position: SmartIslandPosition;
  visibility: SmartIslandVisibility;
  reason: string;
  animate: boolean;
}

export interface SmartRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface SmartPlacementState {
  position: SmartIslandPosition;
  center_frac: number | null;
  visibility: SmartIslandVisibility;
}

export interface SmartDecision {
  placement: SmartPlacementState;
  reason: string;
}

export interface SmartIslandDiagnostics {
  evaluated_at: string;
  eval_ms: number;
  foreground_app: string;
  window_title: string;
  window_class_name: string;
  window_state: string | null;
  profile: string | null;
  app_kind: SmartAppKind | null;
  frame: SmartRect | null;
  island_monitor: SmartRect | null;
  work_area: SmartRect | null;
  foreground_dpi: number;
  island_scale: number;
  band: SmartRect | null;
  region_source: string;
  regions: Array<{
    rect: SmartRect;
    importance: number;
    interactivity: number;
    persistence: number;
    label: string;
    source: string;
  }>;
  uia: {
    cached: boolean;
    nodes: number;
    expansions: number;
    elapsed_ms: number;
    truncated: boolean;
    elements: number;
  } | null;
  candidates: Array<{
    candidate: { placement: SmartPlacementState; rect: SmartRect };
    score: { score: number; obstructed: number; hits: number; worst: string | null };
  }>;
  thresholds: { enter: number; leave: number; severe: number } | null;
  raw: SmartDecision | null;
  applied: SmartDecision;
  held: string | null;
}

export interface SmartIslandStatus {
  position: SmartIslandPosition;
  visibility: SmartIslandVisibility;
  reason: string;
  diagnostics: SmartIslandDiagnostics | null;
}
