//! Music Library repository (SQLite, same database and connection as the rest of the app).

use rusqlite::{params, OptionalExtension, Row};

use crate::errors::AppResult;
use crate::services::music_import::model::{
    ImportedPlaylist, ImportedTrack, LibraryQuery, LibrarySort, ProviderKind, TrackAvailability,
};
use crate::storage::database::Database;

const PLAYLIST_COLUMNS: &str = "id, provider, provider_resource_id, source_url, title, description, \
     artwork_url, owner, total_tracks, available_tracks, imported_at, last_synced_at";

fn playlist_from_row(row: &Row<'_>) -> rusqlite::Result<ImportedPlaylist> {
    let provider: String = row.get(1)?;
    Ok(ImportedPlaylist {
        id: row.get(0)?,
        provider: ProviderKind::parse(&provider).ok_or_else(|| {
            rusqlite::Error::FromSqlConversionFailure(
                1,
                rusqlite::types::Type::Text,
                format!("unknown provider {provider}").into(),
            )
        })?,
        provider_resource_id: row.get(2)?,
        source_url: row.get(3)?,
        title: row.get(4)?,
        description: row.get(5)?,
        artwork_url: row.get(6)?,
        owner: row.get(7)?,
        total_tracks: row.get(8)?,
        available_tracks: row.get(9)?,
        imported_at: row.get(10)?,
        last_synced_at: row.get(11)?,
    })
}

fn escape_like(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 2);
    for c in input.chars() {
        if matches!(c, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

impl Database {
    pub fn find_imported_playlist(
        &self,
        provider: ProviderKind,
        provider_resource_id: &str,
    ) -> AppResult<Option<ImportedPlaylist>> {
        let conn = self.lock_conn()?;
        Ok(conn
            .query_row(
                &format!(
                    "SELECT {PLAYLIST_COLUMNS} FROM imported_playlists WHERE provider = ?1 AND provider_resource_id = ?2"
                ),
                params![provider.as_str(), provider_resource_id],
                playlist_from_row,
            )
            .optional()?)
    }

    pub fn get_imported_playlist(&self, id: &str) -> AppResult<Option<ImportedPlaylist>> {
        let conn = self.lock_conn()?;
        Ok(conn
            .query_row(
                &format!("SELECT {PLAYLIST_COLUMNS} FROM imported_playlists WHERE id = ?1"),
                params![id],
                playlist_from_row,
            )
            .optional()?)
    }

    /// Inserts or replaces a playlist and its full track list atomically. An existing row for the
    /// same `(provider, provider_resource_id)` keeps its `id` and `imported_at` (re-import/sync).
    pub fn upsert_imported_playlist(
        &self,
        playlist: &ImportedPlaylist,
        tracks: &[ImportedTrack],
    ) -> AppResult<ImportedPlaylist> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        let existing: Option<(String, String)> = tx
            .query_row(
                "SELECT id, imported_at FROM imported_playlists WHERE provider = ?1 AND provider_resource_id = ?2",
                params![playlist.provider.as_str(), playlist.provider_resource_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let mut saved = playlist.clone();
        if let Some((id, imported_at)) = existing {
            saved.id = id;
            saved.imported_at = imported_at;
        }
        tx.execute(
            r#"
            INSERT INTO imported_playlists (id, provider, provider_resource_id, source_url, title,
                description, artwork_url, owner, total_tracks, available_tracks, imported_at, last_synced_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
            ON CONFLICT(id) DO UPDATE SET
                source_url = excluded.source_url,
                title = excluded.title,
                description = excluded.description,
                artwork_url = excluded.artwork_url,
                owner = excluded.owner,
                total_tracks = excluded.total_tracks,
                available_tracks = excluded.available_tracks,
                last_synced_at = excluded.last_synced_at
            "#,
            params![
                saved.id,
                saved.provider.as_str(),
                saved.provider_resource_id,
                saved.source_url,
                saved.title,
                saved.description,
                saved.artwork_url,
                saved.owner,
                saved.total_tracks,
                saved.available_tracks,
                saved.imported_at,
                saved.last_synced_at,
            ],
        )?;
        tx.execute("DELETE FROM imported_tracks WHERE playlist_id = ?1", params![saved.id])?;
        {
            let mut stmt = tx.prepare(
                r#"
                INSERT INTO imported_tracks (playlist_id, position, track_id, provider, provider_resource_id,
                    source_url, title, artist, album, artwork_url, duration_ms, availability)
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                "#,
            )?;
            for t in tracks {
                stmt.execute(params![
                    saved.id,
                    t.position,
                    t.id,
                    t.provider.as_str(),
                    t.provider_resource_id,
                    t.source_url,
                    t.title,
                    t.artist,
                    t.album,
                    t.artwork_url,
                    t.duration_ms.map(|d| d as i64),
                    t.availability.as_str(),
                ])?;
            }
        }
        tx.commit()?;
        Ok(saved)
    }

    pub fn list_imported_playlists(&self, query: &LibraryQuery) -> AppResult<Vec<ImportedPlaylist>> {
        let conn = self.lock_conn()?;
        let search = query
            .search
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| format!("%{}%", escape_like(&s.chars().take(200).collect::<String>())));
        let order = match query.sort {
            LibrarySort::RecentlyImported => "imported_at DESC, title COLLATE NOCASE ASC",
            LibrarySort::RecentlySynced => "last_synced_at DESC, title COLLATE NOCASE ASC",
            LibrarySort::Title => "title COLLATE NOCASE ASC, imported_at DESC",
            LibrarySort::TrackCount => "total_tracks DESC, title COLLATE NOCASE ASC",
        };
        let sql = format!(
            r#"
            SELECT {PLAYLIST_COLUMNS} FROM imported_playlists p
            WHERE (?1 IS NULL OR p.provider = ?1)
              AND (?2 IS NULL
                   OR p.title LIKE ?2 ESCAPE '\'
                   OR p.owner LIKE ?2 ESCAPE '\'
                   OR p.description LIKE ?2 ESCAPE '\'
                   OR EXISTS (SELECT 1 FROM imported_tracks t
                              WHERE t.playlist_id = p.id
                                AND (t.title LIKE ?2 ESCAPE '\' OR t.artist LIKE ?2 ESCAPE '\')))
            ORDER BY {order}
            "#
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(
            params![query.provider.map(ProviderKind::as_str), search],
            playlist_from_row,
        )?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn list_imported_tracks(
        &self,
        playlist_id: &str,
        offset: u32,
        limit: u32,
    ) -> AppResult<Vec<ImportedTrack>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            r#"
            SELECT track_id, provider, provider_resource_id, source_url, title, artist, album,
                   artwork_url, duration_ms, availability, position
            FROM imported_tracks WHERE playlist_id = ?1
            ORDER BY position ASC LIMIT ?2 OFFSET ?3
            "#,
        )?;
        let rows = stmt.query_map(params![playlist_id, limit.min(500), offset], |r| {
            let provider: String = r.get(1)?;
            let availability: String = r.get(9)?;
            let duration: Option<i64> = r.get(8)?;
            Ok(ImportedTrack {
                id: r.get(0)?,
                provider: ProviderKind::parse(&provider).unwrap_or(ProviderKind::Youtube),
                provider_resource_id: r.get(2)?,
                source_url: r.get(3)?,
                title: r.get(4)?,
                artist: r.get(5)?,
                album: r.get(6)?,
                artwork_url: r.get(7)?,
                duration_ms: duration.and_then(|d| u64::try_from(d).ok()),
                availability: TrackAvailability::parse(&availability),
                position: r.get(10)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn get_imported_track(&self, playlist_id: &str, track_id: &str) -> AppResult<Option<ImportedTrack>> {
        Ok(self
            .list_imported_tracks_matching(playlist_id, track_id)?
            .into_iter()
            .next())
    }

    fn list_imported_tracks_matching(&self, playlist_id: &str, track_id: &str) -> AppResult<Vec<ImportedTrack>> {
        let position: Option<u32> = {
            let conn = self.lock_conn()?;
            conn.query_row(
                "SELECT position FROM imported_tracks WHERE playlist_id = ?1 AND track_id = ?2",
                params![playlist_id, track_id],
                |r| r.get(0),
            )
            .optional()?
        };
        match position {
            Some(pos) => self.list_imported_tracks(playlist_id, pos, 1),
            None => Ok(Vec::new()),
        }
    }

    /// Returns whether a playlist was removed. Tracks are deleted explicitly (in-memory test
    /// databases run without `foreign_keys`).
    pub fn delete_imported_playlist(&self, id: &str) -> AppResult<bool> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        tx.execute("DELETE FROM imported_tracks WHERE playlist_id = ?1", params![id])?;
        let removed = tx.execute("DELETE FROM imported_playlists WHERE id = ?1", params![id])?;
        tx.commit()?;
        Ok(removed > 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn playlist(provider: ProviderKind, rid: &str, title: &str, at: &str, total: u32) -> ImportedPlaylist {
        ImportedPlaylist {
            id: format!("id-{rid}-{at}"),
            provider,
            provider_resource_id: rid.into(),
            source_url: format!("https://example/{rid}"),
            title: title.into(),
            description: None,
            artwork_url: None,
            owner: Some("Owner".into()),
            total_tracks: total,
            available_tracks: total,
            imported_at: at.into(),
            last_synced_at: at.into(),
        }
    }

    fn track(provider: ProviderKind, rid: &str, pos: u32, title: &str, artist: &str) -> ImportedTrack {
        ImportedTrack {
            id: format!("{}:{rid}", provider.as_str()),
            provider,
            provider_resource_id: rid.into(),
            source_url: format!("https://example/t/{rid}"),
            title: title.into(),
            artist: artist.into(),
            album: None,
            artwork_url: None,
            duration_ms: Some(1000),
            availability: TrackAvailability::Available,
            position: pos,
        }
    }

    #[test]
    fn reimport_keeps_identity_and_import_date_and_replaces_tracks() {
        let db = Database::open_in_memory().unwrap();
        let first = db
            .upsert_imported_playlist(
                &playlist(ProviderKind::Youtube, "PL1", "Old title", "2026-01-01T00:00:00Z", 2),
                &[
                    track(ProviderKind::Youtube, "a", 0, "A", "X"),
                    track(ProviderKind::Youtube, "b", 1, "B", "Y"),
                ],
            )
            .unwrap();

        let mut again = playlist(ProviderKind::Youtube, "PL1", "New title", "2026-02-02T00:00:00Z", 1);
        again.id = "a-new-provisional-id".into();
        let second = db
            .upsert_imported_playlist(&again, &[track(ProviderKind::Youtube, "c", 0, "C", "Z")])
            .unwrap();

        assert_eq!(second.id, first.id);
        assert_eq!(second.imported_at, "2026-01-01T00:00:00Z");
        assert_eq!(second.last_synced_at, "2026-02-02T00:00:00Z");
        let all = db.list_imported_playlists(&LibraryQuery::default()).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].title, "New title");
        let tracks = db.list_imported_tracks(&first.id, 0, 100).unwrap();
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].provider_resource_id, "c");
    }

    #[test]
    fn same_resource_id_on_different_providers_is_not_a_duplicate() {
        let db = Database::open_in_memory().unwrap();
        db.upsert_imported_playlist(&playlist(ProviderKind::Youtube, "X1", "A", "2026-01-01T00:00:00Z", 0), &[])
            .unwrap();
        db.upsert_imported_playlist(&playlist(ProviderKind::Spotify, "X1", "B", "2026-01-02T00:00:00Z", 0), &[])
            .unwrap();
        assert_eq!(db.list_imported_playlists(&LibraryQuery::default()).unwrap().len(), 2);
    }

    #[test]
    fn search_filter_and_sort() {
        let db = Database::open_in_memory().unwrap();
        db.upsert_imported_playlist(
            &playlist(ProviderKind::Youtube, "Y", "Lo-fi beats", "2026-01-01T00:00:00Z", 3),
            &[track(ProviderKind::Youtube, "y1", 0, "Rainy 100%", "Chill Cat")],
        )
        .unwrap();
        db.upsert_imported_playlist(
            &playlist(ProviderKind::Spotify, "S", "Workout", "2026-03-01T00:00:00Z", 10),
            &[track(ProviderKind::Spotify, "s1", 0, "Run", "Fast Band")],
        )
        .unwrap();
        db.upsert_imported_playlist(
            &playlist(ProviderKind::Soundcloud, "C", "ambient_mix", "2026-02-01T00:00:00Z", 5),
            &[],
        )
        .unwrap();

        let titles = |q: LibraryQuery| {
            db.list_imported_playlists(&q)
                .unwrap()
                .into_iter()
                .map(|p| p.title)
                .collect::<Vec<_>>()
        };
        assert_eq!(titles(LibraryQuery::default()), vec!["Workout", "ambient_mix", "Lo-fi beats"]);
        assert_eq!(
            titles(LibraryQuery { sort: LibrarySort::Title, ..Default::default() }),
            vec!["ambient_mix", "Lo-fi beats", "Workout"]
        );
        assert_eq!(
            titles(LibraryQuery { sort: LibrarySort::TrackCount, ..Default::default() }),
            vec!["Workout", "ambient_mix", "Lo-fi beats"]
        );
        assert_eq!(
            titles(LibraryQuery { provider: Some(ProviderKind::Spotify), ..Default::default() }),
            vec!["Workout"]
        );
        // Matches a track artist, not the playlist title.
        assert_eq!(
            titles(LibraryQuery { search: Some("chill cat".into()), ..Default::default() }),
            vec!["Lo-fi beats"]
        );
        // LIKE wildcards are literal.
        assert_eq!(
            titles(LibraryQuery { search: Some("100%".into()), ..Default::default() }),
            vec!["Lo-fi beats"]
        );
        assert_eq!(
            titles(LibraryQuery { search: Some("t_mix".into()), ..Default::default() }),
            vec!["ambient_mix"]
        );
        assert!(titles(LibraryQuery { search: Some("_".into()), provider: Some(ProviderKind::Spotify), ..Default::default() }).is_empty());
    }

    #[test]
    fn delete_removes_playlist_and_tracks_and_paging_works() {
        let db = Database::open_in_memory().unwrap();
        let tracks: Vec<_> = (0..5)
            .map(|i| track(ProviderKind::Youtube, &format!("v{i}"), i, "T", "A"))
            .collect();
        let saved = db
            .upsert_imported_playlist(&playlist(ProviderKind::Youtube, "P", "P", "2026-01-01T00:00:00Z", 5), &tracks)
            .unwrap();
        let page = db.list_imported_tracks(&saved.id, 2, 2).unwrap();
        assert_eq!(page.iter().map(|t| t.position).collect::<Vec<_>>(), vec![2, 3]);
        assert_eq!(
            db.get_imported_track(&saved.id, "youtube:v4").unwrap().unwrap().position,
            4
        );
        assert!(db.delete_imported_playlist(&saved.id).unwrap());
        assert!(!db.delete_imported_playlist(&saved.id).unwrap());
        assert!(db.list_imported_tracks(&saved.id, 0, 10).unwrap().is_empty());
    }
}
