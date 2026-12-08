pub mod commands;
pub mod errors;
pub mod events;
pub mod models;
pub mod platform;
pub mod security;
pub mod services;
pub mod storage;
pub mod windows;

use std::path::PathBuf;
use std::time::Duration;
use tauri::{Manager, RunEvent};

use crate::platform::audio_viz::AudioVisualizerService;
use crate::platform::osd_watcher::OsdWatcher;
use crate::platform::win32::Win32Platform;
use crate::services::app_state_manager::ApplicationStateManager;
use crate::services::backup_service::BackupService;
use crate::services::island_service::IslandService;
use crate::services::theme_service::ThemeService;
use crate::storage::database::Database;
use crate::storage::filesystem::AppPaths;
use crate::windows::island_window::IslandWindowManager;
use crate::windows::lifecycle::WindowLifecycleManager;
use crate::windows::tray_manager::SystemTrayManager;

pub struct AppState {
    pub db: Database,
    pub paths: AppPaths,
    pub island: IslandService,
    pub audio_viz: AudioVisualizerService,
    pub osd: OsdWatcher,
}

fn resolve_builtin_themes_dir(app: &tauri::App) -> PathBuf {
    if let Ok(resource_dir) = app.path().resource_dir() {
        let bundled = resource_dir.join("themes");
        if bundled.is_dir() {
            return bundled;
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        for ancestor in exe.ancestors().take(6) {
            let candidate = ancestor.join("themes");
            if candidate.is_dir() {
                return candidate;
            }
        }
    }
    let local = PathBuf::from("themes");
    if local.is_dir() {
        return local;
    }
    PathBuf::from("..").join("themes")
}

// A release binary built without `tauri/custom-protocol` loads the Vite *dev server*
// (React development mode + HMR, unbundled modules) instead of `frontend/dist`, which roughly
// doubles WebView2 memory and breaks when the dev server isn't running. Refuse to build it.
#[cfg(all(dev, not(debug_assertions)))]
compile_error!(
    "Release build without the bundled frontend. Use `cargo tauri build` or `cargo build --release --features tauri/custom-protocol`."
);

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let Some(single_instance) = Win32Platform::acquire_single_instance() else {
        return;
    };

    tracing_subscriber::fmt()
        .with_env_filter("wintheme_studio=info")
        .init();

    let app = tauri::Builder::default()
        .setup(move |app| {
            let wake_handle = app.handle().clone();
            single_instance.spawn_wake_listener(move || {
                WindowLifecycleManager::restore_main_window(&wake_handle);
            });
            app.manage(single_instance);
            let builtin_dir = resolve_builtin_themes_dir(app);
            let paths = AppPaths::resolve(builtin_dir)?;
            let db = Database::open(&paths.db_path)?;

            if let Err(err) = BackupService::ensure_baseline_captured(&db) {
                tracing::warn!("Could not capture initial baseline backup: {}", err);
            }
            if let Err(err) = ThemeService::sync_theme_library(
                &db,
                &paths.builtin_themes_dir,
                &paths.user_themes_dir,
            ) {
                tracing::warn!("Theme library sync failed: {}", err);
            }

            let prefs = db.get_preferences().unwrap_or_default();
            let workspace = db.get_liquid_glass_workspace()?;
            let island = IslandService::new(workspace.island.clone());
            let audio_viz = AudioVisualizerService::start(
                app.handle().clone(),
                workspace.island.audio_visualization_enabled,
                workspace.lighting.fps_limit.max(workspace.island.visualization_fps),
                &workspace.lighting,
            );

            crate::platform::clipboard::start_watcher(app.handle().clone());

            let osd = OsdWatcher::start(
                app.handle().clone(),
                workspace.island.system_hud_enabled,
                workspace.island.hide_windows_osd,
            );

            // Lightweight GSMTC media session watcher (1.0s interval; frontend interpolates smoothly at display refresh rate)
            let gsmtc_handle = app.handle().clone();
            std::thread::Builder::new()
                .name("gsmtc-watcher".into())
                .spawn(move || loop {
                    std::thread::sleep(Duration::from_millis(1000));
                    if let Some(st) = gsmtc_handle.try_state::<AppState>() {
                        let _ = st.island.sync_gsmtc_if_changed(&gsmtc_handle);
                    }
                })
                .ok();

            if workspace.island.enabled && workspace.island.overlay_window_open {
                let _ = IslandWindowManager::open_or_update(
                    app.handle(),
                    &workspace.island,
                    crate::models::liquid_glass::DynamicIslandMode::Compact,
                );
            }

            #[cfg(target_os = "windows")]
            if let Some(window) = app.get_webview_window("main") {
                if let Ok(hwnd) = window.hwnd() {
                    Win32Platform::apply_window_backdrop(hwnd.0 as isize);
                }
            }

            app.manage(AppState {
                db,
                paths,
                island,
                audio_viz,
                osd,
            });

            ApplicationStateManager::initialize(app.handle(), &prefs);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::system::get_system_diagnostics,
            commands::system::list_audit_logs,
            commands::system::get_preferences,
            commands::system::save_preferences,
            commands::system::set_tray_language,
            commands::system::take_pending_tray_quick_settings,
            commands::system::exit_application,
            commands::theme::list_themes,
            commands::theme::preview_theme,
            commands::theme::apply_theme,
            commands::appearance::get_current_appearance,
            commands::appearance::update_appearance,
            commands::taskbar::update_taskbar,
            commands::taskbar::update_start_menu,
            commands::wallpaper::list_monitors,
            commands::wallpaper::pick_wallpaper_file,
            commands::wallpaper::set_wallpaper,
            commands::icons::update_desktop_icons,
            commands::backup::list_backups,
            commands::backup::create_backup,
            commands::backup::restore_backup,
            commands::backup::restore_windows_defaults,
            commands::island::get_liquid_glass_workspace,
            commands::island::save_liquid_glass_workspace,
            commands::island::get_island_state,
            commands::island::set_island_mode,
            commands::island::update_island_config,
            commands::island::push_island_notification,
            commands::island::dismiss_island_notification,
            commands::island::update_island_media,
            commands::island::control_media_session,
            commands::island::seek_media_session,
            commands::island::set_island_quick_popover_open,
            commands::island::set_island_layout_bounds,
            commands::island::reveal_island_window,
            commands::island::finish_island_exit,
            commands::island::capture_island_backdrop,
            commands::island::release_island_backdrop,
            commands::island::select_media_session,
            commands::island::report_browser_media,
            commands::island::open_studio_section,
            commands::island::open_shelf_item,
            commands::island::list_display_bounds,
            commands::island::sample_island_backdrop,
            commands::island::get_island_cursor_pos,
            commands::desktop::launch_desktop_shell,
            commands::desktop::close_desktop_shell,
            commands::desktop::get_desktop_shell_status,
            commands::desktop::set_system_volume,
            commands::desktop::set_system_mute,
            commands::desktop::set_system_brightness,
            commands::desktop::get_live_telemetry,
            commands::desktop::launch_app_shortcut,
            commands::desktop::discover_installed_apps,
            commands::desktop::set_mic_mute,
            commands::desktop::lock_workstation,
            commands::desktop::trigger_screenshot,
            commands::desktop::read_clipboard_text,
            commands::desktop::write_clipboard_text,
            commands::desktop::read_clipboard_entry,
            commands::desktop::set_screen_light,
            commands::desktop::get_audio_devices,
            commands::desktop::get_running_processes,
        ])
        .on_window_event(|window, event| {
            WindowLifecycleManager::handle_main_window_event(window, event);
        })
        .build(tauri::generate_context!())
        .expect("error while building WinTheme Studio");

    app.run(|_app_handle, event| {
        // The Studio window is destroyed (not hidden) when sent to the tray; with no overlay open
        // that closes the last window, which must not quit a tray app.
        if let RunEvent::ExitRequested { code: None, api, .. } = &event {
            if WindowLifecycleManager::should_keep_running_without_windows() {
                api.prevent_exit();
            }
        }
        if matches!(event, RunEvent::Exit) {
            WindowLifecycleManager::mark_exiting();
            SystemTrayManager::shutdown();
        }
    });
}
