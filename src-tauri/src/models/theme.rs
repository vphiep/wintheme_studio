use serde::{Deserialize, Serialize};
use std::collections::HashMap;

use crate::errors::{AppError, AppResult};

pub const CURRENT_SCHEMA_VERSION: &str = "1.0.0";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ThemeMode {
    Dark,
    Light,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WindowCornerPreference {
    Rounded,
    Small,
    Square,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WallpaperMode {
    Fill,
    Fit,
    Stretch,
    Tile,
    Center,
    Span,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskbarAlignment {
    Left,
    Center,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskbarSearchMode {
    Hidden,
    IconOnly,
    SearchBox,
    IconAndLabel,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MultiMonitorTaskbarMode {
    All,
    MainAndOpen,
    OpenOnly,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StartMenuLayout {
    Default,
    MorePins,
    MoreRecommendations,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ThemeCategory {
    Cyberpunk,
    Minimalist,
    Glassmorphism,
    Productivity,
    Retro,
    Custom,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
pub struct CompatibilityMeta {
    #[serde(default = "default_min_build")]
    pub min_windows_build: u32,
    #[serde(default)]
    pub recommended_third_party: Vec<String>,
}

fn default_min_build() -> u32 {
    22000
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AppearanceConfig {
    pub mode: ThemeMode,
    #[serde(default)]
    pub system_mode: Option<ThemeMode>,
    pub accent_color: String,
    #[serde(default)]
    pub colorize_titlebars: bool,
    #[serde(default)]
    pub colorize_taskbar: bool,
    pub transparency: bool,
    #[serde(default)]
    pub window_corners: Option<WindowCornerPreference>,
    #[serde(default)]
    pub wallpaper: Option<String>,
    #[serde(default)]
    pub wallpaper_mode: Option<WallpaperMode>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TaskbarConfig {
    pub alignment: TaskbarAlignment,
    pub transparency: bool,
    #[serde(default)]
    pub auto_hide: bool,
    #[serde(default)]
    pub search_mode: Option<TaskbarSearchMode>,
    #[serde(default)]
    pub show_widgets: Option<bool>,
    #[serde(default)]
    pub show_task_view: Option<bool>,
    #[serde(default)]
    pub multi_monitor_mode: Option<MultiMonitorTaskbarMode>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct StartMenuConfig {
    pub layout: StartMenuLayout,
    #[serde(default = "default_true")]
    pub show_recommendations: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
pub struct IconsConfig {
    #[serde(default = "default_true")]
    pub show_this_pc: bool,
    #[serde(default = "default_true")]
    pub show_recycle_bin: bool,
    #[serde(default)]
    pub show_user_files: bool,
    #[serde(default)]
    pub show_network: bool,
    #[serde(default)]
    pub show_control_panel: bool,
    #[serde(default)]
    pub overrides: HashMap<String, String>,
}

/// Declarative `theme.json` manifest specification.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ThemeManifest {
    #[serde(default = "default_schema_version")]
    pub schema_version: String,
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_category")]
    pub category: ThemeCategory,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub compatibility: CompatibilityMeta,
    pub appearance: AppearanceConfig,
    #[serde(default)]
    pub taskbar: Option<TaskbarConfig>,
    #[serde(default)]
    pub start_menu: Option<StartMenuConfig>,
    #[serde(default)]
    pub icons: Option<IconsConfig>,
    #[serde(default)]
    pub preview: Option<String>,
}

fn default_schema_version() -> String {
    CURRENT_SCHEMA_VERSION.to_string()
}

fn default_category() -> ThemeCategory {
    ThemeCategory::Custom
}

/// Stored theme record returned to the UI.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThemeRecord {
    pub id: String,
    pub package_dir: String,
    pub is_builtin: bool,
    pub is_active: bool,
    pub last_applied_at: Option<String>,
    pub manifest: ThemeManifest,
}

/// Preview diff generated before applying a theme.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThemeApplyPlan {
    pub theme_id: String,
    pub theme_name: String,
    pub changes: Vec<PlannedChange>,
    pub warnings: Vec<String>,
    pub requires_confirmation: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlannedChange {
    pub domain: String,
    pub setting: String,
    pub current_value: String,
    pub target_value: String,
    pub native_supported: bool,
}

impl ThemeManifest {
    /// Validates all structural, security, and format constraints of a theme manifest.
    pub fn validate(&self) -> AppResult<()> {
        if self.schema_version != CURRENT_SCHEMA_VERSION {
            return Err(AppError::Validation(format!(
                "Unsupported schema_version '{}'; expected '{}'",
                self.schema_version, CURRENT_SCHEMA_VERSION
            )));
        }
        validate_slug(&self.id)?;
        if self.name.trim().is_empty() || self.name.len() > 80 {
            return Err(AppError::Validation(
                "Theme name must be between 1 and 80 characters".into(),
            ));
        }
        validate_semver(&self.version)?;
        if self.author.trim().is_empty() || self.author.len() > 80 {
            return Err(AppError::Validation(
                "Author must be between 1 and 80 characters".into(),
            ));
        }
        validate_hex_color(&self.appearance.accent_color)?;

        if let Some(ref wp) = self.appearance.wallpaper {
            validate_relative_asset_path(wp, &["png", "jpg", "jpeg", "webp", "bmp"])?;
        }
        if let Some(ref preview) = self.preview {
            validate_relative_asset_path(preview, &["png", "jpg", "jpeg", "webp"])?;
        }
        if let Some(ref icons) = self.icons {
            for (key, icon_rel) in &icons.overrides {
                if key.trim().is_empty() {
                    return Err(AppError::Validation(
                        "Icon override key cannot be empty".into(),
                    ));
                }
                validate_relative_asset_path(icon_rel, &["ico"])?;
            }
        }
        Ok(())
    }
}

pub fn validate_slug(slug: &str) -> AppResult<()> {
    let valid_len = (2..=64).contains(&slug.len());
    let mut chars = slug.chars();
    let starts_alnum = chars
        .next()
        .map(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        .unwrap_or(false);
    let all_valid = slug
        .chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_');
    if !valid_len || !starts_alnum || !all_valid {
        return Err(AppError::Validation(format!(
            "Invalid theme id '{}': use 2-64 lowercase ASCII letters, digits, '-' or '_'",
            slug
        )));
    }
    Ok(())
}

pub fn validate_semver(version: &str) -> AppResult<()> {
    let parts: Vec<&str> = version.split('.').collect();
    if parts.len() != 3 || parts.iter().any(|p| p.is_empty() || !p.chars().all(|c| c.is_ascii_digit())) {
        return Err(AppError::Validation(format!(
            "Invalid semantic version '{}'; expected MAJOR.MINOR.PATCH",
            version
        )));
    }
    Ok(())
}

pub fn validate_hex_color(color: &str) -> AppResult<()> {
    let bytes = color.as_bytes();
    if bytes.len() != 7 || bytes[0] != b'#' || !bytes[1..].iter().all(|b| b.is_ascii_hexdigit()) {
        return Err(AppError::Validation(format!(
            "Invalid accent_color '{}'; expected #RRGGBB",
            color
        )));
    }
    Ok(())
}

pub fn validate_relative_asset_path(rel_path: &str, allowed_exts: &[&str]) -> AppResult<()> {
    if rel_path.trim().is_empty()
        || rel_path.starts_with('/')
        || rel_path.starts_with('\\')
        || rel_path.contains(':')
        || rel_path.contains("..")
    {
        return Err(AppError::SecurityViolation(format!(
            "Unsafe asset path '{}': must be a relative path inside the theme package",
            rel_path
        )));
    }
    let ext = rel_path
        .rsplit('.')
        .next()
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !allowed_exts.contains(&ext.as_str()) {
        return Err(AppError::SecurityViolation(format!(
            "Disallowed asset extension '.{}' for '{}'",
            ext, rel_path
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_manifest() -> ThemeManifest {
        ThemeManifest {
            schema_version: CURRENT_SCHEMA_VERSION.into(),
            id: "cyberpunk-neon".into(),
            name: "Cyberpunk Neon".into(),
            version: "1.0.0".into(),
            author: "WinTheme Studio".into(),
            description: "Test".into(),
            category: ThemeCategory::Cyberpunk,
            tags: vec!["dark".into()],
            compatibility: CompatibilityMeta::default(),
            appearance: AppearanceConfig {
                mode: ThemeMode::Dark,
                system_mode: Some(ThemeMode::Dark),
                accent_color: "#00E5FF".into(),
                colorize_titlebars: true,
                colorize_taskbar: false,
                transparency: true,
                window_corners: Some(WindowCornerPreference::Rounded),
                wallpaper: Some("wallpaper/main.jpg".into()),
                wallpaper_mode: Some(WallpaperMode::Fill),
            },
            taskbar: Some(TaskbarConfig {
                alignment: TaskbarAlignment::Center,
                transparency: true,
                auto_hide: false,
                search_mode: Some(TaskbarSearchMode::IconOnly),
                show_widgets: Some(false),
                show_task_view: Some(true),
                multi_monitor_mode: Some(MultiMonitorTaskbarMode::All),
            }),
            start_menu: Some(StartMenuConfig {
                layout: StartMenuLayout::MorePins,
                show_recommendations: false,
            }),
            icons: Some(IconsConfig::default()),
            preview: Some("preview.png".into()),
        }
    }

    #[test]
    fn validates_clean_manifest() {
        assert!(sample_manifest().validate().is_ok());
    }

    #[test]
    fn rejects_path_traversal_and_executables() {
        let mut bad = sample_manifest();
        bad.appearance.wallpaper = Some("../secret.jpg".into());
        assert!(matches!(bad.validate(), Err(AppError::SecurityViolation(_))));

        let mut exe = sample_manifest();
        exe.appearance.wallpaper = Some("wallpaper/payload.exe".into());
        assert!(matches!(exe.validate(), Err(AppError::SecurityViolation(_))));
    }

    #[test]
    fn rejects_bad_hex_and_semver() {
        let mut bad = sample_manifest();
        bad.appearance.accent_color = "00E5FF".into();
        assert!(matches!(bad.validate(), Err(AppError::Validation(_))));

        let mut bad_ver = sample_manifest();
        bad_ver.version = "1.0".into();
        assert!(matches!(bad_ver.validate(), Err(AppError::Validation(_))));
    }
}
