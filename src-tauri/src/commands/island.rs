use tauri::{AppHandle, State};

use crate::errors::AppResult;
use crate::models::liquid_glass::{
    DynamicIslandConfig, DynamicIslandMode, DynamicIslandState, LiquidGlassWorkspace,
    MediaSessionInfo,
};
use crate::platform::displays::{DisplayBounds, DisplayPlatform};
use crate::platform::media_session::MediaSessionPlatform;
use crate::AppState;

#[tauri::command]
pub async fn get_liquid_glass_workspace(
    state: State<'_, AppState>,
) -> AppResult<LiquidGlassWorkspace> {
    state.db.get_liquid_glass_workspace()
}

#[tauri::command]
pub async fn save_liquid_glass_workspace(
    state: State<'_, AppState>,
    workspace: LiquidGlassWorkspace,
) -> AppResult<LiquidGlassWorkspace> {
    state.db.save_liquid_glass_workspace(&workspace)?;
    Ok(workspace)
}

#[tauri::command]
pub async fn get_island_state(state: State<'_, AppState>) -> AppResult<DynamicIslandState> {
    state.island.snapshot()
}

#[tauri::command]
pub async fn set_island_mode(
    app: AppHandle,
    state: State<'_, AppState>,
    mode: DynamicIslandMode,
) -> AppResult<DynamicIslandState> {
    state.island.set_mode(&app, mode)
}

#[tauri::command]
pub async fn update_island_config(
    app: AppHandle,
    state: State<'_, AppState>,
    config: DynamicIslandConfig,
) -> AppResult<DynamicIslandState> {
    state
        .audio_viz
        .configure(config.audio_visualization_enabled, config.visualization_fps);
    state.island.update_config(&app, &state.db, config)
}

#[tauri::command]
pub async fn control_media_session(
    app: AppHandle,
    state: State<'_, AppState>,
    action: String,
) -> AppResult<DynamicIslandState> {
    let _ = MediaSessionPlatform::control_playback(&action);
    let _ = state.island.sync_gsmtc_if_changed(&app);
    state.island.snapshot()
}

#[tauri::command]
pub async fn push_island_notification(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
    body: String,
    app_name: String,
    severity: String,
) -> AppResult<DynamicIslandState> {
    state
        .island
        .push_notification(&app, title, body, app_name, severity)
}

#[tauri::command]
pub async fn update_island_media(
    app: AppHandle,
    state: State<'_, AppState>,
    media: MediaSessionInfo,
) -> AppResult<DynamicIslandState> {
    state.island.update_media(&app, media)
}

#[tauri::command]
pub async fn list_display_bounds() -> AppResult<Vec<DisplayBounds>> {
    Ok(DisplayPlatform::enumerate_display_bounds())
}
