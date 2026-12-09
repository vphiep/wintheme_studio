//! Fullscreen music player ("Pin full screen"): a borderless window covering the monitor the
//! Dynamic Island is on. The island is held hidden while the player is in front.
//!
//! Low priority by design: it is NOT topmost (any app the user switches to covers it), and as soon
//! as another app runs fullscreen in the foreground (LoL, Valorant, any fullscreen game or video)
//! it hides itself, so it never draws over the game nor spends GPU behind it. It stays hidden
//! afterwards (no pop-up when the game ends); "Pin full screen" brings it back.

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::errors::{AppError, AppResult};
use crate::windows::island_window::{IslandWindowManager, DYNAMIC_ISLAND_LABEL};

pub const MEDIA_FULLSCREEN_LABEL: &str = "media-fullscreen";
pub const MEDIA_FULLSCREEN_CHANGED_EVENT: &str = "media-fullscreen:changed";

/// True while the player is shown and the user is still in our app (the player, or the island
/// over it). Switching to any other app puts the player behind it, so the island comes back.
pub fn is_in_front(app: &AppHandle) -> bool {
    let visible = app
        .get_webview_window(MEDIA_FULLSCREEN_LABEL)
        .map(|w| w.is_visible().unwrap_or(false))
        .unwrap_or(false);
    visible && foreground_is_own_process()
}

#[cfg(target_os = "windows")]
fn foreground_is_own_process() -> bool {
    use windows::Win32::System::Threading::GetCurrentProcessId;
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    unsafe {
        let fg = GetForegroundWindow();
        if fg.0.is_null() {
            return false;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(fg, Some(&mut pid));
        pid != 0 && pid == GetCurrentProcessId()
    }
}

#[cfg(not(target_os = "windows"))]
fn foreground_is_own_process() -> bool {
    true
}

/// Polled by the fullscreen watcher (~750 ms): another app fullscreen in the foreground on any
/// monitor → the player steps aside (hidden; its page pauses rendering while hidden).
pub fn yield_to_fullscreen_apps(app: &AppHandle) {
    let Some(win) = app.get_webview_window(MEDIA_FULLSCREEN_LABEL) else {
        return;
    };
    if !win.is_visible().unwrap_or(false) {
        return;
    }
    // The foreground check ignores our own process, so the player itself never counts.
    let other_fullscreen = crate::platform::displays::DisplayPlatform::enumerate_monitor_full_rects()
        .into_iter()
        .any(crate::platform::win32::Win32Platform::is_foreground_fullscreen_on_monitor);
    if other_fullscreen {
        tracing::info!("fullscreen player: another app went fullscreen, stepping aside");
        let _ = win.hide();
        let _ = app.emit(MEDIA_FULLSCREEN_CHANGED_EVENT, false);
        // No island change here: the regular fullscreen sync right after decides (it hides the
        // island for the game when "respect fullscreen" is on).
    }
}

/// Opens (focuses if already open) or closes the fullscreen player. Returns the new state.
pub fn set_open(app: &AppHandle, on: bool) -> AppResult<bool> {
    let existing = app.get_webview_window(MEDIA_FULLSCREEN_LABEL);
    if !on {
        if let Some(window) = existing {
            let _ = window.destroy();
        }
        return Ok(false);
    }
    if let Some(window) = existing {
        // Also the way back after stepping aside for a fullscreen app.
        let _ = window.show();
        let _ = window.set_focus();
        let _ = IslandWindowManager::set_fullscreen_suppressed(app, true);
        let _ = app.emit(MEDIA_FULLSCREEN_CHANGED_EVENT, true);
        return Ok(true);
    }

    let monitor = app
        .get_webview_window(DYNAMIC_ISLAND_LABEL)
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());

    let mut builder = WebviewWindowBuilder::new(
        app,
        MEDIA_FULLSCREEN_LABEL,
        WebviewUrl::App("index.html?window=media-fullscreen".into()),
    )
    .title("Now Playing")
    .decorations(false)
    // Transparent so the page can fade/scale in over the desktop instead of flashing a frame.
    .transparent(true)
    .resizable(false)
    // Not topmost: games and any app the user switches to must be able to cover it.
    .always_on_top(false)
    .skip_taskbar(true)
    .shadow(false)
    .focused(true);

    if let Some(monitor) = monitor {
        let scale = monitor.scale_factor();
        let pos = monitor.position().to_logical::<f64>(scale);
        let size = monitor.size().to_logical::<f64>(scale);
        builder = builder.position(pos.x, pos.y).inner_size(size.width, size.height);
    } else {
        builder = builder.maximized(true);
    }

    let window = builder
        .build()
        .map_err(|e| AppError::WindowsApi(format!("Failed to open fullscreen player: {e}")))?;

    // `.focused(true)` alone can lose to the island that was just clicked: take focus explicitly.
    let _ = window.set_focus();
    // The island (topmost) would sit on top of the player: keep it hidden while the player is in
    // front; the fullscreen sync gives it back as soon as the user switches elsewhere.
    let _ = IslandWindowManager::set_fullscreen_suppressed(app, true);
    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            // The next fullscreen sync re-applies suppression if a real fullscreen app is up.
            let _ = IslandWindowManager::set_fullscreen_suppressed(&handle, false);
            let _ = handle.emit(MEDIA_FULLSCREEN_CHANGED_EVENT, false);
        }
    });
    let _ = app.emit(MEDIA_FULLSCREEN_CHANGED_EVENT, true);
    Ok(true)
}
