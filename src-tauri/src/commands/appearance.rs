use serde::Deserialize;
use tauri::AppHandle;

use crate::errors::AppResult;
use crate::events::emit_appearance_updated;
use crate::models::settings::{CurrentAppearanceSnapshot, ThemeMode};
use crate::platform::win32::Win32Platform;

#[derive(Debug, Deserialize)]
pub struct SetThemeModePayload {
    pub app_mode: ThemeMode,
    pub system_mode: ThemeMode,
}

#[tauri::command]
pub async fn get_current_appearance() -> AppResult<CurrentAppearanceSnapshot> {
    Win32Platform::read_current_appearance()
}

/// Switches Windows between light and dark (apps + system), leaving accent and transparency alone.
#[tauri::command]
pub async fn set_theme_mode(
    app: AppHandle,
    payload: SetThemeModePayload,
) -> AppResult<CurrentAppearanceSnapshot> {
    Win32Platform::apply_theme_mode(payload.app_mode, payload.system_mode)?;
    let snapshot = Win32Platform::read_current_appearance()?;
    emit_appearance_updated(&app, &snapshot);
    Ok(snapshot)
}
