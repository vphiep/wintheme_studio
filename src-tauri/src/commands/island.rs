use tauri::{AppHandle, Manager, State};

use crate::errors::{AppError, AppResult};
use crate::events::emit_workspace_updated;
use crate::models::liquid_glass::{
    BrowserMediaContext, DynamicIslandConfig, DynamicIslandMode, DynamicIslandState,
    LiquidGlassWorkspace, MediaSessionInfo,
};
use crate::platform::displays::{DisplayBounds, DisplayPlatform};
use crate::platform::media_session::MediaSessionPlatform;
use crate::windows::island_window::IslandWindowManager;
use crate::AppState;

#[tauri::command]
pub async fn get_liquid_glass_workspace(
    state: State<'_, AppState>,
) -> AppResult<LiquidGlassWorkspace> {
    state.db.get_liquid_glass_workspace()
}

/// Saves the workspace-level fields (material, tint, lighting). The island config is owned by
/// `update_island_config`: whatever `island` the caller sends is ignored in favour of the live
/// runtime config, so a stale copy can no longer roll island settings back.
#[tauri::command]
pub async fn save_liquid_glass_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace: LiquidGlassWorkspace,
) -> AppResult<LiquidGlassWorkspace> {
    let live_island = state.island.snapshot()?.config;
    let saved = state.db.update_liquid_glass_workspace(|ws| {
        *ws = LiquidGlassWorkspace {
            island: live_island,
            ..workspace
        };
        Ok(())
    })?;
    publish_workspace(&app, &state, &saved);
    Ok(saved)
}

/// Applies a partial `LightingStudioConfig` (only the keys present in `patch`) atomically.
/// This is the write path for every lighting control: island popover, in-island studio,
/// Studio pages and presets.
#[tauri::command]
pub async fn update_lighting_config(
    app: AppHandle,
    state: State<'_, AppState>,
    patch: serde_json::Value,
) -> AppResult<LiquidGlassWorkspace> {
    let saved = state.db.update_liquid_glass_workspace(|ws| {
        ws.lighting = ws.lighting.with_patch(&patch)?;
        Ok(())
    })?;
    publish_workspace(&app, &state, &saved);
    Ok(saved)
}

fn publish_workspace(app: &AppHandle, state: &AppState, workspace: &LiquidGlassWorkspace) {
    state
        .audio_viz
        .configure_lighting(&workspace.lighting, workspace.island.audio_visualization_enabled);
    emit_workspace_updated(app, workspace);
}

#[tauri::command]
pub async fn get_island_state(state: State<'_, AppState>) -> AppResult<DynamicIslandState> {
    state.island.snapshot()
}

#[tauri::command]
pub async fn set_island_mode(
    app: AppHandle,
    state: State<'_, AppState>,
    mode: DynamicIslandMode,
) -> AppResult<DynamicIslandState> {
    state.island.set_mode(&app, mode)
}

#[tauri::command]
pub async fn update_island_config(
    app: AppHandle,
    state: State<'_, AppState>,
    config: DynamicIslandConfig,
) -> AppResult<DynamicIslandState> {
    state
        .audio_viz
        .configure(config.audio_visualization_enabled, config.visualization_fps);
    state
        .osd
        .configure(config.system_hud_enabled, config.hide_windows_osd);
    crate::windows::hotkey_manager::GlobalHotkeyManager::configure(
        config.global_hotkey_enabled,
        &config.global_hotkey_shortcut,
        &config.global_hotkey_action,
    );
    state.island.update_config(&app, &state.db, config)
}

#[tauri::command]
pub async fn control_media_session(
    app: AppHandle,
    state: State<'_, AppState>,
    action: String,
) -> AppResult<DynamicIslandState> {
    let _ = MediaSessionPlatform::control_playback(&action);
    let _ = state.island.sync_gsmtc_if_changed(&app);
    state.island.snapshot()
}

#[tauri::command]
pub async fn push_island_notification(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
    body: String,
    app_name: String,
    severity: String,
) -> AppResult<DynamicIslandState> {
    state
        .island
        .push_notification(&app, title, body, app_name, severity)
}

#[tauri::command]
pub async fn dismiss_island_notification(
    app: AppHandle,
    state: State<'_, AppState>,
    notification_id: Option<String>,
) -> AppResult<DynamicIslandState> {
    state.island.dismiss_notification(&app, notification_id)
}

#[tauri::command]
pub async fn update_island_media(
    app: AppHandle,
    state: State<'_, AppState>,
    media: MediaSessionInfo,
) -> AppResult<DynamicIslandState> {
    state.island.update_media(&app, media)
}

#[tauri::command]
pub async fn seek_media_session(
    app: AppHandle,
    state: State<'_, AppState>,
    position_seconds: f64,
) -> AppResult<DynamicIslandState> {
    let Some(confirmed) = MediaSessionPlatform::seek_playback(position_seconds) else {
        return Err(AppError::WindowsApi(
            "Active Windows media session did not confirm timeline seek.".into(),
        ));
    };
    state.island.confirm_seek(&app, confirmed)
}

#[tauri::command]
pub async fn set_island_quick_popover_open(
    app: AppHandle,
    state: State<'_, AppState>,
    open: bool,
) -> AppResult<()> {
    let snap = state.island.snapshot()?;
    IslandWindowManager::set_quick_popover_open(&app, &snap.config, snap.mode, open)
}

#[tauri::command]
pub async fn set_island_layout_bounds(
    app: AppHandle,
    state: State<'_, AppState>,
    width: f64,
    height: f64,
) -> AppResult<()> {
    let snap = state.island.snapshot()?;
    IslandWindowManager::set_overlay_layout_bounds(&app, &snap.config, snap.mode, width, height)
}

#[tauri::command]
pub async fn select_media_session(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: Option<String>,
) -> AppResult<DynamicIslandState> {
    state.island.select_session(&app, session_id)
}

#[tauri::command]
pub async fn report_browser_media(
    app: AppHandle,
    state: State<'_, AppState>,
    context: Option<BrowserMediaContext>,
) -> AppResult<DynamicIslandState> {
    state.island.update_browser_context(&app, context)
}

#[tauri::command]
pub async fn open_studio_section(
    app: AppHandle,
    section: String,
    tab: Option<String>,
) -> AppResult<()> {
    crate::windows::lifecycle::WindowLifecycleManager::show_or_recreate_main_window_at(
        &app,
        Some(&section),
        tab.as_deref(),
    );
    Ok(())
}

#[tauri::command]
pub async fn list_display_bounds() -> AppResult<Vec<DisplayBounds>> {
    Ok(DisplayPlatform::enumerate_display_bounds())
}

#[tauri::command]
pub async fn set_island_input_focus(app: AppHandle, active: bool) -> AppResult<()> {
    #[cfg(target_os = "windows")]
    if let Some(window) =
        app.get_webview_window(crate::windows::island_window::DYNAMIC_ISLAND_LABEL)
    {
        if let Ok(hwnd) = window.hwnd() {
            crate::platform::win32::Win32Platform::set_overlay_input_focus(
                hwnd.0 as isize,
                active,
            );
        }
        if active {
            let _ = window.set_focus();
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (app, active);
    Ok(())
}

/// Opens (or reveals in Explorer) a file dropped on the island's file shelf.
/// Executables and scripts are always revealed instead of launched.
#[tauri::command]
pub async fn open_shelf_item(path: String, reveal: bool) -> AppResult<()> {
    let p = std::path::PathBuf::from(&path);
    if !p.is_absolute() || !p.exists() {
        return Err(crate::errors::AppError::WindowsApi(format!(
            "Shelf item no longer exists: {path}"
        )));
    }
    const RISKY: [&str; 12] = [
        "exe", "bat", "cmd", "com", "ps1", "vbs", "js", "msi", "scr", "lnk", "reg", "hta",
    ];
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    let reveal = reveal || RISKY.contains(&ext.as_str());
    crate::platform::win32::Win32Platform::shell_open_path(&p, reveal)
}
