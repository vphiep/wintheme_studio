use std::path::Path;

use crate::errors::{AppError, AppResult};
use crate::models::settings::{CurrentAppearanceSnapshot, ThemeMode, WindowsVersionInfo};
use crate::platform::registry::RegistryPlatform;

const PERSONALIZE_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";
const DWM_KEY: &str = r"Software\Microsoft\Windows\DWM";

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

    /// Preserves tao/WebView2 per-pixel alpha composition while hiding overlay from Alt-Tab
    /// and disabling DWM native border outline without overwriting DWM blur-behind transparency.
    #[cfg(target_os = "windows")]
    pub fn configure_overlay_hwnd(hwnd_raw: isize) {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::Graphics::Dwm::{
            DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE,
            DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
        };
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        };

        let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
        let corner = DWMWCP_DONOTROUND.0;
        let no_border = DWMWA_COLOR_NONE;
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let next_ex = ex | (WS_EX_TOOLWINDOW.0 as isize) | (WS_EX_NOACTIVATE.0 as isize);
            if next_ex != ex {
                let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex);
            }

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
        _width_px: i32,
        _height_px: i32,
        _radius_px: i32,
    ) {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::Graphics::Gdi::SetWindowRgn;

        let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
        unsafe {
            let _ = SetWindowRgn(hwnd, None, true);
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
    pub fn configure_overlay_hwnd(_hwnd_raw: isize) {}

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
            WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        };

        let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let next_ex = if active {
                (ex | (WS_EX_TOOLWINDOW.0 as isize)) & !(WS_EX_NOACTIVATE.0 as isize)
            } else {
                ex | (WS_EX_TOOLWINDOW.0 as isize) | (WS_EX_NOACTIVATE.0 as isize)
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
        let is_settings_uri = target.starts_with("ms-settings:");
        let is_start_lnk = lower.ends_with(".lnk") && Path::new(target).is_file();
        let is_local_exe =
            lower.ends_with(".exe") && Path::new(target).is_absolute() && Path::new(target).is_file();

        if !allowed_builtin && !is_settings_uri && !is_start_lnk && !is_local_exe {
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

    #[cfg(target_os = "windows")]
    pub fn acquire_single_instance() -> Option<SingleInstanceGuard> {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS};
        use windows::Win32::System::Threading::{
            CreateEventW, CreateMutexW, OpenEventW, SetEvent, EVENT_MODIFY_STATE,
        };

        let mutex_name: Vec<u16> = OsStr::new("Local\\WinThemeStudio_SingleInstance_Mutex_v1")
            .encode_wide()
            .chain(Some(0))
            .collect();
        let event_name: Vec<u16> = OsStr::new("Local\\WinThemeStudio_ShowMain_Event_v1")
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

    /// Returns true if a visible, non-shell foreground window currently covers `mon_rect`
    /// fullscreen (e.g. YouTube fullscreen, VLC, games), ignoring WinTheme Studio itself.
    #[cfg(target_os = "windows")]
    pub fn is_foreground_fullscreen_on_monitor(mon_rect: (i32, i32, i32, i32)) -> bool {
        use windows::Win32::Foundation::RECT;
        use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
        use windows::Win32::System::Threading::GetCurrentProcessId;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetClassNameW, GetForegroundWindow, GetWindowRect, GetWindowThreadProcessId,
            IsIconic, IsWindowVisible,
        };

        unsafe {
            let fg = GetForegroundWindow();
            if fg.0.is_null() || !IsWindowVisible(fg).as_bool() || IsIconic(fg).as_bool() {
                return false;
            }

            let mut fg_pid: u32 = 0;
            GetWindowThreadProcessId(fg, Some(&mut fg_pid));
            if fg_pid == 0 || fg_pid == GetCurrentProcessId() {
                return false;
            }

            let mut cloaked: u32 = 0;
            if DwmGetWindowAttribute(
                fg,
                DWMWA_CLOAKED,
                &mut cloaked as *mut u32 as *mut std::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            )
            .is_ok()
                && cloaked != 0
            {
                return false;
            }

            let mut class_buf = [0u16; 128];
            let len = GetClassNameW(fg, &mut class_buf);
            if len > 0 {
                let class_name = String::from_utf16_lossy(&class_buf[..len as usize]);
                if matches!(
                    class_name.as_str(),
                    "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
                ) {
                    return false;
                }
            }

            let mut rect = RECT::default();
            if GetWindowRect(fg, &mut rect).is_err() {
                return false;
            }

            Self::rect_covers_monitor((rect.left, rect.top, rect.right, rect.bottom), mon_rect)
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
            GetForegroundWindow, IsIconic, IsWindowVisible,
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
}
