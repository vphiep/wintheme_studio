use tauri::{AppHandle, Manager, State};

use crate::errors::AppResult;
use crate::events::emit_island_state;
use crate::models::app_identity::InstalledAppShortcut;
use crate::models::liquid_glass::SystemTelemetry;
use crate::models::search::{
    IndexedRootConfig, SearchIndexStats, SearchQueryRequest, SearchQueryResponse,
};
use crate::platform::audio::AudioPlatform;
use crate::platform::telemetry::TelemetryPlatform;
use crate::platform::win32::Win32Platform;
use crate::AppState;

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
pub async fn discover_installed_apps(app: AppHandle) -> AppResult<Vec<InstalledAppShortcut>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(state) = app.try_state::<AppState>() else {
            return Vec::new();
        };
        state.app_identity.discover_applications(2000)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("App discovery failed: {e}")))
}

#[tauri::command]
pub async fn resolve_app_identities(
    app: AppHandle,
    targets: Vec<String>,
) -> AppResult<Vec<InstalledAppShortcut>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(state) = app.try_state::<AppState>() else {
            return Vec::new();
        };
        state.app_identity.resolve_targets(&targets)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("App resolution failed: {e}")))
}

#[tauri::command]
pub async fn search_workspace(
    app: AppHandle,
    request: SearchQueryRequest,
) -> AppResult<SearchQueryResponse> {
    if let Some(state) = app.try_state::<AppState>() {
        state.search.cancel_searches_before(request.request_id);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let Some(state) = app.try_state::<AppState>() else {
            return Err(crate::errors::AppError::Internal(
                "AppState unavailable".into(),
            ));
        };
        Ok(state.search.search(request))
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Search worker failed: {e}")))?
}

#[tauri::command]
pub async fn execute_search_action(
    app: AppHandle,
    result_id: String,
    action_id: String,
) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(state) = app.try_state::<AppState>() else {
            return Err(crate::errors::AppError::Internal(
                "AppState unavailable".into(),
            ));
        };
        state.search.execute_action(&result_id, &action_id)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Search action failed: {e}")))?
}

#[tauri::command]
pub async fn get_search_index_stats(app: AppHandle) -> AppResult<SearchIndexStats> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(state) = app.try_state::<AppState>() else {
            return SearchIndexStats::default();
        };
        state.search.index_stats()
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Search stats failed: {e}")))
}

#[tauri::command]
pub async fn add_search_indexed_root(
    app: AppHandle,
    path: String,
) -> AppResult<Vec<IndexedRootConfig>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(state) = app.try_state::<AppState>() else {
            return Err(crate::errors::AppError::Internal(
                "AppState unavailable".into(),
            ));
        };
        state.search.add_indexed_root(&path)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Add root failed: {e}")))?
}

#[tauri::command]
pub async fn set_search_indexed_root_enabled(
    app: AppHandle,
    path: String,
    enabled: bool,
) -> AppResult<Vec<IndexedRootConfig>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(state) = app.try_state::<AppState>() else {
            return Err(crate::errors::AppError::Internal(
                "AppState unavailable".into(),
            ));
        };
        state.search.set_indexed_root_enabled(&path, enabled)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Toggle root failed: {e}")))?
}

#[tauri::command]
pub async fn remove_search_indexed_root(
    app: AppHandle,
    path: String,
) -> AppResult<Vec<IndexedRootConfig>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(state) = app.try_state::<AppState>() else {
            return Err(crate::errors::AppError::Internal(
                "AppState unavailable".into(),
            ));
        };
        state.search.remove_indexed_root(&path)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Remove root failed: {e}")))?
}

#[tauri::command]
pub async fn refresh_search_index(app: AppHandle) -> AppResult<SearchIndexStats> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(state) = app.try_state::<AppState>() else {
            return Err(crate::errors::AppError::Internal(
                "AppState unavailable".into(),
            ));
        };
        state.search.refresh_file_index()
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Refresh index failed: {e}")))?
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

#[tauri::command]
pub async fn get_system_monitor_snapshot(
    app: AppHandle,
) -> AppResult<crate::platform::system_monitor::SystemMonitorSnapshot> {
    tauri::async_runtime::spawn_blocking(move || {
        let st = app
            .try_state::<AppState>()
            .ok_or_else(|| crate::errors::AppError::Internal("AppState unavailable".into()))?;
        Ok(crate::platform::system_monitor::sample_system_monitor(
            &st.app_identity,
        ))
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("System monitor task failed: {e}")))?
}

#[tauri::command]
pub async fn terminate_process_group(pids: Vec<u32>, key: String) -> AppResult<u32> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::platform::system_monitor::terminate_process_group(&pids, &key)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Terminate process task failed: {e}")))?
    .map_err(crate::errors::AppError::WindowsApi)
}

#[tauri::command]
pub async fn open_task_manager() -> AppResult<()> {
    crate::platform::system_monitor::open_task_manager()
        .map_err(crate::errors::AppError::WindowsApi)
}

#[tauri::command]
pub async fn get_screen_time_report(
    app: AppHandle,
) -> AppResult<crate::services::screen_time::ScreenTimeReport> {
    tauri::async_runtime::spawn_blocking(move || {
        let st = app
            .try_state::<AppState>()
            .ok_or_else(|| crate::errors::AppError::Internal("AppState unavailable".into()))?;
        Ok(st.screen_time.get_report())
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Screen time report failed: {e}")))?
}

#[tauri::command]
pub async fn clear_screen_time_data(app: AppHandle) -> AppResult<()> {
    if let Some(st) = app.try_state::<AppState>() {
        st.screen_time.clear();
    }
    Ok(())
}

#[tauri::command]
pub async fn get_quick_controls_snapshot(
) -> AppResult<crate::platform::quick_controls::QuickControlsSnapshot> {
    tauri::async_runtime::spawn_blocking(crate::platform::quick_controls::get_quick_controls_snapshot)
        .await
        .map_err(|e| crate::errors::AppError::Internal(format!("Quick controls probe failed: {e}")))
}

#[tauri::command]
pub async fn set_default_audio_output_device(device_id: String) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::platform::quick_controls::set_default_audio_output_device(&device_id)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Audio switch task failed: {e}")))?
    .map_err(crate::errors::AppError::WindowsApi)
}

#[tauri::command]
pub async fn set_default_audio_input_device(device_id: String) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::platform::quick_controls::set_default_audio_input_device(&device_id)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Mic switch task failed: {e}")))?
    .map_err(crate::errors::AppError::WindowsApi)
}

#[tauri::command]
pub async fn set_mic_volume(percent: u8) -> AppResult<u8> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::platform::audio::AudioPlatform::set_mic_volume(percent)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Mic volume task failed: {e}")))?
}

#[tauri::command]
pub async fn get_audio_mixer_sessions(
    state: State<'_, AppState>,
) -> AppResult<Vec<crate::platform::quick_controls::AudioMixerSession>> {
    let mut sessions = tauri::async_runtime::spawn_blocking(
        crate::platform::quick_controls::get_audio_mixer_sessions,
    )
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Mixer query failed: {e}")))?
    .map_err(crate::errors::AppError::WindowsApi)?;

    let targets: Vec<String> = sessions
        .iter()
        .filter_map(|s| s.exe_path.clone())
        .collect();
    if !targets.is_empty() {
        let resolved = state.app_identity.resolve_targets(&targets);
        for session in &mut sessions {
            if let Some(exe) = session.exe_path.as_deref() {
                if let Some(info) = resolved
                    .iter()
                    .find(|app| app.executable_path.as_deref() == Some(exe))
                {
                    if session.name.eq_ignore_ascii_case(
                        std::path::Path::new(exe)
                            .file_stem()
                            .and_then(|s| s.to_str())
                            .unwrap_or(""),
                    ) && !info.name.is_empty()
                    {
                        session.name = info.name.clone();
                    }
                    session.icon_uri = info.icon.as_ref().map(|ic| ic.uri.clone());
                }
            }
        }
    }
    Ok(sessions)
}

#[tauri::command]
pub async fn set_audio_session_volume(
    session_id: String,
    volume_percent: Option<u8>,
    muted: Option<bool>,
) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::platform::quick_controls::set_audio_session_volume(&session_id, volume_percent, muted)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Session volume task failed: {e}")))?
    .map_err(crate::errors::AppError::WindowsApi)
}

#[tauri::command]
pub async fn list_wifi_networks(
    trigger_scan: Option<bool>,
) -> AppResult<crate::platform::quick_controls::WifiNetworksResponse> {
    let scan = trigger_scan.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        crate::platform::quick_controls::list_wifi_networks(scan)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Wi-Fi list failed: {e}")))?
    .map_err(crate::errors::AppError::WindowsApi)
}

#[tauri::command]
pub async fn connect_wifi_network(
    ssid: String,
    password: Option<String>,
    auth_label: Option<String>,
) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::platform::quick_controls::connect_wifi_network(
            &ssid,
            password.as_deref(),
            auth_label.as_deref(),
        )
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Wi-Fi connect failed: {e}")))?
    .map_err(crate::errors::AppError::WindowsApi)
}

#[tauri::command]
pub async fn disconnect_wifi_network() -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(crate::platform::quick_controls::disconnect_wifi_network)
        .await
        .map_err(|e| crate::errors::AppError::Internal(format!("Wi-Fi disconnect failed: {e}")))?
        .map_err(crate::errors::AppError::WindowsApi)
}

#[tauri::command]
pub async fn list_bluetooth_devices(
    scan: Option<bool>,
) -> AppResult<crate::platform::quick_controls::BluetoothDevicesResponse> {
    let inquiry = scan.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        crate::platform::quick_controls::list_bluetooth_devices(inquiry)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Bluetooth list failed: {e}")))?
    .map_err(crate::errors::AppError::WindowsApi)
}

#[tauri::command]
pub async fn connect_bluetooth_device(address: String, connect: bool) -> AppResult<bool> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::platform::quick_controls::connect_bluetooth_device(&address, connect)
    })
    .await
    .map_err(|e| crate::errors::AppError::Internal(format!("Bluetooth connect failed: {e}")))?
    .map_err(crate::errors::AppError::WindowsApi)
}

#[tauri::command]
pub async fn toggle_bluetooth_radio() -> AppResult<Option<bool>> {
    tauri::async_runtime::spawn_blocking(crate::platform::quick_controls::toggle_bluetooth)
        .await
        .map_err(|e| crate::errors::AppError::Internal(format!("Bluetooth toggle failed: {e}")))?
        .map_err(crate::errors::AppError::WindowsApi)
}

#[tauri::command]
pub async fn toggle_wifi_radio() -> AppResult<Option<bool>> {
    tauri::async_runtime::spawn_blocking(crate::platform::quick_controls::toggle_wifi)
        .await
        .map_err(|e| crate::errors::AppError::Internal(format!("Wi-Fi toggle failed: {e}")))?
        .map_err(crate::errors::AppError::WindowsApi)
}

#[tauri::command]
pub async fn toggle_night_light() -> AppResult<Option<bool>> {
    tauri::async_runtime::spawn_blocking(crate::platform::quick_controls::toggle_night_light)
        .await
        .map_err(|e| crate::errors::AppError::Internal(format!("Night Light toggle failed: {e}")))?
        .map_err(crate::errors::AppError::WindowsApi)
}

#[tauri::command]
pub async fn toggle_live_captions() -> AppResult<bool> {
    tauri::async_runtime::spawn_blocking(crate::platform::quick_controls::toggle_live_captions)
        .await
        .map_err(|e| crate::errors::AppError::Internal(format!("Live Captions toggle failed: {e}")))?
        .map_err(crate::errors::AppError::WindowsApi)
}

#[tauri::command]
pub async fn toggle_energy_saver() -> AppResult<bool> {
    tauri::async_runtime::spawn_blocking(crate::platform::quick_controls::toggle_energy_saver)
        .await
        .map_err(|e| crate::errors::AppError::Internal(format!("Energy Saver toggle failed: {e}")))?
        .map_err(crate::errors::AppError::WindowsApi)
}

#[tauri::command]
pub async fn open_windows_settings_page(page: String) -> AppResult<()> {
    crate::platform::quick_controls::open_windows_settings_page(&page)
        .map_err(crate::errors::AppError::WindowsApi)
}
