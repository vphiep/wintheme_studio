use tauri::State;

use crate::errors::AppResult;
use crate::models::theme::IconsConfig;
use crate::platform::win32::Win32Platform;
use crate::services::backup_service::BackupService;
use crate::AppState;

#[tauri::command]
pub async fn update_desktop_icons(
    state: State<'_, AppState>,
    icons: IconsConfig,
) -> AppResult<IconsConfig> {
    let backup = BackupService::create_snapshot(&state.db, "Before desktop icons update", "icons")?;
    Win32Platform::apply_desktop_icons(&icons)?;
    state.db.record_audit(
        "update_desktop_icons",
        "desktop-icons",
        "success",
        "Updated built-in desktop icon visibility",
        Some(&backup.id),
    )?;
    Ok(icons)
}
