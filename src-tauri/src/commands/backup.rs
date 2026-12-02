use tauri::State;

use crate::errors::AppResult;
use crate::models::settings::{BackupRecord, CurrentAppearanceSnapshot};
use crate::services::backup_service::BackupService;
use crate::AppState;

#[tauri::command]
pub async fn list_backups(state: State<'_, AppState>) -> AppResult<Vec<BackupRecord>> {
    state.db.list_backups(50)
}

#[tauri::command]
pub async fn create_backup(state: State<'_, AppState>, label: String) -> AppResult<BackupRecord> {
    let record = BackupService::create_snapshot(&state.db, &label, "manual")?;
    state.db.record_audit(
        "create_backup",
        &record.id,
        "success",
        &format!("Created manual backup '{}'", record.label),
        Some(&record.id),
    )?;
    Ok(record)
}

#[tauri::command]
pub async fn restore_backup(
    state: State<'_, AppState>,
    backup_id: String,
) -> AppResult<CurrentAppearanceSnapshot> {
    BackupService::restore_snapshot(&state.db, &backup_id)
}

#[tauri::command]
pub async fn restore_windows_defaults(
    state: State<'_, AppState>,
) -> AppResult<CurrentAppearanceSnapshot> {
    BackupService::restore_windows_defaults(&state.db)
}
