use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, Window, WindowEvent};

use crate::models::settings::AppPreferences;
use crate::platform::webview_power;
use crate::platform::win32::Win32Platform;

static MINIMIZE_TO_TRAY: AtomicBool = AtomicBool::new(true);
static CLOSE_TO_TRAY: AtomicBool = AtomicBool::new(true);
static EXIT_REQUESTED: AtomicBool = AtomicBool::new(false);
/// The Studio window was released to the tray (destroyed, not hidden). While set, closing the
/// last window must not quit the app, and the next restore reopens the last page.
static PARKED_IN_TRAY: AtomicBool = AtomicBool::new(false);

/// `obsidian-950`, the Studio shell background. WebView2's first frame waits for the GPU process
/// (~1 s on a cold start); with this colour the window is dark during that wait, not white.
const MAIN_WINDOW_BACKGROUND: tauri::window::Color = tauri::window::Color(7, 10, 16, 255);

fn sanitize_query_value(value: &str) -> String {
    value
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(64)
        .collect()
}

/// Coordinates main window show/hide/minimize/close lifecycle and dormant WebView2 trimming.
pub struct WindowLifecycleManager;

impl WindowLifecycleManager {
    pub fn configure_from_preferences(prefs: &AppPreferences) {
        MINIMIZE_TO_TRAY.store(prefs.minimize_to_tray, Ordering::Relaxed);
        CLOSE_TO_TRAY.store(prefs.close_to_tray, Ordering::Relaxed);
    }

    pub fn mark_exiting() {
        EXIT_REQUESTED.store(true, Ordering::SeqCst);
    }

    pub fn is_exiting() -> bool {
        EXIT_REQUESTED.load(Ordering::SeqCst)
    }

    /// True when the app should stay alive with no windows (Studio parked in the tray).
    pub fn should_keep_running_without_windows() -> bool {
        !Self::is_exiting() && PARKED_IN_TRAY.load(Ordering::SeqCst)
    }

    /// Sends the Studio to the tray by *destroying* its window. A hidden WebView2 still keeps
    /// its renderer process, JS heap and GPU surfaces (~100-250 MB); destroying releases all of
    /// it. `show_or_recreate_main_window_at` rebuilds the window (and the last page) on demand.
    fn park_main_in_tray(app: &AppHandle) {
        PARKED_IN_TRAY.store(true, Ordering::SeqCst);
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(window) = handle.get_webview_window("main") {
                let _ = window.hide();
                let _ = window.destroy();
            }
        });
    }

    pub fn apply_startup_visibility(app: &AppHandle, start_hidden: bool) {
        if start_hidden {
            Self::park_main_in_tray(app);
        } else {
            Self::restore_main_window(app);
        }
    }

    pub fn hide_main_to_tray(app: &AppHandle) {
        Self::park_main_in_tray(app);
    }

    pub fn restore_main_window(app: &AppHandle) -> bool {
        Self::show_or_recreate_main_window_at(app, None, None)
    }

    /// Opens or restores the main Studio window on the main UI thread (safe for background tray /
    /// single-instance callers) and optionally navigates to a section/tab.
    pub fn show_or_recreate_main_window_at(
        app: &AppHandle,
        section: Option<&str>,
        tab: Option<&str>,
    ) -> bool {
        let reused = app.get_webview_window("main").is_some();
        let handle = app.clone();
        let section_owned = section.map(str::to_string);
        let tab_owned = tab.map(str::to_string);

        let _ = app.run_on_main_thread(move || {
            let restoring = PARKED_IN_TRAY.swap(false, Ordering::SeqCst);
            if let Some(window) = handle.get_webview_window("main") {
                webview_power::set_main_dormant(&window, false);
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
                #[cfg(target_os = "windows")]
                if let Ok(hwnd) = window.hwnd() {
                    Win32Platform::restore_and_focus_hwnd(hwnd.0 as isize);
                }
                if let Some(s) = section_owned {
                    let _ = handle.emit("studio:navigate", s);
                }
                if let Some(t) = tab_owned {
                    let _ = handle.emit("studio:island-tab", t);
                }
                return;
            }

            let mut query = Vec::new();
            if let Some(section) = section_owned
                .as_deref()
                .map(sanitize_query_value)
                .filter(|s| !s.is_empty())
            {
                query.push(format!("section={section}"));
            }
            if let Some(tab) = tab_owned
                .as_deref()
                .map(sanitize_query_value)
                .filter(|s| !s.is_empty())
            {
                query.push(format!("tab={tab}"));
            }
            if restoring && section_owned.is_none() {
                query.push("restore=1".to_string());
            }
            let url = if query.is_empty() {
                "index.html".to_string()
            } else {
                format!("index.html?{}", query.join("&"))
            };

            if let Ok(window) = WebviewWindowBuilder::new(&handle, "main", WebviewUrl::App(url.into()))
                .title("WinTheme Studio")
                .additional_browser_args(webview_power::WEBVIEW_BROWSER_ARGS)
                .inner_size(1340.0, 860.0)
                .min_inner_size(1080.0, 700.0)
                .resizable(true)
                .decorations(false)
                .transparent(false)
                // Same as `tauri.conf.json`: the window and WebView2 paint the app's dark
                // background natively while the GPU process initialises, instead of white.
                .background_color(MAIN_WINDOW_BACKGROUND)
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
        });
        reused
    }

    /// Intercepts close & minimize events on the main Studio window according to tray preferences.
    pub fn handle_main_window_event(window: &Window, event: &WindowEvent) {
        if window.label() != "main" {
            return;
        }
        match event {
            WindowEvent::CloseRequested { api, .. } => {
                if !Self::is_exiting() && CLOSE_TO_TRAY.load(Ordering::Relaxed) {
                    api.prevent_close();
                    Self::park_main_in_tray(window.app_handle());
                }
            }
            WindowEvent::Resized(_) => {
                if let Some(main) = window.app_handle().get_webview_window("main") {
                    let minimized = window.is_minimized().unwrap_or(false);
                    // Only park to tray on explicit user minimize — when Win+D / Show Desktop
                    // minimizes all windows, keep Studio dormant on the taskbar so a second
                    // Win+D restores it smoothly.
                    let show_desktop_active = minimized && Win32Platform::is_desktop_shell_foreground();
                    if minimized
                        && !show_desktop_active
                        && !Self::is_exiting()
                        && MINIMIZE_TO_TRAY.load(Ordering::Relaxed)
                    {
                        Self::park_main_in_tray(window.app_handle());
                    } else {
                        webview_power::set_main_dormant(&main, minimized);
                    }
                }
            }
            WindowEvent::Focused(true) => {
                if let Some(main) = window.app_handle().get_webview_window("main") {
                    webview_power::set_main_dormant(&main, false);
                }
            }
            WindowEvent::Destroyed => webview_power::reset_main_dormant_flag(),
            _ => {}
        }
    }
}
