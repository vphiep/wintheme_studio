use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread::JoinHandle;

use tauri::AppHandle;

const TRAY_ICON_BYTES: &[u8] = include_bytes!("../../icons/icon.ico");
const TRAY_UID: u32 = 0x5754_5301;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayAction {
    OpenStudio,
    ToggleDynamicIsland,
    RecenterIsland,
    OpenQuickSettings,
    OpenLightingStudio,
    OpenSettings,
    ExitApp,
}

#[derive(Debug, Clone)]
pub struct TrayLocaleStrings {
    pub tooltip: &'static str,
    pub open_studio: &'static str,
    pub enable_island: &'static str,
    pub disable_island: &'static str,
    pub recenter_island: &'static str,
    pub quick_settings: &'static str,
    pub lighting_studio: &'static str,
    pub settings: &'static str,
    pub exit: &'static str,
}

pub fn strings_for_locale(locale: &str) -> TrayLocaleStrings {
    if locale.starts_with("vi") {
        TrayLocaleStrings {
            tooltip: "WinTheme Studio",
            open_studio: "Mở WinTheme Studio",
            enable_island: "Bật Dynamic Island",
            disable_island: "Tắt Dynamic Island",
            recenter_island: "Đưa Island về giữa",
            quick_settings: "Mở Cài đặt nhanh",
            lighting_studio: "Mở Studio Ánh sáng",
            settings: "Mở Cài đặt",
            exit: "Thoát WinTheme Studio",
        }
    } else {
        TrayLocaleStrings {
            tooltip: "WinTheme Studio",
            open_studio: "Open WinTheme Studio",
            enable_island: "Enable Dynamic Island",
            disable_island: "Disable Dynamic Island",
            recenter_island: "Recenter Island",
            quick_settings: "Open Quick Settings",
            lighting_studio: "Open Lighting Studio",
            settings: "Open Settings",
            exit: "Exit WinTheme Studio",
        }
    }
}

/// Parses a classic Windows `.ico` container and selects the bitmap chunk closest to `target_px`.
pub fn select_best_ico_entry(ico: &[u8], target_px: u32) -> Option<&[u8]> {
    if ico.len() < 6 {
        return None;
    }
    let img_type = u16::from_le_bytes([ico[2], ico[3]]);
    let count = u16::from_le_bytes([ico[4], ico[5]]) as usize;
    if img_type != 1 || count == 0 || ico.len() < 6 + count * 16 {
        return None;
    }

    let mut best: Option<(u32, usize, usize)> = None;
    for i in 0..count {
        let base = 6 + i * 16;
        let w = match ico[base] {
            0 => 256u32,
            n => n as u32,
        };
        let bytes_in_res = u32::from_le_bytes([
            ico[base + 8],
            ico[base + 9],
            ico[base + 10],
            ico[base + 11],
        ]) as usize;
        let offset = u32::from_le_bytes([
            ico[base + 12],
            ico[base + 13],
            ico[base + 14],
            ico[base + 15],
        ]) as usize;
        if offset.checked_add(bytes_in_res).map_or(true, |end| end > ico.len()) {
            continue;
        }
        // Prefer exact or slightly larger icon sizes; score = delta * 2 (+ 1 penalty if smaller).
        let diff = w.abs_diff(target_px);
        let penalty = if w < target_px { 1 } else { 0 };
        let score = diff * 2 + penalty;
        match best {
            Some((best_score, _, _)) if score >= best_score => {}
            _ => best = Some((score, offset, bytes_in_res)),
        }
    }

    best.map(|(_, offset, len)| &ico[offset..offset + len])
}

type TrayCallbackFn = Box<dyn Fn(&AppHandle, TrayAction) + Send + Sync>;

struct TrayRuntime {
    app: AppHandle,
    on_action: TrayCallbackFn,
    is_island_enabled: Box<dyn Fn(&AppHandle) -> bool + Send + Sync>,
}

static TRAY_RUNTIME: OnceLock<TrayRuntime> = OnceLock::new();
static TRAY_HWND: AtomicIsize = AtomicIsize::new(0);
static TRAY_VISIBLE: AtomicBool = AtomicBool::new(true);
static TRAY_ACTIVE: AtomicBool = AtomicBool::new(false);
static WM_TASKBAR_CREATED: AtomicU32 = AtomicU32::new(0);
static TRAY_LOCALE: OnceLock<Mutex<String>> = OnceLock::new();
static TRAY_THREAD: OnceLock<Mutex<Option<JoinHandle<()>>>> = OnceLock::new();

fn locale_lock() -> &'static Mutex<String> {
    TRAY_LOCALE.get_or_init(|| Mutex::new("en-US".to_string()))
}

fn thread_lock() -> &'static Mutex<Option<JoinHandle<()>>> {
    TRAY_THREAD.get_or_init(|| Mutex::new(None))
}

/// Manages the native Win32 notification area (`Shell_NotifyIconW`) lifecycle, Explorer restart
/// recovery (`TaskbarCreated`), DPI-aware `icon.ico` loading, click actions, and context menu.
pub struct SystemTrayManager;

impl SystemTrayManager {
    pub fn start<F, G>(
        app: AppHandle,
        initially_visible: bool,
        is_island_enabled: G,
        on_action: F,
    ) where
        F: Fn(&AppHandle, TrayAction) + Send + Sync + 'static,
        G: Fn(&AppHandle) -> bool + Send + Sync + 'static,
    {
        TRAY_VISIBLE.store(initially_visible, Ordering::SeqCst);
        let _ = TRAY_RUNTIME.set(TrayRuntime {
            app,
            on_action: Box::new(on_action),
            is_island_enabled: Box::new(is_island_enabled),
        });

        #[cfg(target_os = "windows")]
        {
            let mut guard = match thread_lock().lock() {
                Ok(g) => g,
                Err(_) => return,
            };
            if guard.is_some() {
                return;
            }
            if let Ok(handle) = std::thread::Builder::new()
                .name("win32-system-tray".into())
                .spawn(windows_impl::run_tray_loop)
            {
                *guard = Some(handle);
            }
        }
    }

    pub fn set_visible(visible: bool) {
        TRAY_VISIBLE.store(visible, Ordering::SeqCst);
        #[cfg(target_os = "windows")]
        windows_impl::post_sync_visibility(visible);
    }

    pub fn set_language(locale: &str) {
        if let Ok(mut guard) = locale_lock().lock() {
            *guard = if locale.starts_with("vi") {
                "vi-VN".to_string()
            } else {
                "en-US".to_string()
            };
        }
    }

    pub fn current_strings() -> TrayLocaleStrings {
        let loc = locale_lock()
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "en-US".to_string());
        strings_for_locale(&loc)
    }

    pub fn shutdown() {
        #[cfg(target_os = "windows")]
        {
            windows_impl::post_shutdown();
            if let Ok(mut guard) = thread_lock().lock() {
                if let Some(handle) = guard.take() {
                    let _ = handle.join();
                }
            }
        }
    }
}

#[cfg(target_os = "windows")]
mod windows_impl {
    use super::*;
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, POINT, WPARAM};
    use windows::Win32::UI::Shell::{
        Shell_NotifyIconW, NIF_ICON, NIF_MESSAGE, NIF_TIP, NIM_ADD, NIM_DELETE, NIM_MODIFY,
        NOTIFYICONDATAW,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        AppendMenuW, CreateIconFromResourceEx, CreatePopupMenu, CreateWindowExW, DefWindowProcW,
        DestroyIcon, DestroyMenu, DestroyWindow, DispatchMessageW, GetCursorPos, GetMessageW,
        GetSystemMetrics, LoadIconW, PostMessageW, PostQuitMessage, RegisterClassExW,
        RegisterWindowMessageW, SetForegroundWindow, SetMenuDefaultItem, TrackPopupMenuEx,
        TranslateMessage, CW_USEDEFAULT, HICON, HMENU, IDI_APPLICATION, LR_DEFAULTCOLOR,
        MF_CHECKED, MF_ENABLED, MF_GRAYED, MF_SEPARATOR, MF_STRING, MF_UNCHECKED, MSG, SM_CXSMICON, TPM_NONOTIFY,
        TPM_RETURNCMD, TPM_RIGHTBUTTON, WM_APP, WM_CONTEXTMENU, WM_DESTROY, WM_LBUTTONUP,
        WM_NULL, WM_RBUTTONUP, WNDCLASSEXW, WS_EX_TOOLWINDOW, WS_OVERLAPPED,
    };

    const WM_TRAY_CALLBACK: u32 = WM_APP + 1;
    const WM_TRAY_SYNC_VISIBILITY: u32 = WM_APP + 2;
    const WM_TRAY_SHUTDOWN: u32 = WM_APP + 3;

    const IDM_OPEN_STUDIO: u32 = 1001;
    const IDM_TOGGLE_ISLAND: u32 = 1002;
    const IDM_QUICK_SETTINGS: u32 = 1003;
    const IDM_LIGHTING_STUDIO: u32 = 1004;
    const IDM_SETTINGS: u32 = 1005;
    const IDM_EXIT: u32 = 1006;
    const IDM_RECENTER_ISLAND: u32 = 1007;

    struct TrayIconOwner {
        hicon: HICON,
    }

    impl TrayIconOwner {
        fn load() -> Self {
            let sm_px = unsafe { GetSystemMetrics(SM_CXSMICON) }.max(16) as u32;
            if let Some(slice) = select_best_ico_entry(TRAY_ICON_BYTES, sm_px) {
                if let Ok(icon) = unsafe {
                    CreateIconFromResourceEx(
                        slice,
                        true,
                        0x0003_0000,
                        sm_px as i32,
                        sm_px as i32,
                        LR_DEFAULTCOLOR,
                    )
                } {
                    if !icon.0.is_null() {
                        return Self { hicon: icon };
                    }
                }
            }
            let fallback = unsafe { LoadIconW(None, IDI_APPLICATION) }.unwrap_or_default();
            Self { hicon: fallback }
        }
    }

    impl Drop for TrayIconOwner {
        fn drop(&mut self) {
            if !self.hicon.0.is_null() {
                unsafe {
                    let _ = DestroyIcon(self.hicon);
                }
            }
        }
    }

    fn build_notify_data(hwnd: HWND, hicon: HICON, tip: &str) -> NOTIFYICONDATAW {
        let mut data = NOTIFYICONDATAW {
            cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32,
            hWnd: hwnd,
            uID: TRAY_UID,
            uFlags: NIF_MESSAGE | NIF_ICON | NIF_TIP,
            uCallbackMessage: WM_TRAY_CALLBACK,
            hIcon: hicon,
            ..Default::default()
        };
        let wide: Vec<u16> = OsStr::new(tip).encode_wide().collect();
        let max_copy = wide.len().min(data.szTip.len().saturating_sub(1));
        data.szTip[..max_copy].copy_from_slice(&wide[..max_copy]);
        data.szTip[max_copy] = 0;
        data
    }

    fn add_tray_icon(hwnd: HWND, hicon: HICON) {
        let strings = SystemTrayManager::current_strings();
        let nid = build_notify_data(hwnd, hicon, strings.tooltip);
        let ok = if TRAY_ACTIVE.load(Ordering::SeqCst) {
            let modified = unsafe { Shell_NotifyIconW(NIM_MODIFY, &nid).as_bool() };
            modified || unsafe { Shell_NotifyIconW(NIM_ADD, &nid).as_bool() }
        } else {
            unsafe { Shell_NotifyIconW(NIM_ADD, &nid).as_bool() }
        };
        if ok {
            TRAY_ACTIVE.store(true, Ordering::SeqCst);
        }
    }

    fn remove_tray_icon(hwnd: HWND) {
        if !TRAY_ACTIVE.swap(false, Ordering::SeqCst) {
            return;
        }
        let nid = NOTIFYICONDATAW {
            cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32,
            hWnd: hwnd,
            uID: TRAY_UID,
            ..Default::default()
        };
        unsafe {
            let _ = Shell_NotifyIconW(NIM_DELETE, &nid);
        }
    }

    fn dispatch_action(action: TrayAction) {
        if let Some(rt) = TRAY_RUNTIME.get() {
            let app = rt.app.clone();
            std::thread::Builder::new()
                .name("tray-action-dispatch".into())
                .spawn(move || {
                    if let Some(runtime) = TRAY_RUNTIME.get() {
                        (runtime.on_action)(&app, action);
                    }
                })
                .ok();
        }
    }

    fn show_context_menu(hwnd: HWND) {
        let strings = SystemTrayManager::current_strings();
        let island_enabled = TRAY_RUNTIME
            .get()
            .map(|rt| (rt.is_island_enabled)(&rt.app))
            .unwrap_or(false);

        let to_wide = |s: &str| -> Vec<u16> { OsStr::new(s).encode_wide().chain(Some(0)).collect() };
        let menu: HMENU = match unsafe { CreatePopupMenu() } {
            Ok(m) => m,
            Err(_) => return,
        };

        let open_w = to_wide(strings.open_studio);
        let island_label = if island_enabled {
            strings.disable_island
        } else {
            strings.enable_island
        };
        let island_w = to_wide(island_label);
        let recenter_w = to_wide(strings.recenter_island);
        let quick_w = to_wide(strings.quick_settings);
        let lighting_w = to_wide(strings.lighting_studio);
        let settings_w = to_wide(strings.settings);
        let exit_w = to_wide(strings.exit);

        unsafe {
            let _ = AppendMenuW(
                menu,
                MF_STRING,
                IDM_OPEN_STUDIO as usize,
                PCWSTR(open_w.as_ptr()),
            );
            let _ = SetMenuDefaultItem(menu, IDM_OPEN_STUDIO, 0);
            let _ = AppendMenuW(menu, MF_SEPARATOR, 0, PCWSTR::null());
            let _ = AppendMenuW(
                menu,
                MF_STRING | if island_enabled { MF_CHECKED } else { MF_UNCHECKED },
                IDM_TOGGLE_ISLAND as usize,
                PCWSTR(island_w.as_ptr()),
            );
            let _ = AppendMenuW(
                menu,
                MF_STRING | if island_enabled { MF_ENABLED } else { MF_GRAYED },
                IDM_RECENTER_ISLAND as usize,
                PCWSTR(recenter_w.as_ptr()),
            );
            let _ = AppendMenuW(
                menu,
                MF_STRING,
                IDM_QUICK_SETTINGS as usize,
                PCWSTR(quick_w.as_ptr()),
            );
            let _ = AppendMenuW(
                menu,
                MF_STRING,
                IDM_LIGHTING_STUDIO as usize,
                PCWSTR(lighting_w.as_ptr()),
            );
            let _ = AppendMenuW(menu, MF_STRING, IDM_SETTINGS as usize, PCWSTR(settings_w.as_ptr()));
            let _ = AppendMenuW(menu, MF_SEPARATOR, 0, PCWSTR::null());
            let _ = AppendMenuW(menu, MF_STRING, IDM_EXIT as usize, PCWSTR(exit_w.as_ptr()));

            let mut pt = POINT::default();
            let _ = GetCursorPos(&mut pt);
            let _ = SetForegroundWindow(hwnd);
            let selected = TrackPopupMenuEx(
                menu,
                (TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_NONOTIFY).0,
                pt.x,
                pt.y,
                hwnd,
                None,
            );
            let _ = PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0));
            let _ = DestroyMenu(menu);

            match selected.0 as u32 {
                IDM_OPEN_STUDIO => dispatch_action(TrayAction::OpenStudio),
                IDM_TOGGLE_ISLAND => dispatch_action(TrayAction::ToggleDynamicIsland),
                IDM_RECENTER_ISLAND => dispatch_action(TrayAction::RecenterIsland),
                IDM_QUICK_SETTINGS => dispatch_action(TrayAction::OpenQuickSettings),
                IDM_LIGHTING_STUDIO => dispatch_action(TrayAction::OpenLightingStudio),
                IDM_SETTINGS => dispatch_action(TrayAction::OpenSettings),
                IDM_EXIT => dispatch_action(TrayAction::ExitApp),
                _ => {}
            }
        }
    }

    thread_local! {
        static THREAD_HICON: Mutex<Option<HICON>> = const { Mutex::new(None) };
    }

    fn with_thread_hicon<F: FnOnce(HICON)>(f: F) {
        THREAD_HICON.with(|cell| {
            if let Ok(guard) = cell.lock() {
                if let Some(icon) = *guard {
                    f(icon);
                }
            }
        });
    }

    fn dispatch_open_studio_debounced() {
        use std::sync::atomic::AtomicU64;
        use std::time::{SystemTime, UNIX_EPOCH};
        static LAST_OPEN_MS: AtomicU64 = AtomicU64::new(0);
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let prev = LAST_OPEN_MS.load(Ordering::Relaxed);
        if now.saturating_sub(prev) < 280 {
            return;
        }
        LAST_OPEN_MS.store(now, Ordering::Relaxed);
        dispatch_action(TrayAction::OpenStudio);
    }

    unsafe extern "system" fn tray_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        let taskbar_msg = WM_TASKBAR_CREATED.load(Ordering::Relaxed);
        if taskbar_msg != 0 && msg == taskbar_msg {
            if TRAY_VISIBLE.load(Ordering::SeqCst) {
                TRAY_ACTIVE.store(false, Ordering::SeqCst);
                with_thread_hicon(|icon| add_tray_icon(hwnd, icon));
            }
            return LRESULT(0);
        }

        match msg {
            WM_TRAY_CALLBACK => {
                let code = (lparam.0 as u32) & 0xFFFF;
                match code {
                    WM_LBUTTONUP => {
                        dispatch_open_studio_debounced();
                    }
                    WM_RBUTTONUP | WM_CONTEXTMENU => {
                        show_context_menu(hwnd);
                    }
                    _ => {}
                }
                LRESULT(0)
            }
            WM_TRAY_SYNC_VISIBILITY => {
                let show = wparam.0 != 0;
                if show {
                    with_thread_hicon(|icon| add_tray_icon(hwnd, icon));
                } else {
                    remove_tray_icon(hwnd);
                }
                LRESULT(0)
            }
            WM_TRAY_SHUTDOWN => {
                remove_tray_icon(hwnd);
                let _ = DestroyWindow(hwnd);
                LRESULT(0)
            }
            WM_DESTROY => {
                remove_tray_icon(hwnd);
                PostQuitMessage(0);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    pub fn run_tray_loop() {
        let class_name = w!("WinThemeStudio_TrayHost_v1");
        let hinstance = HINSTANCE::default();

        unsafe {
            let taskbar_msg = RegisterWindowMessageW(w!("TaskbarCreated"));
            WM_TASKBAR_CREATED.store(taskbar_msg, Ordering::Relaxed);

            let wc = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(tray_wnd_proc),
                hInstance: hinstance,
                lpszClassName: class_name,
                ..Default::default()
            };
            RegisterClassExW(&wc);

            // Top-level zero-size hidden window (NOT HWND_MESSAGE) so explorer.exe TaskbarCreated broadcasts arrive.
            let hwnd = match CreateWindowExW(
                WS_EX_TOOLWINDOW,
                class_name,
                w!("WinTheme Studio Tray Host"),
                WS_OVERLAPPED,
                CW_USEDEFAULT,
                CW_USEDEFAULT,
                0,
                0,
                None,
                None,
                Some(hinstance),
                None,
            ) {
                Ok(h) => h,
                Err(err) => {
                    tracing::warn!("System tray host window creation failed: {err}");
                    return;
                }
            };

            let icon_owner = TrayIconOwner::load();
            THREAD_HICON.with(|cell| {
                if let Ok(mut g) = cell.lock() {
                    *g = Some(icon_owner.hicon);
                }
            });

            TRAY_HWND.store(hwnd.0 as isize, Ordering::SeqCst);
            if TRAY_VISIBLE.load(Ordering::SeqCst) {
                add_tray_icon(hwnd, icon_owner.hicon);
            }

            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }

            THREAD_HICON.with(|cell| {
                if let Ok(mut g) = cell.lock() {
                    *g = None;
                }
            });
            TRAY_HWND.store(0, Ordering::SeqCst);
        }
    }

    pub fn post_sync_visibility(visible: bool) {
        let raw = TRAY_HWND.load(Ordering::SeqCst);
        if raw != 0 {
            let hwnd = HWND(raw as *mut std::ffi::c_void);
            unsafe {
                let _ = PostMessageW(
                    Some(hwnd),
                    WM_TRAY_SYNC_VISIBILITY,
                    WPARAM(usize::from(visible)),
                    LPARAM(0),
                );
            }
        }
    }

    pub fn post_shutdown() {
        let raw = TRAY_HWND.load(Ordering::SeqCst);
        if raw != 0 {
            let hwnd = HWND(raw as *mut std::ffi::c_void);
            unsafe {
                let _ = PostMessageW(Some(hwnd), WM_TRAY_SHUTDOWN, WPARAM(0), LPARAM(0));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_best_ico_entry_closest_to_target_dpi() {
        let mut fake = Vec::new();
        // ICONDIR header: reserved=0, type=1, count=2
        fake.extend_from_slice(&[0, 0, 1, 0, 2, 0]);
        // Entry 0: 16x16, len=4, off=38
        fake.extend_from_slice(&[16, 16, 0, 0, 1, 0, 32, 0]);
        fake.extend_from_slice(&4u32.to_le_bytes());
        fake.extend_from_slice(&38u32.to_le_bytes());
        // Entry 1: 32x32, len=6, off=42
        fake.extend_from_slice(&[32, 32, 0, 0, 1, 0, 32, 0]);
        fake.extend_from_slice(&6u32.to_le_bytes());
        fake.extend_from_slice(&42u32.to_le_bytes());
        fake.extend_from_slice(&[1, 2, 3, 4]);
        fake.extend_from_slice(&[5, 6, 7, 8, 9, 10]);

        assert_eq!(select_best_ico_entry(&fake, 16), Some(&[1, 2, 3, 4][..]));
        assert_eq!(
            select_best_ico_entry(&fake, 24),
            Some(&[5, 6, 7, 8, 9, 10][..])
        );
    }

    #[test]
    fn embedded_app_ico_parses_cleanly() {
        assert!(select_best_ico_entry(TRAY_ICON_BYTES, 16).is_some());
        assert!(select_best_ico_entry(TRAY_ICON_BYTES, 32).is_some());
    }
}
