export type GlassMaterialVariant =
  | 'clear'
  | 'regular'
  | 'frosted'
  | 'tinted'
  | 'ultra-thin'
  | 'thin'
  | 'thick'
  | 'dark'
  | 'light';

export type IslandThemeId =
  | 'liquid-glass'
  | 'obsidian-matte'
  | 'frosted-slate'
  | 'arctic-frost'
  | 'aurora-prism'
  | 'minimal-ink'
  | 'opaline-milk'
  | 'cosmic-fluid'
  | 'starry-night-3d';

export type CosmicFluidAnimationMode = '2.5d' | '3d-fluid';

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
  /** Animation renderer mode for the predefined Cosmic Fluid appearance (`'2.5d'` default). */
  cosmic_animation_mode?: CosmicFluidAnimationMode;
  quick_active_color?: string;
  monitor_index: number;
  anchor: IslandHorizontalAnchor;
  top_offset_px: number;
  auto_collapse_seconds: number;
  respect_fullscreen: boolean;
  audio_visualization_enabled: boolean;
  visualization_fps: number;
  system_hud_enabled: boolean;
  /** Small island toasts for startup / wake, network, Bluetooth and charger changes. */
  system_alerts_enabled?: boolean;
  /** Edge glow in the artwork's colour, pulsing with the beat. */
  music_edge_glow_enabled?: boolean;
  /** Look up a sharper cover when the player only offers a small thumbnail. */
  hires_artwork_enabled?: boolean;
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

export type IslandStatusEvent =
  | 'startup'
  | 'wake'
  | 'wifi_connected'
  | 'ethernet_connected'
  | 'cellular_connected'
  | 'network_lost'
  | 'bluetooth_connected'
  | 'bluetooth_disconnected'
  | 'charging'
  | 'unplugged'
  | 'battery_low'
  | 'battery_critical'
  | 'mic_in_use'
  | 'camera_in_use';

export interface IslandHudEvent {
  /** `status` = small system toast (see `event`); the others are level HUDs. */
  kind: 'volume' | 'brightness' | 'status';
  /** Level percent; battery percent for `charging` / `unplugged`. */
  value: number;
  muted: boolean;
  event?: IslandStatusEvent;
  /** Network name or Bluetooth device name. */
  label?: string;
  /** Bluetooth device category: audio, peripheral, phone, computer, imaging, other. */
  detail?: string;
  /** Bluetooth device battery percent, when Windows reports one. */
  battery?: number;
}

export interface IslandNotification {
  id: string;
  title: string;
  body: string;
  app_name: string;
  severity: string;
  timestamp: string;
  application_id?: string | null;
  icon_uri?: string | null;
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
  site_name?: string;
  favicon_data_url?: string | null;
  has_media_artwork?: boolean | null;
  /** Largest cover the page published through the Media Session API. */
  artwork_url?: string | null;
  is_audible?: boolean | null;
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
  timeline_available?: boolean;
  title: string;
  artist: string;
  album: string;
  artwork_data_url?: string;
  progress_seconds: number;
  duration_seconds: number;
  position_seconds?: number;
  duration_precise_seconds?: number;
  playback_rate?: number;
  position_updated_ms?: number;
  timestamp_ms?: number;
  snapshot_seq?: number;
  sessions?: MediaSessionSummary[];
  selected_session_id?: string | null;
  browser_context?: BrowserMediaContext | null;
  site_id?: string | null;
  site_name?: string | null;
  site_icon_data_url?: string | null;
  artwork_is_browser_fallback?: boolean;
  /** undefined/null = nothing pinned; false = the pinned session disappeared. */
  pinned_session_available?: boolean | null;
}

export type QueueSourceKind =
  | 'local_file'
  | 'playlist'
  | 'album'
  | 'external_app'
  | 'streaming';

export type QueueRepeatMode = 'none' | 'list' | 'track';
export type QueuePlaybackMode = 'idle' | 'internal' | 'external';
export type QueueSection = 'queue' | 'context';
export type QueueInsertTarget = 'queue' | 'next' | 'context' | 'play_now';
export type ExternalQueueOrigin =
  | 'internal_queue'
  | 'external_queue'
  | 'external_queue_unavailable';
export type ExternalQueueAvailability =
  | 'not_applicable'
  | 'disconnected'
  | 'authenticating'
  | 'loading'
  | 'available'
  | 'premium_required'
  | 'no_active_device'
  | 'rate_limited'
  | 'error';

export interface SpotifyAuthStatus {
  configured_client_id: boolean;
  client_id_preview?: string | null;
  connected: boolean;
  account_name?: string | null;
  has_playback_scope: boolean;
  /** `playlist-read-private` granted (playlist import). Absent on older payloads. */
  has_playlist_scope?: boolean;
  /** Where the Client ID comes from: developer build config, the user, or nowhere. */
  client_id_source?: 'built_in' | 'user' | 'none';
  availability: ExternalQueueAvailability;
  status_message?: string | null;
  redirect_uri: string;
}

export interface QueueTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration_seconds: number;
  source_kind: QueueSourceKind;
  source_label: string;
  file_path?: string | null;
  artwork_key?: string | null;
  available: boolean;
  added_at_ms: number;
  played_at_ms?: number | null;
}

export interface QueueCapabilities {
  mode: QueuePlaybackMode;
  queue_source_kind?: ExternalQueueOrigin;
  provider_id?: string | null;
  provider_status?: ExternalQueueAvailability;
  can_control_queue: boolean;
  can_play_pause: boolean;
  can_skip_previous: boolean;
  can_skip_next: boolean;
  can_shuffle: boolean;
  can_repeat: boolean;
  can_seek: boolean;
  external_app_name?: string | null;
  external_limitation_note?: string | null;
}

export interface PlaybackQueueSnapshot {
  active_source: QueuePlaybackMode;
  current: QueueTrack | null;
  is_playing: boolean;
  position_seconds: number;
  duration_seconds: number;
  next_in_queue: QueueTrack[];
  next_from_context: QueueTrack[];
  context_label?: string | null;
  recently_played: QueueTrack[];
  shuffle: boolean;
  repeat: QueueRepeatMode;
  capabilities: QueueCapabilities;
  last_error?: string | null;
  total_upcoming: number;
  external_queue_synced_at_ms?: number | null;
  spotify_status?: SpotifyAuthStatus | null;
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
  /** The 24 bands as heard, in dB (0 = -80 dB, 1 = full scale); only while the fullscreen player shows. */
  levels?: number[];
  /** Height of the leading tone (0 = E3, 1 = E6) and how clearly it stands out. */
  melody?: number;
  melody_clarity?: number;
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
  camera_in_use?: boolean;
  /** Apps using the microphone / camera right now. */
  mic_apps?: string[];
  camera_apps?: string[];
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

export type ApplicationSource =
  | 'start_menu'
  | 'taskbar'
  | 'registry'
  | 'msix'
  | 'builtin';

export interface ApplicationIcon {
  cacheKey: string;
  uri: string;
}

/** Normalized Windows application identity with safe icon reference. */
export interface ApplicationInfo {
  id: string;
  name: string;
  target: string;
  executablePath?: string;
  shortcutPath?: string;
  appUserModelId?: string;
  packageFamilyName?: string;
  publisher?: string;
  source: ApplicationSource;
  icon?: ApplicationIcon;
}

/** A discovered app for the island's Quick Apps tab. */
export type InstalledAppShortcut = ApplicationInfo;

export type SearchResultType = 'application' | 'setting' | 'folder' | 'file';

export interface SearchAction {
  id: string;
  label: string;
  primary?: boolean;
}

export interface SearchResultMetadata {
  applicationId?: string;
  target?: string;
  executablePath?: string;
  shortcutPath?: string;
  appUserModelId?: string;
  packageFamilyName?: string;
  publisher?: string;
  path?: string;
  extension?: string;
  sizeBytes?: number;
  modifiedTs?: number;
  settingsUri?: string;
}

export interface SearchResult {
  id: string;
  type: SearchResultType;
  title: string;
  subtitle?: string;
  description?: string;
  icon?: ApplicationIcon;
  source: string;
  relevanceScore?: number;
  metadata?: SearchResultMetadata;
  actions: SearchAction[];
}

export interface IndexedRootConfig {
  path: string;
  label: string;
  enabled: boolean;
}

export interface SearchIndexStats {
  indexedFiles: number;
  indexedFolders: number;
  indexedApps: number;
  indexing: boolean;
  windowsSearchAvailable: boolean;
  roots: IndexedRootConfig[];
  lastIndexedAt?: string;
}

export interface SearchQueryRequest {
  requestId: number;
  query: string;
  limit?: number;
  types?: SearchResultType[];
}

export interface SearchQueryResponse {
  requestId: number;
  query: string;
  elapsedMs: number;
  cancelled: boolean;
  results: SearchResult[];
  indexStats: SearchIndexStats;
}

export type NotificationSource = 'windows' | 'internal';
export type NotificationSeverity = 'info' | 'warning' | 'error' | 'critical';
export type NotificationLifecycle =
  | 'active'
  | 'updated'
  | 'removed'
  | 'dismissed'
  | 'expired';
export type NotificationReadState = 'unread' | 'read';

export interface NotificationApplication {
  id: string;
  name: string;
  publisher?: string;
  appUserModelId?: string;
  packageFamilyName?: string;
  target?: string;
  icon?: ApplicationIcon;
}

export interface NotificationAction {
  id: string;
  label: string;
  kind: string;
}

export interface UnifiedNotification {
  id: string;
  externalId?: number;
  source: NotificationSource;
  application: NotificationApplication;
  title?: string;
  body?: string;
  timestamp?: string;
  severity: NotificationSeverity;
  actions: NotificationAction[];
  lifecycle: NotificationLifecycle;
  readState: NotificationReadState;
  receivedAt: string;
  updatedAt: string;
  groupKey: string;
  canDismissNative: boolean;
}

export type NotificationListenerState =
  | 'uninitialized'
  | 'package_identity_required'
  | 'checking_permission'
  | 'permission_required'
  | 'permission_denied'
  | 'initializing'
  | 'listening'
  | 'suspended'
  | 'error'
  | 'stopped';

export interface NotificationPreferences {
  privacyHidePreviews: boolean;
  retentionMaxRecords: number;
  retentionMaxDays: number;
  excludedAppIds: string[];
}

export interface NotificationListenerSnapshot {
  state: NotificationListenerState;
  hasPackageIdentity: boolean;
  packageFamilyName?: string;
  permissionGranted: boolean;
  lastError?: string;
  receivedCount: number;
  activeWindowsCount: number;
  preferences: NotificationPreferences;
}

export interface NotificationCenterSnapshot {
  notifications: UnifiedNotification[];
  unreadCount: number;
  listener: NotificationListenerSnapshot;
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

// ---- System Monitor, Screen Time & Quick Controls ----------------------------------------------

export interface SystemProcessEntry {
  key: string;
  name: string;
  exe_path: string | null;
  icon_uri: string | null;
  pids: number[];
  cpu_percent: number;
  memory_mb: number;
  is_admin_or_protected: boolean;
}

export interface SystemMonitorSnapshot {
  cpu_percent: number;
  ram_percent: number;
  gpu_percent: number | null;
  gpu_temp_c: number | null;
  disk_bytes_per_sec: number;
  net_bytes_per_sec: number;
  processes: SystemProcessEntry[];
}

export interface ScreenTimeAppEntry {
  key: string;
  name: string;
  exe_path: string | null;
  icon_uri: string | null;
  foreground_secs: number;
  background_secs: number;
}

export interface ScreenTimeDaySummary {
  date_key: string;
  /** 0 = Monday .. 6 = Sunday */
  weekday_index: number;
  total_foreground_secs: number;
  total_background_secs: number;
  is_today: boolean;
  apps: ScreenTimeAppEntry[];
}

export interface ScreenTimeReport {
  today_key: string;
  today_total_foreground_secs: number;
  week_total_foreground_secs: number;
  days: ScreenTimeDaySummary[];
  week_apps: ScreenTimeAppEntry[];
}

export interface AudioOutputDevice {
  id: string;
  name: string;
  is_default: boolean;
}

export interface AudioMixerSession {
  session_id: string;
  pid: number;
  name: string;
  exe_path: string | null;
  icon_uri: string | null;
  is_system_sounds: boolean;
  volume_percent: number;
  muted: boolean;
  active: boolean;
}

export interface WifiNetworkInfo {
  ssid: string;
  signal_percent: number;
  secured: boolean;
  auth_label: string;
  connected: boolean;
  has_profile: boolean;
  profile_name: string;
}

export interface WifiNetworksResponse {
  wifi_on: boolean | null;
  connected_ssid: string | null;
  networks: WifiNetworkInfo[];
}

export interface BluetoothDeviceInfo {
  id: string;
  address: string;
  name: string;
  category: 'audio' | 'peripheral' | 'phone' | 'computer' | 'imaging' | 'other' | string;
  connected: boolean;
  paired: boolean;
}

export interface BluetoothDevicesResponse {
  bluetooth_on: boolean | null;
  devices: BluetoothDeviceInfo[];
}

export interface QuickControlsSnapshot {
  volume_percent: number;
  muted: boolean;
  mic_muted: boolean;
  mic_volume_percent: number;
  brightness_percent: number;
  brightness_supported: boolean;
  output_devices: AudioOutputDevice[];
  input_devices: AudioOutputDevice[];
  bluetooth_on: boolean | null;
  wifi_on: boolean | null;
  airplane_mode: boolean;
  energy_saver: boolean;
  live_captions: boolean;
  night_light: boolean | null;
  dark_mode: boolean;
}

export interface PackageIdentityDiagnostics {
  windowsBuild: number;
  supportsSparseMsix: boolean;
  hasPackageIdentity: boolean;
  packageFamilyName: string | null;
  packageFullName: string | null;
  executablePath: string | null;
  localDataDir: string;
  databasePath: string;
  databaseExists: boolean;
  databaseBytes: number;
  isVirtualizedAppdata: boolean;
  notificationListenerSupported: boolean;
  listenerState: string;
  actionableHint: string | null;
}

export interface RoundedHitRect {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

export interface DynamicWindowDiagnostics {
  state: 'hidden' | 'idle' | 'hover' | 'expanded' | 'closing';
  nativeVisible: boolean;
  notchMode: boolean;
  hwndBoundsPhysical: [number, number, number, number] | null;
  hwndSizeLogical: [number, number, number] | null;
  windowRegion: {
    kind: string;
    box_physical: [number, number, number, number] | null;
  };
  exStyleFlags: {
    layered: boolean;
    transparent: boolean;
    topmost: boolean;
    toolwindow: boolean;
    noactivate: boolean;
    raw_ex_style: number;
  };
  hitTestResult: 'hidden' | 'closing' | 'interactive' | 'pass_through';
  passThrough: boolean;
  cursorPhysical: [number, number] | null;
  cursorLogical: [number, number] | null;
  interactiveRects: RoundedHitRect[];
  animatingGeometry: boolean;
  monitorIndex: number;
  recentTransitions: Array<{
    timestampMs: number;
    state: string;
    reason: string;
    rectPhysical: [number, number, number, number] | null;
    scale: number;
    passThrough: boolean;
  }>;
}
