use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GlassMaterialVariant {
    UltraThin,
    Thin,
    Regular,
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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DynamicIslandConfig {
    pub enabled: bool,
    pub overlay_window_open: bool,
    pub material: GlassMaterialVariant,
    pub monitor_index: usize,
    pub anchor: IslandHorizontalAnchor,
    pub top_offset_px: i32,
    pub auto_collapse_seconds: u64,
    pub respect_fullscreen: bool,
    #[serde(default = "default_true")]
    pub audio_visualization_enabled: bool,
    #[serde(default = "default_viz_fps")]
    pub visualization_fps: u32,
}

fn default_true() -> bool {
    true
}

fn default_viz_fps() -> u32 {
    30
}

impl Default for DynamicIslandConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            overlay_window_open: false,
            material: GlassMaterialVariant::Dark,
            monitor_index: 0,
            anchor: IslandHorizontalAnchor::Center,
            top_offset_px: 12,
            auto_collapse_seconds: 3,
            respect_fullscreen: true,
            audio_visualization_enabled: true,
            visualization_fps: 30,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IslandNotification {
    pub id: String,
    pub title: String,
    pub body: String,
    pub app_name: String,
    pub severity: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MediaSessionInfo {
    pub has_session: bool,
    pub is_playing: bool,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub artwork_data_url: Option<String>,
    pub progress_seconds: u32,
    pub duration_seconds: u32,
}

impl Default for MediaSessionInfo {
    fn default() -> Self {
        Self {
            has_session: false,
            is_playing: false,
            title: "No Active Media".into(),
            artist: "Windows Media Session".into(),
            album: "Standby".into(),
            artwork_data_url: None,
            progress_seconds: 0,
            duration_seconds: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioSpectrumFrame {
    pub rms: f32,
    pub bass: f32,
    pub mid: f32,
    pub treble: f32,
    pub bands: Vec<f32>,
}

impl Default for AudioSpectrumFrame {
    fn default() -> Self {
        Self {
            rms: 0.0,
            bass: 0.0,
            mid: 0.0,
            treble: 0.0,
            bands: vec![0.0; 12],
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
    pub network_connected: bool,
    pub network_label: String,
    pub cpu_usage_percent: f32,
    pub memory_usage_percent: f32,
    pub reduced_motion: bool,
}

impl Default for SystemTelemetry {
    fn default() -> Self {
        Self {
            battery_percent: Some(92),
            on_ac_power: true,
            volume_percent: 64,
            muted: false,
            mic_active: false,
            network_connected: true,
            network_label: "Wi-Fi 6E · Connected".into(),
            cpu_usage_percent: 14.2,
            memory_usage_percent: 48.0,
            reduced_motion: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DynamicIslandState {
    pub mode: DynamicIslandMode,
    pub config: DynamicIslandConfig,
    pub active_notification: Option<IslandNotification>,
    pub media: MediaSessionInfo,
    pub telemetry: SystemTelemetry,
}

impl Default for DynamicIslandState {
    fn default() -> Self {
        Self {
            mode: DynamicIslandMode::Compact,
            config: DynamicIslandConfig::default(),
            active_notification: None,
            media: MediaSessionInfo::default(),
            telemetry: SystemTelemetry::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DockShortcutItem {
    pub id: String,
    pub label: String,
    pub target: String,
    pub accent: String,
    pub icon_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DockConfig {
    pub enabled: bool,
    pub material: GlassMaterialVariant,
    pub position: String,
    pub icon_size: u32,
    pub icon_spacing: u32,
    pub magnification_scale: f32,
    pub auto_hide: bool,
    pub monitor_index: usize,
    #[serde(default = "default_dock_shortcuts")]
    pub shortcuts: Vec<DockShortcutItem>,
}

fn default_dock_shortcuts() -> Vec<DockShortcutItem> {
    vec![
        DockShortcutItem {
            id: "explorer".into(),
            label: "Explorer".into(),
            target: "explorer.exe".into(),
            accent: "#38BDF8".into(),
            icon_key: "folder".into(),
        },
        DockShortcutItem {
            id: "terminal".into(),
            label: "Terminal".into(),
            target: "wt.exe".into(),
            accent: "#34D399".into(),
            icon_key: "terminal".into(),
        },
        DockShortcutItem {
            id: "notepad".into(),
            label: "Notes".into(),
            target: "notepad.exe".into(),
            accent: "#FBBF24".into(),
            icon_key: "notes".into(),
        },
        DockShortcutItem {
            id: "settings".into(),
            label: "Settings".into(),
            target: "ms-settings:".into(),
            accent: "#60A5FA".into(),
            icon_key: "settings".into(),
        },
        DockShortcutItem {
            id: "taskmgr".into(),
            label: "Activity".into(),
            target: "taskmgr.exe".into(),
            accent: "#A78BFA".into(),
            icon_key: "activity".into(),
        },
    ]
}

impl Default for DockConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            material: GlassMaterialVariant::Thin,
            position: "bottom".into(),
            icon_size: 46,
            icon_spacing: 10,
            magnification_scale: 1.45,
            auto_hide: false,
            monitor_index: 0,
            shortcuts: default_dock_shortcuts(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WidgetLayoutItem {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub enabled: bool,
    pub material: GlassMaterialVariant,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LiquidGlassWorkspace {
    pub active_material: GlassMaterialVariant,
    pub adaptive_wallpaper_tint: bool,
    pub island: DynamicIslandConfig,
    pub dock: DockConfig,
    pub widgets: Vec<WidgetLayoutItem>,
}

impl Default for LiquidGlassWorkspace {
    fn default() -> Self {
        Self {
            active_material: GlassMaterialVariant::Regular,
            adaptive_wallpaper_tint: true,
            island: DynamicIslandConfig::default(),
            dock: DockConfig::default(),
            widgets: vec![
                WidgetLayoutItem {
                    id: "widget-clock".into(),
                    kind: "clock".into(),
                    title: "Clock".into(),
                    enabled: true,
                    material: GlassMaterialVariant::Thin,
                    x: 32,
                    y: 78,
                    width: 270,
                    height: 152,
                },
                WidgetLayoutItem {
                    id: "widget-calendar".into(),
                    kind: "calendar".into(),
                    title: "Calendar".into(),
                    enabled: true,
                    material: GlassMaterialVariant::Regular,
                    x: 32,
                    y: 250,
                    width: 270,
                    height: 244,
                },
                WidgetLayoutItem {
                    id: "widget-system".into(),
                    kind: "system".into(),
                    title: "System Monitor".into(),
                    enabled: true,
                    material: GlassMaterialVariant::Regular,
                    x: 322,
                    y: 78,
                    width: 288,
                    height: 176,
                },
            ],
        }
    }
}
