//! Foreground-window observation for Smart Island: a Win32 snapshot of the foreground window
//! (frame, placement, style, monitor, DPI, process) and an out-of-context WinEvent hook that
//! reports foreground / move / minimize changes instead of polling.
//!
//! The hook thread owns a message loop (required by `WINEVENT_OUTOFCONTEXT`); its callback only
//! forwards a signal, all work happens on the Smart Island worker.

use crate::services::smart_island::geometry::Rect;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowSignal {
    Foreground,
    Location,
    Minimize,
    MoveSizeEnd,
}

#[derive(Debug, Clone, Default)]
pub struct ForegroundSnapshot {
    pub hwnd: isize,
    pub pid: u32,
    /// Executable file name, lowercase (e.g. `chrome.exe`); empty when access is denied.
    pub process_name: String,
    pub title: String,
    pub class_name: String,
    pub frame: Rect,
    pub window_rect: Rect,
    pub monitor: Rect,
    pub work_area: Rect,
    pub dpi: u32,
    pub minimized: bool,
    pub zoomed: bool,
    pub has_caption: bool,
    pub cloaked: bool,
    pub visible: bool,
    pub own_process: bool,
    /// Desktop / taskbar / shell surfaces.
    pub shell: bool,
    pub d3d_fullscreen: bool,
    pub presentation_mode: bool,
}

impl ForegroundSnapshot {
    pub fn scale(&self) -> f32 {
        if self.dpi == 0 {
            1.0
        } else {
            self.dpi as f32 / 96.0
        }
    }
}

#[cfg(target_os = "windows")]
mod imp {
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};

    use windows::core::PWSTR;
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, POINT, RECT, WPARAM};
    use windows::Win32::Graphics::Dwm::{
        DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
    };
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::System::Threading::{
        GetCurrentProcessId, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
        PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
    use windows::Win32::UI::HiDpi::GetDpiForWindow;
    use windows::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetCursorPos, GetForegroundWindow, GetLayeredWindowAttributes, GetMessageW,
        GetTopWindow, GetWindow, GetWindowLongW, GetWindowRect, GetWindowTextW,
        GetWindowThreadProcessId, IsIconic, IsWindowVisible, IsZoomed, PeekMessageW,
        PostThreadMessageW, CHILDID_SELF, EVENT_OBJECT_LOCATIONCHANGE, EVENT_SYSTEM_FOREGROUND,
        EVENT_SYSTEM_MINIMIZEEND, EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MOVESIZEEND,
        EVENT_SYSTEM_MOVESIZESTART, GWL_EXSTYLE, GWL_STYLE, GW_HWNDNEXT,
        LAYERED_WINDOW_ATTRIBUTES_FLAGS, LWA_ALPHA, MSG, OBJID_WINDOW, PM_NOREMOVE,
        WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS, WM_QUIT, WS_CAPTION, WS_EX_LAYERED,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
    };

    use super::{ForegroundSnapshot, WindowSignal};
    use crate::services::smart_island::geometry::Rect;

    type Sink = Box<dyn Fn(WindowSignal) + Send + Sync>;
    static SINK: OnceLock<Mutex<Option<Sink>>> = OnceLock::new();
    static HOOK_THREAD: AtomicU32 = AtomicU32::new(0);
    /// Set by `stop_hook`. Checked by the hook thread after it publishes its id, so a stop that
    /// races the thread start (id not yet visible) still ends the thread.
    static STOPPING: AtomicBool = AtomicBool::new(false);
    /// True while an external window is inside its modal move/resize drag loop (`MOVESIZESTART`..`MOVESIZEEND`).
    /// Used to suppress 200-1000Hz `EVENT_OBJECT_LOCATIONCHANGE` floods and mid-drag UIA COM probes
    /// that would otherwise stall the dragged window's message loop.
    static FOREGROUND_IN_MOVESIZE: AtomicBool = AtomicBool::new(false);

    pub fn is_foreground_moving_or_resizing() -> bool {
        if !FOREGROUND_IN_MOVESIZE.load(Ordering::Relaxed) {
            return false;
        }
        // Self-heal if a crashed or elevated window missed `EVENT_SYSTEM_MOVESIZEEND`.
        if !crate::platform::win32::Win32Platform::is_left_mouse_button_down() {
            FOREGROUND_IN_MOVESIZE.store(false, Ordering::SeqCst);
            return false;
        }
        true
    }

    fn rect(r: RECT) -> Rect {
        Rect::new(r.left, r.top, r.right, r.bottom)
    }

    /// pid -> (exe name, looked up at). PIDs are reused, so entries expire.
    static PROCESS_NAMES: Mutex<Option<HashMap<u32, (String, Instant)>>> = Mutex::new(None);
    const PROCESS_NAME_TTL: Duration = Duration::from_secs(30);

    fn process_name(pid: u32) -> String {
        if let Ok(mut guard) = PROCESS_NAMES.lock() {
            let map = guard.get_or_insert_with(HashMap::new);
            if let Some((name, at)) = map.get(&pid) {
                if at.elapsed() < PROCESS_NAME_TTL {
                    return name.clone();
                }
            }
            let name = query_process_name(pid);
            if map.len() > 64 {
                map.retain(|_, (_, at)| at.elapsed() < PROCESS_NAME_TTL);
            }
            map.insert(pid, (name.clone(), Instant::now()));
            return name;
        }
        query_process_name(pid)
    }

    fn query_process_name(pid: u32) -> String {
        unsafe {
            // Limited-information access works for most processes, including elevated ones;
            // protected processes (anti-cheat) may still refuse: the name is then empty.
            let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
                return String::new();
            };
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut len,
            )
            .is_ok();
            let _ = CloseHandle(handle);
            if !ok {
                return String::new();
            }
            let path = String::from_utf16_lossy(&buf[..len as usize]);
            path.rsplit(['\\', '/']).next().unwrap_or("").to_lowercase()
        }
    }

    fn window_text(hwnd: HWND) -> String {
        let mut buf = [0u16; 256];
        let len = unsafe { GetWindowTextW(hwnd, &mut buf) };
        String::from_utf16_lossy(&buf[..len.max(0) as usize])
    }

    fn class_name(hwnd: HWND) -> String {
        let mut buf = [0u16; 128];
        let len = unsafe { GetClassNameW(hwnd, &mut buf) };
        String::from_utf16_lossy(&buf[..len.max(0) as usize])
    }

    unsafe fn snapshot_hwnd(hwnd: HWND, include_shell_state: bool) -> ForegroundSnapshot {
        let mut snap = ForegroundSnapshot {
            hwnd: hwnd.0 as isize,
            ..Default::default()
        };
        GetWindowThreadProcessId(hwnd, Some(&mut snap.pid));
        snap.own_process = snap.pid != 0 && snap.pid == GetCurrentProcessId();
        snap.visible = IsWindowVisible(hwnd).as_bool();
        snap.minimized = IsIconic(hwnd).as_bool();
        snap.zoomed = IsZoomed(hwnd).as_bool();
        let style = GetWindowLongW(hwnd, GWL_STYLE) as u32;
        snap.has_caption = style & WS_CAPTION.0 == WS_CAPTION.0;
        snap.class_name = class_name(hwnd);
        snap.shell = crate::platform::win32::Win32Platform::is_desktop_or_shell_class(&snap.class_name);
        if !snap.own_process && !snap.shell {
            snap.process_name = process_name(snap.pid);
            if crate::platform::win32::Win32Platform::is_shell_or_overlay_process(
                &snap.process_name,
                &snap.class_name,
            ) {
                snap.shell = true;
            } else {
                snap.title = window_text(hwnd);
            }
        }

        let mut cloaked: u32 = 0;
        snap.cloaked = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut std::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        )
        .is_ok()
            && cloaked != 0;

        let mut wr = RECT::default();
        if GetWindowRect(hwnd, &mut wr).is_ok() {
            snap.window_rect = rect(wr);
        }
        let mut fr = RECT::default();
        snap.frame = if DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut fr as *mut RECT as *mut std::ffi::c_void,
            std::mem::size_of::<RECT>() as u32,
        )
        .is_ok()
            && fr.right > fr.left
        {
            rect(fr)
        } else {
            snap.window_rect
        };

        let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !hmon.0.is_null() && GetMonitorInfoW(hmon, &mut info).as_bool() {
            snap.monitor = rect(info.rcMonitor);
            snap.work_area = rect(info.rcWork);
        }
        snap.dpi = GetDpiForWindow(hwnd);

        if include_shell_state {
            if let Ok(state) = SHQueryUserNotificationState() {
                snap.d3d_fullscreen = state == QUNS_RUNNING_D3D_FULL_SCREEN;
                snap.presentation_mode = state == QUNS_PRESENTATION_MODE;
            }
        }
        snap.dpi = GetDpiForWindow(hwnd);
        snap
    }

    fn is_transparent_or_invisible_overlay(hwnd: HWND, ex: u32) -> bool {
        if ex & (WS_EX_TOOLWINDOW.0 | WS_EX_TRANSPARENT.0 | WS_EX_NOACTIVATE.0) != 0 {
            return true;
        }
        if ex & WS_EX_LAYERED.0 != 0 {
            let mut alpha: u8 = 255;
            let mut lwa_flags = LAYERED_WINDOW_ATTRIBUTES_FLAGS(0);
            if unsafe { GetLayeredWindowAttributes(hwnd, None, Some(&mut alpha), Some(&mut lwa_flags)) }
                .is_ok()
                && (lwa_flags.0 & LWA_ALPHA.0 != 0)
                && alpha == 0
            {
                return true;
            }
        }
        false
    }

    pub fn capture_foreground() -> Option<ForegroundSnapshot> {
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.0.is_null() {
                return None;
            }
            Some(snapshot_hwnd(hwnd, true))
        }
    }

    /// Finds the topmost visible non-shell application window occupying `monitor`'s top band
    /// (or covering `monitor` fullscreen), used when the user focuses another monitor so the
    /// island on `monitor` neither uncovers fullscreen apps nor slides back over open toolbars.
    pub fn capture_top_on_monitor(monitor: Rect) -> Option<ForegroundSnapshot> {
        unsafe {
            let top_band = Rect::new(
                monitor.left,
                monitor.top,
                monitor.right,
                monitor.top.saturating_add(160).min(monitor.bottom),
            );
            let mut w = GetTopWindow(None).unwrap_or_default();
            let mut guard = 0;
            while !w.0.is_null() && guard < 256 {
                guard += 1;
                let next = GetWindow(w, GW_HWNDNEXT).unwrap_or_default();
                if !IsWindowVisible(w).as_bool() || IsIconic(w).as_bool() {
                    w = next;
                    continue;
                }
                let snap = snapshot_hwnd(w, false);
                if snap.own_process || snap.shell || snap.cloaked {
                    w = next;
                    continue;
                }
                let ex = GetWindowLongW(w, GWL_EXSTYLE) as u32;
                if is_transparent_or_invisible_overlay(w, ex) {
                    w = next;
                    continue;
                }
                let covers_mon = snap.frame.covers(&monitor, 2) || snap.window_rect.covers(&monitor, 2);
                if covers_mon
                    || (snap.frame.intersects(&top_band)
                        && snap.frame.width() >= 200
                        && snap.frame.height() >= 80)
                {
                    return Some(snap);
                }
                w = next;
            }
            None
        }
    }

    pub fn cursor_pos() -> Option<(i32, i32)> {
        let mut p = POINT::default();
        unsafe { GetCursorPos(&mut p).ok().map(|_| (p.x, p.y)) }
    }

    /// `GetWindowRect` of any window (physical px); `None` for a null or dead handle.
    pub fn window_rect(hwnd: isize) -> Option<Rect> {
        if hwnd == 0 {
            return None;
        }
        let mut r = RECT::default();
        unsafe {
            GetWindowRect(HWND(hwnd as *mut std::ffi::c_void), &mut r)
                .ok()
                .map(|_| rect(r))
        }
    }

    unsafe extern "system" fn on_win_event(
        _hook: HWINEVENTHOOK,
        event: u32,
        hwnd: HWND,
        id_object: i32,
        id_child: i32,
        _thread: u32,
        _time: u32,
    ) {
        let signal = match event {
            EVENT_SYSTEM_FOREGROUND => {
                FOREGROUND_IN_MOVESIZE.store(false, Ordering::SeqCst);
                WindowSignal::Foreground
            }
            EVENT_SYSTEM_MINIMIZESTART | EVENT_SYSTEM_MINIMIZEEND => {
                FOREGROUND_IN_MOVESIZE.store(false, Ordering::SeqCst);
                WindowSignal::Minimize
            }
            EVENT_SYSTEM_MOVESIZESTART => {
                FOREGROUND_IN_MOVESIZE.store(true, Ordering::SeqCst);
                return;
            }
            EVENT_SYSTEM_MOVESIZEEND => {
                FOREGROUND_IN_MOVESIZE.store(false, Ordering::SeqCst);
                WindowSignal::MoveSizeEnd
            }
            EVENT_OBJECT_LOCATIONCHANGE => {
                // Suppress high-rate per-pixel drag callbacks while the user is actively moving
                // a window; `EVENT_SYSTEM_MOVESIZEEND` fires immediately upon drop.
                if FOREGROUND_IN_MOVESIZE.load(Ordering::Relaxed) {
                    return;
                }
                // Very chatty (carets, cursors, child controls): only the foreground window itself.
                if id_object != OBJID_WINDOW.0 || id_child != CHILDID_SELF as i32 {
                    return;
                }
                if hwnd.0.is_null() || unsafe { GetForegroundWindow() } != hwnd {
                    return;
                }
                WindowSignal::Location
            }
            _ => return,
        };
        if let Some(lock) = SINK.get() {
            if let Ok(guard) = lock.lock() {
                if let Some(sink) = guard.as_ref() {
                    sink(signal);
                }
            }
        }
    }

    pub fn start_hook(sink: Sink) {
        let lock = SINK.get_or_init(|| Mutex::new(None));
        if let Ok(mut guard) = lock.lock() {
            *guard = Some(sink);
        }
        if HOOK_THREAD.load(Ordering::SeqCst) != 0 {
            return;
        }
        STOPPING.store(false, Ordering::SeqCst);
        let _ = std::thread::Builder::new().name("smart-island-hook".into()).spawn(|| unsafe {
            let mut msg = MSG::default();
            // Creates the message queue before the id is published (PostThreadMessage needs it).
            let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
            HOOK_THREAD.store(GetCurrentThreadId(), Ordering::SeqCst);
            if STOPPING.load(Ordering::SeqCst) {
                HOOK_THREAD.store(0, Ordering::SeqCst);
                return;
            }
            let flags = WINEVENT_OUTOFCONTEXT;
            // Foreground changes of our own windows matter (fullscreen player); our own
            // moves (island glide) do not.
            let hooks = [
                SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(on_win_event), 0, 0, flags),
                SetWinEventHook(EVENT_SYSTEM_MOVESIZESTART, EVENT_SYSTEM_MOVESIZEEND, None, Some(on_win_event), 0, 0, flags | WINEVENT_SKIPOWNPROCESS),
                SetWinEventHook(EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND, None, Some(on_win_event), 0, 0, flags | WINEVENT_SKIPOWNPROCESS),
                SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE, None, Some(on_win_event), 0, 0, flags | WINEVENT_SKIPOWNPROCESS),
            ];
            if hooks.iter().any(|h| h.0.is_null()) {
                tracing::warn!("smart-island: some WinEvent hooks could not be installed; relying on the safety re-check");
            }
            // GetMessageW: 0 on WM_QUIT, -1 on error; both end the loop.
            while GetMessageW(&mut msg, None, 0, 0).0 > 0 {}
            for h in hooks {
                if !h.0.is_null() {
                    let _ = UnhookWinEvent(h);
                }
            }
            HOOK_THREAD.store(0, Ordering::SeqCst);
        });
    }

    pub fn stop_hook() {
        STOPPING.store(true, Ordering::SeqCst);
        if let Some(lock) = SINK.get() {
            if let Ok(mut guard) = lock.lock() {
                *guard = None;
            }
        }
        let tid = HOOK_THREAD.load(Ordering::SeqCst);
        if tid != 0 {
            unsafe {
                let _ = PostThreadMessageW(tid, WM_QUIT, WPARAM(0), LPARAM(0));
            }
        }
    }
}

#[cfg(target_os = "windows")]
pub use imp::{
    capture_foreground, capture_top_on_monitor, cursor_pos, is_foreground_moving_or_resizing,
    start_hook, stop_hook, window_rect,
};

#[cfg(not(target_os = "windows"))]
pub fn is_foreground_moving_or_resizing() -> bool {
    false
}

#[cfg(not(target_os = "windows"))]
pub fn capture_foreground() -> Option<ForegroundSnapshot> {
    None
}
#[cfg(not(target_os = "windows"))]
pub fn capture_top_on_monitor(_monitor: Rect) -> Option<ForegroundSnapshot> {
    None
}
#[cfg(not(target_os = "windows"))]
pub fn cursor_pos() -> Option<(i32, i32)> {
    None
}
#[cfg(not(target_os = "windows"))]
pub fn window_rect(_hwnd: isize) -> Option<Rect> {
    None
}
#[cfg(not(target_os = "windows"))]
pub fn start_hook(_sink: Box<dyn Fn(WindowSignal) + Send + Sync>) {}
#[cfg(not(target_os = "windows"))]
pub fn stop_hook() {}
