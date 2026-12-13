pub mod commands;
pub mod errors;
pub mod events;
pub mod models;
pub mod platform;
pub mod security;
pub mod services;
pub mod storage;
pub mod windows;

use std::time::Duration;
use tauri::{Manager, RunEvent};

use crate::platform::audio_viz::AudioVisualizerService;
use crate::platform::osd_watcher::OsdWatcher;
use crate::platform::win32::Win32Platform;
use crate::services::app_state_manager::ApplicationStateManager;
use crate::services::island_service::IslandService;
use crate::services::queue_service::QueueService;
use crate::storage::database::Database;
use crate::storage::filesystem::AppPaths;
use crate::windows::island_window::IslandWindowManager;
use crate::windows::lifecycle::WindowLifecycleManager;
use crate::windows::tray_manager::SystemTrayManager;

pub struct AppState {
    pub db: Database,
    pub paths: AppPaths,
    pub island: IslandService,
    pub queue: QueueService,
    pub audio_viz: AudioVisualizerService,
    pub osd: OsdWatcher,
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
            let paths = AppPaths::resolve()?;
            let db = Database::open(&paths.db_path)?;

            let prefs = db.get_preferences().unwrap_or_default();
            let workspace = db.get_liquid_glass_workspace()?;
            let island = IslandService::new(workspace.island.clone());
            let queue = QueueService::new(&db);
            queue.bind_app(app.handle().clone());
            let audio_viz = AudioVisualizerService::start(
                app.handle().clone(),
                workspace.island.audio_visualization_enabled,
                workspace.lighting.fps_limit.max(workspace.island.visualization_fps),
                &workspace.lighting,
            );

            crate::platform::clipboard::start_watcher(
                app.handle().clone(),
                paths.db_path.parent().map(|p| p.to_path_buf()),
            );

            let osd = OsdWatcher::start(
                app.handle().clone(),
                workspace.island.system_hud_enabled,
                workspace.island.hide_windows_osd,
            );

            crate::windows::hotkey_manager::GlobalHotkeyManager::start(
                app.handle().clone(),
                workspace.island.global_hotkey_enabled,
                &workspace.island.global_hotkey_shortcut,
                &workspace.island.global_hotkey_action,
            );

            // Event-driven GSMTC media + Queue watcher with adaptive reconciliation interval.
            let gsmtc_handle = app.handle().clone();
            std::thread::Builder::new()
                .name("gsmtc-watcher".into())
                .spawn(move || {
                    let mut pump = crate::platform::media_session::GsmtcEventPump::new();
                    loop {
                        let (active_sid, is_playing) =
                            if let Some(st) = gsmtc_handle.try_state::<AppState>() {
                                let _ = st.island.sync_gsmtc_with_queue(&gsmtc_handle, &st.queue);
                                st.island.active_media_watch_hint()
                            } else {
                                (String::new(), false)
                            };
                        let wait_ms = if is_playing { 1000 } else { 1500 };
                        pump.wait_next(&active_sid, Duration::from_millis(wait_ms));
                    }
                })
                .ok();

            // Fullscreen show/hide on its own thread: a media-session call that stalls (a
            // browser changing state) must never freeze the island hidden after a video.
            let fullscreen_handle = app.handle().clone();
            std::thread::Builder::new()
                .name("island-fullscreen-watcher".into())
                .spawn(move || loop {
                    std::thread::sleep(Duration::from_millis(500));
                    if let Some(st) = fullscreen_handle.try_state::<AppState>() {
                        // Before the island sync: a player that steps aside for a game must
                        // not count as "in front" in the same tick.
                        crate::windows::media_fullscreen::yield_to_fullscreen_apps(&fullscreen_handle);
                        let _ = st.island.sync_fullscreen_suppression(&fullscreen_handle);
                    }
                })
                .ok();

            // Smart Island: event-driven foreground observation + placement worker.
            crate::services::smart_island::start(app.handle().clone());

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
                queue,
                audio_viz,
                osd,
            });

            ApplicationStateManager::initialize(app.handle(), &prefs);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::system::get_system_diagnostics,
            commands::system::get_preferences,
            commands::system::save_preferences,
            commands::system::set_tray_language,
            commands::system::take_pending_tray_quick_settings,
            commands::system::exit_application,
            commands::appearance::get_current_appearance,
            commands::appearance::set_theme_mode,
            commands::island::get_liquid_glass_workspace,
            commands::island::save_liquid_glass_workspace,
            commands::island::update_lighting_config,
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
            commands::island::finish_fullscreen_hide,
            commands::island::capture_island_backdrop,
            commands::island::release_island_backdrop,
            commands::island::set_island_input_focus,
            commands::island::select_media_session,
            commands::island::report_browser_media,
            commands::island::open_studio_section,
            commands::island::open_shelf_item,
            commands::island::list_display_bounds,
            commands::island::sample_island_backdrop,
            commands::island::island_hide_temporarily,
            commands::island::island_restore_temporary,
            commands::island::set_media_fullscreen,
            commands::island::get_island_cursor_pos,
            commands::island::report_island_footprint,
            commands::island::get_smart_island_status,
            commands::island::recenter_smart_island,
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
            commands::desktop::write_clipboard_image,
            commands::desktop::read_clipboard_entry,
            commands::desktop::set_screen_light,
            commands::desktop::get_audio_devices,
            commands::queue::get_playback_queue,
            commands::queue::pick_audio_targets,
            commands::queue::queue_add_paths,
            commands::queue::queue_play_now,
            commands::queue::queue_remove,
            commands::queue::queue_clear,
            commands::queue::queue_reorder,
            commands::queue::queue_transport,
            commands::queue::queue_refresh_availability,
            commands::queue::get_queue_track_artwork,
            commands::queue::get_spotify_auth_status,
            commands::queue::configure_spotify_client,
            commands::queue::connect_spotify_oauth,
            commands::queue::disconnect_spotify_oauth,
            commands::queue::refresh_external_queue,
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
            crate::windows::hotkey_manager::GlobalHotkeyManager::shutdown();
            crate::services::smart_island::shutdown();
            SystemTrayManager::shutdown();
        }
    });
}
