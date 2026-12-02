use tauri::State;

use crate::errors::AppResult;
use crate::models::settings::{AppPreferences, AuditLogEntry, SystemDiagnostics};
use crate::platform::win32::Win32Platform;
use crate::AppState;

#[tauri::command]
pub async fn get_system_diagnostics(state: State<'_, AppState>) -> AppResult<SystemDiagnostics> {
    let windows = Win32Platform::probe_windows_version();
    let (third_party_tools, conflicts) = Win32Platform::detect_third_party_tools();
    let active_theme_id = state.db.active_theme_id()?;
    let has_baseline_backup = state.db.get_baseline_backup()?.is_some();

    Ok(SystemDiagnostics {
        windows,
        third_party_tools,
        conflicts,
        active_theme_id,
        has_baseline_backup,
    })
}

#[tauri::command]
pub async fn list_audit_logs(state: State<'_, AppState>) -> AppResult<Vec<AuditLogEntry>> {
    state.db.list_audit_logs(100)
}

#[tauri::command]
pub async fn get_preferences(state: State<'_, AppState>) -> AppResult<AppPreferences> {
    state.db.get_preferences()
}

#[tauri::command]
pub async fn save_preferences(
    state: State<'_, AppState>,
    preferences: AppPreferences,
) -> AppResult<AppPreferences> {
    state.db.save_preferences(&preferences)?;
    Ok(preferences)
}
