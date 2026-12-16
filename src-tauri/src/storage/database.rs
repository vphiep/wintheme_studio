use std::path::Path;
use std::sync::{Arc, Mutex};

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};

use crate::errors::{AppError, AppResult};
use crate::models::liquid_glass::LiquidGlassWorkspace;
use crate::models::notification::{NotificationPreferences, UnifiedNotification};
use crate::models::search::{IndexedPathEntry, IndexedRootConfig};
use crate::models::settings::AppPreferences;

#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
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
            conn: Arc::new(Mutex::new(conn)),
        };
        db.migrate()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> AppResult<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        db.migrate()?;
        Ok(db)
    }

    pub(crate) fn lock_conn(&self) -> AppResult<std::sync::MutexGuard<'_, Connection>> {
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

            CREATE TABLE IF NOT EXISTS search_index_items (
                path TEXT PRIMARY KEY,
                root_path TEXT NOT NULL,
                name TEXT NOT NULL,
                is_dir INTEGER NOT NULL,
                extension TEXT,
                size_bytes INTEGER NOT NULL,
                modified_ts INTEGER NOT NULL,
                index_version INTEGER NOT NULL DEFAULT 1
            );

            CREATE INDEX IF NOT EXISTS idx_search_index_root
                ON search_index_items(root_path);

            CREATE TABLE IF NOT EXISTS notification_history (
                id TEXT PRIMARY KEY,
                external_id INTEGER,
                source TEXT NOT NULL,
                app_id TEXT NOT NULL,
                group_key TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                lifecycle TEXT NOT NULL,
                read_state TEXT NOT NULL,
                received_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_notification_history_updated
                ON notification_history(updated_at DESC);

            -- Music Library: imported playlist metadata (no audio is ever stored).
            CREATE TABLE IF NOT EXISTS imported_playlists (
                id TEXT PRIMARY KEY,
                provider TEXT NOT NULL,
                provider_resource_id TEXT NOT NULL,
                source_url TEXT NOT NULL,
                title TEXT NOT NULL,
                description TEXT,
                artwork_url TEXT,
                owner TEXT,
                total_tracks INTEGER NOT NULL,
                available_tracks INTEGER NOT NULL,
                imported_at TEXT NOT NULL,
                last_synced_at TEXT NOT NULL,
                UNIQUE(provider, provider_resource_id)
            );

            CREATE TABLE IF NOT EXISTS imported_tracks (
                playlist_id TEXT NOT NULL REFERENCES imported_playlists(id) ON DELETE CASCADE,
                position INTEGER NOT NULL,
                track_id TEXT NOT NULL,
                provider TEXT NOT NULL,
                provider_resource_id TEXT NOT NULL,
                source_url TEXT NOT NULL,
                title TEXT NOT NULL,
                artist TEXT NOT NULL,
                album TEXT,
                artwork_url TEXT,
                duration_ms INTEGER,
                availability TEXT NOT NULL,
                PRIMARY KEY (playlist_id, track_id)
            );

            CREATE INDEX IF NOT EXISTS idx_imported_tracks_order
                ON imported_tracks(playlist_id, position);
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

    pub(crate) fn get_app_setting(&self, key: &str) -> AppResult<Option<String>> {
        let conn = self.lock_conn()?;
        Ok(conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![key],
                |row| row.get::<_, String>(0),
            )
            .optional()?)
    }

    pub(crate) fn put_app_setting(&self, key: &str, value: &str) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            r#"
            INSERT INTO app_settings (key, value, updated_at)
            VALUES (?1, ?2, ?3)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            "#,
            params![key, value, Utc::now().to_rfc3339()],
        )?;
        Ok(())
    }

    pub(crate) fn delete_app_setting(&self, key: &str) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute("DELETE FROM app_settings WHERE key = ?1", params![key])?;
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

    pub fn get_search_indexed_roots(&self) -> AppResult<Option<Vec<IndexedRootConfig>>> {
        let conn = self.lock_conn()?;
        let json: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = 'search_indexed_roots'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        match json {
            Some(raw) => Ok(serde_json::from_str(&raw).ok()),
            None => Ok(None),
        }
    }

    pub fn save_search_indexed_roots(&self, roots: &[IndexedRootConfig]) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();
        let value = serde_json::to_string(roots)?;
        conn.execute(
            r#"
            INSERT INTO app_settings (key, value, updated_at)
            VALUES ('search_indexed_roots', ?1, ?2)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            "#,
            params![value, now],
        )?;
        Ok(())
    }

    pub fn load_search_index_items(&self, index_version: i64) -> AppResult<Vec<IndexedPathEntry>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT path, root_path, name, is_dir, extension, size_bytes, modified_ts FROM search_index_items WHERE index_version = ?1",
        )?;
        let rows = stmt.query_map(params![index_version], |row| {
            let is_dir_int: i64 = row.get(3)?;
            let size_int: i64 = row.get(5)?;
            Ok(IndexedPathEntry {
                path: row.get(0)?,
                root_path: row.get(1)?,
                name: row.get(2)?,
                is_dir: is_dir_int != 0,
                extension: row.get(4)?,
                size_bytes: size_int.max(0) as u64,
                modified_ts: row.get(6)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows.flatten() {
            out.push(row);
        }
        Ok(out)
    }

    pub fn replace_search_root_items(
        &self,
        root_path: &str,
        entries: &[IndexedPathEntry],
        index_version: i64,
    ) -> AppResult<()> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM search_index_items WHERE root_path = ?1 OR index_version != ?2",
            params![root_path, index_version],
        )?;
        {
            let mut stmt = tx.prepare_cached(
                r#"
                INSERT INTO search_index_items
                    (path, root_path, name, is_dir, extension, size_bytes, modified_ts, index_version)
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                ON CONFLICT(path) DO UPDATE SET
                    root_path = excluded.root_path,
                    name = excluded.name,
                    is_dir = excluded.is_dir,
                    extension = excluded.extension,
                    size_bytes = excluded.size_bytes,
                    modified_ts = excluded.modified_ts,
                    index_version = excluded.index_version
                "#,
            )?;
            for item in entries {
                stmt.execute(params![
                    item.path,
                    item.root_path,
                    item.name,
                    if item.is_dir { 1 } else { 0 },
                    item.extension,
                    item.size_bytes.min(i64::MAX as u64) as i64,
                    item.modified_ts,
                    index_version,
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn remove_search_root_items(&self, root_path: &str) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            "DELETE FROM search_index_items WHERE root_path = ?1",
            params![root_path],
        )?;
        Ok(())
    }

    pub fn get_notification_preferences(&self) -> AppResult<NotificationPreferences> {
        let conn = self.lock_conn()?;
        let json: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = 'notification_preferences'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        match json {
            Some(raw) => Ok(serde_json::from_str(&raw).unwrap_or_default()),
            None => Ok(NotificationPreferences::default()),
        }
    }

    pub fn save_notification_preferences(&self, prefs: &NotificationPreferences) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();
        let value = serde_json::to_string(prefs)?;
        conn.execute(
            r#"
            INSERT INTO app_settings (key, value, updated_at)
            VALUES ('notification_preferences', ?1, ?2)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            "#,
            params![value, now],
        )?;
        Ok(())
    }

    pub fn upsert_notification_record(&self, notif: &UnifiedNotification) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let payload_json = serde_json::to_string(notif)?;
        let source_str = match notif.source {
            crate::models::notification::NotificationSource::Windows => "windows",
            crate::models::notification::NotificationSource::Internal => "internal",
        };
        let lifecycle_str = serde_json::to_string(&notif.lifecycle)?;
        let read_str = serde_json::to_string(&notif.read_state)?;
        conn.execute(
            r#"
            INSERT INTO notification_history
                (id, external_id, source, app_id, group_key, payload_json, lifecycle, read_state, received_at, updated_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
            ON CONFLICT(id) DO UPDATE SET
                external_id = excluded.external_id,
                source = excluded.source,
                app_id = excluded.app_id,
                group_key = excluded.group_key,
                payload_json = excluded.payload_json,
                lifecycle = excluded.lifecycle,
                read_state = excluded.read_state,
                updated_at = excluded.updated_at
            "#,
            params![
                notif.id,
                notif.external_id.map(|v| v as i64),
                source_str,
                notif.application.id,
                notif.group_key,
                payload_json,
                lifecycle_str,
                read_str,
                notif.received_at,
                notif.updated_at,
            ],
        )?;
        Ok(())
    }

    pub fn load_notification_history(&self, limit: usize) -> AppResult<Vec<UnifiedNotification>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, payload_json FROM notification_history ORDER BY updated_at DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit.min(1000) as i64], |row| {
            let id: String = row.get(0)?;
            let raw: String = row.get(1)?;
            Ok((id, raw))
        })?;
        let mut out = Vec::new();
        let mut corrupt_ids = Vec::new();
        for row in rows.flatten() {
            match serde_json::from_str::<UnifiedNotification>(&row.1) {
                Ok(parsed) => out.push(parsed),
                Err(_) => corrupt_ids.push(row.0),
            }
        }
        drop(stmt);
        for bad_id in corrupt_ids {
            let _ = conn.execute("DELETE FROM notification_history WHERE id = ?1", params![bad_id]);
        }
        Ok(out)
    }

    pub fn delete_notification_record(&self, id: &str) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute("DELETE FROM notification_history WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn delete_notification_group(&self, group_key: &str) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            "DELETE FROM notification_history WHERE group_key = ?1",
            params![group_key],
        )?;
        Ok(())
    }

    pub fn clear_notification_history(&self) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute("DELETE FROM notification_history", [])?;
        Ok(())
    }

    pub fn prune_notification_history(&self, max_records: usize, max_days: u32) -> AppResult<()> {
        let conn = self.lock_conn()?;
        if max_days > 0 {
            let cutoff = (Utc::now() - chrono::Duration::days(max_days as i64)).to_rfc3339();
            conn.execute(
                "DELETE FROM notification_history WHERE updated_at < ?1",
                params![cutoff],
            )?;
        }
        if max_records > 0 {
            conn.execute(
                r#"
                DELETE FROM notification_history
                WHERE id NOT IN (
                    SELECT id FROM notification_history
                    ORDER BY updated_at DESC
                    LIMIT ?1
                )
                "#,
                params![max_records as i64],
            )?;
        }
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
