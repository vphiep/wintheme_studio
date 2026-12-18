use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};

use crate::errors::{AppError, AppResult};
use crate::models::settings::{CurrentAppearanceSnapshot, ThemeMode, WindowsVersionInfo};
use crate::platform::registry::RegistryPlatform;

const PERSONALIZE_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";
const DWM_KEY: &str = r"Software\Microsoft\Windows\DWM";

static OVERLAY_HWND: AtomicIsize = AtomicIsize::new(0);
static OLD_OVERLAY_WNDPROC: AtomicIsize = AtomicIsize::new(0);
static OVERLAY_INPUT_ACTIVE: AtomicBool = AtomicBool::new(false);
static OVERLAY_INTENTIONALLY_HIDDEN: AtomicBool = AtomicBool::new(false);
static OVERLAY_CLICK_THROUGH: AtomicBool = AtomicBool::new(true);

#[derive(Debug, Clone, Copy)]
pub enum OverlayNativeEvent {
    DpiChanged { hwnd: isize },
    DisplayChanged { hwnd: isize },
    PowerResume { hwnd: isize },
}

#[derive(Debug, Clone)]
pub enum OverlayDragDropEvent {
    Enter { paths: Vec<String>, x: f64, y: f64 },
    Over { x: f64, y: f64 },
    Drop { paths: Vec<String>, x: f64, y: f64 },
    Leave,
}

#[derive(Debug, Clone, Copy, Default, serde::Serialize)]
pub struct OverlayExStyleInfo {
    pub layered: bool,
    pub transparent: bool,
    pub topmost: bool,
    pub toolwindow: bool,
    pub noactivate: bool,
    pub raw_ex_style: usize,
}

#[derive(Debug, Clone, Copy, Default, serde::Serialize)]
pub struct OverlayRegionInfo {
    pub kind: &'static str,
    pub box_physical: Option<(i32, i32, i32, i32)>,
}

pub struct Win32Platform;

impl Win32Platform {
    pub fn probe_windows_version() -> WindowsVersionInfo {
        let build_str = RegistryPlatform::read_hklm_string(
            r"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
            "CurrentBuild",
        )
        .ok()
        .flatten()
        .unwrap_or_else(|| "26200".into());

        let build_number = build_str.trim().parse::<u32>().unwrap_or(26200);
        let display_version = RegistryPlatform::read_hklm_string(
            r"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
            "DisplayVersion",
        )
        .ok()
        .flatten()
        .unwrap_or_else(|| "24H2".into());

        let edition = RegistryPlatform::read_hklm_string(
            r"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
            "EditionID",
        )
        .ok()
        .flatten()
        .unwrap_or_else(|| "Professional".into());

        let is_windows_11 = build_number >= 22000;

        WindowsVersionInfo {
            os_name: if is_windows_11 {
                "Windows 11".into()
            } else {
                "Windows 10 / Legacy".into()
            },
            display_version,
            build_number,
            edition,
            is_windows_11,
            supports_start_layout: build_number >= 22621,
            supports_system_backdrop: build_number >= 22621,
            taskbar_icon_size_native: false,
        }
    }

    pub fn read_current_appearance() -> AppResult<CurrentAppearanceSnapshot> {
        let mut snap = CurrentAppearanceSnapshot::default();

        if let Some(v) = RegistryPlatform::read_hkcu_dword(PERSONALIZE_KEY, "AppsUseLightTheme")? {
            snap.app_mode = if v == 0 { ThemeMode::Dark } else { ThemeMode::Light };
        }
        if let Some(v) = RegistryPlatform::read_hkcu_dword(PERSONALIZE_KEY, "SystemUsesLightTheme")? {
            snap.system_mode = if v == 0 { ThemeMode::Dark } else { ThemeMode::Light };
        }
        if let Some(v) = RegistryPlatform::read_hkcu_dword(PERSONALIZE_KEY, "EnableTransparency")? {
            snap.transparency_enabled = v != 0;
        }
        if let Some(abgr) = RegistryPlatform::read_hkcu_dword(DWM_KEY, "AccentColor")? {
            snap.accent_color = RegistryPlatform::dwm_abgr_to_hex(abgr);
        }
        Ok(snap)
    }

    /// Writes only the light/dark switches; accent, transparency and colorization stay as the user set them.
    pub fn apply_theme_mode(app_mode: ThemeMode, system_mode: ThemeMode) -> AppResult<()> {
        RegistryPlatform::write_hkcu_dword(
            PERSONALIZE_KEY,
            "AppsUseLightTheme",
            if app_mode == ThemeMode::Light { 1 } else { 0 },
        )?;
        RegistryPlatform::write_hkcu_dword(
            PERSONALIZE_KEY,
            "SystemUsesLightTheme",
            if system_mode == ThemeMode::Light { 1 } else { 0 },
        )?;
        Self::broadcast_settings_change();
        Ok(())
    }

    #[cfg(target_os = "windows")]
    pub fn apply_window_backdrop(hwnd_raw: isize) {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::Graphics::Dwm::{
            DwmSetWindowAttribute, DWMWA_SYSTEMBACKDROP_TYPE, DWMWA_USE_IMMERSIVE_DARK_MODE,
            DWMSBT_MAINWINDOW,
        };

        let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
        let dark: i32 = 1;
        let backdrop = DWMSBT_MAINWINDOW.0;
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE,
                &dark as *const _ as *const std::ffi::c_void,
                std::mem::size_of_val(&dark) as u32,
            );
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_SYSTEMBACKDROP_TYPE,
                &backdrop as *const _ as *const std::ffi::c_void,
                std::mem::size_of_val(&backdrop) as u32,
            );
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn apply_window_backdrop(_hwnd_raw: isize) {}

    #[cfg(target_os = "windows")]
    const fn overlay_strip_style_mask() -> u32 {
        use windows::Win32::UI::WindowsAndMessaging::{
            WS_BORDER, WS_CAPTION, WS_DLGFRAME, WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_SYSMENU,
            WS_THICKFRAME,
        };
        WS_CAPTION.0
            | WS_SYSMENU.0
            | WS_THICKFRAME.0
            | WS_MINIMIZEBOX.0
            | WS_MAXIMIZEBOX.0
            | WS_BORDER.0
            | WS_DLGFRAME.0
    }

    #[cfg(target_os = "windows")]
    fn sanitize_overlay_style(raw_style: isize) -> isize {
        use windows::Win32::UI::WindowsAndMessaging::WS_POPUP;
        let cleaned = (raw_style as u32) & !Self::overlay_strip_style_mask();
        (cleaned | WS_POPUP.0) as isize
    }

    #[cfg(target_os = "windows")]
    unsafe extern "system" fn overlay_wnd_proc(
        hwnd: windows::Win32::Foundation::HWND,
        msg: u32,
        wparam: windows::Win32::Foundation::WPARAM,
        lparam: windows::Win32::Foundation::LPARAM,
    ) -> windows::Win32::Foundation::LRESULT {
        use windows::Win32::Foundation::{LPARAM, LRESULT};
        use windows::Win32::UI::WindowsAndMessaging::{
            CallWindowProcW, DefWindowProcW, PostMessageW, SetWindowLongPtrW, SetWindowPos,
            ShowWindow, GWL_EXSTYLE, GWL_STYLE, HTTRANSPARENT, HWND_TOPMOST,
            PBT_APMRESUMEAUTOMATIC, PBT_APMRESUMESUSPEND, SC_MAXIMIZE, SC_MINIMIZE,
            SIZE_MINIMIZED, STYLESTRUCT, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
            SWP_NOZORDER, SWP_SHOWWINDOW, SW_SHOWNOACTIVATE, WM_DISPLAYCHANGE, WM_DPICHANGED,
            WM_NCACTIVATE, WM_NCDESTROY, WM_NCHITTEST, WM_NCPAINT, WM_POWERBROADCAST, WM_SIZE,
            WM_STYLECHANGING, WM_SYNCPAINT, WM_SYSCOMMAND, WS_EX_APPWINDOW, WS_EX_LAYERED,
            WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
        };

        const WM_RESTORE_OVERLAY_ZORDER: u32 = 0x8000 + 0x57; // WM_APP + 0x57
        const WM_SYNC_OVERLAY_HIT_TEST: u32 = 0x8000 + 0x58; // WM_APP + 0x58

        match msg {
            // Suppress classic non-client painting so Windows never paints a white caption bar.
            WM_NCPAINT | WM_SYNCPAINT => return LRESULT(0),
            // When opening Studio from tray or changing active app windows, DefWindowProcW on
            // WM_NCACTIVATE directly paints the caption/[X] onto GetWindowDC unless lParam == -1.
            WM_NCACTIVATE => {
                let old = OLD_OVERLAY_WNDPROC.load(Ordering::SeqCst);
                if old != 0 {
                    let prev_fn: unsafe extern "system" fn(
                        windows::Win32::Foundation::HWND,
                        u32,
                        windows::Win32::Foundation::WPARAM,
                        windows::Win32::Foundation::LPARAM,
                    ) -> LRESULT = std::mem::transmute(old as usize);
                    return CallWindowProcW(Some(prev_fn), hwnd, msg, wparam, LPARAM(-1));
                }
                return LRESULT(1);
            }
            // Never let Explorer Show Desktop (Win+D) or Win+M minimize the island overlay.
            WM_SYSCOMMAND => {
                let cmd = (wparam.0 as u32) & 0xFFF0;
                if cmd == SC_MINIMIZE || cmd == SC_MAXIMIZE {
                    return LRESULT(0);
                }
            }
            WM_SIZE => {
                if wparam.0 == SIZE_MINIMIZED as usize
                    && !OVERLAY_INTENTIONALLY_HIDDEN.load(Ordering::SeqCst)
                {
                    let _ = PostMessageW(
                        Some(hwnd),
                        WM_RESTORE_OVERLAY_ZORDER,
                        windows::Win32::Foundation::WPARAM(0),
                        windows::Win32::Foundation::LPARAM(0),
                    );
                }
            }
            WM_RESTORE_OVERLAY_ZORDER => {
                if !OVERLAY_INTENTIONALLY_HIDDEN.load(Ordering::SeqCst) {
                    let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                    let _ = SetWindowPos(
                        hwnd,
                        Some(HWND_TOPMOST),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                    );
                }
                return LRESULT(0);
            }
            WM_SYNC_OVERLAY_HIT_TEST => {
                let pass_through = wparam.0 != 0 && !OVERLAY_INPUT_ACTIVE.load(Ordering::Relaxed);
                OVERLAY_CLICK_THROUGH.store(pass_through, Ordering::SeqCst);
                let ex = windows::Win32::UI::WindowsAndMessaging::GetWindowLongPtrW(
                    hwnd,
                    GWL_EXSTYLE,
                );
                let ct_bits = (WS_EX_TRANSPARENT.0 | WS_EX_LAYERED.0) as isize;
                let mut next = (ex & !(WS_EX_APPWINDOW.0 as isize))
                    | (WS_EX_TOOLWINDOW.0 as isize)
                    | (WS_EX_TOPMOST.0 as isize);
                if OVERLAY_INPUT_ACTIVE.load(Ordering::Relaxed) {
                    next &= !(WS_EX_NOACTIVATE.0 as isize);
                } else {
                    next |= WS_EX_NOACTIVATE.0 as isize;
                }
                if pass_through {
                    next |= ct_bits;
                } else {
                    next &= !ct_bits;
                }
                if next != ex {
                    let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next);
                    let _ = SetWindowPos(
                        hwnd,
                        None,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                    );
                }
                if !pass_through && lparam.0 != 0 {
                    Self::ensure_overlay_ole_drop_target(hwnd.0 as isize);
                }
                return LRESULT(0);
            }
            WM_NCHITTEST => {
                if OVERLAY_CLICK_THROUGH.load(Ordering::Relaxed)
                    && !OVERLAY_INPUT_ACTIVE.load(Ordering::Relaxed)
                {
                    return LRESULT(HTTRANSPARENT as isize);
                }
            }
            WM_DPICHANGED => {
                // Dispatch asynchronously so we never re-enter GLIDE_LOCK from SetWindowPos,
                // and forward to CallWindowProcW so tao/WebView2 receive the updated DPI scale.
                let hwnd_raw = hwnd.0 as isize;
                crate::windows::dynamic_window_manager::on_native_window_event(
                    OverlayNativeEvent::DpiChanged { hwnd: hwnd_raw },
                );
            }
            WM_DISPLAYCHANGE => {
                let hwnd_raw = hwnd.0 as isize;
                crate::windows::dynamic_window_manager::on_native_window_event(
                    OverlayNativeEvent::DisplayChanged { hwnd: hwnd_raw },
                );
            }
            WM_POWERBROADCAST => {
                let ev = wparam.0 as u32;
                if ev == PBT_APMRESUMEAUTOMATIC || ev == PBT_APMRESUMESUSPEND {
                    let hwnd_raw = hwnd.0 as isize;
                    crate::windows::dynamic_window_manager::on_native_window_event(
                        OverlayNativeEvent::PowerResume { hwnd: hwnd_raw },
                    );
                }
            }
            // Enforce overlay style invariants against tao/WebView2 updates.
            // Compare as `i32` so 32-bit zero-extended and 64-bit sign-extended GWL_* match.
            WM_STYLECHANGING => {
                let kind = wparam.0 as i32;
                if kind == GWL_STYLE.0 && lparam.0 != 0 {
                    let styles = &mut *(lparam.0 as *mut STYLESTRUCT);
                    styles.styleNew = Self::sanitize_overlay_style(styles.styleNew as isize) as u32;
                } else if kind == GWL_EXSTYLE.0 && lparam.0 != 0 {
                    let styles = &mut *(lparam.0 as *mut STYLESTRUCT);
                    let input_active = OVERLAY_INPUT_ACTIVE.load(Ordering::Relaxed);
                    let click_through =
                        !input_active && OVERLAY_CLICK_THROUGH.load(Ordering::Relaxed);
                    let ct_bits = WS_EX_TRANSPARENT.0 | WS_EX_LAYERED.0;
                    let mut next = (styles.styleNew & !WS_EX_APPWINDOW.0)
                        | WS_EX_TOOLWINDOW.0
                        | WS_EX_TOPMOST.0;
                    if input_active {
                        next &= !WS_EX_NOACTIVATE.0;
                    } else {
                        next |= WS_EX_NOACTIVATE.0;
                    }
                    if click_through {
                        next |= ct_bits;
                    } else {
                        next &= !ct_bits;
                    }
                    styles.styleNew = next;
                }
            }
            WM_NCDESTROY => {
                Self::revoke_overlay_ole_drop_targets(hwnd.0 as isize);
                let old = OLD_OVERLAY_WNDPROC.swap(0, Ordering::SeqCst);
                OVERLAY_HWND.store(0, Ordering::SeqCst);
                if old != 0 {
                    let prev_fn: unsafe extern "system" fn(
                        windows::Win32::Foundation::HWND,
                        u32,
                        windows::Win32::Foundation::WPARAM,
                        windows::Win32::Foundation::LPARAM,
                    ) -> LRESULT = std::mem::transmute(old as usize);
                    return CallWindowProcW(Some(prev_fn), hwnd, msg, wparam, lparam);
                }
                return DefWindowProcW(hwnd, msg, wparam, lparam);
            }
            _ => {}
        }

        let old = OLD_OVERLAY_WNDPROC.load(Ordering::SeqCst);
        if old != 0 {
            let prev_fn: unsafe extern "system" fn(
                windows::Win32::Foundation::HWND,
                u32,
                windows::Win32::Foundation::WPARAM,
                windows::Win32::Foundation::LPARAM,
            ) -> LRESULT = std::mem::transmute(old as usize);
            CallWindowProcW(Some(prev_fn), hwnd, msg, wparam, lparam)
        } else {
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }
    }

    pub fn set_overlay_hidden_state(hidden: bool) {
        OVERLAY_INTENTIONALLY_HIDDEN.store(hidden, Ordering::SeqCst);
    }

    /// Preserves tao/WebView2 per-pixel alpha composition while hiding overlay from Alt-Tab
    /// and Windows Show Desktop (`Win + D`), and disables DWM native border outline.
    #[cfg(target_os = "windows")]
    pub fn configure_overlay_hwnd(hwnd_raw: isize) {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::Graphics::Dwm::{
            DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE,
            DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
        };
        use windows::Win32::Graphics::Gdi::SetWindowRgn;
        use windows::Win32::System::Threading::GetCurrentThreadId;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, GetWindowThreadProcessId, SetWindowLongPtrW, SetWindowPos,
            GWLP_WNDPROC, GWL_EXSTYLE, GWL_STYLE, HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE,
            SWP_NOMOVE, SWP_NOSIZE, WS_EX_APPWINDOW, WS_EX_LAYERED, WS_EX_NOACTIVATE,
            WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
        };

        let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
        let corner = DWMWCP_DONOTROUND.0;
        let no_border = DWMWA_COLOR_NONE;
        unsafe {
            let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
            let next_style = Self::sanitize_overlay_style(style);
            if next_style != style {
                let _ = SetWindowLongPtrW(hwnd, GWL_STYLE, next_style);
            }
            // Clear any GDI region so DwmEnableBlurBehindWindow + WebView2 remain unclipped.
            let _ = SetWindowRgn(hwnd, None, false);

            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let ct_bits = (WS_EX_TRANSPARENT.0 | WS_EX_LAYERED.0) as isize;
            let input_active = OVERLAY_INPUT_ACTIVE.load(Ordering::Relaxed);
            let click_through = !input_active && OVERLAY_CLICK_THROUGH.load(Ordering::Relaxed);
            let mut next_ex = (ex & !(WS_EX_APPWINDOW.0 as isize))
                | (WS_EX_TOOLWINDOW.0 as isize)
                | (WS_EX_TOPMOST.0 as isize);
            if input_active {
                next_ex &= !(WS_EX_NOACTIVATE.0 as isize);
            } else {
                next_ex |= WS_EX_NOACTIVATE.0 as isize;
            }
            if click_through {
                next_ex |= ct_bits;
            } else {
                next_ex &= !ct_bits;
            }
            if next_ex != ex {
                let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex);
            }

            // Subclass only on the HWND's owning thread.
            let hwnd_tid = GetWindowThreadProcessId(hwnd, None);
            if hwnd_tid != 0 && hwnd_tid == GetCurrentThreadId() {
                let proc_ptr = Self::overlay_wnd_proc as *const () as isize;
                let cur_proc = GetWindowLongPtrW(hwnd, GWLP_WNDPROC);
                if cur_proc != 0 && cur_proc != proc_ptr {
                    OVERLAY_HWND.store(hwnd_raw, Ordering::SeqCst);
                    let prev = SetWindowLongPtrW(hwnd, GWLP_WNDPROC, proc_ptr);
                    if prev != 0 && prev != proc_ptr {
                        OLD_OVERLAY_WNDPROC.store(prev, Ordering::SeqCst);
                    }
                }
            }

            let _ = SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );

            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &corner as *const _ as *const std::ffi::c_void,
                std::mem::size_of_val(&corner) as u32,
            );
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_BORDER_COLOR,
                &no_border as *const _ as *const std::ffi::c_void,
                std::mem::size_of_val(&no_border) as u32,
            );
        }
    }

    #[cfg(target_os = "windows")]
    pub fn ensure_overlay_topmost(hwnd_raw: isize) {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindow, GetWindowLongPtrW, IsIconic, IsWindowVisible, SetWindowPos, ShowWindow,
            GWLP_WNDPROC, GWL_EXSTYLE, GWL_STYLE, GW_HWNDPREV, HWND_TOPMOST, SWP_NOACTIVATE,
            SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_SHOWNOACTIVATE, WS_EX_APPWINDOW,
            WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
        };

        if hwnd_raw == 0 || OVERLAY_INTENTIONALLY_HIDDEN.load(Ordering::SeqCst) {
            return;
        }
        let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
        unsafe {
            let style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
            let proc_ptr = Self::overlay_wnd_proc as *const () as isize;
            let cur_proc = GetWindowLongPtrW(hwnd, GWLP_WNDPROC);
            let styles_bad = (ex & WS_EX_TOOLWINDOW.0) == 0
                || (ex & WS_EX_TOPMOST.0) == 0
                || (ex & WS_EX_APPWINDOW.0) != 0
                || (style & Self::overlay_strip_style_mask()) != 0
                || (style & WS_POPUP.0) == 0
                || (cur_proc != 0 && cur_proc != proc_ptr);
            if styles_bad {
                Self::configure_overlay_hwnd(hwnd_raw);
            }
            let needs_show = IsIconic(hwnd).as_bool() || !IsWindowVisible(hwnd).as_bool();
            if needs_show {
                let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            }
            // Skip redundant `SetWindowPos(HWND_TOPMOST)` when the overlay is already visible,
            // style-clean, and strictly inside the topmost Z-band (no non-topmost window sits
            // above it), avoiding periodic DWM Z-order recomposition churn during window drags.
            let already_topmost_band = if !styles_bad && !needs_show {
                match GetWindow(hwnd, GW_HWNDPREV) {
                    Ok(prev) if !prev.0.is_null() => {
                        let prev_ex = GetWindowLongPtrW(prev, GWL_EXSTYLE) as u32;
                        (prev_ex & WS_EX_TOPMOST.0) != 0
                    }
                    _ => true,
                }
            } else {
                false
            };
            if !already_topmost_band {
                let _ = SetWindowPos(
                    hwnd,
                    Some(HWND_TOPMOST),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
            }
        }
    }

    pub fn is_desktop_or_shell_class(class_name: &str) -> bool {
        matches!(
            class_name,
            "Progman"
                | "WorkerW"
                | "Shell_TrayWnd"
                | "Shell_SecondaryTrayWnd"
                | "Shell_Desktop"
                | "ApplicationManager_DesktopShellWindow"
                | "Windows.UI.Core.CoreWindow"
                | "Windows.UI.Input.InputSite.WindowClass"
                | "XamlExplorerHostIslandWindow"
                | "TopLevelWindowForOverflowXamlIsland"
                | "NotifyIconOverflowWindow"
                | "TaskListThumbnailWnd"
                | "EdgeUiInputWndClass"
                | "EdgeUiInputTopWndClass"
                | "DummyDWMListenerWindow"
                | "ForegroundStaging"
                | "DesktopWindowXamlSource"
                | "SysShadow"
                | "CEF-OSC-WIDGET"
        )
    }

    pub fn is_shell_or_overlay_process(process_name: &str, class_name: &str) -> bool {
        if process_name == "explorer.exe"
            && !matches!(class_name, "CabinetWClass" | "ExploreWClass")
        {
            return true;
        }
        matches!(
            process_name,
            "searchhost.exe"
                | "startmenuexperiencehost.exe"
                | "shellexperiencehost.exe"
                | "textinputhost.exe"
                | "widgets.exe"
                | "lockapp.exe"
                | "screenclippinghost.exe"
                | "wallpaper32.exe"
                | "wallpaper64.exe"
                | "lively.exe"
        )
    }

    #[cfg(target_os = "windows")]
    pub fn is_desktop_shell_foreground() -> bool {
        use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetForegroundWindow};

        unsafe {
            let fg = GetForegroundWindow();
            if fg.0.is_null() {
                return false;
            }
            let mut buf = [0u16; 64];
            let len = GetClassNameW(fg, &mut buf);
            if len <= 0 {
                return false;
            }
            let cls = String::from_utf16_lossy(&buf[..len as usize]);
            matches!(cls.as_str(), "Progman" | "WorkerW")
        }
    }

    /// Hides the window from every screen capture (BitBlt, Graphics Capture, screen sharing)
    /// while keeping it on the monitor (`WDA_EXCLUDEFROMCAPTURE`, Windows 10 2004+). The Liquid
    /// Glass lens needs this to capture the desktop BEHIND the island without capturing itself.
    #[cfg(target_os = "windows")]
    pub fn set_exclude_from_capture(hwnd_raw: isize, exclude: bool) -> bool {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE,
        };
        let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
        let affinity = if exclude { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE };
        unsafe { SetWindowDisplayAffinity(hwnd, affinity).is_ok() }
    }

    #[cfg(target_os = "windows")]
    pub fn apply_rounded_overlay_region(
        hwnd_raw: isize,
        width_px: i32,
        height_px: i32,
        radius_px: i32,
    ) {
        if width_px <= 0 || height_px <= 0 {
            Self::apply_overlay_region_boxes(hwnd_raw, &[]);
        } else {
            Self::apply_overlay_region_boxes(
                hwnd_raw,
                &[(0, 0, width_px, height_px, radius_px.max(0))],
            );
        }
    }

    /// Keeps the DWM-transparent WebView2 HWND unclipped (`HRGN = None`).
    ///
    /// Assigning a non-null GDI `HRGN` via `SetWindowRgn` on a `DwmEnableBlurBehindWindow`
    /// WebView2 overlay breaks DWM non-client suppression (painting a classic `WS_CAPTION`
    /// titlebar) and asynchronously clips the Chromium swapchain. Per-pixel hit pass-through
    /// is enforced dynamically via `WS_EX_TRANSPARENT | WS_EX_LAYERED` + `WM_NCHITTEST`.
    #[cfg(target_os = "windows")]
    pub fn apply_overlay_region_boxes(
        hwnd_raw: isize,
        _boxes: &[(i32, i32, i32, i32, i32)],
    ) -> bool {
        hwnd_raw != 0
    }

    /// Reads the live OS region type & bounding box of the overlay HWND via `GetWindowRgn` + `GetRgnBox`.
    #[cfg(target_os = "windows")]
    pub fn read_overlay_region_info(hwnd_raw: isize) -> OverlayRegionInfo {
        use windows::Win32::Foundation::{HWND, RECT};
        use windows::Win32::Graphics::Gdi::{
            CreateRectRgn, DeleteObject, GetRgnBox, GetWindowRgn, COMPLEXREGION, GDI_REGION_TYPE,
            NULLREGION, SIMPLEREGION,
        };

        if hwnd_raw == 0 {
            return OverlayRegionInfo {
                kind: "none",
                box_physical: None,
            };
        }
        let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
        unsafe {
            let hrgn = CreateRectRgn(0, 0, 0, 0);
            if hrgn.0.is_null() {
                return OverlayRegionInfo {
                    kind: "none",
                    box_physical: None,
                };
            }
            let rgn_type = GetWindowRgn(hwnd, hrgn);
            let mut rect = RECT::default();
            let got_box = GetRgnBox(hrgn, &mut rect) != GDI_REGION_TYPE(0);
            let _ = DeleteObject(hrgn.into());
            let kind = match rgn_type {
                t if t == SIMPLEREGION => "simple",
                t if t == NULLREGION => "null",
                t if t == COMPLEXREGION => "complex",
                _ => "none",
            };
            let box_physical = if got_box && kind != "none" && kind != "null" {
                Some((rect.left, rect.top, rect.right, rect.bottom))
            } else {
                None
            };
            OverlayRegionInfo { kind, box_physical }
        }
    }

    /// Requests a click-through (`WS_EX_TRANSPARENT | WS_EX_LAYERED`) style sync on the HWND UI thread.
    #[cfg(target_os = "windows")]
    pub fn post_overlay_click_through(hwnd_raw: isize, pass_through: bool) {
        Self::post_overlay_click_through_ex(hwnd_raw, pass_through, false);
    }

    /// Requests a click-through style sync on the HWND UI thread, optionally ensuring the native
    /// OLE `IDropTarget` is registered on WebView2's `Chrome_RenderWidgetHostHWND` before the
    /// next `ole32!DoDragDrop` hit-test tick.
    #[cfg(target_os = "windows")]
    pub fn post_overlay_click_through_ex(
        hwnd_raw: isize,
        pass_through: bool,
        ensure_ole_drop_target: bool,
    ) {
        use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::PostMessageW;

        const WM_SYNC_OVERLAY_HIT_TEST: u32 = 0x8000 + 0x58;
        let effective = pass_through && !OVERLAY_INPUT_ACTIVE.load(Ordering::Relaxed);
        OVERLAY_CLICK_THROUGH.store(effective, Ordering::SeqCst);
        if hwnd_raw == 0 {
            return;
        }
        let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
        unsafe {
            let _ = PostMessageW(
                Some(hwnd),
                WM_SYNC_OVERLAY_HIT_TEST,
                WPARAM(usize::from(effective)),
                LPARAM(isize::from(ensure_ole_drop_target)),
            );
        }
    }

    /// Ensures a native COM `IDropTarget` is registered on the Dynamic Island WebView2's
    /// `Chrome_RenderWidgetHostHWND` (and `Chrome_WidgetWin_1`) descendants.
    ///
    /// Because the Dynamic Island window is created hidden (`.visible(false)`), WebView2 can
    /// create or asynchronously revoke `Chrome_RenderWidgetHostHWND`'s drop target after `wry`'s
    /// one-shot `DragDropController::new` finishes `EnumChildWindows`. Without an `IDropTarget`
    /// on the leaf `Chrome_RenderWidgetHostHWND` owned by `msedgewebview2.exe`, `ole32!DoDragDrop`
    /// returns `DROPEFFECT_NONE` instead of invoking `Chrome_WidgetWin_0`. Must be called on the
    /// main STA UI thread.
    #[cfg(target_os = "windows")]
    pub fn ensure_overlay_ole_drop_target(top_hwnd_raw: isize) {
        if top_hwnd_raw == 0 {
            return;
        }
        overlay_ole_drop::ensure_registered(top_hwnd_raw);
    }

    /// Revokes and drops all native OLE drop targets registered by `ensure_overlay_ole_drop_target`.
    /// Called on `WM_NCDESTROY` on the main STA UI thread so OLE never retains dangling targets.
    #[cfg(target_os = "windows")]
    pub fn revoke_overlay_ole_drop_targets(top_hwnd_raw: isize) {
        overlay_ole_drop::revoke_all(top_hwnd_raw);
    }

    /// Reads current Win32 extended styles on the overlay HWND.
    #[cfg(target_os = "windows")]
    pub fn read_overlay_ex_styles(hwnd_raw: isize) -> OverlayExStyleInfo {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, GWL_EXSTYLE, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
            WS_EX_TOPMOST, WS_EX_TRANSPARENT,
        };

        if hwnd_raw == 0 {
            return OverlayExStyleInfo::default();
        }
        let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
        let raw = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) } as usize;
        let bits = raw as u32;
        OverlayExStyleInfo {
            layered: (bits & WS_EX_LAYERED.0) != 0,
            transparent: (bits & WS_EX_TRANSPARENT.0) != 0,
            topmost: (bits & WS_EX_TOPMOST.0) != 0,
            toolwindow: (bits & WS_EX_TOOLWINDOW.0) != 0,
            noactivate: (bits & WS_EX_NOACTIVATE.0) != 0,
            raw_ex_style: raw,
        }
    }

    /// Reads the live Win32 window bounding rectangle `(left, top, right, bottom)` in physical px.
    #[cfg(target_os = "windows")]
    pub fn get_window_physical_rect(hwnd_raw: isize) -> Option<(i32, i32, i32, i32)> {
        use windows::Win32::Foundation::{HWND, RECT};
        use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;

        if hwnd_raw == 0 {
            return None;
        }
        let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
        let mut rect = RECT::default();
        unsafe { GetWindowRect(hwnd, &mut rect).ok() }
            .map(|_| (rect.left, rect.top, rect.right, rect.bottom))
    }

    #[cfg(target_os = "windows")]
    pub fn get_cursor_physical_pos() -> Option<(i32, i32)> {
        use windows::Win32::Foundation::POINT;
        use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

        let mut pt = POINT::default();
        unsafe { GetCursorPos(&mut pt).ok() }.map(|_| (pt.x, pt.y))
    }

    #[cfg(target_os = "windows")]
    pub fn is_left_mouse_button_down() -> bool {
        use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};

        unsafe { (GetAsyncKeyState(i32::from(VK_LBUTTON.0)) as u16 & 0x8000) != 0 }
    }

    /// Returns the Win32 GUI thread ID owning the window under physical screen point `(x, y)`,
    /// or `0` if none. Used to identify the originating thread of an external drag-and-drop
    /// session even when the source window is not the foreground window.
    #[cfg(target_os = "windows")]
    pub fn window_thread_id_at_point(x: i32, y: i32) -> u32 {
        use windows::Win32::Foundation::POINT;
        use windows::Win32::UI::WindowsAndMessaging::{GetWindowThreadProcessId, WindowFromPoint};

        unsafe {
            let hwnd = WindowFromPoint(POINT { x, y });
            if hwnd.0.is_null() {
                0
            } else {
                GetWindowThreadProcessId(hwnd, None)
            }
        }
    }

    /// Detects whether an external Windows OLE drag-and-drop operation (`ole32!DoDragDrop`,
    /// e.g. dragging files from Windows Explorer or Desktop) is currently active.
    ///
    /// Inspects both the foreground GUI thread (`0`) and the originating drag window's thread
    /// (`source_thread_id`, if non-zero) so drags started from an unfocused Explorer or tool
    /// window are detected reliably. Explicitly returns `false` during window move/resize modal
    /// loops (`GUI_INMOVESIZE`) and ordinary non-OLE mouse captures (text selection, scrollbars)
    /// so those drags continue to pass through the overlay with zero DWM recomposition churn.
    #[cfg(target_os = "windows")]
    pub fn is_external_ole_drag_active(source_thread_id: u32) -> bool {
        use windows::core::w;
        use windows::Win32::UI::WindowsAndMessaging::{
            FindWindowW, GetClassNameW, GetGUIThreadInfo, IsWindowVisible, GUITHREADINFO,
            GUI_INMOVESIZE,
        };

        unsafe fn inspect_thread(tid: u32) -> Option<bool> {
            let mut gti = GUITHREADINFO {
                cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
                ..Default::default()
            };
            if GetGUIThreadInfo(tid, &mut gti).is_err() {
                return None;
            }
            if (gti.flags.0 & GUI_INMOVESIZE.0) != 0 || !gti.hwndMoveSize.0.is_null() {
                return Some(false);
            }
            if !gti.hwndCapture.0.is_null() {
                let mut buf = [0u16; 64];
                let len = GetClassNameW(gti.hwndCapture, &mut buf) as usize;
                if len > 0 {
                    let class_name = String::from_utf16_lossy(&buf[..len]);
                    if class_name.eq_ignore_ascii_case("CLIPBRDWNDCLASS") {
                        return Some(true);
                    }
                }
            }
            None
        }

        unsafe {
            if let Some(res) = inspect_thread(0) {
                return res;
            }
            if source_thread_id != 0 {
                if let Some(res) = inspect_thread(source_thread_id) {
                    return res;
                }
            }

            if let Ok(drag_img) = FindWindowW(w!("SysDragImage"), None) {
                if !drag_img.0.is_null() && IsWindowVisible(drag_img).as_bool() {
                    return true;
                }
            }
        }
        false
    }

    #[cfg(target_os = "windows")]
    pub fn is_hwnd_visible(hwnd_raw: isize) -> bool {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::IsWindowVisible;

        if hwnd_raw == 0 {
            return false;
        }
        unsafe { IsWindowVisible(HWND(hwnd_raw as *mut std::ffi::c_void)).as_bool() }
    }

    #[cfg(target_os = "windows")]
    pub fn hide_overlay_hwnd_now(hwnd_raw: isize) {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};

        if hwnd_raw != 0 {
            unsafe {
                let _ = ShowWindow(HWND(hwnd_raw as *mut std::ffi::c_void), SW_HIDE);
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn apply_rounded_overlay_region(
        _hwnd_raw: isize,
        _width_px: i32,
        _height_px: i32,
        _radius_px: i32,
    ) {
    }

    #[cfg(not(target_os = "windows"))]
    pub fn apply_overlay_region_boxes(
        _hwnd_raw: isize,
        _boxes: &[(i32, i32, i32, i32, i32)],
    ) -> bool {
        false
    }

    #[cfg(not(target_os = "windows"))]
    pub fn read_overlay_region_info(_hwnd_raw: isize) -> OverlayRegionInfo {
        OverlayRegionInfo {
            kind: "none",
            box_physical: None,
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn post_overlay_click_through(_hwnd_raw: isize, _pass_through: bool) {}

    #[cfg(not(target_os = "windows"))]
    pub fn post_overlay_click_through_ex(
        _hwnd_raw: isize,
        _pass_through: bool,
        _ensure_ole_drop_target: bool,
    ) {
    }

    #[cfg(not(target_os = "windows"))]
    pub fn ensure_overlay_ole_drop_target(_top_hwnd_raw: isize) {}

    #[cfg(not(target_os = "windows"))]
    pub fn revoke_overlay_ole_drop_targets(_top_hwnd_raw: isize) {}

    #[cfg(not(target_os = "windows"))]
    pub fn read_overlay_ex_styles(_hwnd_raw: isize) -> OverlayExStyleInfo {
        OverlayExStyleInfo::default()
    }

    #[cfg(not(target_os = "windows"))]
    pub fn get_window_physical_rect(_hwnd_raw: isize) -> Option<(i32, i32, i32, i32)> {
        None
    }

    #[cfg(not(target_os = "windows"))]
    pub fn get_cursor_physical_pos() -> Option<(i32, i32)> {
        None
    }

    #[cfg(not(target_os = "windows"))]
    pub fn is_left_mouse_button_down() -> bool {
        false
    }

    #[cfg(not(target_os = "windows"))]
    pub fn window_thread_id_at_point(_x: i32, _y: i32) -> u32 {
        0
    }

    #[cfg(not(target_os = "windows"))]
    pub fn is_external_ole_drag_active(_source_thread_id: u32) -> bool {
        false
    }

    #[cfg(not(target_os = "windows"))]
    pub fn is_hwnd_visible(_hwnd_raw: isize) -> bool {
        false
    }

    #[cfg(not(target_os = "windows"))]
    pub fn hide_overlay_hwnd_now(_hwnd_raw: isize) {}

    #[cfg(not(target_os = "windows"))]
    pub fn configure_overlay_hwnd(_hwnd_raw: isize) {}

    #[cfg(not(target_os = "windows"))]
    pub fn ensure_overlay_topmost(_hwnd_raw: isize) {}

    #[cfg(not(target_os = "windows"))]
    pub fn is_desktop_shell_foreground() -> bool {
        false
    }

    #[cfg(not(target_os = "windows"))]
    pub fn set_exclude_from_capture(_hwnd_raw: isize, _exclude: bool) -> bool {
        false
    }

    /// Temporarily toggles `WS_EX_NOACTIVATE` and focuses the overlay window so editable
    /// `<input>` fields inside Dynamic Island (e.g. To-do, city editor) receive keyboard input.
    #[cfg(target_os = "windows")]
    pub fn set_overlay_input_focus(hwnd_raw: isize, active: bool) {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetForegroundWindow, SetWindowLongPtrW, GWL_EXSTYLE,
            WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
        };

        OVERLAY_INPUT_ACTIVE.store(active, Ordering::Relaxed);
        let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let ct_bits = (windows::Win32::UI::WindowsAndMessaging::WS_EX_TRANSPARENT.0
                | windows::Win32::UI::WindowsAndMessaging::WS_EX_LAYERED.0) as isize;
            let next_ex = if active {
                OVERLAY_CLICK_THROUGH.store(false, Ordering::SeqCst);
                ((ex & !(WS_EX_APPWINDOW.0 as isize))
                    | (WS_EX_TOOLWINDOW.0 as isize)
                    | (WS_EX_TOPMOST.0 as isize))
                    & !(WS_EX_NOACTIVATE.0 as isize)
                    & !ct_bits
            } else {
                let mut v = (ex & !(WS_EX_APPWINDOW.0 as isize))
                    | (WS_EX_TOOLWINDOW.0 as isize)
                    | (WS_EX_TOPMOST.0 as isize)
                    | (WS_EX_NOACTIVATE.0 as isize);
                if OVERLAY_CLICK_THROUGH.load(Ordering::Relaxed) {
                    v |= ct_bits;
                } else {
                    v &= !ct_bits;
                }
                v
            };
            if next_ex != ex {
                let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex);
            }
            if active {
                let _ = SetForegroundWindow(hwnd);
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn set_overlay_input_focus(_hwnd_raw: isize, _active: bool) {}

    /// Launches an allowlisted Windows application, folder, or ms-settings: URI safely via ShellExecuteW.
    #[cfg(target_os = "windows")]
    pub fn launch_shell_target(target: &str) -> AppResult<()> {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let allowed_builtin = matches!(
            target,
            "explorer.exe" | "wt.exe" | "cmd.exe" | "notepad.exe" | "calc.exe" | "taskmgr.exe"
        );
        let lower = target.to_ascii_lowercase();
        let is_settings_uri = lower.starts_with("ms-settings:")
            || lower == "ms-screenclip:"
            || lower == "microsoft.windows.camera:";
        let is_apps_folder = target
            .get(..17)
            .filter(|p| p.eq_ignore_ascii_case("shell:appsfolder\\"))
            .and_then(|_| target.get(17..))
            .map(crate::platform::app_discovery::is_safe_aumid)
            .unwrap_or(false);
        let is_start_lnk = lower.ends_with(".lnk") && Path::new(target).is_file();
        let is_local_exe =
            lower.ends_with(".exe") && Path::new(target).is_absolute() && Path::new(target).is_file();

        if !allowed_builtin && !is_settings_uri && !is_apps_folder && !is_start_lnk && !is_local_exe {
            return Err(AppError::SecurityViolation(format!(
                "Target not permitted by launcher policy: {target}"
            )));
        }

        let op_w: Vec<u16> = OsStr::new("open").encode_wide().chain(Some(0)).collect();
        let file_w: Vec<u16> = OsStr::new(target).encode_wide().chain(Some(0)).collect();

        let hinst = unsafe {
            ShellExecuteW(
                None,
                PCWSTR(op_w.as_ptr()),
                PCWSTR(file_w.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        if (hinst.0 as isize) <= 32 {
            return Err(AppError::WindowsApi(format!(
                "ShellExecuteW failed to launch '{target}' (code {})",
                hinst.0 as isize
            )));
        }
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    pub fn launch_shell_target(_target: &str) -> AppResult<()> {
        Ok(())
    }

    /// Discovers installed Start Menu shortcuts (.lnk) safely without modifying files.
    pub fn discover_start_menu_apps(limit: usize) -> Vec<(String, String)> {
        let mut results = Vec::new();
        let roots = [
            std::env::var_os("APPDATA")
                .map(|p| Path::new(&p).join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar")),
            std::env::var_os("ProgramData")
                .map(|p| Path::new(&p).join(r"Microsoft\Windows\Start Menu\Programs")),
            std::env::var_os("APPDATA")
                .map(|p| Path::new(&p).join(r"Microsoft\Windows\Start Menu\Programs")),
        ];

        fn walk(dir: &Path, out: &mut Vec<(String, String)>, limit: usize) {
            if out.len() >= limit || !dir.is_dir() {
                return;
            }
            if let Ok(entries) = std::fs::read_dir(dir) {
                for entry in entries.flatten() {
                    if out.len() >= limit {
                        break;
                    }
                    let path = entry.path();
                    if path.is_dir() {
                        walk(&path, out, limit);
                    } else if path
                        .extension()
                        .and_then(|e| e.to_str())
                        .map(|e| e.eq_ignore_ascii_case("lnk"))
                        .unwrap_or(false)
                    {
                        if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                            if !stem.to_ascii_lowercase().contains("uninstall") {
                                out.push((stem.to_string(), path.to_string_lossy().to_string()));
                            }
                        }
                    }
                }
            }
        }

        for root in roots.into_iter().flatten() {
            walk(&root, &mut results, limit);
        }
        results.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
        results.dedup_by(|a, b| a.0.eq_ignore_ascii_case(&b.0));
        results
    }

    #[cfg(target_os = "windows")]
    pub fn broadcast_settings_change() {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows::Win32::Foundation::{LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{
            SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE,
        };

        let param: Vec<u16> = OsStr::new("ImmersiveColorSet")
            .encode_wide()
            .chain(Some(0))
            .collect();
        unsafe {
            let _ = SendMessageTimeoutW(
                HWND_BROADCAST,
                WM_SETTINGCHANGE,
                WPARAM(0),
                LPARAM(param.as_ptr() as isize),
                SMTO_ABORTIFHUNG,
                250,
                None,
            );
            // WM_DWMCOLORIZATIONCOLORCHANGED = 0x0320
            let _ = SendMessageTimeoutW(
                HWND_BROADCAST,
                0x0320,
                WPARAM(0),
                LPARAM(0),
                SMTO_ABORTIFHUNG,
                250,
                None,
            );
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn broadcast_settings_change() {}

    #[cfg(target_os = "windows")]
    pub fn restore_and_focus_hwnd(hwnd_raw: isize) {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            IsIconic, SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOW,
        };

        let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
        unsafe {
            if IsIconic(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            } else {
                let _ = ShowWindow(hwnd, SW_SHOW);
            }
            let _ = SetForegroundWindow(hwnd);
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn restore_and_focus_hwnd(_hwnd_raw: isize) {}

    /// Opens a file with its default handler, or reveals it selected in Explorer.
    #[cfg(target_os = "windows")]
    pub fn shell_open_path(path: &std::path::Path, reveal: bool) -> AppResult<()> {
        use std::os::windows::ffi::OsStrExt;
        use windows::core::{w, PCWSTR};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let to_wide = |s: &std::ffi::OsStr| -> Vec<u16> { s.encode_wide().chain(Some(0)).collect() };
        let result = unsafe {
            if reveal {
                let mut arg = std::ffi::OsString::from("/select,\"");
                arg.push(path.as_os_str());
                arg.push("\"");
                let arg_w = to_wide(&arg);
                ShellExecuteW(None, w!("open"), w!("explorer.exe"), PCWSTR(arg_w.as_ptr()), PCWSTR::null(), SW_SHOWNORMAL)
            } else {
                let file_w = to_wide(path.as_os_str());
                ShellExecuteW(None, w!("open"), PCWSTR(file_w.as_ptr()), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL)
            }
        };
        // ShellExecute returns a value > 32 on success.
        if result.0 as isize > 32 {
            Ok(())
        } else {
            Err(AppError::WindowsApi(format!("ShellExecute failed ({})", result.0 as isize)))
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn shell_open_path(_path: &std::path::Path, _reveal: bool) -> AppResult<()> {
        Ok(())
    }

    /// Optional opt-in instance identifier used solely in debug builds (`WINTHEME_DEBUG_INSTANCE_ID`)
    /// so an isolated debug process can run alongside a release instance without colliding on the
    /// single-instance mutex, data directory, tray icon, startup registry, or global hotkeys.
    /// Compiled out completely in release builds.
    pub fn debug_instance_id() -> Option<String> {
        #[cfg(debug_assertions)]
        {
            let raw = std::env::var("WINTHEME_DEBUG_INSTANCE_ID").ok()?;
            Self::sanitize_debug_instance_id(&raw)
        }
        #[cfg(not(debug_assertions))]
        {
            None
        }
    }

    pub fn sanitize_debug_instance_id(raw: &str) -> Option<String> {
        let clean: String = raw
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .take(32)
            .collect();
        if clean.is_empty() {
            None
        } else {
            Some(clean)
        }
    }

    pub fn single_instance_names(debug_id: Option<&str>) -> (String, String) {
        match debug_id {
            Some(id) => (
                format!("Local\\WinThemeStudio_SingleInstance_Mutex_v1_debug_{id}"),
                format!("Local\\WinThemeStudio_ShowMain_Event_v1_debug_{id}"),
            ),
            None => (
                "Local\\WinThemeStudio_SingleInstance_Mutex_v1".to_string(),
                "Local\\WinThemeStudio_ShowMain_Event_v1".to_string(),
            ),
        }
    }

    #[cfg(target_os = "windows")]
    pub fn acquire_single_instance() -> Option<SingleInstanceGuard> {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS};
        use windows::Win32::System::Threading::{
            CreateEventW, CreateMutexW, OpenEventW, SetEvent, EVENT_MODIFY_STATE,
        };

        let debug_id = Self::debug_instance_id();
        let (mutex_str, event_str) = Self::single_instance_names(debug_id.as_deref());
        let mutex_name: Vec<u16> = OsStr::new(&mutex_str)
            .encode_wide()
            .chain(Some(0))
            .collect();
        let event_name: Vec<u16> = OsStr::new(&event_str)
            .encode_wide()
            .chain(Some(0))
            .collect();

        unsafe {
            let mutex = CreateMutexW(None, false, PCWSTR(mutex_name.as_ptr())).ok()?;
            if GetLastError() == ERROR_ALREADY_EXISTS {
                if let Ok(ev) = OpenEventW(EVENT_MODIFY_STATE, false, PCWSTR(event_name.as_ptr())) {
                    let _ = SetEvent(ev);
                    let _ = CloseHandle(ev);
                }
                let _ = CloseHandle(mutex);
                return None;
            }

            let event = match CreateEventW(None, false, false, PCWSTR(event_name.as_ptr())) {
                Ok(ev) => ev,
                Err(_) => {
                    let _ = CloseHandle(mutex);
                    return Some(SingleInstanceGuard {
                        mutex_handle: mutex.0 as isize,
                        event_handle: 0,
                    });
                }
            };

            Some(SingleInstanceGuard {
                mutex_handle: mutex.0 as isize,
                event_handle: event.0 as isize,
            })
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn acquire_single_instance() -> Option<SingleInstanceGuard> {
        Some(SingleInstanceGuard::default())
    }

    /// Returns true if a window rect covers the entire physical monitor rect (allowing +/- 2px
    /// border tolerance used by borderless-fullscreen apps and games).
    pub fn rect_covers_monitor(win: (i32, i32, i32, i32), mon: (i32, i32, i32, i32)) -> bool {
        let (wl, wt, wr, wb) = win;
        let (ml, mt, mr, mb) = mon;
        if mr <= ml || mb <= mt || wr <= wl || wb <= wt {
            return false;
        }
        const TOL: i32 = 2;
        wl <= ml + TOL && wt <= mt + TOL && wr >= mr - TOL && wb >= mb - TOL
    }

    /// Returns true if a visible, non-shell window currently covers `mon_rect`
    /// fullscreen (e.g. YouTube fullscreen, VLC, games), ignoring WinTheme Studio itself.
    ///
    /// First checks the foreground window; if the user is focused on another monitor in a
    /// multi-monitor setup, walks the Z-order on `mon_rect` so a fullscreen video or game still
    /// running on `mon_rect` is not uncovered when the user clicks another screen.
    #[cfg(target_os = "windows")]
    pub fn is_foreground_fullscreen_on_monitor(mon_rect: (i32, i32, i32, i32)) -> bool {
        use windows::Win32::Foundation::{HWND, RECT};
        use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
        use windows::Win32::Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        };
        use windows::Win32::System::Threading::GetCurrentProcessId;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetClassNameW, GetForegroundWindow, GetLayeredWindowAttributes, GetTopWindow,
            GetWindow, GetWindowLongW, GetWindowRect, GetWindowThreadProcessId, IsIconic,
            IsWindowVisible, GWL_EXSTYLE, GW_HWNDNEXT, LWA_ALPHA, WS_EX_LAYERED,
            WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
        };

        unsafe fn is_hidden_or_shell(hwnd: HWND, own_pid: u32) -> bool {
            if hwnd.0.is_null() || !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                return true;
            }
            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 || pid == own_pid {
                return true;
            }
            let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
            if ex & WS_EX_TRANSPARENT.0 != 0 {
                return true;
            }
            if ex & WS_EX_LAYERED.0 != 0 {
                let mut alpha: u8 = 255;
                let mut lwa_flags = windows::Win32::UI::WindowsAndMessaging::LAYERED_WINDOW_ATTRIBUTES_FLAGS(0);
                if GetLayeredWindowAttributes(hwnd, None, Some(&mut alpha), Some(&mut lwa_flags))
                    .is_ok()
                    && (lwa_flags.0 & LWA_ALPHA.0 != 0)
                    && alpha == 0
                {
                    return true;
                }
            }
            let mut cloaked: u32 = 0;
            if DwmGetWindowAttribute(
                hwnd,
                DWMWA_CLOAKED,
                &mut cloaked as *mut u32 as *mut std::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            )
            .is_ok()
                && cloaked != 0
            {
                return true;
            }
            let mut class_buf = [0u16; 128];
            let len = GetClassNameW(hwnd, &mut class_buf);
            if len > 0 {
                let class_name = String::from_utf16_lossy(&class_buf[..len as usize]);
                if Win32Platform::is_desktop_or_shell_class(&class_name) {
                    return true;
                }
            }
            false
        }

        unsafe {
            let own_pid = GetCurrentProcessId();
            let fg = GetForegroundWindow();
            if !is_hidden_or_shell(fg, own_pid) {
                let mut rect = RECT::default();
                if GetWindowRect(fg, &mut rect).is_ok() {
                    let wr = (rect.left, rect.top, rect.right, rect.bottom);
                    if Self::rect_covers_monitor(wr, mon_rect) {
                        return true;
                    }
                    // If the foreground window is already on `mon_rect` (and not fullscreen),
                    // the user is interacting with a normal window on this monitor.
                    let hmon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
                    let mut info = MONITORINFO {
                        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                        ..Default::default()
                    };
                    if !hmon.0.is_null() && GetMonitorInfoW(hmon, &mut info).as_bool() {
                        let r = info.rcMonitor;
                        if (r.left, r.top, r.right, r.bottom) == mon_rect {
                            return false;
                        }
                    }
                }
            }

            // Foreground is on another monitor (or shell/own): inspect the topmost real window on `mon_rect`.
            let mon_area = (i64::from(mon_rect.2 - mon_rect.0).max(1))
                * (i64::from(mon_rect.3 - mon_rect.1).max(1));
            let mut w = GetTopWindow(None).unwrap_or_default();
            let mut guard = 0;
            while !w.0.is_null() && guard < 256 {
                guard += 1;
                let next = GetWindow(w, GW_HWNDNEXT).unwrap_or_default();
                if is_hidden_or_shell(w, own_pid) {
                    w = next;
                    continue;
                }
                let ex = GetWindowLongW(w, GWL_EXSTYLE) as u32;
                if ex & (WS_EX_TOOLWINDOW.0 | WS_EX_TRANSPARENT.0 | WS_EX_NOACTIVATE.0) != 0 {
                    w = next;
                    continue;
                }
                let mut rect = RECT::default();
                if GetWindowRect(w, &mut rect).is_ok() {
                    let wr = (rect.left, rect.top, rect.right, rect.bottom);
                    if Self::rect_covers_monitor(wr, mon_rect) {
                        return true;
                    }
                    let iw = (i64::from(wr.2.min(mon_rect.2)) - i64::from(wr.0.max(mon_rect.0))).max(0);
                    let ih = (i64::from(wr.3.min(mon_rect.3)) - i64::from(wr.1.max(mon_rect.1))).max(0);
                    if (iw * ih) as f64 / (mon_area as f64) >= 0.5 {
                        return false;
                    }
                }
                w = next;
            }
            false
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn is_foreground_fullscreen_on_monitor(_mon_rect: (i32, i32, i32, i32)) -> bool {
        false
    }

    pub fn find_matching_monitor_index(
        fg_mon: (i32, i32, i32, i32),
        monitors: &[(i32, i32, i32, i32)],
    ) -> Option<usize> {
        monitors.iter().position(|&m| m == fg_mon)
    }

    /// Returns the monitor index of the current foreground window (ignoring our own overlay
    /// window so interacting with the Dynamic Island never causes it to jump away).
    #[cfg(target_os = "windows")]
    pub fn active_foreground_monitor_index(
        monitors: &[(i32, i32, i32, i32)],
        own_overlay_hwnd: isize,
    ) -> Option<usize> {
        use windows::Win32::Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        };
        use windows::Win32::UI::WindowsAndMessaging::{
            GetClassNameW, GetForegroundWindow, IsIconic, IsWindowVisible,
        };

        if monitors.len() <= 1 {
            return None;
        }
        unsafe {
            let fg = GetForegroundWindow();
            if fg.0.is_null()
                || (own_overlay_hwnd != 0 && fg.0 as isize == own_overlay_hwnd)
                || !IsWindowVisible(fg).as_bool()
                || IsIconic(fg).as_bool()
            {
                return None;
            }
            let mut class_buf = [0u16; 64];
            let len = GetClassNameW(fg, &mut class_buf);
            if len > 0 {
                let class_name = String::from_utf16_lossy(&class_buf[..len as usize]);
                // Clicking empty desktop focuses Progman/WorkerW which belongs to the primary
                // monitor in Windows; ignore it so the island stays on its current monitor.
                if matches!(class_name.as_str(), "Progman" | "WorkerW") {
                    return None;
                }
            }
            let hmon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
            if hmon.0.is_null() {
                return None;
            }
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if GetMonitorInfoW(hmon, &mut info).as_bool() {
                let r = info.rcMonitor;
                Self::find_matching_monitor_index((r.left, r.top, r.right, r.bottom), monitors)
            } else {
                None
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn active_foreground_monitor_index(
        _monitors: &[(i32, i32, i32, i32)],
        _own_overlay_hwnd: isize,
    ) -> Option<usize> {
        None
    }
}

#[derive(Default)]
pub struct SingleInstanceGuard {
    mutex_handle: isize,
    event_handle: isize,
}

impl SingleInstanceGuard {
    #[cfg(target_os = "windows")]
    pub fn spawn_wake_listener<F>(&self, on_wake: F)
    where
        F: Fn() + Send + 'static,
    {
        let ev_raw = self.event_handle;
        if ev_raw == 0 {
            return;
        }
        std::thread::Builder::new()
            .name("single-instance-wake".into())
            .spawn(move || {
                use windows::Win32::Foundation::{HANDLE, WAIT_OBJECT_0};
                use windows::Win32::System::Threading::{WaitForSingleObject, INFINITE};

                let ev = HANDLE(ev_raw as *mut std::ffi::c_void);
                loop {
                    let status = unsafe { WaitForSingleObject(ev, INFINITE) };
                    if status == WAIT_OBJECT_0 {
                        on_wake();
                    } else {
                        break;
                    }
                }
            })
            .ok();
    }

    #[cfg(not(target_os = "windows"))]
    pub fn spawn_wake_listener<F>(&self, _on_wake: F)
    where
        F: Fn() + Send + 'static,
    {
    }
}

impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        #[cfg(target_os = "windows")]
        unsafe {
            use windows::Win32::Foundation::{CloseHandle, HANDLE};
            if self.event_handle != 0 {
                let _ = CloseHandle(HANDLE(self.event_handle as *mut std::ffi::c_void));
            }
            if self.mutex_handle != 0 {
                let _ = CloseHandle(HANDLE(self.mutex_handle as *mut std::ffi::c_void));
            }
        }
    }
}

#[cfg(target_os = "windows")]
mod overlay_ole_drop {
    use std::cell::RefCell;
    use std::ffi::c_void;
    use std::ptr;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

    use windows::core::{w, BOOL, GUID, HRESULT, IUnknown, IUnknown_Vtbl, Interface};
    use windows::Win32::Foundation::{
        DRAGDROP_E_INVALIDHWND, E_NOINTERFACE, E_POINTER, HWND, LPARAM, POINT, POINTL, S_OK,
    };
    use windows::Win32::Graphics::Gdi::ScreenToClient;
    use windows::Win32::System::Com::{
        CoTaskMemFree, DVASPECT_CONTENT, FORMATETC, IDataObject, TYMED_HGLOBAL,
    };
    use windows::Win32::System::Ole::{
        CF_HDROP, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_NONE, IDropTarget, IDropTarget_Vtbl,
        RegisterDragDrop, ReleaseStgMedium, RevokeDragDrop,
    };
    use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
    use windows::Win32::UI::Shell::{
        DragQueryFileW, HDROP, IShellItemArray, SHCreateShellItemArrayFromDataObject,
        SIGDN_FILESYSPATH,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumChildWindows, GetClassNameW, GetPropW, IsChild,
    };

    use super::OverlayDragDropEvent;

    thread_local! {
        static REGISTERED_TARGETS: RefCell<Vec<(isize, IDropTarget)>> = const { RefCell::new(Vec::new()) };
    }

    #[repr(C)]
    struct IslandOleDropTargetCom {
        vtable: &'static IDropTarget_Vtbl,
        ref_count: AtomicU32,
        top_hwnd: HWND,
        enter_is_valid: AtomicBool,
        cursor_effect: AtomicU32,
    }

    static DROP_TARGET_VTBL: IDropTarget_Vtbl = IDropTarget_Vtbl {
        base__: IUnknown_Vtbl {
            QueryInterface: query_interface,
            AddRef: add_ref,
            Release: release,
        },
        DragEnter: drag_enter,
        DragOver: drag_over,
        DragLeave: drag_leave,
        Drop: drop_files,
    };

    pub(crate) fn new_drop_target(top_hwnd: HWND) -> IDropTarget {
        let boxed = Box::new(IslandOleDropTargetCom {
            vtable: &DROP_TARGET_VTBL,
            ref_count: AtomicU32::new(1),
            top_hwnd,
            enter_is_valid: AtomicBool::new(false),
            cursor_effect: AtomicU32::new(DROPEFFECT_NONE.0),
        });
        unsafe { IDropTarget::from_raw(Box::into_raw(boxed) as *mut c_void) }
    }

    unsafe extern "system" fn query_interface(
        this: *mut c_void,
        iid: *const GUID,
        interface: *mut *mut c_void,
    ) -> HRESULT {
        if interface.is_null() {
            return E_POINTER;
        }
        *interface = ptr::null_mut();
        if iid.is_null() || this.is_null() {
            return E_NOINTERFACE;
        }
        let target_iid = *iid;
        if target_iid == IUnknown::IID || target_iid == IDropTarget::IID {
            add_ref(this);
            *interface = this;
            S_OK
        } else {
            E_NOINTERFACE
        }
    }

    unsafe extern "system" fn add_ref(this: *mut c_void) -> u32 {
        let obj = &*(this as *const IslandOleDropTargetCom);
        obj.ref_count.fetch_add(1, Ordering::Relaxed) + 1
    }

    unsafe extern "system" fn release(this: *mut c_void) -> u32 {
        let obj = &*(this as *const IslandOleDropTargetCom);
        let prev = obj.ref_count.fetch_sub(1, Ordering::Release);
        if prev == 1 {
            std::sync::atomic::fence(Ordering::Acquire);
            drop(Box::from_raw(this as *mut IslandOleDropTargetCom));
            0
        } else {
            prev.saturating_sub(1)
        }
    }

    unsafe fn extract_paths_from_data_object(data_obj_raw: *mut c_void) -> Vec<String> {
        if data_obj_raw.is_null() {
            return Vec::new();
        }
        let data_obj = std::mem::ManuallyDrop::new(IDataObject::from_raw(data_obj_raw));
        let mut paths = Vec::new();

        let drop_format = FORMATETC {
            cfFormat: CF_HDROP.0,
            ptd: ptr::null_mut(),
            dwAspect: DVASPECT_CONTENT.0,
            lindex: -1,
            tymed: TYMED_HGLOBAL.0 as u32,
        };

        if let Ok(mut medium) = data_obj.GetData(&drop_format) {
            let hdrop = HDROP(medium.u.hGlobal.0 as _);
            let count = DragQueryFileW(hdrop, 0xFFFF_FFFF, None);
            for i in 0..count {
                let len = DragQueryFileW(hdrop, i, None) as usize;
                if len == 0 {
                    continue;
                }
                let mut buf = vec![0u16; len + 1];
                let copied = DragQueryFileW(hdrop, i, Some(&mut buf)) as usize;
                if copied > 0 {
                    paths.push(String::from_utf16_lossy(&buf[..copied]));
                }
            }
            ReleaseStgMedium(&mut medium);
            return paths;
        }

        // Fallback for paths >= MAX_PATH (260 chars), where Explorer provides IShellItemArray.
        if let Ok(items) =
            SHCreateShellItemArrayFromDataObject::<&IDataObject, IShellItemArray>(&*data_obj)
        {
            let count = items.GetCount().unwrap_or(0);
            for i in 0..count {
                let Ok(item) = items.GetItemAt(i) else {
                    continue;
                };
                let Ok(name) = item.GetDisplayName(SIGDN_FILESYSPATH) else {
                    continue;
                };
                if let Ok(s) = name.to_string() {
                    if !s.is_empty() {
                        paths.push(s);
                    }
                }
                CoTaskMemFree(Some(name.0 as *const c_void));
            }
        }
        paths
    }

    unsafe fn client_pos(top_hwnd: HWND, pt: POINTL) -> (f64, f64) {
        let mut p = POINT { x: pt.x, y: pt.y };
        let _ = ScreenToClient(top_hwnd, &mut p);
        (p.x as f64, p.y as f64)
    }

    unsafe extern "system" fn drag_enter(
        this: *mut c_void,
        p_data_obj: *mut c_void,
        _grf_key_state: MODIFIERKEYS_FLAGS,
        pt: POINTL,
        pdw_effect: *mut DROPEFFECT,
    ) -> HRESULT {
        let obj = &*(this as *const IslandOleDropTargetCom);
        obj.enter_is_valid.store(false, Ordering::SeqCst);
        obj.cursor_effect
            .store(DROPEFFECT_NONE.0, Ordering::SeqCst);

        let paths = extract_paths_from_data_object(p_data_obj);
        if paths.is_empty() {
            if !pdw_effect.is_null() {
                *pdw_effect = DROPEFFECT_NONE;
            }
            return S_OK;
        }

        obj.enter_is_valid.store(true, Ordering::SeqCst);
        obj.cursor_effect
            .store(DROPEFFECT_COPY.0, Ordering::SeqCst);
        if !pdw_effect.is_null() {
            *pdw_effect = DROPEFFECT_COPY;
        }
        let (x, y) = client_pos(obj.top_hwnd, pt);
        crate::windows::dynamic_window_manager::on_native_drag_drop_event(
            OverlayDragDropEvent::Enter { paths, x, y },
        );
        S_OK
    }

    unsafe extern "system" fn drag_over(
        this: *mut c_void,
        _grf_key_state: MODIFIERKEYS_FLAGS,
        pt: POINTL,
        pdw_effect: *mut DROPEFFECT,
    ) -> HRESULT {
        let obj = &*(this as *const IslandOleDropTargetCom);
        if obj.enter_is_valid.load(Ordering::SeqCst) {
            let (x, y) = client_pos(obj.top_hwnd, pt);
            crate::windows::dynamic_window_manager::on_native_drag_drop_event(
                OverlayDragDropEvent::Over { x, y },
            );
            if !pdw_effect.is_null() {
                *pdw_effect = DROPEFFECT(obj.cursor_effect.load(Ordering::SeqCst));
            }
        } else if !pdw_effect.is_null() {
            *pdw_effect = DROPEFFECT_NONE;
        }
        S_OK
    }

    unsafe extern "system" fn drag_leave(this: *mut c_void) -> HRESULT {
        let obj = &*(this as *const IslandOleDropTargetCom);
        obj.cursor_effect
            .store(DROPEFFECT_NONE.0, Ordering::SeqCst);
        if obj.enter_is_valid.swap(false, Ordering::SeqCst) {
            crate::windows::dynamic_window_manager::on_native_drag_drop_event(
                OverlayDragDropEvent::Leave,
            );
        }
        S_OK
    }

    unsafe extern "system" fn drop_files(
        this: *mut c_void,
        p_data_obj: *mut c_void,
        _grf_key_state: MODIFIERKEYS_FLAGS,
        pt: POINTL,
        pdw_effect: *mut DROPEFFECT,
    ) -> HRESULT {
        let obj = &*(this as *const IslandOleDropTargetCom);
        obj.cursor_effect
            .store(DROPEFFECT_NONE.0, Ordering::SeqCst);
        if obj.enter_is_valid.swap(false, Ordering::SeqCst) {
            let paths = extract_paths_from_data_object(p_data_obj);
            if !paths.is_empty() {
                if !pdw_effect.is_null() {
                    *pdw_effect = DROPEFFECT_COPY;
                }
                let (x, y) = client_pos(obj.top_hwnd, pt);
                crate::windows::dynamic_window_manager::on_native_drag_drop_event(
                    OverlayDragDropEvent::Drop { paths, x, y },
                );
                return S_OK;
            }
            crate::windows::dynamic_window_manager::on_native_drag_drop_event(
                OverlayDragDropEvent::Leave,
            );
        }
        if !pdw_effect.is_null() {
            *pdw_effect = DROPEFFECT_NONE;
        }
        S_OK
    }

    unsafe extern "system" fn collect_webview_drop_children(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let out = &mut *(lparam.0 as *mut Vec<HWND>);
        let mut buf = [0u16; 64];
        let len = GetClassNameW(hwnd, &mut buf) as usize;
        if len > 0 {
            let cls = String::from_utf16_lossy(&buf[..len]);
            if cls == "Chrome_RenderWidgetHostHWND" || cls == "Chrome_WidgetWin_1" {
                out.push(hwnd);
            }
        }
        BOOL(1)
    }

    pub fn ensure_registered(top_hwnd_raw: isize) {
        let top_hwnd = HWND(top_hwnd_raw as *mut c_void);
        let mut candidates: Vec<HWND> = Vec::new();
        unsafe {
            let _ = EnumChildWindows(
                Some(top_hwnd),
                Some(collect_webview_drop_children),
                LPARAM(&mut candidates as *mut Vec<HWND> as isize),
            );
        }
        if candidates.is_empty() {
            return;
        }

        REGISTERED_TARGETS.with(|slot| {
            let mut list = slot.borrow_mut();
            list.retain(|(h, _)| unsafe { IsChild(top_hwnd, HWND(*h as *mut c_void)).as_bool() });

            for child in candidates {
                let child_raw = child.0 as isize;
                let has_ole_prop = unsafe {
                    !GetPropW(child, w!("OleDropTargetInterface")).is_invalid()
                };
                let already_ours = list.iter().any(|(h, _)| *h == child_raw);
                if already_ours && has_ole_prop {
                    continue;
                }
                if already_ours {
                    list.retain(|(h, _)| *h != child_raw);
                }
                let revoke_res = unsafe { RevokeDragDrop(child) };
                if revoke_res == Err(DRAGDROP_E_INVALIDHWND.into()) {
                    continue;
                }
                let target = new_drop_target(top_hwnd);
                if unsafe { RegisterDragDrop(child, &target) }.is_ok() {
                    tracing::debug!(
                        target: "dynamic_window_manager",
                        child_hwnd = format!("0x{:X}", child_raw),
                        "registered native IslandOleDropTarget on WebView2 child HWND"
                    );
                    list.push((child_raw, target));
                }
            }
        });
    }

    pub fn revoke_all(top_hwnd_raw: isize) {
        let top_hwnd = HWND(top_hwnd_raw as *mut c_void);
        REGISTERED_TARGETS.with(|slot| {
            let mut list = slot.borrow_mut();
            for (h, _) in list.drain(..) {
                let child = HWND(h as *mut c_void);
                if top_hwnd_raw == 0 || unsafe { IsChild(top_hwnd, child).as_bool() } {
                    let _ = unsafe { RevokeDragDrop(child) };
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::Win32Platform;

    #[test]
    fn rect_covers_monitor_handles_exact_borderless_and_partial_windows() {
        let mon = (0, 0, 1920, 1080);
        assert!(Win32Platform::rect_covers_monitor((0, 0, 1920, 1080), mon));
        assert!(Win32Platform::rect_covers_monitor((-1, 0, 1921, 1080), mon));
        assert!(Win32Platform::rect_covers_monitor((2, 2, 1918, 1078), mon));
        // Normal maximized window stops above taskbar (e.g. 1032 or 1040 + 8px frame = 1048)
        assert!(!Win32Platform::rect_covers_monitor((-7, -7, 1927, 1048), mon));
        // Secondary monitor fullscreen window does not cover primary monitor
        assert!(!Win32Platform::rect_covers_monitor((1920, 0, 3840, 1080), mon));
        // Degenerate rects are rejected
        assert!(!Win32Platform::rect_covers_monitor((0, 0, 0, 0), mon));
    }

    #[test]
    fn find_matching_monitor_index_locates_active_display() {
        let monitors = vec![(0, 0, 1920, 1080), (1920, 0, 4480, 1440)];
        assert_eq!(
            Win32Platform::find_matching_monitor_index((1920, 0, 4480, 1440), &monitors),
            Some(1)
        );
        assert_eq!(
            Win32Platform::find_matching_monitor_index((0, 0, 1920, 1080), &monitors),
            Some(0)
        );
        assert_eq!(
            Win32Platform::find_matching_monitor_index((-1920, 0, 0, 1080), &monitors),
            None
        );
    }

    #[test]
    fn filters_desktop_shell_and_overlay_hosts() {
        assert!(Win32Platform::is_desktop_or_shell_class("Progman"));
        assert!(Win32Platform::is_desktop_or_shell_class("WorkerW"));
        assert!(Win32Platform::is_desktop_or_shell_class("CEF-OSC-WIDGET"));
        assert!(!Win32Platform::is_desktop_or_shell_class("Chrome_WidgetWin_1"));

        assert!(Win32Platform::is_shell_or_overlay_process("explorer.exe", "WorkerW"));
        assert!(!Win32Platform::is_shell_or_overlay_process("explorer.exe", "CabinetWClass"));
        assert!(Win32Platform::is_shell_or_overlay_process("searchhost.exe", "Windows.UI.Core.CoreWindow"));
        assert!(Win32Platform::is_shell_or_overlay_process("wallpaper64.exe", "WPClass"));
        assert!(!Win32Platform::is_shell_or_overlay_process("chrome.exe", "Chrome_WidgetWin_1"));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn sanitize_overlay_style_strips_caption_sysmenu_and_sets_popup() {
        use windows::Win32::UI::WindowsAndMessaging::{
            WS_BORDER, WS_CAPTION, WS_CLIPSIBLINGS, WS_DLGFRAME, WS_MAXIMIZEBOX, WS_MINIMIZEBOX,
            WS_POPUP, WS_SYSMENU, WS_THICKFRAME, WS_VISIBLE,
        };
        let dirty = (WS_CAPTION.0
            | WS_SYSMENU.0
            | WS_THICKFRAME.0
            | WS_MINIMIZEBOX.0
            | WS_MAXIMIZEBOX.0
            | WS_BORDER.0
            | WS_DLGFRAME.0
            | WS_CLIPSIBLINGS.0
            | WS_VISIBLE.0) as isize;
        let sanitized = Win32Platform::sanitize_overlay_style(dirty) as u32;
        assert_eq!(sanitized & WS_CAPTION.0, 0);
        assert_eq!(sanitized & WS_SYSMENU.0, 0);
        assert_eq!(sanitized & WS_THICKFRAME.0, 0);
        assert_eq!(sanitized & WS_MINIMIZEBOX.0, 0);
        assert_eq!(sanitized & WS_MAXIMIZEBOX.0, 0);
        assert_eq!(sanitized & WS_BORDER.0, 0);
        assert_eq!(sanitized & WS_DLGFRAME.0, 0);
        assert_ne!(sanitized & WS_POPUP.0, 0);
        assert_ne!(sanitized & WS_CLIPSIBLINGS.0, 0);
        assert_ne!(sanitized & WS_VISIBLE.0, 0);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn island_ole_drop_target_com_query_interface_and_refcount_lifecycle() {
        use windows::core::{IUnknown, Interface};
        use windows::Win32::Foundation::HWND;
        use windows::Win32::System::Ole::IDropTarget;

        let target: IDropTarget = super::overlay_ole_drop::new_drop_target(HWND(std::ptr::null_mut()));
        let cloned: IDropTarget = target.clone();
        let unk: IUnknown = target.cast().expect("IDropTarget must QI to IUnknown");
        let back: IDropTarget = unk.cast().expect("IUnknown must QI back to IDropTarget");
        drop(back);
        drop(unk);
        drop(cloned);
        drop(target);
    }
}
