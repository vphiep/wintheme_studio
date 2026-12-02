use std::path::Path;
use std::sync::Mutex;

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};

use crate::errors::{AppError, AppResult};
use crate::models::liquid_glass::LiquidGlassWorkspace;
use crate::models::settings::{
    AppPreferences, AuditLogEntry, BackupRecord, CurrentAppearanceSnapshot,
};
use crate::models::theme::{ThemeManifest, ThemeRecord};

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    /// Opens (or creates) the SQLite database at `db_path` and runs schema migrations.
    pub fn open(db_path: &Path) -> AppResult<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(db_path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.migrate()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> AppResult<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.migrate()?;
        Ok(db)
    }

    fn lock_conn(&self) -> AppResult<std::sync::MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|e| AppError::Internal(format!("Database mutex poisoned: {e}")))
    }

    fn migrate(&self) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS themes (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                version TEXT NOT NULL,
                author TEXT NOT NULL,
                category TEXT NOT NULL,
                package_dir TEXT NOT NULL,
                manifest_json TEXT NOT NULL,
                is_builtin INTEGER NOT NULL DEFAULT 0,
                is_active INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                last_applied_at TEXT
            );

            CREATE TABLE IF NOT EXISTS backups (
                id TEXT PRIMARY KEY,
                label TEXT NOT NULL,
                scope TEXT NOT NULL,
                is_baseline INTEGER NOT NULL DEFAULT 0,
                snapshot_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                action TEXT NOT NULL,
                target TEXT NOT NULL,
                status TEXT NOT NULL,
                details TEXT NOT NULL,
                backup_id TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            "#,
        )?;
        Ok(())
    }

    pub fn upsert_theme(&self, manifest: &ThemeManifest, package_dir: &str, is_builtin: bool) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();
        let manifest_json = serde_json::to_string(manifest)?;
        let category = serde_json::to_string(&manifest.category)?;

        conn.execute(
            r#"
            INSERT INTO themes (
                id, name, version, author, category, package_dir,
                manifest_json, is_builtin, is_active, created_at, updated_at
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?9)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                version = excluded.version,
                author = excluded.author,
                category = excluded.category,
                package_dir = excluded.package_dir,
                manifest_json = excluded.manifest_json,
                is_builtin = excluded.is_builtin,
                updated_at = excluded.updated_at
            "#,
            params![
                manifest.id,
                manifest.name,
                manifest.version,
                manifest.author,
                category.trim_matches('"'),
                package_dir,
                manifest_json,
                is_builtin as i32,
                now
            ],
        )?;
        Ok(())
    }

    pub fn list_themes(&self) -> AppResult<Vec<ThemeRecord>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            r#"
            SELECT id, package_dir, is_builtin, is_active, last_applied_at, manifest_json
            FROM themes
            ORDER BY is_active DESC, is_builtin DESC, name ASC
            "#,
        )?;
        let rows = stmt.query_map([], |row| {
            let id: String = row.get(0)?;
            let package_dir: String = row.get(1)?;
            let is_builtin: i32 = row.get(2)?;
            let is_active: i32 = row.get(3)?;
            let last_applied_at: Option<String> = row.get(4)?;
            let manifest_json: String = row.get(5)?;
            Ok((id, package_dir, is_builtin != 0, is_active != 0, last_applied_at, manifest_json))
        })?;

        let mut records = Vec::new();
        for row in rows {
            let (id, package_dir, is_builtin, is_active, last_applied_at, manifest_json) = row?;
            let manifest: ThemeManifest = serde_json::from_str(&manifest_json)?;
            records.push(ThemeRecord {
                id,
                package_dir,
                is_builtin,
                is_active,
                last_applied_at,
                manifest,
            });
        }
        Ok(records)
    }

    pub fn get_theme(&self, theme_id: &str) -> AppResult<Option<ThemeRecord>> {
        let conn = self.lock_conn()?;
        let row = conn
            .query_row(
                r#"
                SELECT id, package_dir, is_builtin, is_active, last_applied_at, manifest_json
                FROM themes WHERE id = ?1
                "#,
                params![theme_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i32>(2)? != 0,
                        row.get::<_, i32>(3)? != 0,
                        row.get::<_, Option<String>>(4)?,
                        row.get::<_, String>(5)?,
                    ))
                },
            )
            .optional()?;

        match row {
            Some((id, package_dir, is_builtin, is_active, last_applied_at, manifest_json)) => {
                let manifest: ThemeManifest = serde_json::from_str(&manifest_json)?;
                Ok(Some(ThemeRecord {
                    id,
                    package_dir,
                    is_builtin,
                    is_active,
                    last_applied_at,
                    manifest,
                }))
            }
            None => Ok(None),
        }
    }

    pub fn mark_theme_active(&self, theme_id: &str) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();
        conn.execute("UPDATE themes SET is_active = 0", [])?;
        conn.execute(
            "UPDATE themes SET is_active = 1, last_applied_at = ?2 WHERE id = ?1",
            params![theme_id, now],
        )?;
        Ok(())
    }

    pub fn active_theme_id(&self) -> AppResult<Option<String>> {
        let conn = self.lock_conn()?;
        conn.query_row(
            "SELECT id FROM themes WHERE is_active = 1 LIMIT 1",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn insert_backup(&self, record: &BackupRecord) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let snapshot_json = serde_json::to_string(&record.snapshot)?;
        conn.execute(
            r#"
            INSERT INTO backups (id, label, scope, is_baseline, snapshot_json, created_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            "#,
            params![
                record.id,
                record.label,
                record.scope,
                record.is_baseline as i32,
                snapshot_json,
                record.created_at
            ],
        )?;
        Ok(())
    }

    pub fn list_backups(&self, limit: usize) -> AppResult<Vec<BackupRecord>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            r#"
            SELECT id, label, scope, is_baseline, snapshot_json, created_at
            FROM backups
            ORDER BY is_baseline DESC, created_at DESC
            LIMIT ?1
            "#,
        )?;
        let rows = stmt.query_map(params![limit as i64], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i32>(3)? != 0,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
            ))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (id, label, scope, is_baseline, snapshot_json, created_at) = row?;
            let snapshot: CurrentAppearanceSnapshot = serde_json::from_str(&snapshot_json)?;
            out.push(BackupRecord {
                id,
                label,
                scope,
                is_baseline,
                created_at,
                snapshot,
            });
        }
        Ok(out)
    }

    pub fn get_backup(&self, backup_id: &str) -> AppResult<Option<BackupRecord>> {
        let conn = self.lock_conn()?;
        let row = conn
            .query_row(
                "SELECT id, label, scope, is_baseline, snapshot_json, created_at FROM backups WHERE id = ?1",
                params![backup_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, i32>(3)? != 0,
                        row.get::<_, String>(4)?,
                        row.get::<_, String>(5)?,
                    ))
                },
            )
            .optional()?;
        match row {
            Some((id, label, scope, is_baseline, snapshot_json, created_at)) => {
                Ok(Some(BackupRecord {
                    id,
                    label,
                    scope,
                    is_baseline,
                    created_at,
                    snapshot: serde_json::from_str(&snapshot_json)?,
                }))
            }
            None => Ok(None),
        }
    }

    pub fn get_baseline_backup(&self) -> AppResult<Option<BackupRecord>> {
        let conn = self.lock_conn()?;
        let row = conn
            .query_row(
                "SELECT id, label, scope, is_baseline, snapshot_json, created_at FROM backups WHERE is_baseline = 1 ORDER BY created_at ASC LIMIT 1",
                [],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, i32>(3)? != 0,
                        row.get::<_, String>(4)?,
                        row.get::<_, String>(5)?,
                    ))
                },
            )
            .optional()?;
        match row {
            Some((id, label, scope, is_baseline, snapshot_json, created_at)) => {
                Ok(Some(BackupRecord {
                    id,
                    label,
                    scope,
                    is_baseline,
                    created_at,
                    snapshot: serde_json::from_str(&snapshot_json)?,
                }))
            }
            None => Ok(None),
        }
    }

    pub fn record_audit(
        &self,
        action: &str,
        target: &str,
        status: &str,
        details: &str,
        backup_id: Option<&str>,
    ) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();
        conn.execute(
            r#"
            INSERT INTO audit_logs (action, target, status, details, backup_id, created_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            "#,
            params![action, target, status, details, backup_id, now],
        )?;
        Ok(())
    }

    pub fn list_audit_logs(&self, limit: usize) -> AppResult<Vec<AuditLogEntry>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            r#"
            SELECT id, action, target, status, details, backup_id, created_at
            FROM audit_logs
            ORDER BY id DESC
            LIMIT ?1
            "#,
        )?;
        let rows = stmt.query_map(params![limit as i64], |row| {
            Ok(AuditLogEntry {
                id: row.get(0)?,
                action: row.get(1)?,
                target: row.get(2)?,
                status: row.get(3)?,
                details: row.get(4)?,
                backup_id: row.get(5)?,
                created_at: row.get(6)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    pub fn get_preferences(&self) -> AppResult<AppPreferences> {
        let conn = self.lock_conn()?;
        let json: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = 'preferences'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        match json {
            Some(raw) => Ok(serde_json::from_str(&raw)?),
            None => Ok(AppPreferences::default()),
        }
    }

    pub fn save_preferences(&self, prefs: &AppPreferences) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();
        let value = serde_json::to_string(prefs)?;
        conn.execute(
            r#"
            INSERT INTO app_settings (key, value, updated_at)
            VALUES ('preferences', ?1, ?2)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            "#,
            params![value, now],
        )?;
        Ok(())
    }

    pub fn get_liquid_glass_workspace(&self) -> AppResult<LiquidGlassWorkspace> {
        let conn = self.lock_conn()?;
        let json: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = 'liquid_glass_workspace'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        match json {
            Some(raw) => Ok(serde_json::from_str(&raw)?),
            None => Ok(LiquidGlassWorkspace::default()),
        }
    }

    pub fn save_liquid_glass_workspace(&self, workspace: &LiquidGlassWorkspace) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();
        let value = serde_json::to_string(workspace)?;
        conn.execute(
            r#"
            INSERT INTO app_settings (key, value, updated_at)
            VALUES ('liquid_glass_workspace', ?1, ?2)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            "#,
            params![value, now],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::liquid_glass::GlassMaterialVariant;

    #[test]
    fn persists_liquid_glass_workspace_state() {
        let db = Database::open_in_memory().unwrap();
        let mut ws = LiquidGlassWorkspace::default();
        ws.active_material = GlassMaterialVariant::UltraThin;
        ws.island.top_offset_px = 18;
        db.save_liquid_glass_workspace(&ws).unwrap();

        let loaded = db.get_liquid_glass_workspace().unwrap();
        assert_eq!(loaded.active_material, GlassMaterialVariant::UltraThin);
        assert_eq!(loaded.island.top_offset_px, 18);
        assert_eq!(loaded.widgets.len(), 3);
    }
}
