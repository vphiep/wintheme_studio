pub mod commands;
pub mod errors;
pub mod events;
pub mod models;
pub mod native_diagnostics;
pub mod platform;
pub mod security;
pub mod services;
pub mod storage;
pub mod windows;

use std::sync::Arc;
use std::time::Duration;
use tauri::{Manager, RunEvent};

use crate::platform::audio_viz::AudioVisualizerService;
use crate::platform::osd_watcher::OsdWatcher;
use crate::platform::win32::Win32Platform;
use crate::services::app_icon_service::ApplicationIconService;
use crate::services::app_identity_service::ApplicationIdentityService;
use crate::services::app_state_manager::ApplicationStateManager;
use crate::services::island_service::IslandService;
use crate::services::music_import::UniversalMusicImporter;
use crate::services::notification_manager::NotificationManager;
use crate::services::queue_service::QueueService;
use crate::services::screen_time::ScreenTimeService;
use crate::services::search::file_index_service::FileIndexService;
use crate::services::search::SearchService;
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
    pub music_import: Arc<UniversalMusicImporter>,
    pub hires_artwork: crate::services::hires_artwork::HiResArtworkService,
    pub audio_viz: AudioVisualizerService,
    pub osd: OsdWatcher,
    pub app_icons: Arc<ApplicationIconService>,
    pub app_identity: Arc<ApplicationIdentityService>,
    pub search: SearchService,
    pub notifications: Arc<NotificationManager>,
    pub screen_time: Arc<ScreenTimeService>,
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
    if let Some(arg) = std::env::args().find(|a| a.starts_with("--probe-notifications=")) {
        let out_path = arg.trim_start_matches("--probe-notifications=");
        if let Ok(paths) = AppPaths::resolve() {
            let probe_db_path = std::env::temp_dir().join(format!("wt_probe_{}.db", std::process::id()));
            if let Ok(db) = Database::open(&probe_db_path) {
            let app_icons = Arc::new(ApplicationIconService::new(&paths.data_dir));
            let app_identity = Arc::new(ApplicationIdentityService::new(app_icons));
            let mgr = NotificationManager::new(db, app_identity);
            let snap_before = mgr.listener_snapshot();
            let event_ids = Arc::new(std::sync::Mutex::new(Vec::<(u32, bool)>::new()));
            let ev_clone = Arc::clone(&event_ids);
            let sub_result = crate::platform::notification_listener::subscribe_notification_changes(
                move |ext_id, removed| {
                    if let Ok(mut g) = ev_clone.lock() {
                        g.push((ext_id, removed));
                    }
                },
            );
            let subscription_ok = sub_result.is_ok();
            // Wait up to 4s if --wait-ms= is provided so external toast can arrive during test
            let wait_ms = std::env::args()
                .find(|a| a.starts_with("--wait-ms="))
                .and_then(|a| a.trim_start_matches("--wait-ms=").parse::<u64>().ok())
                .unwrap_or(0);
            if wait_ms > 0 {
                std::thread::sleep(Duration::from_millis(wait_ms));
            }
            let raw_toasts =
                crate::platform::notification_listener::fetch_active_toast_notifications()
                    .unwrap_or_default();
            let raw_count = raw_toasts.len();
            mgr.ingest_windows_batch(None, raw_toasts);
            let center = mgr.center_snapshot();
            let events_observed = event_ids.lock().map(|g| g.clone()).unwrap_or_default();
            drop(sub_result);
            let report = serde_json::json!({
                "listenerSnapshot": snap_before,
                "subscriptionAttached": subscription_ok,
                "notificationChangedEventsObserved": events_observed,
                "rawActiveToastCount": raw_count,
                "normalizedCount": center.notifications.len(),
                "notifications": center.notifications,
            });
            if let Ok(json) = serde_json::to_string_pretty(&report) {
                let _ = std::fs::write(out_path, json);
            }
            drop(center);
            drop(mgr);
            }
            let _ = std::fs::remove_file(&probe_db_path);
        }
        return;
    }

    if let Some(arg) = std::env::args().find(|a| a.starts_with("--probe-identity=")) {
        let out_path = arg.trim_start_matches("--probe-identity=");
        if let Ok(paths) = AppPaths::resolve() {
            // Open existing DB cleanly (read/init check) without altering or migrating unrelated data
            let _ = Database::open(&paths.db_path);
            let diag = crate::platform::package_identity::probe_package_identity_diagnostics(
                &paths.data_dir,
                &paths.db_path,
            );
            if let Ok(json) = serde_json::to_string_pretty(&diag) {
                let _ = std::fs::write(out_path, json);
            }
        }
        return;
    }

    let Some(single_instance) = Win32Platform::acquire_single_instance() else {
        return;
    };

    tracing_subscriber::fmt()
        .with_env_filter("wintheme_studio=info")
        .init();

    let app = tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("appicon", |ctx, request, responder| {
            let app_handle = ctx.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                let build_empty = |status: u16, cache_ctl: &str| {
                    tauri::http::Response::builder()
                        .status(status)
                        .header("Cache-Control", cache_ctl)
                        .header("Access-Control-Allow-Origin", "*")
                        .body(Vec::new())
                        .unwrap()
                };
                let Some(state) = app_handle.try_state::<AppState>() else {
                    responder.respond(build_empty(503, "no-store"));
                    return;
                };
                let raw_path = request.uri().path().trim_start_matches('/');
                let key = raw_path.strip_suffix(".png").unwrap_or(raw_path);
                if !ApplicationIconService::is_valid_cache_key(key) {
                    responder.respond(build_empty(400, "no-store"));
                    return;
                }
                match state.app_icons.get_or_extract_png(key).await {
                    Ok(png_bytes) => {
                        let resp = tauri::http::Response::builder()
                            .status(200)
                            .header("Content-Type", "image/png")
                            .header("Cache-Control", "public, max-age=86400")
                            .header("Access-Control-Allow-Origin", "*")
                            .body(png_bytes)
                            .unwrap();
                        responder.respond(resp);
                    }
                    Err(_) => {
                        responder.respond(build_empty(404, "no-store"));
                    }
                }
            });
        })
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

            let isolated_debug = Win32Platform::debug_instance_id().is_some();

            let osd = OsdWatcher::start(
                app.handle().clone(),
                workspace.island.system_hud_enabled,
                workspace.island.hide_windows_osd && !isolated_debug,
            );

            if !isolated_debug {
                crate::windows::hotkey_manager::GlobalHotkeyManager::start(
                    app.handle().clone(),
                    workspace.island.global_hotkey_enabled,
                    &workspace.island.global_hotkey_shortcut,
                    &workspace.island.global_hotkey_action,
                );
            }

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

            // Island status toasts: startup / wake greeting, network, Bluetooth, charger.
            crate::services::system_alerts::start(app.handle().clone());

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

            let app_icons = Arc::new(ApplicationIconService::new(&paths.data_dir));
            let app_identity = Arc::new(ApplicationIdentityService::new(app_icons.clone()));
            let file_index = FileIndexService::new(db.clone());
            file_index.start_background_sync();
            let search = SearchService::new(app_identity.clone(), file_index);
            let notifications = NotificationManager::new(db.clone(), app_identity.clone());
            // Auto-start native listener only when package identity & user permission are already allowed
            if notifications.listener_snapshot().permission_granted {
                let _ = notifications.start_listener(Some(app.handle()));
            }
            let screen_time = ScreenTimeService::new(&paths.data_dir, app_identity.clone());

            let music_import = Arc::new(UniversalMusicImporter::new(&db, queue.spotify_provider()));

            app.manage(AppState {
                db,
                paths,
                island,
                queue,
                music_import,
                hires_artwork: Default::default(),
                audio_viz,
                osd,
                app_icons,
                app_identity,
                search,
                notifications,
                screen_time,
            });

            ApplicationStateManager::initialize(app.handle(), &prefs);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::system::get_system_diagnostics,
            commands::system::get_package_identity_diagnostics,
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
            commands::island::get_hires_artwork,
            commands::island::set_island_quick_popover_open,
            commands::island::set_island_layout_bounds,
            commands::island::set_island_hit_regions,
            commands::island::get_island_window_diagnostics,
            commands::island::reveal_island_window,
            commands::island::finish_island_exit,
            commands::island::finish_fullscreen_hide,
            commands::island::capture_island_backdrop,
            commands::island::get_island_backdrop_metrics,
            commands::island::get_island_backdrop_stage_trace,
            commands::island::set_audio_spectrum_subscribed,
            commands::island::attach_audio_spectrum_buffer,
            commands::island::release_island_backdrop,
            commands::island::capture_lab_backdrop,
            commands::island::release_lab_backdrop,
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
            commands::island::media_fullscreen_leaving,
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
            commands::desktop::resolve_app_identities,
            commands::desktop::search_workspace,
            commands::desktop::execute_search_action,
            commands::desktop::get_search_index_stats,
            commands::desktop::add_search_indexed_root,
            commands::desktop::set_search_indexed_root_enabled,
            commands::desktop::remove_search_indexed_root,
            commands::desktop::refresh_search_index,
            commands::notifications::get_notification_center_snapshot,
            commands::notifications::get_notification_listener_status,
            commands::notifications::request_notification_access,
            commands::notifications::start_notification_listener,
            commands::notifications::stop_notification_listener,
            commands::notifications::mark_notification_read,
            commands::notifications::mark_all_notifications_read,
            commands::notifications::dismiss_notification_record,
            commands::notifications::clear_notification_group,
            commands::notifications::clear_all_notifications,
            commands::notifications::open_notification_source,
            commands::notifications::update_notification_preferences,
            commands::desktop::set_mic_mute,
            commands::desktop::lock_workstation,
            commands::desktop::trigger_screenshot,
            commands::desktop::read_clipboard_text,
            commands::desktop::write_clipboard_text,
            commands::desktop::write_clipboard_image,
            commands::desktop::read_clipboard_entry,
            commands::desktop::set_screen_light,
            commands::desktop::get_audio_devices,
            commands::desktop::get_system_monitor_snapshot,
            commands::desktop::terminate_process_group,
            commands::desktop::open_task_manager,
            commands::desktop::get_screen_time_report,
            commands::desktop::clear_screen_time_data,
            commands::desktop::get_quick_controls_snapshot,
            commands::desktop::set_default_audio_output_device,
            commands::desktop::set_default_audio_input_device,
            commands::desktop::set_mic_volume,
            commands::desktop::get_audio_mixer_sessions,
            commands::desktop::set_audio_session_volume,
            commands::desktop::list_wifi_networks,
            commands::desktop::connect_wifi_network,
            commands::desktop::disconnect_wifi_network,
            commands::desktop::list_bluetooth_devices,
            commands::desktop::connect_bluetooth_device,
            commands::desktop::toggle_bluetooth_radio,
            commands::desktop::toggle_wifi_radio,
            commands::desktop::toggle_night_light,
            commands::desktop::toggle_live_captions,
            commands::desktop::toggle_energy_saver,
            commands::desktop::open_windows_settings_page,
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
            commands::music_library::music_import_detect,
            commands::music_library::music_import_prepare,
            commands::music_library::music_import_commit,
            commands::music_library::music_import_cancel,
            commands::music_library::music_import_settings,
            commands::music_library::music_import_account_playlists,
            commands::music_library::music_import_open_setup,
            commands::music_library::music_import_set_youtube_key,
            commands::music_library::music_import_set_soundcloud_credentials,
            commands::music_library::music_import_read_shortcut,
            commands::music_library::music_library_list,
            commands::music_library::music_library_tracks,
            commands::music_library::music_library_delete,
            commands::music_library::music_library_open,
        ])
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                crate::platform::spectrum_buffer::detach(window.label());
            }
            WindowLifecycleManager::handle_main_window_event(window, event);
        })
        .build(tauri::generate_context!())
        .expect("error while building WinTheme Studio");

    app.run(|app_handle, event| {
        // The Studio window is destroyed (not hidden) when sent to the tray; with no overlay open
        // that closes the last window, which must not quit a tray app.
        if let RunEvent::ExitRequested { code: None, api, .. } = &event {
            if WindowLifecycleManager::should_keep_running_without_windows() {
                api.prevent_exit();
            }
        }
        if matches!(event, RunEvent::Exit) {
            WindowLifecycleManager::mark_exiting();
            if let Some(st) = app_handle.try_state::<AppState>() {
                st.search.shutdown();
                st.notifications.shutdown();
                st.screen_time.shutdown();
            }
            crate::platform::backdrop_capture::shutdown();
            crate::windows::hotkey_manager::GlobalHotkeyManager::shutdown();
            crate::services::smart_island::shutdown();
            SystemTrayManager::shutdown();
        }
    });
}
