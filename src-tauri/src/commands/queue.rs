use tauri::{AppHandle, State};

use crate::errors::AppResult;
use crate::models::queue::{PlaybackQueueSnapshot, QueueSection, SpotifyAuthStatus};
use crate::services::queue_service::QueueInsertTarget;
use crate::AppState;

#[tauri::command]
pub async fn get_playback_queue(state: State<'_, AppState>) -> AppResult<PlaybackQueueSnapshot> {
    state.queue.snapshot()
}

#[tauri::command]
pub async fn pick_audio_targets(pick_folder: bool) -> AppResult<Vec<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::platform::local_player::pick_audio_paths_dialog(pick_folder)
    })
    .await
    .map_err(|e| crate::errors::AppError::WindowsApi(format!("File dialog task failed: {e}")))?
}

#[tauri::command]
pub async fn queue_add_paths(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
    target: QueueInsertTarget,
    context_label: Option<String>,
    allow_duplicates: Option<bool>,
) -> AppResult<PlaybackQueueSnapshot> {
    let snap = state.queue.add_paths(
        &app,
        &state.db,
        paths,
        target,
        context_label,
        allow_duplicates.unwrap_or(false),
    )?;
    let _ = state.island.sync_gsmtc_with_queue(&app, &state.queue);
    Ok(snap)
}

#[tauri::command]
pub async fn queue_play_now(
    app: AppHandle,
    state: State<'_, AppState>,
    track_id: String,
) -> AppResult<PlaybackQueueSnapshot> {
    let snap = state.queue.play_now_id(&app, &state.db, &track_id)?;
    let _ = state.island.sync_gsmtc_with_queue(&app, &state.queue);
    Ok(snap)
}

#[tauri::command]
pub async fn queue_remove(
    app: AppHandle,
    state: State<'_, AppState>,
    section: QueueSection,
    track_id: String,
) -> AppResult<PlaybackQueueSnapshot> {
    let snap = state.queue.remove(&app, &state.db, section, &track_id)?;
    let _ = state.island.sync_gsmtc_with_queue(&app, &state.queue);
    Ok(snap)
}

#[tauri::command]
pub async fn queue_clear(
    app: AppHandle,
    state: State<'_, AppState>,
    include_context: Option<bool>,
) -> AppResult<PlaybackQueueSnapshot> {
    let snap = state
        .queue
        .clear(&app, &state.db, include_context.unwrap_or(false))?;
    let _ = state.island.sync_gsmtc_with_queue(&app, &state.queue);
    Ok(snap)
}

#[tauri::command]
pub async fn queue_reorder(
    app: AppHandle,
    state: State<'_, AppState>,
    section: QueueSection,
    from_index: usize,
    to_index: usize,
) -> AppResult<PlaybackQueueSnapshot> {
    state
        .queue
        .reorder(&app, &state.db, section, from_index, to_index)
}

#[tauri::command]
pub async fn queue_transport(
    app: AppHandle,
    state: State<'_, AppState>,
    action: String,
    position_seconds: Option<f64>,
) -> AppResult<PlaybackQueueSnapshot> {
    let snap = state
        .queue
        .transport(&app, &state.db, &action, position_seconds)?;
    let _ = state.island.sync_gsmtc_with_queue(&app, &state.queue);
    Ok(snap)
}

#[tauri::command]
pub async fn queue_refresh_availability(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<PlaybackQueueSnapshot> {
    state.queue.refresh_availability(&app, &state.db)
}

#[tauri::command]
pub async fn get_queue_track_artwork(
    app: AppHandle,
    track_id: String,
) -> AppResult<Option<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let Some(st) = app.try_state::<AppState>() else {
            return None;
        };
        st.queue.track_artwork(&track_id)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Artwork worker failed: {e}")))
}

#[tauri::command]
pub async fn get_spotify_auth_status(state: State<'_, AppState>) -> AppResult<SpotifyAuthStatus> {
    Ok(state.queue.spotify_status())
}

#[tauri::command]
pub async fn configure_spotify_client(
    app: AppHandle,
    state: State<'_, AppState>,
    client_id: String,
) -> AppResult<SpotifyAuthStatus> {
    state.queue.set_spotify_client_id(&app, &state.db, client_id)
}

#[tauri::command]
pub async fn connect_spotify_oauth(app: AppHandle) -> AppResult<SpotifyAuthStatus> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let st = app
            .try_state::<AppState>()
            .ok_or_else(|| crate::errors::AppError::Internal("AppState unavailable".into()))?;
        st.queue.connect_spotify_oauth(&app, &st.db)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Spotify OAuth task failed: {e}")))?
}

#[tauri::command]
pub async fn disconnect_spotify_oauth(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<SpotifyAuthStatus> {
    state.queue.disconnect_spotify_oauth(&app, &state.db)
}

#[tauri::command]
pub async fn refresh_external_queue(app: AppHandle) -> AppResult<PlaybackQueueSnapshot> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let st = app
            .try_state::<AppState>()
            .ok_or_else(|| crate::errors::AppError::Internal("AppState unavailable".into()))?;
        st.queue.refresh_external_queue(&app, &st.db)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Queue refresh task failed: {e}")))?
}
