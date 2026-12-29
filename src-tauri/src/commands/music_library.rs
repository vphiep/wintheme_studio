//! IPC for the Universal Music Importer and the Music Library. Credentials and tokens never
//! cross this boundary — only configured/source flags.

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::events::{EVENT_MUSIC_IMPORT_PROGRESS, EVENT_MUSIC_LIBRARY_CHANGED};
use crate::models::queue::SpotifyAuthStatus;
use crate::services::music_import::credentials::CredentialStatus;
use crate::services::music_import::error::{ImportError, ImportErrorCode, ImportResult};
use crate::services::music_import::model::{
    AccountPlaylist, DetectedResource, ImportPreview, ImportProgress, ImportedPlaylist, ImportedTrack,
    LibraryQuery, ProviderKind,
};
use crate::services::music_import::ProviderOverview;
use crate::AppState;

const MAX_SHORTCUT_BYTES: u64 = 64 * 1024;

#[derive(Debug, Clone, Serialize)]
pub struct MusicImportSettings {
    pub providers: Vec<ProviderOverview>,
    pub credentials: CredentialStatus,
    pub spotify: SpotifyAuthStatus,
}

fn settings(state: &AppState) -> MusicImportSettings {
    MusicImportSettings {
        providers: state.music_import.provider_overview(),
        credentials: state.music_import.credentials().status(),
        spotify: state.queue.spotify_status(),
    }
}

fn worker_failed(e: impl std::fmt::Display) -> ImportError {
    ImportError::new(ImportErrorCode::Storage, format!("Import worker failed: {e}"))
}

fn library_changed(app: &AppHandle) {
    if let Err(err) = app.emit(EVENT_MUSIC_LIBRARY_CHANGED, ()) {
        tracing::warn!("Failed to emit {EVENT_MUSIC_LIBRARY_CHANGED}: {err}");
    }
}

#[tauri::command]
pub async fn music_import_detect(state: State<'_, AppState>, input: String) -> ImportResult<DetectedResource> {
    state.music_import.detect(&input)
}

/// Fetches and normalises a playlist without saving it. Progress is emitted as
/// `music-import:progress` events tagged with `job_id`; `music_import_cancel` aborts it.
#[tauri::command]
pub async fn music_import_prepare(app: AppHandle, job_id: String, input: String) -> ImportResult<ImportPreview> {
    tauri::async_runtime::spawn_blocking(move || {
        let st = app
            .try_state::<AppState>()
            .ok_or_else(|| ImportError::new(ImportErrorCode::Storage, "App state unavailable"))?;
        let emit = |progress: ImportProgress| {
            let _ = app.emit(EVENT_MUSIC_IMPORT_PROGRESS, &progress);
        };
        st.music_import.prepare(&st.db, &job_id, &input, &emit)
    })
    .await
    .map_err(worker_failed)?
}

#[tauri::command]
pub async fn music_import_commit(
    app: AppHandle,
    state: State<'_, AppState>,
    job_id: String,
    title: Option<String>,
) -> ImportResult<ImportedPlaylist> {
    let saved = state.music_import.commit(&state.db, &job_id, title.as_deref())?;
    library_changed(&app);
    Ok(saved)
}

#[tauri::command]
pub async fn music_import_cancel(state: State<'_, AppState>, job_id: String) -> ImportResult<bool> {
    Ok(state.music_import.cancel(&job_id))
}

#[tauri::command]
pub async fn music_import_settings(state: State<'_, AppState>) -> ImportResult<MusicImportSettings> {
    Ok(settings(&state))
}

#[tauri::command]
pub async fn music_import_set_youtube_key(
    state: State<'_, AppState>,
    api_key: Option<String>,
) -> ImportResult<MusicImportSettings> {
    state.music_import.credentials().set_youtube_api_key(api_key)?;
    Ok(settings(&state))
}

#[tauri::command]
pub async fn music_import_set_soundcloud_credentials(
    state: State<'_, AppState>,
    client_id: Option<String>,
    client_secret: Option<String>,
) -> ImportResult<MusicImportSettings> {
    state
        .music_import
        .credentials()
        .set_soundcloud_client(client_id, client_secret)?;
    Ok(settings(&state))
}

/// Playlists in the signed-in user's own library, to import without pasting links.
#[tauri::command]
pub async fn music_import_account_playlists(
    app: AppHandle,
    provider: ProviderKind,
) -> ImportResult<Vec<AccountPlaylist>> {
    tauri::async_runtime::spawn_blocking(move || {
        let st = app
            .try_state::<AppState>()
            .ok_or_else(|| ImportError::new(ImportErrorCode::Storage, "App state unavailable"))?;
        st.music_import.account_playlists(provider)
    })
    .await
    .map_err(worker_failed)?
}

/// Opens the page where a provider's app credentials are created. The addresses are fixed here:
/// the UI names a provider, never a URL.
#[tauri::command]
pub async fn music_import_open_setup(provider: ProviderKind) -> ImportResult<()> {
    let url = match provider {
        ProviderKind::Spotify => "https://developer.spotify.com/dashboard",
        ProviderKind::Youtube => "https://console.cloud.google.com/apis/library/youtube.googleapis.com",
        ProviderKind::Soundcloud => "https://soundcloud.com/you/apps",
    };
    crate::platform::winhttp::open_external_url(url)?;
    Ok(())
}

/// Extracts the target of a dropped Windows Internet Shortcut (`.url`) file.
#[tauri::command]
pub async fn music_import_read_shortcut(path: String) -> ImportResult<String> {
    let invalid = || ImportError::new(ImportErrorCode::InvalidUrl, "Drop a link or an Internet shortcut (.url) file");
    let p = std::path::Path::new(&path);
    let is_url_file = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("url"))
        .unwrap_or(false);
    if !is_url_file {
        return Err(invalid());
    }
    let meta = std::fs::metadata(p).map_err(|_| invalid())?;
    if !meta.is_file() || meta.len() > MAX_SHORTCUT_BYTES {
        return Err(invalid());
    }
    let raw = std::fs::read(p).map_err(|_| invalid())?;
    parse_internet_shortcut(&String::from_utf8_lossy(&raw)).ok_or_else(invalid)
}

pub(crate) fn parse_internet_shortcut(text: &str) -> Option<String> {
    let mut in_section = false;
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            in_section = line.eq_ignore_ascii_case("[InternetShortcut]");
            continue;
        }
        if in_section {
            if let Some((k, v)) = line.split_once('=') {
                if k.trim().eq_ignore_ascii_case("URL") {
                    let v = v.trim();
                    return (!v.is_empty()).then(|| v.to_string());
                }
            }
        }
    }
    None
}

#[tauri::command]
pub async fn music_library_list(
    state: State<'_, AppState>,
    query: Option<LibraryQuery>,
) -> ImportResult<Vec<ImportedPlaylist>> {
    Ok(state.db.list_imported_playlists(&query.unwrap_or_default())?)
}

#[tauri::command]
pub async fn music_library_tracks(
    state: State<'_, AppState>,
    playlist_id: String,
    offset: Option<u32>,
    limit: Option<u32>,
) -> ImportResult<Vec<ImportedTrack>> {
    Ok(state
        .db
        .list_imported_tracks(&playlist_id, offset.unwrap_or(0), limit.unwrap_or(200))?)
}

#[tauri::command]
pub async fn music_library_delete(
    app: AppHandle,
    state: State<'_, AppState>,
    playlist_id: String,
) -> ImportResult<bool> {
    let removed = state.db.delete_imported_playlist(&playlist_id)?;
    if removed {
        library_changed(&app);
    }
    Ok(removed)
}

/// Opens a playlist or track in its provider (browser / provider app). Playback is then
/// followed through Windows media controls like any other external player. Only URLs stored
/// in the library that resolve to a supported provider host are opened.
#[tauri::command]
pub async fn music_library_open(
    state: State<'_, AppState>,
    playlist_id: String,
    track_id: Option<String>,
) -> ImportResult<()> {
    let url = match track_id {
        Some(tid) => state
            .db
            .get_imported_track(&playlist_id, &tid)?
            .map(|t| t.source_url),
        None => state.db.get_imported_playlist(&playlist_id)?.map(|p| p.source_url),
    }
    .filter(|u| !u.is_empty())
    .ok_or_else(|| ImportError::new(ImportErrorCode::NotFound, "There's no link for this item"))?;
    if !url.starts_with("https://") {
        return Err(ImportError::new(ImportErrorCode::Blocked, "Only https links can be opened"));
    }
    state.music_import.resolve(&url)?;
    crate::platform::winhttp::open_external_url(&url)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::parse_internet_shortcut;

    #[test]
    fn reads_internet_shortcut_files() {
        let text = "[{000214A0-0000-0000-C000-000000000046}]\r\nProp3=19,11\r\n[InternetShortcut]\r\nIDList=\r\nURL=https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M\r\n";
        assert_eq!(
            parse_internet_shortcut(text).as_deref(),
            Some("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M")
        );
        assert_eq!(parse_internet_shortcut("[Other]\nURL=https://x"), None);
        assert_eq!(parse_internet_shortcut("[InternetShortcut]\nURL="), None);
    }
}
