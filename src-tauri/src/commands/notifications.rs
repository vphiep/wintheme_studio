use tauri::{AppHandle, State};

use crate::errors::AppResult;
use crate::models::notification::{
    NotificationCenterSnapshot, NotificationListenerSnapshot, NotificationPreferences,
};
use crate::AppState;

#[tauri::command]
pub async fn get_notification_center_snapshot(
    state: State<'_, AppState>,
) -> AppResult<NotificationCenterSnapshot> {
    Ok(state.notifications.center_snapshot())
}

#[tauri::command]
pub async fn get_notification_listener_status(
    state: State<'_, AppState>,
) -> AppResult<NotificationListenerSnapshot> {
    Ok(state.notifications.listener_snapshot())
}

#[tauri::command]
pub async fn request_notification_access(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<NotificationListenerSnapshot> {
    Ok(state
        .notifications
        .request_access_and_start_on_ui(app)
        .await)
}

#[tauri::command]
pub async fn start_notification_listener(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<NotificationListenerSnapshot> {
    let mgr = state.notifications.clone();
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || mgr.start_listener(Some(&handle)))
        .await
        .map_err(|e| {
            crate::errors::AppError::Internal(format!("Notification listener start failed: {e}"))
        })
}

#[tauri::command]
pub async fn stop_notification_listener(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<NotificationListenerSnapshot> {
    Ok(state.notifications.stop_listener(Some(&app)))
}

#[tauri::command]
pub async fn mark_notification_read(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    read: bool,
) -> AppResult<()> {
    state.notifications.mark_read(Some(&app), &id, read)
}

#[tauri::command]
pub async fn mark_all_notifications_read(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<()> {
    state.notifications.mark_all_read(Some(&app))
}

#[tauri::command]
pub async fn dismiss_notification_record(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    remove_from_windows: Option<bool>,
) -> AppResult<()> {
    state
        .notifications
        .dismiss_notification(Some(&app), &id, remove_from_windows.unwrap_or(true))
}

#[tauri::command]
pub async fn clear_notification_group(
    app: AppHandle,
    state: State<'_, AppState>,
    group_key: String,
) -> AppResult<()> {
    state.notifications.clear_group(Some(&app), &group_key)
}

#[tauri::command]
pub async fn clear_all_notifications(app: AppHandle, state: State<'_, AppState>) -> AppResult<()> {
    state.notifications.clear_all(Some(&app))
}

#[tauri::command]
pub async fn open_notification_source(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state.notifications.open_notification_app(&id)
}

#[tauri::command]
pub async fn update_notification_preferences(
    app: AppHandle,
    state: State<'_, AppState>,
    preferences: NotificationPreferences,
) -> AppResult<NotificationPreferences> {
    state
        .notifications
        .update_preferences(Some(&app), preferences)
}
