use std::path::Path;
use std::sync::Mutex;

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};

use crate::errors::{AppError, AppResult};
use crate::models::liquid_glass::LiquidGlassWorkspace;
use crate::models::settings::AppPreferences;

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
            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            "#,
        )?;
        Ok(())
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
        Self::read_workspace(&conn)
    }

    pub fn save_liquid_glass_workspace(&self, workspace: &LiquidGlassWorkspace) -> AppResult<()> {
        let conn = self.lock_conn()?;
        Self::write_workspace(&conn, workspace)
    }

    /// Read-modify-write of the workspace under one lock, so two writers (Studio, overlay,
    /// tray) can never interleave and drop each other's changes. `apply` must not touch `self`.
    pub fn update_liquid_glass_workspace<F>(&self, apply: F) -> AppResult<LiquidGlassWorkspace>
    where
        F: FnOnce(&mut LiquidGlassWorkspace) -> AppResult<()>,
    {
        let conn = self.lock_conn()?;
        let mut workspace = Self::read_workspace(&conn)?;
        apply(&mut workspace)?;
        Self::write_workspace(&conn, &workspace)?;
        Ok(workspace)
    }

    fn read_workspace(conn: &Connection) -> AppResult<LiquidGlassWorkspace> {
        let json: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = 'liquid_glass_workspace'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        let mut workspace: LiquidGlassWorkspace = match json {
            Some(raw) => serde_json::from_str(&raw)?,
            None => LiquidGlassWorkspace::default(),
        };
        // Seed the Smart Island app-profile catalog (new built-ins reach existing users).
        crate::services::smart_island::profiles::normalize_profiles(
            &mut workspace.island.smart_positioning.app_profiles,
        );
        Ok(workspace)
    }

    pub fn get_playback_queue(&self) -> AppResult<crate::models::queue::PersistedQueueState> {
        let conn = self.lock_conn()?;
        let json: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = 'playback_queue'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        match json {
            Some(raw) => Ok(serde_json::from_str(&raw)?),
            None => Ok(crate::models::queue::PersistedQueueState::default()),
        }
    }

    pub fn save_playback_queue(
        &self,
        queue: &crate::models::queue::PersistedQueueState,
    ) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();
        let value = serde_json::to_string(queue)?;
        conn.execute(
            r#"
            INSERT INTO app_settings (key, value, updated_at)
            VALUES ('playback_queue', ?1, ?2)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            "#,
            params![value, now],
        )?;
        Ok(())
    }

    pub fn get_spotify_client_id(&self) -> AppResult<Option<String>> {
        let conn = self.lock_conn()?;
        let val: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = 'spotify_client_id'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        Ok(val.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
    }

    pub fn save_spotify_client_id(&self, client_id: Option<&str>) -> AppResult<()> {
        let conn = self.lock_conn()?;
        match client_id.map(str::trim).filter(|s| !s.is_empty()) {
            Some(clean) => {
                let now = Utc::now().to_rfc3339();
                conn.execute(
                    r#"
                    INSERT INTO app_settings (key, value, updated_at)
                    VALUES ('spotify_client_id', ?1, ?2)
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                    "#,
                    params![clean, now],
                )?;
            }
            None => {
                conn.execute("DELETE FROM app_settings WHERE key = 'spotify_client_id'", [])?;
            }
        }
        Ok(())
    }

    /// Reads the DPAPI-encrypted Spotify token blob (never plain JSON tokens).
    pub fn get_spotify_secret_blob(&self) -> AppResult<Option<String>> {
        let conn = self.lock_conn()?;
        let val: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = 'spotify_tokens_dpapi'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        Ok(val.filter(|s| !s.is_empty()))
    }

    pub fn save_spotify_secret_blob(&self, encrypted_blob: &str) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();
        conn.execute(
            r#"
            INSERT INTO app_settings (key, value, updated_at)
            VALUES ('spotify_tokens_dpapi', ?1, ?2)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            "#,
            params![encrypted_blob, now],
        )?;
        Ok(())
    }

    pub fn clear_spotify_secret_blob(&self) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute("DELETE FROM app_settings WHERE key = 'spotify_tokens_dpapi'", [])?;
        Ok(())
    }

    fn write_workspace(conn: &Connection, workspace: &LiquidGlassWorkspace) -> AppResult<()> {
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
    }

    #[test]
    fn update_workspace_only_changes_what_the_closure_touches() {
        let db = Database::open_in_memory().unwrap();
        let mut ws = LiquidGlassWorkspace::default();
        ws.island.top_offset_px = 22;
        db.save_liquid_glass_workspace(&ws).unwrap();

        let saved = db
            .update_liquid_glass_workspace(|w| {
                w.lighting.glow_intensity = 0.31;
                Ok(())
            })
            .unwrap();
        assert_eq!(saved.island.top_offset_px, 22);

        let loaded = db.get_liquid_glass_workspace().unwrap();
        assert_eq!(loaded.island.top_offset_px, 22);
        assert!((loaded.lighting.glow_intensity - 0.31).abs() < f32::EPSILON);
    }

    #[test]
    fn failed_update_leaves_workspace_untouched() {
        let db = Database::open_in_memory().unwrap();
        let before = db.get_liquid_glass_workspace().unwrap();
        let result = db.update_liquid_glass_workspace(|w| {
            w.island.top_offset_px = 99;
            Err(AppError::Validation("nope".into()))
        });
        assert!(result.is_err());
        let after = db.get_liquid_glass_workspace().unwrap();
        assert_eq!(after.island.top_offset_px, before.island.top_offset_px);
    }
}
