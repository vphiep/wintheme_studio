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
use tauri::Manager;

use crate::platform::audio_viz::AudioVisualizerService;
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter("wintheme_studio=info")
        .init();

    tauri::Builder::default()
        .setup(|app| {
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
                workspace.island.visualization_fps,
            );

            // Lightweight GSMTC media session watcher (1.5s interval, emits only on track/playback change)
            let gsmtc_handle = app.handle().clone();
            std::thread::Builder::new()
                .name("gsmtc-watcher".into())
                .spawn(move || loop {
                    std::thread::sleep(Duration::from_millis(1500));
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
            });
            Ok(())
        })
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
            commands::island::update_island_media,
            commands::island::control_media_session,
            commands::island::list_display_bounds,
            commands::desktop::launch_desktop_shell,
            commands::desktop::close_desktop_shell,
            commands::desktop::get_desktop_shell_status,
            commands::desktop::set_system_volume,
            commands::desktop::set_system_mute,
            commands::desktop::get_live_telemetry,
            commands::desktop::launch_app_shortcut,
            commands::desktop::discover_installed_apps,
        ])
        .run(tauri::generate_context!())
        .expect("error while running WinTheme Studio");
}
