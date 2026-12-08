use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Emitter, Manager};

use crate::errors::AppResult;
use crate::events::emit_workspace_updated;
use crate::models::settings::AppPreferences;
use crate::platform::startup::StartupManager;
use crate::windows::desktop_window::DesktopShellManager;
use crate::windows::island_window::{IslandWindowManager, DYNAMIC_ISLAND_LABEL};
use crate::windows::lifecycle::WindowLifecycleManager;
use crate::windows::tray_manager::{SystemTrayManager, TrayAction};
use crate::AppState;

static PENDING_QUICK_SETTINGS: AtomicBool = AtomicBool::new(false);

/// Central coordinator bridging Native System Tray actions, Startup registration,
/// Window lifecycle policies, and shared Dynamic Island/AppState without duplicating engines.
pub struct ApplicationStateManager;

impl ApplicationStateManager {
    /// Initializes startup state, lifecycle flags, initial window visibility, and native System Tray.
    pub fn initialize(app: &AppHandle, prefs: &AppPreferences) {
        WindowLifecycleManager::configure_from_preferences(prefs);

        if prefs.start_with_windows {
            if let Err(err) = StartupManager::sync_from_preferences(prefs) {
                tracing::warn!("Could not synchronize Windows startup entry: {}", err);
            }
        }

        let start_hidden = StartupManager::launched_hidden(prefs);
        WindowLifecycleManager::apply_startup_visibility(app, start_hidden);

        SystemTrayManager::start(
            app.clone(),
            prefs.show_tray_icon,
            |handle| Self::is_dynamic_island_active(handle),
            |handle, action| Self::handle_tray_action(handle, action),
        );
    }

    pub fn is_dynamic_island_active(app: &AppHandle) -> bool {
        if let Some(st) = app.try_state::<AppState>() {
            if let Ok(snap) = st.island.snapshot() {
                return snap.config.enabled && snap.config.overlay_window_open;
            }
        }
        IslandWindowManager::is_open(app)
    }

    pub fn take_pending_quick_settings() -> bool {
        PENDING_QUICK_SETTINGS.swap(false, Ordering::SeqCst)
    }

    pub fn handle_tray_action(app: &AppHandle, action: TrayAction) {
        match action {
            TrayAction::OpenStudio => {
                WindowLifecycleManager::restore_main_window(app);
            }
            TrayAction::ToggleDynamicIsland => {
                if let Err(err) = Self::toggle_dynamic_island(app) {
                    tracing::warn!("Tray toggle Dynamic Island failed: {}", err);
                }
            }
            TrayAction::OpenQuickSettings => {
                if let Err(err) = Self::open_quick_settings(app) {
                    tracing::warn!("Tray open Quick Settings failed: {}", err);
                }
            }
            TrayAction::OpenLightingStudio => {
                Self::open_lighting_studio(app);
            }
            TrayAction::OpenSettings => {
                Self::open_settings(app);
            }
            TrayAction::ExitApp => {
                Self::exit_application(app);
            }
        }
    }

    pub fn toggle_dynamic_island(app: &AppHandle) -> AppResult<bool> {
        let Some(st) = app.try_state::<AppState>() else {
            return Ok(false);
        };
        let mut ws = st.db.get_liquid_glass_workspace()?;
        // Toggle from the live config (what the tray menu shows) rather than the stored copy, so the
        // tray never flips to a state the Studio does not display.
        if let Ok(snap) = st.island.snapshot() {
            ws.island = snap.config;
        }
        let next_active = !Self::is_dynamic_island_active(app);
        ws.island.enabled = next_active;
        ws.island.overlay_window_open = next_active;

        st.audio_viz.configure(
            ws.island.audio_visualization_enabled,
            ws.island.visualization_fps,
        );
        st.osd
            .configure(ws.island.system_hud_enabled, ws.island.hide_windows_osd);
        st.island.update_config(app, &st.db, ws.island.clone())?;
        emit_workspace_updated(app, &ws);
        Ok(next_active)
    }

    pub fn open_quick_settings(app: &AppHandle) -> AppResult<()> {
        let already_open = app.get_webview_window(DYNAMIC_ISLAND_LABEL).is_some();
        if let Some(st) = app.try_state::<AppState>() {
            let mut ws = st.db.get_liquid_glass_workspace()?;
            if !(ws.island.enabled && ws.island.overlay_window_open) {
                ws.island.enabled = true;
                ws.island.overlay_window_open = true;
                st.island.update_config(app, &st.db, ws.island.clone())?;
                emit_workspace_updated(app, &ws);
            }
            if let Ok(snap) = st.island.snapshot() {
                let _ = IslandWindowManager::set_quick_popover_open(
                    app,
                    &snap.config,
                    snap.mode,
                    true,
                );
            }
        }

        PENDING_QUICK_SETTINGS.store(true, Ordering::SeqCst);
        let _ = app.emit_to(DYNAMIC_ISLAND_LABEL, "tray:open-quick-settings", ());

        if !already_open {
            let app_clone = app.clone();
            std::thread::Builder::new()
                .name("tray-quick-settings-retry".into())
                .spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(450));
                    let _ = app_clone.emit_to(DYNAMIC_ISLAND_LABEL, "tray:open-quick-settings", ());
                })
                .ok();
        }
        Ok(())
    }

    pub fn open_lighting_studio(app: &AppHandle) {
        WindowLifecycleManager::show_or_recreate_main_window_at(
            app,
            Some("dynamic-island"),
            Some("lighting"),
        );
    }

    pub fn open_settings(app: &AppHandle) {
        WindowLifecycleManager::show_or_recreate_main_window_at(app, Some("settings"), None);
    }

    pub fn get_synced_preferences(state: &AppState) -> AppResult<AppPreferences> {
        let mut prefs = state.db.get_preferences()?;
        if let Ok(registered) = StartupManager::is_registered() {
            if prefs.start_with_windows != registered {
                prefs.start_with_windows = registered;
                let _ = state.db.save_preferences(&prefs);
            }
        }
        Ok(prefs)
    }

    pub fn apply_preferences(
        app: &AppHandle,
        state: &AppState,
        preferences: AppPreferences,
    ) -> AppResult<AppPreferences> {
        StartupManager::sync_from_preferences(&preferences)?;
        WindowLifecycleManager::configure_from_preferences(&preferences);
        SystemTrayManager::set_visible(preferences.show_tray_icon);
        state.db.save_preferences(&preferences)?;
        let _ = app.emit("preferences:changed", &preferences);
        Ok(preferences)
    }

    pub fn set_ui_language(locale: &str) {
        SystemTrayManager::set_language(locale);
    }

    pub fn exit_application(app: &AppHandle) {
        WindowLifecycleManager::mark_exiting();
        SystemTrayManager::shutdown();
        let _ = IslandWindowManager::close_if_open(app);
        let _ = DesktopShellManager::close(app);
        app.exit(0);
    }
}
