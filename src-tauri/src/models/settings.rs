use serde::{Deserialize, Serialize};

use super::theme::{
    IconsConfig, StartMenuConfig, TaskbarAlignment, TaskbarConfig, TaskbarSearchMode, ThemeMode,
    WallpaperMode, WindowCornerPreference,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WindowsVersionInfo {
    pub os_name: String,
    pub display_version: String,
    pub build_number: u32,
    pub edition: String,
    pub is_windows_11: bool,
    pub supports_start_layout: bool,
    pub supports_system_backdrop: bool,
    pub taskbar_icon_size_native: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThirdPartyToolStatus {
    pub id: String,
    pub name: String,
    pub installed: bool,
    pub running: bool,
    pub role: String,
    pub conflicts_with: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemDiagnostics {
    pub windows: WindowsVersionInfo,
    pub third_party_tools: Vec<ThirdPartyToolStatus>,
    pub conflicts: Vec<String>,
    pub active_theme_id: Option<String>,
    pub has_baseline_backup: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonitorWallpaperInfo {
    pub monitor_id: String,
    pub device_name: String,
    pub wallpaper_path: Option<String>,
    pub width: u32,
    pub height: u32,
    pub is_primary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CurrentAppearanceSnapshot {
    pub app_mode: ThemeMode,
    pub system_mode: ThemeMode,
    pub accent_color: String,
    pub transparency_enabled: bool,
    pub colorize_titlebars: bool,
    pub colorize_taskbar: bool,
    pub window_corners: WindowCornerPreference,
    pub wallpaper_path: Option<String>,
    pub wallpaper_mode: WallpaperMode,
    pub taskbar: TaskbarConfig,
    pub start_menu: StartMenuConfig,
    pub icons: IconsConfig,
}

impl Default for CurrentAppearanceSnapshot {
    fn default() -> Self {
        Self {
            app_mode: ThemeMode::Dark,
            system_mode: ThemeMode::Dark,
            accent_color: "#00E5FF".to_string(),
            transparency_enabled: true,
            colorize_titlebars: false,
            colorize_taskbar: false,
            window_corners: WindowCornerPreference::Rounded,
            wallpaper_path: None,
            wallpaper_mode: WallpaperMode::Fill,
            taskbar: TaskbarConfig {
                alignment: TaskbarAlignment::Center,
                transparency: true,
                auto_hide: false,
                search_mode: Some(TaskbarSearchMode::IconOnly),
                show_widgets: Some(true),
                show_task_view: Some(true),
                multi_monitor_mode: Some(super::theme::MultiMonitorTaskbarMode::All),
            },
            start_menu: StartMenuConfig {
                layout: super::theme::StartMenuLayout::Default,
                show_recommendations: true,
            },
            icons: IconsConfig::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupRecord {
    pub id: String,
    pub label: String,
    pub scope: String,
    pub is_baseline: bool,
    pub created_at: String,
    pub snapshot: CurrentAppearanceSnapshot,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditLogEntry {
    pub id: i64,
    pub action: String,
    pub target: String,
    pub status: String,
    pub details: String,
    pub backup_id: Option<String>,
    pub created_at: String,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppPreferences {
    #[serde(default = "default_true")]
    pub auto_backup_before_apply: bool,
    #[serde(default = "default_true")]
    pub confirm_risky_operations: bool,
    #[serde(default = "default_true")]
    pub live_preview_enabled: bool,
    #[serde(default = "default_true")]
    pub third_party_warnings_enabled: bool,
    #[serde(default)]
    pub start_with_windows: bool,
    #[serde(default)]
    pub start_minimized: bool,
    #[serde(default = "default_true")]
    pub minimize_to_tray: bool,
    #[serde(default = "default_true")]
    pub close_to_tray: bool,
    #[serde(default = "default_true")]
    pub show_tray_icon: bool,
}

impl Default for AppPreferences {
    fn default() -> Self {
        Self {
            auto_backup_before_apply: true,
            confirm_risky_operations: true,
            live_preview_enabled: true,
            third_party_warnings_enabled: true,
            start_with_windows: false,
            start_minimized: false,
            minimize_to_tray: true,
            close_to_tray: true,
            show_tray_icon: true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preferences_deserializes_legacy_json_with_tray_defaults() {
        let legacy = r#"{
            "auto_backup_before_apply": false,
            "confirm_risky_operations": true,
            "live_preview_enabled": true,
            "third_party_warnings_enabled": false
        }"#;
        let parsed: AppPreferences = serde_json::from_str(legacy).unwrap();
        assert!(!parsed.auto_backup_before_apply);
        assert!(!parsed.start_with_windows);
        assert!(!parsed.start_minimized);
        assert!(parsed.minimize_to_tray);
        assert!(parsed.close_to_tray);
        assert!(parsed.show_tray_icon);
    }
}
