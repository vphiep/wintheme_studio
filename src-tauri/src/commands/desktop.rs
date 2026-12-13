use serde::Serialize;
use tauri::{AppHandle, State};

use crate::errors::AppResult;
use crate::events::emit_island_state;
use crate::models::liquid_glass::SystemTelemetry;
use crate::platform::audio::AudioPlatform;
use crate::platform::telemetry::TelemetryPlatform;
use crate::platform::win32::Win32Platform;
use crate::AppState;

/// A Start-menu app for the island's Quick Apps tab.
#[derive(Debug, Serialize)]
pub struct InstalledAppShortcut {
    pub name: String,
    pub target: String,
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
pub async fn set_system_brightness(
    app: AppHandle,
    state: State<'_, AppState>,
    percent: u8,
) -> AppResult<SystemTelemetry> {
    let _ = AudioPlatform::set_display_brightness(percent);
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
    let items = Win32Platform::discover_start_menu_apps(150);
    Ok(items
        .into_iter()
        .map(|(name, target)| InstalledAppShortcut { name, target })
        .collect())
}

#[tauri::command]
pub async fn set_mic_mute(
    app: AppHandle,
    state: State<'_, AppState>,
    muted: bool,
) -> AppResult<SystemTelemetry> {
    let _ = AudioPlatform::set_mic_mute(muted);
    let mut snap = state.island.snapshot()?;
    snap.telemetry.mic_active = !muted;
    emit_island_state(&app, &snap);
    Ok(snap.telemetry)
}

#[tauri::command]
pub async fn lock_workstation() -> AppResult<()> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("rundll32.exe")
            .args(["user32.dll,LockWorkStation"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| crate::errors::AppError::WindowsApi(format!("LockWorkStation failed: {e}")))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn trigger_screenshot(
    app: AppHandle,
    state: State<'_, AppState>,
    mode: Option<String>,
) -> AppResult<crate::platform::screenshot::ScreenshotOutcome> {
    let dir = state.paths.db_path.parent().map(|p| p.to_path_buf());
    tauri::async_runtime::spawn_blocking(move || {
        crate::platform::screenshot::trigger(&app, dir.as_deref(), mode.as_deref())
    })
    .await
    .map_err(|e| crate::errors::AppError::WindowsApi(format!("Screenshot task failed: {e}")))?
}

#[tauri::command]
pub async fn read_clipboard_text() -> AppResult<String> {
    Ok(crate::platform::clipboard::read_entry(None)
        .map(|e| {
            if e.kind == "files" {
                e.files.join("\n")
            } else {
                e.text
            }
        })
        .unwrap_or_default())
}

/// Latest clipboard entry (text, copied files, or bitmap/PNG image) for clipboard history.
#[tauri::command]
pub async fn read_clipboard_entry(
    state: State<'_, AppState>,
) -> AppResult<Option<crate::platform::clipboard::ClipboardEntry>> {
    let dir = state.paths.db_path.parent().map(|p| p.to_path_buf());
    Ok(tauri::async_runtime::spawn_blocking(move || {
        crate::platform::clipboard::read_entry(dir.as_deref())
    })
    .await
    .ok()
    .flatten())
}

#[tauri::command]
pub async fn write_clipboard_text(text: String) -> AppResult<()> {
    crate::platform::clipboard::write_text(&text)
        .map_err(|e| crate::errors::AppError::WindowsApi(format!("Write clipboard failed: {e}")))
}

#[tauri::command]
pub async fn write_clipboard_image(
    image_path: Option<String>,
    image_data_url: Option<String>,
) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::platform::clipboard::write_image(image_path.as_deref(), image_data_url.as_deref())
    })
    .await
    .map_err(|e| crate::errors::AppError::WindowsApi(format!("Write clipboard image task failed: {e}")))?
    .map_err(|e| crate::errors::AppError::WindowsApi(format!("Write clipboard image failed: {e}")))
}

#[tauri::command]
pub async fn set_screen_light(app: AppHandle, on: bool) -> AppResult<bool> {
    crate::platform::system_extras::set_screen_light(&app, on)
        .map_err(|e| crate::errors::AppError::WindowsApi(format!("Screen light failed: {e}")))
}

#[tauri::command]
pub async fn get_audio_devices() -> AppResult<crate::platform::system_extras::AudioDevices> {
    Ok(tauri::async_runtime::spawn_blocking(crate::platform::system_extras::audio_devices)
        .await
        .unwrap_or(crate::platform::system_extras::AudioDevices { output: None, input: None }))
}
