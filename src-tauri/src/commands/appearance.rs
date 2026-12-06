use serde::Deserialize;
use tauri::{AppHandle, State};

use crate::errors::AppResult;
use crate::events::emit_appearance_updated;
use crate::models::settings::CurrentAppearanceSnapshot;
use crate::models::theme::ThemeMode;
use crate::platform::win32::Win32Platform;
use crate::services::backup_service::BackupService;
use crate::AppState;

#[derive(Debug, Deserialize)]
pub struct UpdateAppearancePayload {
    pub app_mode: ThemeMode,
    pub system_mode: ThemeMode,
    pub accent_color: String,
    pub transparency_enabled: bool,
    pub colorize_titlebars: bool,
    pub colorize_taskbar: bool,
}

#[tauri::command]
pub async fn get_current_appearance() -> AppResult<CurrentAppearanceSnapshot> {
    Win32Platform::read_current_appearance()
}

#[tauri::command]
pub async fn update_appearance(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: UpdateAppearancePayload,
) -> AppResult<CurrentAppearanceSnapshot> {
    let backup = BackupService::create_snapshot(&state.db, "Before appearance update", "appearance")?;
    Win32Platform::apply_appearance(
        payload.app_mode,
        payload.system_mode,
        &payload.accent_color,
        payload.transparency_enabled,
        payload.colorize_titlebars,
        payload.colorize_taskbar,
    )?;
    state.db.record_audit(
        "update_appearance",
        "windows-appearance",
        "success",
        &format!(
            "Mode={:?}, Accent={}, Transparency={}",
            payload.app_mode, payload.accent_color, payload.transparency_enabled
        ),
        Some(&backup.id),
    )?;
    let snapshot = Win32Platform::read_current_appearance()?;
    emit_appearance_updated(&app, &snapshot);
    Ok(snapshot)
}
