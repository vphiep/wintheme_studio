use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ThemeMode {
    Dark,
    Light,
}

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
pub struct SystemDiagnostics {
    pub app_version: String,
    pub app_license: String,
    pub windows: WindowsVersionInfo,
}

/// The Windows light/dark state the island's appearance toggle reads and writes.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CurrentAppearanceSnapshot {
    pub app_mode: ThemeMode,
    pub system_mode: ThemeMode,
    pub accent_color: String,
    pub transparency_enabled: bool,
}

impl Default for CurrentAppearanceSnapshot {
    fn default() -> Self {
        Self {
            app_mode: ThemeMode::Dark,
            system_mode: ThemeMode::Dark,
            accent_color: "#00E5FF".to_string(),
            transparency_enabled: true,
        }
    }
}

fn default_true() -> bool {
    true
}

/// Unknown keys left over from older builds (backup/safety toggles) are ignored on load.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppPreferences {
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
        assert!(!parsed.start_with_windows);
        assert!(!parsed.start_minimized);
        assert!(parsed.minimize_to_tray);
        assert!(parsed.close_to_tray);
        assert!(parsed.show_tray_icon);
    }
}
