use tauri::State;

use crate::errors::AppResult;
use crate::models::theme::{ThemeApplyPlan, ThemeRecord};
use crate::services::theme_service::ThemeService;
use crate::AppState;

#[tauri::command]
pub async fn list_themes(state: State<'_, AppState>) -> AppResult<Vec<ThemeRecord>> {
    ThemeService::sync_theme_library(
        &state.db,
        &state.paths.builtin_themes_dir,
        &state.paths.user_themes_dir,
    )
}

#[tauri::command]
pub async fn preview_theme(
    state: State<'_, AppState>,
    theme_id: String,
) -> AppResult<ThemeApplyPlan> {
    ThemeService::preview_theme_plan(&state.db, &theme_id)
}

#[tauri::command]
pub async fn apply_theme(state: State<'_, AppState>, theme_id: String) -> AppResult<ThemeRecord> {
    ThemeService::apply_theme(&state.db, &theme_id)
}
