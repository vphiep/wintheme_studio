use chrono::Utc;
use uuid::Uuid;

use crate::errors::{AppError, AppResult};
use crate::models::settings::{BackupRecord, CurrentAppearanceSnapshot};
use crate::platform::win32::Win32Platform;
use crate::storage::database::Database;

pub struct BackupService;

impl BackupService {
    pub fn ensure_baseline_captured(db: &Database) -> AppResult<()> {
        if db.get_baseline_backup()?.is_some() {
            return Ok(());
        }
        let snapshot = Win32Platform::read_current_appearance()?;
        let record = BackupRecord {
            id: Uuid::new_v4().to_string(),
            label: "Initial Windows 11 Baseline".into(),
            scope: "full".into(),
            is_baseline: true,
            created_at: Utc::now().to_rfc3339(),
            snapshot,
        };
        db.insert_backup(&record)?;
        db.record_audit(
            "capture_baseline",
            &record.id,
            "success",
            "Captured initial Windows appearance baseline before any modification",
            Some(&record.id),
        )?;
        Ok(())
    }

    pub fn create_snapshot(db: &Database, label: &str, scope: &str) -> AppResult<BackupRecord> {
        let snapshot = Win32Platform::read_current_appearance()?;
        let record = BackupRecord {
            id: Uuid::new_v4().to_string(),
            label: label.to_string(),
            scope: scope.to_string(),
            is_baseline: false,
            created_at: Utc::now().to_rfc3339(),
            snapshot,
        };
        db.insert_backup(&record)?;
        Ok(record)
    }

    pub fn restore_snapshot(db: &Database, backup_id: &str) -> AppResult<CurrentAppearanceSnapshot> {
        let target = db
            .get_backup(backup_id)?
            .ok_or_else(|| AppError::NotFound(format!("Backup snapshot '{backup_id}' not found")))?;

        let safety_backup = Self::create_snapshot(
            db,
            &format!("Pre-rollback snapshot before restoring '{}'", target.label),
            "full",
        )?;

        Self::apply_snapshot(&target.snapshot)?;
        db.record_audit(
            "restore_backup",
            backup_id,
            "success",
            &format!("Restored snapshot '{}'", target.label),
            Some(&safety_backup.id),
        )?;
        Ok(target.snapshot)
    }

    pub fn restore_windows_defaults(db: &Database) -> AppResult<CurrentAppearanceSnapshot> {
        let safety_backup = Self::create_snapshot(db, "Pre-default reset snapshot", "full")?;

        let defaults = CurrentAppearanceSnapshot {
            accent_color: "#0078D4".into(),
            ..CurrentAppearanceSnapshot::default()
        };
        Self::apply_snapshot(&defaults)?;
        db.record_audit(
            "restore_defaults",
            "windows-11-defaults",
            "success",
            "Restored Windows 11 default appearance settings",
            Some(&safety_backup.id),
        )?;
        Ok(defaults)
    }

    pub fn apply_snapshot(snap: &CurrentAppearanceSnapshot) -> AppResult<()> {
        Win32Platform::apply_appearance(
            snap.app_mode,
            snap.system_mode,
            &snap.accent_color,
            snap.transparency_enabled,
            snap.colorize_titlebars,
            snap.colorize_taskbar,
        )?;
        Win32Platform::apply_taskbar(&snap.taskbar)?;
        let _ = Win32Platform::apply_start_menu(&snap.start_menu);
        Win32Platform::apply_desktop_icons(&snap.icons)?;
        if let Some(ref wp) = snap.wallpaper_path {
            let wp_path = std::path::Path::new(wp);
            if wp_path.is_file() {
                Win32Platform::set_wallpaper(wp_path, None, snap.wallpaper_mode)?;
            }
        }
        Ok(())
    }
}
