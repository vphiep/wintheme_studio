use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GlassMaterialVariant {
    Clear,
    UltraThin,
    Thin,
    Regular,
    Frosted,
    Tinted,
    Thick,
    Dark,
    Light,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DynamicIslandMode {
    Compact,
    Expanded,
    Interactive,
    Notification,
    Media,
    SystemStatus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IslandHorizontalAnchor {
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum IslandAppearanceMode {
    Notch,
    DynamicIsland,
    #[default]
    Adaptive,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DynamicIslandConfig {
    pub enabled: bool,
    pub overlay_window_open: bool,
    pub material: GlassMaterialVariant,
    #[serde(default = "default_theme_id")]
    pub theme_id: String,
    #[serde(default = "default_cosmic_animation_mode")]
    pub cosmic_animation_mode: String,
    #[serde(default = "default_quick_active_color")]
    pub quick_active_color: String,
    pub monitor_index: usize,
    pub anchor: IslandHorizontalAnchor,
    pub top_offset_px: i32,
    pub auto_collapse_seconds: u64,
    pub respect_fullscreen: bool,
    #[serde(default = "default_true")]
    pub audio_visualization_enabled: bool,
    #[serde(default = "default_viz_fps")]
    pub visualization_fps: u32,
    /// Show a volume / brightness HUD on the island when they change (NotchNook/MediaMate style).
    #[serde(default = "default_true")]
    pub system_hud_enabled: bool,
    /// Small status toasts on the island: startup / wake greeting, Wi-Fi / Ethernet and
    /// Bluetooth connections, charger plugged in or out.
    #[serde(default = "default_true")]
    pub system_alerts_enabled: bool,
    /// Glow the island's edge in the artwork's colour, pulsing with the music's beat.
    #[serde(default = "default_true")]
    pub music_edge_glow_enabled: bool,
    /// Look up a sharper cover when the player only offers a small thumbnail
    /// (`services/hires_artwork.rs`).
    #[serde(default = "default_true")]
    pub hires_artwork_enabled: bool,
    /// Best-effort: hide the legacy Windows volume/brightness OSD while the island HUD is active.
    #[serde(default)]
    pub hide_windows_osd: bool,
    #[serde(default)]
    pub appearance_mode: IslandAppearanceMode,
    #[serde(default = "default_true")]
    pub enable_hover_expansion: bool,
    #[serde(default = "default_hover_delay_ms")]
    pub hover_delay_ms: u32,
    #[serde(default = "default_notification_duration_ms")]
    pub notification_duration_ms: u32,
    #[serde(default = "default_animation_speed")]
    pub animation_speed: f32,
    #[serde(default = "default_idle_width")]
    pub idle_width: u32,
    #[serde(default = "default_idle_height")]
    pub idle_height: u32,
    #[serde(default = "default_expanded_width")]
    pub expanded_width: u32,
    #[serde(default = "default_expanded_height")]
    pub expanded_height: u32,
    #[serde(default = "default_corner_radius")]
    pub corner_radius: u32,
    #[serde(default = "default_true")]
    pub auto_activity_switching: bool,
    #[serde(default = "default_media_presentation")]
    pub default_media_presentation: String,
    #[serde(default)]
    pub follow_active_monitor: bool,
    #[serde(default = "default_true")]
    pub global_hotkey_enabled: bool,
    #[serde(default = "default_hotkey_shortcut")]
    pub global_hotkey_shortcut: String,
    #[serde(default = "default_hotkey_action")]
    pub global_hotkey_action: String,
    /// Shared Liquid Glass optical material consumed by BOTH the Notch and Dynamic Island.
    #[serde(default)]
    pub glass_material: IslandGlassMaterial,
    /// Entrance animation played when the island window is created (or on explicit preview).
    #[serde(default)]
    pub entrance_animation: IslandEntranceAnimation,
    /// Hover "hide for N seconds" button (temporary dismiss; background services keep running).
    #[serde(default)]
    pub temporary_dismiss: IslandTemporaryDismiss,
    /// Persistent Timer activity shown on the island while its panel is collapsed/closed.
    #[serde(default)]
    pub timer_activity: IslandTimerActivity,
    /// Pinned media activity (Spotify / SoundCloud / Apple Music / YouTube Music ...).
    #[serde(default)]
    pub pinned_media: IslandPinnedMedia,
    /// Page dock shown below the island behind a chevron (replaces the dock inside the island).
    #[serde(default)]
    pub page_dock: IslandPageDock,
    /// Smart Island: occlusion-aware positioning and fullscreen auto-hide.
    #[serde(default)]
    pub smart_positioning: IslandSmartPositioning,
}

/// What the island does while a fullscreen app (video, game, presentation) covers its monitor.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SmartFullscreenBehavior {
    #[default]
    AutoHide,
    Compact,
    Keep,
}

/// What the island does when its default position obstructs important UI of the foreground app.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SmartCollisionFallback {
    /// center -> compact -> left -> right -> compact (never hides a windowed app)
    #[default]
    Reposition,
    /// center -> compact (never moves sideways, never hides for a collision)
    Compact,
    /// center -> auto-hide
    AutoHide,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SmartSensitivity {
    Low,
    #[default]
    Medium,
    High,
}

/// Broad category of a foreground app; selects its fallback protected-region template.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SmartAppKind {
    Browser,
    Ide,
    Design,
    MusicPlayer,
    VideoPlayer,
    Game,
    #[default]
    Generic,
}

/// An app profile: built-in ones are seeded from the catalog (`smart_island::profiles`) and can
/// be edited (processes, overrides, enabled); custom ones extend the catalog.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct SmartAppProfile {
    pub id: String,
    pub name: String,
    pub kind: SmartAppKind,
    /// Executable names, case-insensitive, with or without `.exe`.
    pub process_names: Vec<String>,
    pub enabled: bool,
    pub builtin: bool,
    /// `None` = use the global setting.
    pub fullscreen_behavior: Option<SmartFullscreenBehavior>,
    pub collision_fallback: Option<SmartCollisionFallback>,
}

impl Default for SmartAppProfile {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            kind: SmartAppKind::Generic,
            process_names: Vec::new(),
            enabled: true,
            builtin: false,
            fullscreen_behavior: None,
            collision_fallback: None,
        }
    }
}

/// A user-defined area the island must not cover, relative to the foreground window
/// (x as a fraction of its width, height in DIPs from its top edge).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct SmartProtectedRegion {
    pub id: String,
    pub label: String,
    /// Limit to one executable (`None` = every app).
    pub process_name: Option<String>,
    pub x_start: f32,
    pub x_end: f32,
    pub height_dip: u32,
    pub enabled: bool,
}

impl Default for SmartProtectedRegion {
    fn default() -> Self {
        Self {
            id: String::new(),
            label: String::new(),
            process_name: None,
            x_start: 0.4,
            x_end: 0.6,
            height_dip: 48,
            enabled: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct IslandSmartPositioning {
    pub enabled: bool,
    /// Detect collisions with the foreground app's UI (otherwise only fullscreen handling runs).
    pub occlusion_awareness: bool,
    /// Query UI Automation for real control bounds (falls back to app-profile templates).
    pub use_ui_automation: bool,
    pub fullscreen_behavior: SmartFullscreenBehavior,
    /// In fullscreen video, touching the top edge reveals the island in compact form.
    pub reveal_on_top_edge: bool,
    pub collision_fallback: SmartCollisionFallback,
    pub prefer_center: bool,
    pub allow_left: bool,
    pub allow_right: bool,
    /// Extra clearance kept around the island when testing collisions (DIPs).
    pub safe_spacing_dip: u32,
    pub sensitivity: SmartSensitivity,
    pub debounce_ms: u32,
    pub restore_delay_ms: u32,
    pub debug_diagnostics: bool,
    pub app_profiles: Vec<SmartAppProfile>,
    pub protected_regions: Vec<SmartProtectedRegion>,
}

impl Default for IslandSmartPositioning {
    fn default() -> Self {
        Self {
            enabled: true,
            occlusion_awareness: true,
            use_ui_automation: true,
            fullscreen_behavior: SmartFullscreenBehavior::AutoHide,
            reveal_on_top_edge: true,
            collision_fallback: SmartCollisionFallback::Reposition,
            prefer_center: true,
            allow_left: true,
            allow_right: true,
            safe_spacing_dip: 8,
            sensitivity: SmartSensitivity::Medium,
            debounce_ms: 280,
            restore_delay_ms: 650,
            debug_diagnostics: false,
            app_profiles: Vec::new(),
            protected_regions: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct IslandPageDock {
    /// Show the chevron (and the dock it opens) below the expanded island.
    pub enabled: bool,
    /// Hub pages shown in the dock, in display order (media, apps, widgets, utilities, ...).
    pub items: Vec<String>,
    pub show_quick_settings: bool,
    pub show_collapse: bool,
    /// Open the dock automatically whenever the island expands.
    pub open_by_default: bool,
}

impl Default for IslandPageDock {
    fn default() -> Self {
        Self {
            enabled: true,
            items: [
                "media", "apps", "calendar", "todolist", "widgets", "utilities", "shelf",
                "system", "screen_time", "clipboard", "notifications", "audio_studio", "quick",
            ]
            .iter()
            .map(|s| s.to_string())
            .collect(),
            show_quick_settings: true,
            show_collapse: true,
            open_by_default: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct IslandTemporaryDismiss {
    pub enabled: bool,
    pub duration_ms: u32,
    /// Entrance preset used to restore ("" = the configured entrance for the silhouette).
    pub restore_preset: String,
}

impl Default for IslandTemporaryDismiss {
    fn default() -> Self {
        Self { enabled: true, duration_ms: 15_000, restore_preset: "gravity_pull".into() }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct IslandTimerActivity {
    pub show_on_island: bool,
    /// "digits" | "ring"
    pub compact_style: String,
    /// How long a completed timer stays on the island before clearing.
    pub completion_hold_ms: u32,
    pub completion_notification: bool,
    pub completion_chime: bool,
}

impl Default for IslandTimerActivity {
    fn default() -> Self {
        Self {
            show_on_island: true,
            compact_style: "digits".into(),
            completion_hold_ms: 10_000,
            completion_notification: true,
            completion_chime: true,
        }
    }
}

/// The media session the user pinned. Matching prefers `session_id`, then `source_app_id`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(default)]
pub struct IslandMediaPin {
    pub session_id: String,
    pub source_app_id: String,
    /// spotify | soundcloud | apple_music | youtube_music | unknown (detected on the frontend).
    pub provider: String,
    pub title: String,
    pub artist: String,
    pub pinned_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct IslandPinnedMedia {
    /// Feature switch for "Pin Activity".
    pub pin_activity_enabled: bool,
    /// Keep a compact media capsule visible even when another activity is primary.
    pub always_visible: bool,
    pub pin: Option<IslandMediaPin>,
}

impl Default for IslandPinnedMedia {
    fn default() -> Self {
        Self {
            pin_activity_enabled: true,
            always_visible: false,
            pin: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct IslandEntranceAnimation {
    pub enabled: bool,
    /// One of: gravity_pull, tumble_drop, top_edge_liquid_reveal, liquid_drip, liquid_drop, liquid_ink, elastic_spring,
    /// morphing_blob, liquid_wave, glass_unfold, light_sweep, minimal_fade (validated on the frontend).
    pub notch_preset: String,
    pub island_preset: String,
    pub duration_ms: u32,
    pub intensity: f32,
}

impl Default for IslandEntranceAnimation {
    fn default() -> Self {
        Self {
            enabled: true,
            notch_preset: "top_edge_liquid_reveal".into(),
            island_preset: "liquid_drop".into(),
            duration_ms: 900,
            intensity: 0.6,
        }
    }
}

/// Optical parameters of the shared LiquidGlassMaterial engine (all 0..1 unless noted).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct IslandGlassMaterial {
    pub thickness: f32,
    pub opacity: f32,
    /// Blur radius in px (0..40).
    pub blur: f32,
    pub refraction: f32,
    pub specular_intensity: f32,
    pub edge_lighting_intensity: f32,
    pub inner_shadow_intensity: f32,
    pub dispersion: f32,
    pub depth: f32,
    /// 0..1 strength of environmental (ambient / desktop) tint absorption.
    pub ambient_tint: f32,
    /// Light direction in degrees, 0 = from top, 90 = from right.
    pub light_angle: f32,
    pub fluid_motion: f32,
    /// Sample desktop pixels around the island to adapt transparency & tint.
    pub adaptive_backdrop: bool,
    /// Live lens: refract & frost the real desktop behind the glass (like Apple's Liquid Glass).
    /// Hides the island from screenshots / screen sharing while on.
    pub backdrop_lensing: bool,
}

impl Default for IslandGlassMaterial {
    fn default() -> Self {
        Self {
            thickness: 0.65,
            opacity: 0.34,
            blur: 18.0,
            refraction: 0.72,
            specular_intensity: 0.82,
            edge_lighting_intensity: 0.86,
            inner_shadow_intensity: 0.28,
            dispersion: 0.48,
            depth: 0.62,
            ambient_tint: 0.32,
            light_angle: -35.0,
            fluid_motion: 0.72,
            adaptive_backdrop: true,
            backdrop_lensing: true,
        }
    }
}

fn default_true() -> bool {
    true
}

fn default_viz_fps() -> u32 {
    30
}

fn default_hover_delay_ms() -> u32 {
    120
}

fn default_notification_duration_ms() -> u32 {
    4500
}

fn default_animation_speed() -> f32 {
    1.0
}

fn default_idle_width() -> u32 {
    264
}

fn default_idle_height() -> u32 {
    40
}

fn default_expanded_width() -> u32 {
    476
}

fn default_expanded_height() -> u32 {
    316
}

fn default_corner_radius() -> u32 {
    26
}

fn default_media_presentation() -> String {
    "compact_pill".into()
}

fn default_hotkey_shortcut() -> String {
    "alt+shift+i".into()
}

fn default_hotkey_action() -> String {
    "toggle_expand".into()
}

fn default_theme_id() -> String {
    "liquid-glass".into()
}

fn default_cosmic_animation_mode() -> String {
    "2.5d".into()
}

fn default_quick_active_color() -> String {
    "#C4B5FD".into()
}

impl Default for DynamicIslandConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            overlay_window_open: false,
            material: GlassMaterialVariant::Dark,
            theme_id: default_theme_id(),
            cosmic_animation_mode: default_cosmic_animation_mode(),
            quick_active_color: default_quick_active_color(),
            monitor_index: 0,
            anchor: IslandHorizontalAnchor::Center,
            top_offset_px: 12,
            auto_collapse_seconds: 3,
            respect_fullscreen: true,
            audio_visualization_enabled: true,
            visualization_fps: 30,
            system_hud_enabled: true,
            system_alerts_enabled: true,
            music_edge_glow_enabled: true,
            hires_artwork_enabled: true,
            hide_windows_osd: false,
            appearance_mode: IslandAppearanceMode::Adaptive,
            enable_hover_expansion: true,
            hover_delay_ms: 120,
            notification_duration_ms: 4500,
            animation_speed: 1.0,
            idle_width: 264,
            idle_height: 40,
            expanded_width: 476,
            expanded_height: 316,
            corner_radius: 26,
            auto_activity_switching: true,
            default_media_presentation: "compact_pill".into(),
            glass_material: IslandGlassMaterial::default(),
            entrance_animation: IslandEntranceAnimation::default(),
            temporary_dismiss: IslandTemporaryDismiss::default(),
            timer_activity: IslandTimerActivity::default(),
            pinned_media: IslandPinnedMedia::default(),
            page_dock: IslandPageDock::default(),
            smart_positioning: IslandSmartPositioning::default(),
            follow_active_monitor: false,
            global_hotkey_enabled: true,
            global_hotkey_shortcut: default_hotkey_shortcut(),
            global_hotkey_action: default_hotkey_action(),
        }
    }
}

/// Transient HUD payload for `island:hud`: volume / brightness changed outside the app
/// (`kind` = `volume` | `brightness`), or a small system status toast (`kind` = `status`).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct IslandHudEvent {
    pub kind: String,
    /// Volume / brightness percent, or the battery percent for power toasts.
    pub value: u8,
    pub muted: bool,
    /// Status toasts only: `startup`, `wake`, `wifi_connected`, `ethernet_connected`,
    /// `cellular_connected`, `network_lost`, `bluetooth_connected`, `bluetooth_disconnected`,
    /// `charging`, `unplugged`. The frontend localises the text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub event: Option<String>,
    /// Network name (SSID) or Bluetooth device name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// Bluetooth device category (`audio`, `peripheral`, `phone`, ...).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// Bluetooth device battery percent, when Windows reports one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub battery: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IslandNotification {
    pub id: String,
    pub title: String,
    pub body: String,
    pub app_name: String,
    pub severity: String,
    pub timestamp: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub application_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_uri: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum SmtcPlaybackType {
    #[default]
    Unknown,
    Music,
    Video,
    Image,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MediaSessionSummary {
    pub session_id: String,
    pub source_app_id: String,
    pub source_app_name: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub is_playing: bool,
    #[serde(default)]
    pub playback_type_hint: SmtcPlaybackType,
    #[serde(default)]
    pub has_artwork: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct BrowserMediaContext {
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub host: String,
    #[serde(default)]
    pub page_url: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub site_name: String,
    #[serde(default)]
    pub favicon_data_url: Option<String>,
    #[serde(default)]
    pub has_media_artwork: Option<bool>,
    /// Largest cover the page published through the Media Session API.
    #[serde(default)]
    pub artwork_url: Option<String>,
    #[serde(default)]
    pub is_audible: Option<bool>,
    #[serde(default)]
    pub has_video_element: bool,
    #[serde(default)]
    pub video_width: u32,
    #[serde(default)]
    pub video_height: u32,
    #[serde(default)]
    pub duration_seconds: Option<f64>,
    #[serde(default)]
    pub duration_is_infinite: bool,
    #[serde(default)]
    pub seekable_start: Option<f64>,
    #[serde(default)]
    pub seekable_end: Option<f64>,
    #[serde(default)]
    pub current_time: Option<f64>,
    #[serde(default)]
    pub paused: bool,
    #[serde(default)]
    pub is_live_explicit: bool,
    #[serde(default)]
    pub adapter_hint: String,
    #[serde(default)]
    pub updated_at_ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MediaSessionInfo {
    pub has_session: bool,
    pub is_playing: bool,
    #[serde(default)]
    pub is_paused: bool,
    #[serde(default)]
    pub track_id: String,
    #[serde(default)]
    pub active_session_id: String,
    #[serde(default)]
    pub source_app_id: String,
    #[serde(default)]
    pub source_app_name: String,
    #[serde(default)]
    pub playback_type_hint: SmtcPlaybackType,
    #[serde(default = "default_true")]
    pub can_play_pause: bool,
    #[serde(default)]
    pub can_seek: bool,
    #[serde(default)]
    pub can_skip_next: bool,
    #[serde(default)]
    pub can_skip_previous: bool,
    /// Source app accepts shuffle / repeat changes through Windows media controls.
    #[serde(default)]
    pub can_shuffle: bool,
    #[serde(default)]
    pub can_repeat: bool,
    #[serde(default)]
    pub shuffle_active: bool,
    /// "none" | "track" | "list"
    #[serde(default = "default_repeat_mode")]
    pub repeat_mode: String,
    #[serde(default)]
    pub min_seek_seconds: f64,
    #[serde(default)]
    pub max_seek_seconds: f64,
    #[serde(default)]
    pub timeline_available: bool,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub artwork_data_url: Option<String>,
    pub progress_seconds: u32,
    pub duration_seconds: u32,
    #[serde(default)]
    pub position_seconds: f64,
    #[serde(default)]
    pub duration_precise_seconds: f64,
    #[serde(default = "default_playback_rate")]
    pub playback_rate: f64,
    #[serde(default)]
    pub position_updated_ms: f64,
    #[serde(default)]
    pub timestamp_ms: f64,
    #[serde(default)]
    pub snapshot_seq: u64,
    #[serde(default)]
    pub sessions: Vec<MediaSessionSummary>,
    #[serde(default)]
    pub selected_session_id: Option<String>,
    #[serde(default)]
    pub browser_context: Option<BrowserMediaContext>,
    #[serde(default)]
    pub site_id: Option<String>,
    #[serde(default)]
    pub site_name: Option<String>,
    #[serde(default)]
    pub site_icon_data_url: Option<String>,
    #[serde(default)]
    pub artwork_is_browser_fallback: bool,
    /// `None` = nothing pinned; `Some(false)` = the pinned session is gone (never silently replaced).
    #[serde(default)]
    pub pinned_session_available: Option<bool>,
}

fn default_repeat_mode() -> String {
    "none".into()
}

fn default_playback_rate() -> f64 {
    1.0
}

impl Default for MediaSessionInfo {
    fn default() -> Self {
        Self {
            has_session: false,
            is_playing: false,
            is_paused: false,
            track_id: String::new(),
            active_session_id: String::new(),
            source_app_id: String::new(),
            source_app_name: String::new(),
            playback_type_hint: SmtcPlaybackType::Unknown,
            can_play_pause: false,
            can_seek: false,
            can_skip_next: false,
            can_skip_previous: false,
            can_shuffle: false,
            can_repeat: false,
            shuffle_active: false,
            repeat_mode: "none".into(),
            min_seek_seconds: 0.0,
            max_seek_seconds: 0.0,
            timeline_available: false,
            title: "No Active Media".into(),
            artist: "Windows Media Session".into(),
            album: "Standby".into(),
            artwork_data_url: None,
            progress_seconds: 0,
            duration_seconds: 0,
            position_seconds: 0.0,
            duration_precise_seconds: 0.0,
            playback_rate: 1.0,
            position_updated_ms: 0.0,
            timestamp_ms: 0.0,
            snapshot_seq: 0,
            sessions: Vec::new(),
            selected_session_id: None,
            browser_context: None,
            site_id: None,
            site_name: None,
            site_icon_data_url: None,
            artwork_is_browser_fallback: false,
            pinned_session_available: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioSpectrumFrame {
    pub playing: bool,
    pub amplitude: f32,
    pub peak: f32,
    #[serde(default)]
    pub sub_bass: f32,
    pub bass: f32,
    pub mid: f32,
    #[serde(default)]
    pub high_mid: f32,
    pub treble: f32,
    pub beat: f32,
    #[serde(default)]
    pub transient: f32,
    #[serde(default)]
    pub energy: f32,
    pub spectrum: Vec<f32>,
    #[serde(default)]
    pub waveform: Vec<f32>,
    /// The 24 bands as they were heard: loudness in decibels (0 = -80 dB, 1 = full scale) with no
    /// gain, no sensitivity and no smoothing, so they never flatten out on loud music.
    /// Sent to the fullscreen player only.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub levels: Vec<f32>,
    /// Height of the leading tone (0 = E3, 1 = E6) and how clearly it stands out (0..1).
    #[serde(default)]
    pub melody: f32,
    #[serde(default)]
    pub melody_clarity: f32,
}

impl Default for AudioSpectrumFrame {
    fn default() -> Self {
        Self {
            playing: false,
            amplitude: 0.0,
            peak: 0.0,
            sub_bass: 0.0,
            bass: 0.0,
            mid: 0.0,
            high_mid: 0.0,
            treble: 0.0,
            beat: 0.0,
            transient: 0.0,
            energy: 0.0,
            spectrum: vec![0.0; 24],
            waveform: vec![0.0; 32],
            levels: Vec::new(),
            melody: 0.0,
            melody_clarity: 0.0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum VisualizerColorMode {
    #[default]
    AutoAdaptive,
    AmbientMatch,
    Complementary,
    HighContrast,
    Custom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VisualizerMode {
    Orb,
    Wave,
    Spectrum,
    Particles,
    /// Phone-style ambient smoke glow rising from the island's bottom edge.
    Aurora,
    /// Two overlapping colour blobs; morphs into a play glyph when paused.
    Duo,
    /// Undulating frosted-glass iridescent silk ribbon wave hugging the bottom edge.
    SilkWave,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnimationQuality {
    Low,
    Balanced,
    High,
    Ultra,
}

fn default_beat_threshold() -> f32 {
    1.35
}
fn default_attack_speed() -> f32 {
    0.55
}
fn default_release_speed() -> f32 {
    0.22
}
fn default_smoothing() -> f32 {
    0.35
}
fn default_adaptive_palette_intensity() -> f32 {
    0.85
}
fn default_color_transition_ms() -> u32 {
    900
}
fn default_contrast_strength() -> f32 {
    0.78
}
fn default_highlight_intensity() -> f32 {
    0.75
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LightingStudioConfig {
    pub preset: String,
    pub mode: VisualizerMode,
    pub palette_id: String,
    pub primary_color: String,
    pub secondary_color: String,
    pub accent_color: String,
    pub audio_sensitivity: f32,
    pub bass_sensitivity: f32,
    pub mid_sensitivity: f32,
    pub treble_sensitivity: f32,
    pub noise_threshold: f32,
    pub depth_3d: f32,
    pub distortion: f32,
    pub glow_intensity: f32,
    pub particle_density: f32,
    pub quality: AnimationQuality,
    pub fps_limit: u32,
    pub audio_reactivity_enabled: bool,
    #[serde(default = "default_true")]
    pub beat_detection_enabled: bool,
    #[serde(default = "default_beat_threshold")]
    pub beat_threshold: f32,
    #[serde(default = "default_attack_speed")]
    pub attack_speed: f32,
    #[serde(default = "default_release_speed")]
    pub release_speed: f32,
    #[serde(default = "default_smoothing")]
    pub smoothing: f32,
    #[serde(default)]
    pub color_mode: VisualizerColorMode,
    #[serde(default = "default_true")]
    pub ambient_sync_enabled: bool,
    #[serde(default = "default_true")]
    pub adaptive_contrast_enabled: bool,
    #[serde(default = "default_true")]
    pub custom_contrast_protection: bool,
    #[serde(default = "default_adaptive_palette_intensity")]
    pub adaptive_palette_intensity: f32,
    #[serde(default = "default_color_transition_ms")]
    pub color_transition_ms: u32,
    #[serde(default = "default_contrast_strength")]
    pub contrast_strength: f32,
    #[serde(default = "default_highlight_intensity")]
    pub highlight_intensity: f32,
}

impl LightingStudioConfig {
    /// Returns a copy with the top-level fields in `patch` applied (same semantics as the
    /// frontend's `{ ...lighting, ...patch }`). Unknown keys and wrongly typed values are
    /// rejected instead of being silently dropped.
    pub fn with_patch(&self, patch: &serde_json::Value) -> crate::errors::AppResult<Self> {
        use crate::errors::AppError;

        let Some(fields) = patch.as_object() else {
            return Err(AppError::Validation("Lighting patch must be a JSON object".into()));
        };
        let mut merged = serde_json::to_value(self)?;
        let target = merged
            .as_object_mut()
            .ok_or_else(|| AppError::Internal("LightingStudioConfig is not an object".into()))?;
        for (key, value) in fields {
            if !target.contains_key(key) {
                return Err(AppError::Validation(format!("Unknown lighting field: {key}")));
            }
            target.insert(key.clone(), value.clone());
        }
        serde_json::from_value(merged)
            .map_err(|e| AppError::Validation(format!("Invalid lighting patch: {e}")))
    }
}

impl Default for LightingStudioConfig {
    fn default() -> Self {
        Self {
            preset: "liquid-energy".into(),
            mode: VisualizerMode::Orb,
            palette_id: "cyan-teal".into(),
            primary_color: "#38BDF8".into(),
            secondary_color: "#14B8A6".into(),
            accent_color: "#60A5FA".into(),
            audio_sensitivity: 1.0,
            bass_sensitivity: 1.15,
            mid_sensitivity: 1.0,
            treble_sensitivity: 1.05,
            noise_threshold: 0.015,
            depth_3d: 0.75,
            distortion: 0.55,
            glow_intensity: 0.72,
            particle_density: 0.7,
            quality: AnimationQuality::High,
            fps_limit: 60,
            audio_reactivity_enabled: true,
            beat_detection_enabled: true,
            beat_threshold: default_beat_threshold(),
            attack_speed: default_attack_speed(),
            release_speed: default_release_speed(),
            smoothing: default_smoothing(),
            color_mode: VisualizerColorMode::AutoAdaptive,
            ambient_sync_enabled: true,
            adaptive_contrast_enabled: true,
            custom_contrast_protection: true,
            adaptive_palette_intensity: default_adaptive_palette_intensity(),
            color_transition_ms: default_color_transition_ms(),
            contrast_strength: default_contrast_strength(),
            highlight_intensity: default_highlight_intensity(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemTelemetry {
    pub battery_percent: Option<u8>,
    pub on_ac_power: bool,
    pub volume_percent: u8,
    pub muted: bool,
    pub mic_active: bool,
    /// True while any app is capturing from the microphone (Windows privacy indicator).
    #[serde(default)]
    pub mic_in_use: bool,
    /// True while any app is using the camera.
    #[serde(default)]
    pub camera_in_use: bool,
    /// Display names of the apps using the microphone / camera right now.
    #[serde(default)]
    pub mic_apps: Vec<String>,
    #[serde(default)]
    pub camera_apps: Vec<String>,
    pub network_connected: bool,
    pub network_label: String,
    /// "wifi" | "ethernet" | "cellular" | "none"
    #[serde(default = "default_network_type")]
    pub network_type: String,
    pub cpu_usage_percent: f32,
    pub memory_usage_percent: f32,
    pub reduced_motion: bool,
    #[serde(default = "default_brightness_percent")]
    pub brightness_percent: u8,
    #[serde(default)]
    pub brightness_supported: bool,
}

fn default_network_type() -> String {
    "wifi".into()
}

fn default_brightness_percent() -> u8 {
    80
}

impl Default for SystemTelemetry {
    fn default() -> Self {
        Self {
            battery_percent: Some(92),
            on_ac_power: true,
            volume_percent: 64,
            muted: false,
            mic_active: false,
            mic_in_use: false,
            camera_in_use: false,
            mic_apps: Vec::new(),
            camera_apps: Vec::new(),
            network_connected: true,
            network_label: "Wi-Fi 6E · Connected".into(),
            network_type: "wifi".into(),
            cpu_usage_percent: 14.2,
            memory_usage_percent: 48.0,
            reduced_motion: false,
            brightness_percent: 80,
            brightness_supported: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DynamicIslandState {
    pub mode: DynamicIslandMode,
    pub config: DynamicIslandConfig,
    pub active_notification: Option<IslandNotification>,
    #[serde(default)]
    pub notification_queue: Vec<IslandNotification>,
    pub media: MediaSessionInfo,
    pub telemetry: SystemTelemetry,
}

impl Default for DynamicIslandState {
    fn default() -> Self {
        Self {
            mode: DynamicIslandMode::Compact,
            config: DynamicIslandConfig::default(),
            active_notification: None,
            notification_queue: Vec::new(),
            media: MediaSessionInfo::default(),
            telemetry: SystemTelemetry::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LiquidGlassWorkspace {
    pub active_material: GlassMaterialVariant,
    pub adaptive_wallpaper_tint: bool,
    pub island: DynamicIslandConfig,
    #[serde(default)]
    pub lighting: LightingStudioConfig,
}

impl Default for LiquidGlassWorkspace {
    fn default() -> Self {
        Self {
            active_material: GlassMaterialVariant::Regular,
            adaptive_wallpaper_tint: true,
            island: DynamicIslandConfig::default(),
            lighting: LightingStudioConfig::default(),
        }
    }
}

#[cfg(test)]
mod lighting_patch_tests {
    use super::{LightingStudioConfig, VisualizerMode};
    use serde_json::json;

    #[test]
    fn applies_only_the_patched_fields() {
        let base = LightingStudioConfig::default();
        let next = base
            .with_patch(&json!({ "mode": "wave", "glow_intensity": 0.4 }))
            .unwrap();
        assert_eq!(next.mode, VisualizerMode::Wave);
        assert!((next.glow_intensity - 0.4).abs() < f32::EPSILON);
        assert_eq!(next.primary_color, base.primary_color);
        assert_eq!(next.audio_reactivity_enabled, base.audio_reactivity_enabled);
    }

    #[test]
    fn rejects_unknown_fields_and_bad_types() {
        let base = LightingStudioConfig::default();
        assert!(base.with_patch(&json!({ "label": "Aurora" })).is_err());
        assert!(base.with_patch(&json!({ "glow_intensity": "bright" })).is_err());
        assert!(base.with_patch(&json!(["mode"])).is_err());
    }
}

#[cfg(test)]
mod tests {
    use super::{
        DynamicIslandConfig, DynamicIslandState, IslandAppearanceMode, LightingStudioConfig,
        MediaSessionInfo, VisualizerColorMode, VisualizerMode,
    };

    #[test]
    fn media_session_info_defaults_and_legacy_deserialization() {
        let def = MediaSessionInfo::default();
        assert!(!def.has_session);
        assert!(!def.is_playing);
        assert!(!def.is_paused);
        assert!((def.playback_rate - 1.0).abs() < f64::EPSILON);

        let legacy_json = r#"{
            "has_session": true,
            "is_playing": true,
            "title": "Test Track",
            "artist": "Artist",
            "album": "Album",
            "artwork_data_url": null,
            "progress_seconds": 42,
            "duration_seconds": 180
        }"#;
        let parsed: MediaSessionInfo = serde_json::from_str(legacy_json).expect("valid legacy json");
        assert!(parsed.has_session);
        assert_eq!(parsed.title, "Test Track");
        assert!((parsed.playback_rate - 1.0).abs() < f64::EPSILON);
        assert_eq!(parsed.progress_seconds, 42);
    }

    #[test]
    fn dynamic_island_config_defaults_and_legacy_deserialization() {
        let def = DynamicIslandConfig::default();
        assert_eq!(def.appearance_mode, IslandAppearanceMode::Adaptive);
        assert!(def.enable_hover_expansion);
        assert_eq!(def.notification_duration_ms, 4500);
        assert!((def.animation_speed - 1.0).abs() < f32::EPSILON);
        assert!(def.auto_activity_switching);

        // Minimal legacy JSON without new appearance/behavior fields should deserialize cleanly.
        let legacy_cfg_json = r#"{
            "enabled": true,
            "overlay_window_open": false,
            "material": "dark",
            "monitor_index": 0,
            "anchor": "center",
            "top_offset_px": 12,
            "auto_collapse_seconds": 3,
            "respect_fullscreen": true,
            "audio_visualization_enabled": true,
            "visualization_fps": 30
        }"#;
        let parsed: DynamicIslandConfig =
            serde_json::from_str(legacy_cfg_json).expect("legacy config deserializes");
        assert_eq!(parsed.theme_id, "liquid-glass");
        assert_eq!(parsed.cosmic_animation_mode, "2.5d");
        assert_eq!(parsed.quick_active_color, "#C4B5FD");
        assert_eq!(parsed.appearance_mode, IslandAppearanceMode::Adaptive);
        assert!(parsed.enable_hover_expansion);
        assert!(parsed.auto_activity_switching);
        assert_eq!(parsed.notification_duration_ms, 4500);
        assert!(!parsed.follow_active_monitor);
        assert!(parsed.global_hotkey_enabled);
        assert_eq!(parsed.global_hotkey_shortcut, "alt+shift+i");
        assert_eq!(parsed.global_hotkey_action, "toggle_expand");

        let default_state = DynamicIslandState::default();
        assert!(default_state.notification_queue.is_empty());
        assert!(default_state.active_notification.is_none());
    }

    #[test]
    fn lighting_studio_config_defaults_and_legacy_deserialization() {
        let def = LightingStudioConfig::default();
        assert_eq!(def.color_mode, VisualizerColorMode::AutoAdaptive);
        assert!(def.ambient_sync_enabled);
        assert!(def.adaptive_contrast_enabled);
        assert!(def.beat_detection_enabled);

        let legacy_json = r##"{
            "preset": "liquid-energy",
            "mode": "silk_wave",
            "palette_id": "cyan-teal",
            "primary_color": "#38BDF8",
            "secondary_color": "#14B8A6",
            "accent_color": "#60A5FA",
            "audio_sensitivity": 1.0,
            "bass_sensitivity": 1.15,
            "mid_sensitivity": 1.0,
            "treble_sensitivity": 1.05,
            "noise_threshold": 0.015,
            "depth_3d": 0.75,
            "distortion": 0.55,
            "glow_intensity": 0.72,
            "particle_density": 0.7,
            "quality": "high",
            "fps_limit": 60,
            "audio_reactivity_enabled": true
        }"##;
        let parsed: LightingStudioConfig =
            serde_json::from_str(legacy_json).expect("legacy lighting deserializes");
        assert_eq!(parsed.mode, VisualizerMode::SilkWave);
        assert_eq!(parsed.color_mode, VisualizerColorMode::AutoAdaptive);
        assert!(parsed.ambient_sync_enabled);
        assert!(parsed.custom_contrast_protection);
    }

    #[test]
    fn glass_material_variant_supports_all_four_families_and_legacy_aliases() {
        use super::GlassMaterialVariant;
        for (raw, expected) in [
            ("\"clear\"", GlassMaterialVariant::Clear),
            ("\"regular\"", GlassMaterialVariant::Regular),
            ("\"frosted\"", GlassMaterialVariant::Frosted),
            ("\"tinted\"", GlassMaterialVariant::Tinted),
            ("\"ultra-thin\"", GlassMaterialVariant::UltraThin),
            ("\"thin\"", GlassMaterialVariant::Thin),
            ("\"thick\"", GlassMaterialVariant::Thick),
            ("\"dark\"", GlassMaterialVariant::Dark),
            ("\"light\"", GlassMaterialVariant::Light),
        ] {
            let parsed: GlassMaterialVariant =
                serde_json::from_str(raw).expect("glass material variant deserializes");
            assert_eq!(parsed, expected);
            assert_eq!(serde_json::to_string(&parsed).unwrap(), raw);
        }
    }
}
