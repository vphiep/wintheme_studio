use std::path::PathBuf;
use tauri::State;

use crate::errors::AppResult;
use crate::models::settings::MonitorWallpaperInfo;
use crate::models::theme::WallpaperMode;
use crate::platform::displays::DisplayPlatform;
use crate::platform::win32::Win32Platform;
use crate::services::backup_service::BackupService;
use crate::AppState;

#[tauri::command]
pub async fn list_monitors() -> AppResult<Vec<MonitorWallpaperInfo>> {
    DisplayPlatform::list_wallpaper_monitors()
}

#[tauri::command]
pub async fn pick_wallpaper_file() -> AppResult<Option<String>> {
    Win32Platform::pick_image_file()
}

#[tauri::command]
pub async fn set_wallpaper(
    state: State<'_, AppState>,
    path: String,
    monitor_id: Option<String>,
    mode: WallpaperMode,
) -> AppResult<Vec<MonitorWallpaperInfo>> {
    let backup = BackupService::create_snapshot(&state.db, "Before wallpaper change", "wallpaper")?;
    let pb = PathBuf::from(&path);
    Win32Platform::set_wallpaper(&pb, monitor_id.as_deref(), mode)?;
    state.db.record_audit(
        "set_wallpaper",
        monitor_id.as_deref().unwrap_or("all-monitors"),
        "success",
        &format!("Wallpaper={}, Mode={:?}", path, mode),
        Some(&backup.id),
    )?;
    DisplayPlatform::list_wallpaper_monitors()
}
