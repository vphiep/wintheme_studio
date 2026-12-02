use serde::Serialize;
use tauri::State;

use crate::errors::AppResult;
use crate::models::theme::{StartMenuConfig, TaskbarConfig};
use crate::platform::win32::Win32Platform;
use crate::services::backup_service::BackupService;
use crate::AppState;

#[derive(Debug, Serialize)]
pub struct TaskbarUpdateResult {
    pub config: TaskbarConfig,
    pub warnings: Vec<String>,
}

#[tauri::command]
pub async fn update_taskbar(
    state: State<'_, AppState>,
    config: TaskbarConfig,
) -> AppResult<TaskbarUpdateResult> {
    let backup = BackupService::create_snapshot(&state.db, "Before taskbar update", "taskbar")?;
    let warnings = Win32Platform::apply_taskbar(&config)?;
    state.db.record_audit(
        "update_taskbar",
        "taskbar",
        "success",
        &format!(
            "Alignment={:?}, Transparency={}, Warnings={}",
            config.alignment,
            config.transparency,
            warnings.len()
        ),
        Some(&backup.id),
    )?;
    Ok(TaskbarUpdateResult { config, warnings })
}

#[tauri::command]
pub async fn update_start_menu(
    state: State<'_, AppState>,
    config: StartMenuConfig,
) -> AppResult<StartMenuConfig> {
    let backup = BackupService::create_snapshot(&state.db, "Before Start Menu update", "start_menu")?;
    Win32Platform::apply_start_menu(&config)?;
    state.db.record_audit(
        "update_start_menu",
        "start_menu",
        "success",
        &format!(
            "Layout={:?}, Recommendations={}",
            config.layout, config.show_recommendations
        ),
        Some(&backup.id),
    )?;
    Ok(config)
}
