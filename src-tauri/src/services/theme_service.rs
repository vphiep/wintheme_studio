use std::path::Path;

use crate::errors::{AppError, AppResult};
use crate::models::theme::{PlannedChange, ThemeApplyPlan, ThemeManifest, ThemeRecord, WallpaperMode};
use crate::platform::win32::Win32Platform;
use crate::security::resolve_contained_asset;
use crate::services::backup_service::BackupService;
use crate::storage::database::Database;
use crate::storage::filesystem::load_and_validate_package;

pub struct ThemeService;

impl ThemeService {
    pub fn sync_theme_library(db: &Database, builtin_dir: &Path, user_dir: &Path) -> AppResult<Vec<ThemeRecord>> {
        Self::scan_dir(db, builtin_dir, true)?;
        Self::scan_dir(db, user_dir, false)?;
        db.list_themes()
    }

    fn scan_dir(db: &Database, root: &Path, is_builtin: bool) -> AppResult<()> {
        if !root.is_dir() {
            return Ok(());
        }
        for entry in std::fs::read_dir(root)? {
            let entry = entry?;
            let path = entry.path();
            if !path.is_dir() || !path.join("theme.json").is_file() {
                continue;
            }
            match load_and_validate_package(&path) {
                Ok(manifest) => {
                    db.upsert_theme(&manifest, &path.to_string_lossy(), is_builtin)?;
                }
                Err(err) => {
                    tracing::warn!("Skipping invalid theme package '{}': {}", path.display(), err);
                }
            }
        }
        Ok(())
    }

    pub fn preview_theme_plan(db: &Database, theme_id: &str) -> AppResult<ThemeApplyPlan> {
        let record = db
            .get_theme(theme_id)?
            .ok_or_else(|| AppError::NotFound(format!("Theme '{theme_id}' not found")))?;
        let current = Win32Platform::read_current_appearance()?;
        let win = Win32Platform::probe_windows_version();
        let (_, conflicts) = Win32Platform::detect_third_party_tools();

        let mut changes = Vec::new();
        let m = &record.manifest;

        changes.push(PlannedChange {
            domain: "Appearance".into(),
            setting: "App Mode".into(),
            current_value: format!("{:?}", current.app_mode),
            target_value: format!("{:?}", m.appearance.mode),
            native_supported: true,
        });
        changes.push(PlannedChange {
            domain: "Appearance".into(),
            setting: "Accent Color".into(),
            current_value: current.accent_color,
            target_value: m.appearance.accent_color.clone(),
            native_supported: true,
        });
        changes.push(PlannedChange {
            domain: "Appearance".into(),
            setting: "Transparency".into(),
            current_value: current.transparency_enabled.to_string(),
            target_value: m.appearance.transparency.to_string(),
            native_supported: true,
        });
        if let Some(ref wp) = m.appearance.wallpaper {
            changes.push(PlannedChange {
                domain: "Wallpaper".into(),
                setting: "Desktop Image".into(),
                current_value: current.wallpaper_path.unwrap_or_else(|| "System Default".into()),
                target_value: wp.clone(),
                native_supported: true,
            });
        }
        if let Some(ref tb) = m.taskbar {
            changes.push(PlannedChange {
                domain: "Taskbar".into(),
                setting: "Alignment".into(),
                current_value: format!("{:?}", current.taskbar.alignment),
                target_value: format!("{:?}", tb.alignment),
                native_supported: true,
            });
        }
        if let Some(ref sm) = m.start_menu {
            changes.push(PlannedChange {
                domain: "Start Menu".into(),
                setting: "Layout".into(),
                current_value: format!("{:?}", current.start_menu.layout),
                target_value: format!("{:?}", sm.layout),
                native_supported: win.supports_start_layout,
            });
        }

        let mut warnings = conflicts;
        if win.build_number < m.compatibility.min_windows_build {
            warnings.push(format!(
                "Theme targets Windows build {}+, current build is {}",
                m.compatibility.min_windows_build, win.build_number
            ));
        }
        if !m.compatibility.recommended_third_party.is_empty() {
            warnings.push(format!(
                "Optional visual enhancements rely on third-party tools: {}",
                m.compatibility.recommended_third_party.join(", ")
            ));
        }

        Ok(ThemeApplyPlan {
            theme_id: record.id,
            theme_name: m.name.clone(),
            changes,
            requires_confirmation: !warnings.is_empty(),
            warnings,
        })
    }

    pub fn apply_theme(db: &Database, theme_id: &str) -> AppResult<ThemeRecord> {
        let record = db
            .get_theme(theme_id)?
            .ok_or_else(|| AppError::NotFound(format!("Theme '{theme_id}' not found")))?;
        let pkg_dir = Path::new(&record.package_dir);
        let manifest: ThemeManifest = load_and_validate_package(pkg_dir)?;

        let prefs = db.get_preferences()?;
        let backup_id = if prefs.auto_backup_before_apply {
            let snap = BackupService::create_snapshot(
                db,
                &format!("Auto-backup before '{}'", manifest.name),
                "theme",
            )?;
            Some(snap.id)
        } else {
            None
        };

        Win32Platform::apply_appearance(
            manifest.appearance.mode,
            manifest.appearance.system_mode.unwrap_or(manifest.appearance.mode),
            &manifest.appearance.accent_color,
            manifest.appearance.transparency,
            manifest.appearance.colorize_titlebars,
            manifest.appearance.colorize_taskbar,
        )?;

        if let Some(ref wp_rel) = manifest.appearance.wallpaper {
            let wp_abs = resolve_contained_asset(pkg_dir, wp_rel)?;
            let wp_mode = manifest.appearance.wallpaper_mode.unwrap_or(WallpaperMode::Fill);
            Win32Platform::set_wallpaper(&wp_abs, None, wp_mode)?;
        }

        if let Some(ref tb) = manifest.taskbar {
            Win32Platform::apply_taskbar(tb)?;
        }
        if let Some(ref sm) = manifest.start_menu {
            let _ = Win32Platform::apply_start_menu(sm);
        }
        if let Some(ref icons) = manifest.icons {
            Win32Platform::apply_desktop_icons(icons)?;
        }

        db.mark_theme_active(&record.id)?;
        db.record_audit(
            "apply_theme",
            &record.id,
            "success",
            &format!("Applied theme '{}' v{}", manifest.name, manifest.version),
            backup_id.as_deref(),
        )?;

        db.get_theme(&record.id)?
            .ok_or_else(|| AppError::Internal("Theme missing after update".into()))
    }
}
