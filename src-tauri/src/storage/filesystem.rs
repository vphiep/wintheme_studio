use std::path::{Path, PathBuf};

use crate::errors::{AppError, AppResult};
use crate::models::theme::ThemeManifest;
use crate::security::{resolve_contained_asset, scan_for_forbidden_files};

pub struct AppPaths {
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
    pub user_themes_dir: PathBuf,
    pub builtin_themes_dir: PathBuf,
}

impl AppPaths {
    pub fn resolve(builtin_themes_dir: PathBuf) -> AppResult<Self> {
        let base = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
            .ok_or_else(|| AppError::Internal("Unable to resolve local app data directory".into()))?;

        let data_dir = base.join("WinThemeStudio");
        let user_themes_dir = data_dir.join("themes");
        std::fs::create_dir_all(&user_themes_dir)?;

        Ok(Self {
            db_path: data_dir.join("wintheme.db"),
            data_dir,
            user_themes_dir,
            builtin_themes_dir,
        })
    }
}

pub fn load_and_validate_package(package_dir: &Path) -> AppResult<ThemeManifest> {
    if !package_dir.is_dir() {
        return Err(AppError::NotFound(format!(
            "Theme directory does not exist: {}",
            package_dir.display()
        )));
    }

    scan_for_forbidden_files(package_dir)?;

    let manifest_path = package_dir.join("theme.json");
    if !manifest_path.is_file() {
        return Err(AppError::Validation(format!(
            "Missing theme.json inside {}",
            package_dir.display()
        )));
    }

    let raw = std::fs::read_to_string(&manifest_path)?;
    let manifest: ThemeManifest = serde_json::from_str(&raw)?;
    manifest.validate()?;

    if let Some(ref rel_wp) = manifest.appearance.wallpaper {
        let resolved = resolve_contained_asset(package_dir, rel_wp)?;
        if !resolved.is_file() {
            return Err(AppError::Validation(format!(
                "Referenced wallpaper asset does not exist: {}",
                rel_wp
            )));
        }
    }
    if let Some(ref rel_preview) = manifest.preview {
        let resolved = resolve_contained_asset(package_dir, rel_preview)?;
        if !resolved.is_file() {
            return Err(AppError::Validation(format!(
                "Referenced preview asset does not exist: {}",
                rel_preview
            )));
        }
    }

    Ok(manifest)
}
