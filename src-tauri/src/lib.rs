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
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

use crate::platform::audio_viz::AudioVisualizerService;
use crate::platform::osd_watcher::OsdWatcher;
use crate::platform::win32::Win32Platform;
use crate::services::backup_service::BackupService;
use crate::services::island_service::IslandService;
use crate::services::theme_service::ThemeService;
use crate::storage::database::Database;
use crate::storage::filesystem::AppPaths;
use crate::windows::island_window::IslandWindowManager;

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

fn sanitize_query_value(value: &str) -> String {
    value
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(64)
        .collect()
}

pub(crate) fn show_or_recreate_main_window(app: &tauri::AppHandle) {
    show_or_recreate_main_window_at(app, None, None);
}

/// Shows the Studio window, recreating it if it was closed (the main window is destroyed on
/// close to release its WebView2 renderer). Returns `true` if an existing window was reused —
/// in that case the caller should emit navigation events; a recreated window receives
/// `section` / `tab` through its URL instead, since it is not listening yet.
pub(crate) fn show_or_recreate_main_window_at(
    app: &tauri::AppHandle,
    section: Option<&str>,
    tab: Option<&str>,
) -> bool {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = window.hwnd() {
            Win32Platform::restore_and_focus_hwnd(hwnd.0 as isize);
        }
        return true;
    }

    let mut query = Vec::new();
    if let Some(section) = section.map(sanitize_query_value).filter(|s| !s.is_empty()) {
        query.push(format!("section={section}"));
    }
    if let Some(tab) = tab.map(sanitize_query_value).filter(|s| !s.is_empty()) {
        query.push(format!("tab={tab}"));
    }
    let url = if query.is_empty() {
        "index.html".to_string()
    } else {
        format!("index.html?{}", query.join("&"))
    };

    if let Ok(window) = WebviewWindowBuilder::new(app, "main", WebviewUrl::App(url.into()))
        .title("WinTheme Studio")
        .inner_size(1340.0, 860.0)
        .min_inner_size(1080.0, 700.0)
        .resizable(true)
        .decorations(false)
        .transparent(false)
        .center()
        .build()
    {
        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = window.hwnd() {
            Win32Platform::apply_window_backdrop(hwnd.0 as isize);
            Win32Platform::restore_and_focus_hwnd(hwnd.0 as isize);
        }
        let _ = window.set_focus();
    }
    false
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let Some(single_instance) = Win32Platform::acquire_single_instance() else {
        return;
    };

    tracing_subscriber::fmt()
        .with_env_filter("wintheme_studio=info")
        .init();

    tauri::Builder::default()
        .setup(move |app| {
            let wake_handle = app.handle().clone();
            single_instance.spawn_wake_listener(move || {
                show_or_recreate_main_window(&wake_handle);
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
            Ok(())
        })
        // Closing the Studio window destroys it (instead of hiding it) so its WebView2 renderer
        // process and JS heap are released while only the Dynamic Island / Desktop Shell stay
        // open. The app keeps running as long as an overlay window exists, and
        // `show_or_recreate_main_window` rebuilds the Studio window on demand.
        .invoke_handler(tauri::generate_handler![
            commands::system::get_system_diagnostics,
            commands::system::list_audit_logs,
            commands::system::get_preferences,
            commands::system::save_preferences,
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
            commands::island::select_media_session,
            commands::island::report_browser_media,
            commands::island::open_studio_section,
            commands::island::open_shelf_item,
            commands::island::list_display_bounds,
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
            if window.label() != "main" {
                return;
            }
            use tauri::{Manager, WindowEvent};
            match event {
                // Minimised Studio: stop painting and trim renderer memory; wake on restore.
                WindowEvent::Resized(_) | WindowEvent::Focused(true) => {
                    if let Some(main) = window.app_handle().get_webview_window("main") {
                        let minimized = window.is_minimized().unwrap_or(false);
                        crate::platform::webview_power::set_main_dormant(&main, minimized);
                    }
                }
                WindowEvent::Destroyed => crate::platform::webview_power::reset_main_dormant_flag(),
                _ => {}
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running WinTheme Studio");
}
