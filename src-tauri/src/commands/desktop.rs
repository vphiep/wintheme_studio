use serde::Serialize;
use tauri::{AppHandle, State};

use crate::errors::AppResult;
use crate::events::emit_island_state;
use crate::models::liquid_glass::SystemTelemetry;
use crate::platform::audio::AudioPlatform;
use crate::platform::telemetry::TelemetryPlatform;
use crate::platform::win32::Win32Platform;
use crate::windows::desktop_window::DesktopShellManager;
use crate::AppState;

#[derive(Debug, Serialize)]
pub struct InstalledAppShortcut {
    pub name: String,
    pub target: String,
}

#[tauri::command]
pub async fn launch_desktop_shell(app: AppHandle, monitor_index: Option<usize>) -> AppResult<bool> {
    DesktopShellManager::open(&app, monitor_index.unwrap_or(0))?;
    Ok(true)
}

#[tauri::command]
pub async fn close_desktop_shell(app: AppHandle) -> AppResult<bool> {
    DesktopShellManager::close(&app)?;
    Ok(false)
}

#[tauri::command]
pub async fn get_desktop_shell_status(app: AppHandle) -> AppResult<bool> {
    Ok(DesktopShellManager::is_open(&app))
}

#[tauri::command]
pub async fn set_system_volume(
    app: AppHandle,
    state: State<'_, AppState>,
    percent: u8,
) -> AppResult<SystemTelemetry> {
    let _ = AudioPlatform::set_master_volume(percent)?;
    let snap = state.island.snapshot()?;
    emit_island_state(&app, &snap);
    Ok(snap.telemetry)
}

#[tauri::command]
pub async fn set_system_mute(
    app: AppHandle,
    state: State<'_, AppState>,
    muted: bool,
) -> AppResult<SystemTelemetry> {
    let _ = AudioPlatform::set_mute(muted)?;
    let snap = state.island.snapshot()?;
    emit_island_state(&app, &snap);
    Ok(snap.telemetry)
}

#[tauri::command]
pub async fn get_live_telemetry() -> AppResult<SystemTelemetry> {
    Ok(TelemetryPlatform::sample_telemetry())
}

#[tauri::command]
pub async fn launch_app_shortcut(target: String) -> AppResult<()> {
    Win32Platform::launch_shell_target(&target)
}

#[tauri::command]
pub async fn discover_installed_apps() -> AppResult<Vec<InstalledAppShortcut>> {
    let items = Win32Platform::discover_start_menu_apps(60);
    Ok(items
        .into_iter()
        .map(|(name, target)| InstalledAppShortcut { name, target })
        .collect())
}
