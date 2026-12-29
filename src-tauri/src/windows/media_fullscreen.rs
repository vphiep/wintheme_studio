//! Fullscreen music player ("Pin full screen"): a borderless window covering the monitor the
//! Dynamic Island is on. The island is held hidden while the player is in front.
//!
//! Low priority by design: it is NOT topmost (any app the user switches to covers it), and as soon
//! as another app runs fullscreen in the foreground (LoL, Valorant, any fullscreen game or video)
//! it hides itself, so it never draws over the game nor spends GPU behind it. It stays hidden
//! afterwards (no pop-up when the game ends); "Pin full screen" brings it back.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::errors::{AppError, AppResult};
use crate::windows::island_window::{IslandWindowManager, DYNAMIC_ISLAND_LABEL};

pub const MEDIA_FULLSCREEN_LABEL: &str = "media-fullscreen";
pub const MEDIA_FULLSCREEN_CHANGED_EVENT: &str = "media-fullscreen:changed";

/// True while the player is shown and nothing covers it on the island's monitor.
///
/// Decided from the window stack, not from the foreground window: with several monitors the user
/// can work on another screen while the player still fills its own, and the island must stay out
/// of it (the foreground rule showed the island over the player there, and every click between
/// screens toggled it: the flicker). On one monitor, switching to an app that fills the screen
/// still covers the player, so the island comes back as before.
pub fn is_in_front(app: &AppHandle) -> bool {
    let Some(player) = app.get_webview_window(MEDIA_FULLSCREEN_LABEL) else {
        return false;
    };
    if !player.is_visible().unwrap_or(false) {
        return false;
    }
    let Ok(player_hwnd) = player.hwnd() else {
        return false;
    };
    let island_hwnd = app
        .get_webview_window(DYNAMIC_ISLAND_LABEL)
        .and_then(|w| w.hwnd().ok())
        .map(|h| h.0 as isize)
        .unwrap_or(0);
    stack::player_in_front(player_hwnd.0 as isize, island_hwnd)
}

/// The player fades in and out over what is behind it: that has to stay alive meanwhile.
const FADE_IN: Duration = Duration::from_millis(2000);
const COVER_RECHECK: Duration = Duration::from_millis(200);

/// Since when the player hides what is behind it. `None`: closed, stepping aside or fading out.
static OPAQUE_SINCE: Mutex<Option<Instant>> = Mutex::new(None);

fn set_opaque(on: bool) {
    *OPAQUE_SINCE.lock().unwrap_or_else(|e| e.into_inner()) = on.then(Instant::now);
}

/// The page is about to fade out: what is behind it becomes visible again.
pub fn leaving() {
    set_opaque(false);
}

/// True while the Studio window is completely hidden behind the player. Cheap enough to ask for
/// every audio frame: the window stack is looked at a few times a second at most.
pub fn covers_studio(app: &AppHandle) -> bool {
    static LAST: Mutex<Option<(Instant, bool)>> = Mutex::new(None);
    let opaque = OPAQUE_SINCE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_some_and(|t| t.elapsed() >= FADE_IN);
    if !opaque {
        return false;
    }
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((at, covered)) = *last {
        if at.elapsed() < COVER_RECHECK {
            return covered;
        }
    }
    let covered = crate::events::visible_hwnd(app, MEDIA_FULLSCREEN_LABEL)
        .zip(crate::events::visible_hwnd(app, "main"))
        .is_some_and(|(player, studio)| stack::hides(player, studio));
    *last = Some((Instant::now(), covered));
    covered
}

/// Window-stack queries for the player (Win32).
mod stack {
    /// Share of the monitor a window above the player must cover to count as covering it.
    pub const COVER_SHARE: f64 = 0.5;

    /// Fraction of `mon` covered by `win` (both `(left, top, right, bottom)`).
    pub fn covered_share(mon: (i32, i32, i32, i32), win: (i32, i32, i32, i32)) -> f64 {
        let w = (i64::from(win.2.min(mon.2)) - i64::from(win.0.max(mon.0))).max(0);
        let h = (i64::from(win.3.min(mon.3)) - i64::from(win.1.max(mon.1))).max(0);
        let area = (i64::from(mon.2) - i64::from(mon.0)).max(0)
            * (i64::from(mon.3) - i64::from(mon.1)).max(0);
        if area == 0 {
            0.0
        } else {
            (w * h) as f64 / area as f64
        }
    }

    #[cfg(target_os = "windows")]
    pub fn player_in_front(player: isize, island: isize) -> bool {
        use windows::Win32::Foundation::{HWND, RECT};
        use windows::Win32::Graphics::Dwm::{
            DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
        };
        use windows::Win32::Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        };
        use windows::Win32::UI::WindowsAndMessaging::{
            GetClassNameW, GetWindow, GetWindowLongW, IsIconic, IsWindowVisible, GWL_EXSTYLE,
            GW_HWNDPREV, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
        };

        unsafe {
            let player = HWND(player as *mut std::ffi::c_void);
            if IsIconic(player).as_bool() {
                return false;
            }
            let player_mon = MonitorFromWindow(player, MONITOR_DEFAULTTONEAREST);
            // The island only needs to step aside when it sits on the player's screen.
            if island != 0 {
                let island_mon = MonitorFromWindow(
                    HWND(island as *mut std::ffi::c_void),
                    MONITOR_DEFAULTTONEAREST,
                );
                if island_mon != player_mon {
                    return false;
                }
            }
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if !GetMonitorInfoW(player_mon, &mut info).as_bool() {
                return false;
            }
            let m = info.rcMonitor;
            let mon = (m.left, m.top, m.right, m.bottom);

            // Walk up the z-order: any real window above the player covering most of its screen
            // means the user is looking at that app instead.
            let mut w = GetWindow(player, GW_HWNDPREV).unwrap_or_default();
            let mut guard = 0;
            while !w.0.is_null() && guard < 512 {
                guard += 1;
                let next = GetWindow(w, GW_HWNDPREV).unwrap_or_default();
                if w.0 as isize == island || !IsWindowVisible(w).as_bool() || IsIconic(w).as_bool()
                {
                    w = next;
                    continue;
                }
                let ex = GetWindowLongW(w, GWL_EXSTYLE) as u32;
                // Topmost / click-through / tool windows: overlays, the taskbar, IME and
                // notification surfaces — never "the app the user switched to".
                if ex & (WS_EX_TOPMOST.0 | WS_EX_TRANSPARENT.0 | WS_EX_TOOLWINDOW.0) != 0 {
                    w = next;
                    continue;
                }
                let mut cloaked: u32 = 0;
                let _ = DwmGetWindowAttribute(
                    w,
                    DWMWA_CLOAKED,
                    &mut cloaked as *mut u32 as *mut std::ffi::c_void,
                    std::mem::size_of::<u32>() as u32,
                );
                let mut class = [0u16; 64];
                let len = GetClassNameW(w, &mut class);
                let shell = matches!(
                    String::from_utf16_lossy(&class[..len.max(0) as usize]).as_str(),
                    "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
                );
                if cloaked == 0 && !shell {
                    let mut r = RECT::default();
                    if DwmGetWindowAttribute(
                        w,
                        DWMWA_EXTENDED_FRAME_BOUNDS,
                        &mut r as *mut RECT as *mut std::ffi::c_void,
                        std::mem::size_of::<RECT>() as u32,
                    )
                    .is_ok()
                        && covered_share(mon, (r.left, r.top, r.right, r.bottom)) >= COVER_SHARE
                    {
                        return false;
                    }
                }
                w = next;
            }
            true
        }
    }

    /// `player` is above `other` in the window stack and reaches over all of it.
    #[cfg(target_os = "windows")]
    pub fn hides(player: isize, other: isize) -> bool {
        use windows::Win32::Foundation::{HWND, RECT};
        use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindow, GetWindowRect, IsIconic, GW_HWNDNEXT,
        };

        let player = HWND(player as *mut std::ffi::c_void);
        let other = HWND(other as *mut std::ffi::c_void);
        // SAFETY: plain queries; dead handles make them fail.
        unsafe {
            let (mut p, mut o) = (RECT::default(), RECT::default());
            if IsIconic(player).as_bool()
                || GetWindowRect(player, &mut p).is_err()
                || DwmGetWindowAttribute(
                    other,
                    DWMWA_EXTENDED_FRAME_BOUNDS,
                    &mut o as *mut RECT as *mut std::ffi::c_void,
                    std::mem::size_of::<RECT>() as u32,
                )
                .is_err()
                || o.left < p.left
                || o.top < p.top
                || o.right > p.right
                || o.bottom > p.bottom
            {
                return false;
            }
            let mut w = GetWindow(player, GW_HWNDNEXT).unwrap_or_default();
            for _ in 0..512 {
                if w.0.is_null() || w == other {
                    break;
                }
                w = GetWindow(w, GW_HWNDNEXT).unwrap_or_default();
            }
            w == other
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn hides(_player: isize, _other: isize) -> bool {
        false
    }

    #[cfg(not(target_os = "windows"))]
    pub fn player_in_front(_player: isize, _island: isize) -> bool {
        true
    }

    /// Monitor rect `(left, top, right, bottom)` the player window is on.
    #[cfg(target_os = "windows")]
    pub fn player_monitor(player: isize) -> Option<(i32, i32, i32, i32)> {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        };
        unsafe {
            let mon = MonitorFromWindow(
                HWND(player as *mut std::ffi::c_void),
                MONITOR_DEFAULTTONEAREST,
            );
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            GetMonitorInfoW(mon, &mut info).as_bool().then(|| {
                let m = info.rcMonitor;
                (m.left, m.top, m.right, m.bottom)
            })
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn player_monitor(_player: isize) -> Option<(i32, i32, i32, i32)> {
        None
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn cover_share_is_measured_on_the_player_monitor() {
            let mon = (0, 0, 1920, 1080);
            assert_eq!(covered_share(mon, (-9, -9, 1929, 1029)), 1029.0 / 1080.0);
            // A window on the other screen does not cover the player at all.
            assert_eq!(covered_share(mon, (1920, 0, 3840, 1080)), 0.0);
            assert_eq!(
                covered_share((-1920, 0, 0, 1080), (-1920, 0, -960, 1080)),
                0.5
            );
            assert!(covered_share(mon, (100, 100, 700, 500)) < COVER_SHARE);
        }
    }
}

/// Polled by the fullscreen watcher: another app fullscreen in the foreground ON THE PLAYER'S
/// MONITOR → the player steps aside (hidden; its page pauses rendering while hidden). A
/// fullscreen video on another screen leaves it alone.
pub fn yield_to_fullscreen_apps(app: &AppHandle) {
    let Some(win) = app.get_webview_window(MEDIA_FULLSCREEN_LABEL) else {
        return;
    };
    if !win.is_visible().unwrap_or(false) {
        return;
    }
    let Some(mon) = win
        .hwnd()
        .ok()
        .and_then(|h| stack::player_monitor(h.0 as isize))
    else {
        return;
    };
    // The foreground check ignores our own process, so the player itself never counts.
    if crate::platform::win32::Win32Platform::is_foreground_fullscreen_on_monitor(mon) {
        tracing::info!("fullscreen player: another app went fullscreen, stepping aside");
        set_opaque(false);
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
        set_opaque(false);
        if let Some(window) = existing {
            let _ = window.destroy();
        }
        return Ok(false);
    }
    if let Some(window) = existing {
        // Also the way back after stepping aside for a fullscreen app.
        let _ = window.show();
        set_opaque(true);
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
    .additional_browser_args(crate::platform::webview_power::WEBVIEW_BROWSER_ARGS)
    .decorations(false)
    // Transparent so the page can fade/scale in over the desktop instead of flashing a frame.
    .transparent(true)
    .resizable(false)
    // Win+Up would leave room for the taskbar.
    .maximizable(false)
    // Not topmost: games and any app the user switches to must be able to cover it.
    .always_on_top(false)
    .skip_taskbar(true)
    .shadow(false)
    .focused(true);

    let mut screen = None;
    if let Some(monitor) = monitor {
        let (at, size) = (monitor.position(), monitor.size());
        screen = Some((
            at.x,
            at.y,
            at.x + size.width as i32,
            at.y + size.height as i32,
        ));
        let scale = monitor.scale_factor();
        let pos = monitor.position().to_logical::<f64>(scale);
        let size = monitor.size().to_logical::<f64>(scale);
        builder = builder
            .position(pos.x, pos.y)
            .inner_size(size.width, size.height);
    }

    let window = builder
        .build()
        .map_err(|e| AppError::WindowsApi(format!("Failed to open fullscreen player: {e}")))?;

    set_opaque(true);

    // From here on the native side keeps it on its screen, in real pixels (the builder rounds
    // through logical ones and may use another screen's scale).
    if let Ok(hwnd) = window.hwnd().map(|h| h.0 as isize) {
        let _ = window
            .run_on_main_thread(move || crate::windows::fullscreen_frame::attach(hwnd, screen));
    }

    // `.focused(true)` alone can lose to the island that was just clicked: take focus explicitly.
    let _ = window.set_focus();
    // The island (topmost) would sit on top of the player: keep it hidden while the player is in
    // front; the fullscreen sync gives it back as soon as the user switches elsewhere.
    let _ = IslandWindowManager::set_fullscreen_suppressed(app, true);
    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            set_opaque(false);
            // The next fullscreen sync re-applies suppression if a real fullscreen app is up.
            let _ = IslandWindowManager::set_fullscreen_suppressed_animated(&handle, false);
            let _ = handle.emit(MEDIA_FULLSCREEN_CHANGED_EVENT, false);
        }
    });
    let _ = app.emit(MEDIA_FULLSCREEN_CHANGED_EVENT, true);
    Ok(true)
}
