use tauri::{AppHandle, State};

use crate::errors::AppResult;
use crate::models::settings::{AppPreferences, SystemDiagnostics};
use crate::platform::package_identity::{
    probe_package_identity_diagnostics, PackageIdentityDiagnostics,
};
use crate::platform::win32::Win32Platform;
use crate::services::app_state_manager::ApplicationStateManager;
use crate::AppState;

#[tauri::command]
pub async fn get_system_diagnostics() -> AppResult<SystemDiagnostics> {
    Ok(SystemDiagnostics {
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        app_license: option_env!("CARGO_PKG_LICENSE")
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("MIT")
            .to_string(),
        windows: Win32Platform::probe_windows_version(),
    })
}

#[tauri::command]
pub async fn get_package_identity_diagnostics(
    state: State<'_, AppState>,
) -> AppResult<PackageIdentityDiagnostics> {
    Ok(probe_package_identity_diagnostics(
        &state.paths.data_dir,
        &state.paths.db_path,
    ))
}

#[tauri::command]
pub async fn get_preferences(state: State<'_, AppState>) -> AppResult<AppPreferences> {
    ApplicationStateManager::get_synced_preferences(&state)
}

#[tauri::command]
pub async fn save_preferences(
    app: AppHandle,
    state: State<'_, AppState>,
    preferences: AppPreferences,
) -> AppResult<AppPreferences> {
    ApplicationStateManager::apply_preferences(&app, &state, preferences)
}

#[tauri::command]
pub async fn set_tray_language(locale: String) -> AppResult<()> {
    ApplicationStateManager::set_ui_language(&locale);
    Ok(())
}

#[tauri::command]
pub async fn take_pending_tray_quick_settings() -> AppResult<bool> {
    Ok(ApplicationStateManager::take_pending_quick_settings())
}

#[tauri::command]
pub async fn exit_application(app: AppHandle) -> AppResult<()> {
    ApplicationStateManager::exit_application(&app);
    Ok(())
}
