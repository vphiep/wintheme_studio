use std::path::Path;

use crate::errors::{AppError, AppResult};
use crate::models::settings::{
    CurrentAppearanceSnapshot, MonitorWallpaperInfo, ThirdPartyToolStatus, WindowsVersionInfo,
};
use crate::models::theme::{
    IconsConfig, MultiMonitorTaskbarMode, StartMenuConfig, StartMenuLayout, TaskbarAlignment,
    TaskbarConfig, TaskbarSearchMode, ThemeMode, WallpaperMode, WindowCornerPreference,
};
use crate::platform::registry::RegistryPlatform;

const PERSONALIZE_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";
const DWM_KEY: &str = r"Software\Microsoft\Windows\DWM";
const EXPLORER_ACCENT_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\Accent";
const EXPLORER_ADVANCED_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced";
const SEARCH_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Search";
const DESKTOP_ICONS_KEY: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Explorer\HideDesktopIcons\NewStartPanel";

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

    pub fn detect_third_party_tools() -> (Vec<ThirdPartyToolStatus>, Vec<String>) {
        let windhawk_installed = Path::new(r"C:\Program Files\Windhawk\windhawk.exe").exists()
            || Path::new(r"C:\ProgramData\Windhawk").exists();
        let translucent_installed = Path::new(r"C:\Program Files\TranslucentTB\TranslucentTB.exe")
            .exists()
            || std::env::var_os("LOCALAPPDATA")
                .map(|d| Path::new(&d).join(r"Microsoft\WindowsApps\TranslucentTB.exe").exists())
                .unwrap_or(false);
        let startallback_installed =
            Path::new(r"C:\Program Files\StartAllBack\StartAllBackCfg.exe").exists();
        let explorerpatcher_installed =
            Path::new(r"C:\Program Files\ExplorerPatcher\ep_setup.exe").exists();

        let tools = vec![
            ThirdPartyToolStatus {
                id: "windhawk".into(),
                name: "Windhawk".into(),
                installed: windhawk_installed,
                running: false,
                role: "Modular XAML Taskbar & Start Menu Styler".into(),
                conflicts_with: vec!["translucenttb".into(), "startallback".into(), "explorerpatcher".into()],
            },
            ThirdPartyToolStatus {
                id: "translucenttb".into(),
                name: "TranslucentTB".into(),
                installed: translucent_installed,
                running: false,
                role: "Stock Taskbar Clear / Acrylic Transparency".into(),
                conflicts_with: vec!["windhawk".into(), "startallback".into(), "explorerpatcher".into()],
            },
            ThirdPartyToolStatus {
                id: "startallback".into(),
                name: "StartAllBack".into(),
                installed: startallback_installed,
                running: false,
                role: "Classic Taskbar & Start Menu Replacement".into(),
                conflicts_with: vec!["explorerpatcher".into(), "translucenttb".into()],
            },
            ThirdPartyToolStatus {
                id: "explorerpatcher".into(),
                name: "ExplorerPatcher".into(),
                installed: explorerpatcher_installed,
                running: false,
                role: "Legacy Shell & Taskbar Patcher".into(),
                conflicts_with: vec!["startallback".into(), "translucenttb".into()],
            },
        ];

        let mut conflicts = Vec::new();
        if startallback_installed && explorerpatcher_installed {
            conflicts.push(
                "Both StartAllBack and ExplorerPatcher appear installed; running both causes shell instability.".into(),
            );
        }
        if translucent_installed && (startallback_installed || explorerpatcher_installed) {
            conflicts.push(
                "TranslucentTB conflicts with StartAllBack / ExplorerPatcher taskbar hooks.".into(),
            );
        }
        (tools, conflicts)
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
            snap.taskbar.transparency = v != 0;
        }
        if let Some(v) = RegistryPlatform::read_hkcu_dword(PERSONALIZE_KEY, "ColorPrevalence")? {
            snap.colorize_taskbar = v != 0;
        }
        if let Some(v) = RegistryPlatform::read_hkcu_dword(DWM_KEY, "ColorPrevalence")? {
            snap.colorize_titlebars = v != 0;
        }
        if let Some(abgr) = RegistryPlatform::read_hkcu_dword(DWM_KEY, "AccentColor")? {
            snap.accent_color = RegistryPlatform::dwm_abgr_to_hex(abgr);
        }
        if let Some(v) = RegistryPlatform::read_hkcu_dword(EXPLORER_ADVANCED_KEY, "TaskbarAl")? {
            snap.taskbar.alignment = if v == 0 {
                TaskbarAlignment::Left
            } else {
                TaskbarAlignment::Center
            };
        }
        if let Some(v) = RegistryPlatform::read_hkcu_dword(EXPLORER_ADVANCED_KEY, "TaskbarDa")? {
            snap.taskbar.show_widgets = Some(v != 0);
        }
        if let Some(v) = RegistryPlatform::read_hkcu_dword(EXPLORER_ADVANCED_KEY, "ShowTaskViewButton")? {
            snap.taskbar.show_task_view = Some(v != 0);
        }
        if let Some(v) = RegistryPlatform::read_hkcu_dword(SEARCH_KEY, "SearchboxTaskbarMode")? {
            snap.taskbar.search_mode = Some(match v {
                0 => TaskbarSearchMode::Hidden,
                2 => TaskbarSearchMode::SearchBox,
                3 => TaskbarSearchMode::IconAndLabel,
                _ => TaskbarSearchMode::IconOnly,
            });
        }
        if let Some(v) = RegistryPlatform::read_hkcu_dword(EXPLORER_ADVANCED_KEY, "MMTaskbarMode")? {
            snap.taskbar.multi_monitor_mode = Some(match v {
                1 => MultiMonitorTaskbarMode::MainAndOpen,
                2 => MultiMonitorTaskbarMode::OpenOnly,
                _ => MultiMonitorTaskbarMode::All,
            });
        }
        if let Some(v) = RegistryPlatform::read_hkcu_dword(EXPLORER_ADVANCED_KEY, "Start_Layout")? {
            snap.start_menu.layout = match v {
                1 => StartMenuLayout::MorePins,
                2 => StartMenuLayout::MoreRecommendations,
                _ => StartMenuLayout::Default,
            };
        }
        if let Some(v) = RegistryPlatform::read_hkcu_dword(EXPLORER_ADVANCED_KEY, "Start_TrackDocs")? {
            snap.start_menu.show_recommendations = v != 0;
        }

        snap.icons = IconsConfig {
            show_this_pc: RegistryPlatform::read_hkcu_dword(
                DESKTOP_ICONS_KEY,
                "{20D04FE0-3AEA-1069-A2D8-08002B30309D}",
            )?
            .map(|v| v == 0)
            .unwrap_or(false),
            show_recycle_bin: RegistryPlatform::read_hkcu_dword(
                DESKTOP_ICONS_KEY,
                "{645FF040-5081-101B-9F08-00AA002F954E}",
            )?
            .map(|v| v == 0)
            .unwrap_or(true),
            show_user_files: RegistryPlatform::read_hkcu_dword(
                DESKTOP_ICONS_KEY,
                "{59031a47-3f72-44a7-89c5-5595fe6b30ee}",
            )?
            .map(|v| v == 0)
            .unwrap_or(false),
            show_network: RegistryPlatform::read_hkcu_dword(
                DESKTOP_ICONS_KEY,
                "{F02C1A0D-BE21-4350-88B0-7367FC96EF3C}",
            )?
            .map(|v| v == 0)
            .unwrap_or(false),
            show_control_panel: RegistryPlatform::read_hkcu_dword(
                DESKTOP_ICONS_KEY,
                "{5399E694-6CE5-4D6C-8FCE-1D8870FDCCA0}",
            )?
            .map(|v| v == 0)
            .unwrap_or(false),
            overrides: Default::default(),
        };

        snap.wallpaper_path = Self::get_primary_wallpaper().ok().flatten();
        snap.window_corners = WindowCornerPreference::Rounded;
        snap.wallpaper_mode = WallpaperMode::Fill;

        Ok(snap)
    }

    pub fn apply_appearance(
        app_mode: ThemeMode,
        system_mode: ThemeMode,
        accent_color: &str,
        transparency: bool,
        colorize_titlebars: bool,
        colorize_taskbar: bool,
    ) -> AppResult<()> {
        let abgr = RegistryPlatform::hex_to_dwm_abgr(accent_color)?;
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
        RegistryPlatform::write_hkcu_dword(
            PERSONALIZE_KEY,
            "EnableTransparency",
            if transparency { 1 } else { 0 },
        )?;
        RegistryPlatform::write_hkcu_dword(
            PERSONALIZE_KEY,
            "ColorPrevalence",
            if colorize_taskbar { 1 } else { 0 },
        )?;
        RegistryPlatform::write_hkcu_dword(DWM_KEY, "AccentColor", abgr)?;
        RegistryPlatform::write_hkcu_dword(DWM_KEY, "ColorizationColor", abgr)?;
        let _ = RegistryPlatform::write_hkcu_dword(EXPLORER_ACCENT_KEY, "AccentColorMenu", abgr);
        let _ = RegistryPlatform::write_hkcu_dword(EXPLORER_ACCENT_KEY, "StartColorMenu", abgr);
        RegistryPlatform::write_hkcu_dword(
            DWM_KEY,
            "ColorPrevalence",
            if colorize_titlebars { 1 } else { 0 },
        )?;
        Self::broadcast_settings_change();
        Ok(())
    }

    pub fn apply_taskbar(config: &TaskbarConfig) -> AppResult<Vec<String>> {
        let mut warnings = Vec::new();
        RegistryPlatform::write_hkcu_dword(
            EXPLORER_ADVANCED_KEY,
            "TaskbarAl",
            match config.alignment {
                TaskbarAlignment::Left => 0,
                TaskbarAlignment::Center => 1,
            },
        )?;
        RegistryPlatform::write_hkcu_dword(
            PERSONALIZE_KEY,
            "EnableTransparency",
            if config.transparency { 1 } else { 0 },
        )?;
        if let Some(widgets) = config.show_widgets {
            if let Err(err) = RegistryPlatform::write_hkcu_dword(
                EXPLORER_ADVANCED_KEY,
                "TaskbarDa",
                if widgets { 1 } else { 0 },
            ) {
                match err {
                    AppError::PermissionDenied(_) => {
                        let msg = "Windows 11 protected TaskbarDa (Widgets) from direct Registry modification (WIN32_ERROR 5); other taskbar settings applied.".to_string();
                        tracing::warn!("{}", msg);
                        warnings.push(msg);
                    }
                    other => return Err(other),
                }
            }
        }
        if let Some(task_view) = config.show_task_view {
            if let Err(err) = RegistryPlatform::write_hkcu_dword(
                EXPLORER_ADVANCED_KEY,
                "ShowTaskViewButton",
                if task_view { 1 } else { 0 },
            ) {
                if matches!(err, AppError::PermissionDenied(_)) {
                    warnings.push("ShowTaskViewButton is locked by Windows policy.".into());
                } else {
                    return Err(err);
                }
            }
        }
        if let Some(search) = config.search_mode {
            let val = match search {
                TaskbarSearchMode::Hidden => 0,
                TaskbarSearchMode::IconOnly => 1,
                TaskbarSearchMode::SearchBox => 2,
                TaskbarSearchMode::IconAndLabel => 3,
            };
            RegistryPlatform::write_hkcu_dword(SEARCH_KEY, "SearchboxTaskbarMode", val)?;
        }
        if let Some(mm) = config.multi_monitor_mode {
            let val = match mm {
                MultiMonitorTaskbarMode::All => 0,
                MultiMonitorTaskbarMode::MainAndOpen => 1,
                MultiMonitorTaskbarMode::OpenOnly => 2,
            };
            RegistryPlatform::write_hkcu_dword(EXPLORER_ADVANCED_KEY, "MMTaskbarEnabled", 1)?;
            RegistryPlatform::write_hkcu_dword(EXPLORER_ADVANCED_KEY, "MMTaskbarMode", val)?;
        }
        Self::broadcast_settings_change();
        Ok(warnings)
    }

    pub fn apply_start_menu(config: &StartMenuConfig) -> AppResult<()> {
        let info = Self::probe_windows_version();
        if !info.supports_start_layout {
            return Err(AppError::UnsupportedFeature(
                "Start Menu layout density requires Windows 11 22H2 (Build 22621+)".into(),
            ));
        }
        let val = match config.layout {
            StartMenuLayout::Default => 0,
            StartMenuLayout::MorePins => 1,
            StartMenuLayout::MoreRecommendations => 2,
        };
        RegistryPlatform::write_hkcu_dword(EXPLORER_ADVANCED_KEY, "Start_Layout", val)?;
        RegistryPlatform::write_hkcu_dword(
            EXPLORER_ADVANCED_KEY,
            "Start_TrackDocs",
            if config.show_recommendations { 1 } else { 0 },
        )?;
        Self::broadcast_settings_change();
        Ok(())
    }

    pub fn apply_desktop_icons(icons: &IconsConfig) -> AppResult<()> {
        let pairs = [
            ("{20D04FE0-3AEA-1069-A2D8-08002B30309D}", icons.show_this_pc),
            ("{645FF040-5081-101B-9F08-00AA002F954E}", icons.show_recycle_bin),
            ("{59031a47-3f72-44a7-89c5-5595fe6b30ee}", icons.show_user_files),
            ("{F02C1A0D-BE21-4350-88B0-7367FC96EF3C}", icons.show_network),
            ("{5399E694-6CE5-4D6C-8FCE-1D8870FDCCA0}", icons.show_control_panel),
        ];
        for (guid, visible) in pairs {
            RegistryPlatform::write_hkcu_dword(
                DESKTOP_ICONS_KEY,
                guid,
                if visible { 0 } else { 1 },
            )?;
        }
        Self::notify_shell_assoc_changed();
        Ok(())
    }

    #[cfg(target_os = "windows")]
    pub fn list_monitors() -> AppResult<Vec<MonitorWallpaperInfo>> {
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_APARTMENTTHREADED,
        };
        use windows::Win32::UI::Shell::{DesktopWallpaper, IDesktopWallpaper};

        unsafe {
            let hr_init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let should_uninit = hr_init.is_ok();

            let result = (|| -> AppResult<Vec<MonitorWallpaperInfo>> {
                let dw: IDesktopWallpaper =
                    CoCreateInstance(&DesktopWallpaper, None, CLSCTX_ALL)
                        .map_err(|e| AppError::WindowsApi(format!("IDesktopWallpaper init failed: {e}")))?;
                let count = dw
                    .GetMonitorDevicePathCount()
                    .map_err(|e| AppError::WindowsApi(format!("GetMonitorDevicePathCount failed: {e}")))?;

                let mut monitors = Vec::with_capacity(count as usize);
                for idx in 0..count {
                    let id_pwstr = dw
                        .GetMonitorDevicePathAt(idx)
                        .map_err(|e| AppError::WindowsApi(format!("GetMonitorDevicePathAt failed: {e}")))?;
                    let monitor_id = id_pwstr.to_string().unwrap_or_default();
                    let wp = dw
                        .GetWallpaper(windows::core::PCWSTR(id_pwstr.0))
                        .ok()
                        .and_then(|s| s.to_string().ok())
                        .filter(|s| !s.is_empty());
                    let rect = dw.GetMonitorRECT(windows::core::PCWSTR(id_pwstr.0)).ok();
                    let (width, height) = rect
                        .map(|r| ((r.right - r.left).max(0) as u32, (r.bottom - r.top).max(0) as u32))
                        .unwrap_or((1920, 1080));

                    monitors.push(MonitorWallpaperInfo {
                        monitor_id,
                        device_name: format!("Display {}", idx + 1),
                        wallpaper_path: wp,
                        width,
                        height,
                        is_primary: idx == 0,
                    });
                }
                Ok(monitors)
            })();

            if should_uninit {
                CoUninitialize();
            }
            result
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn list_monitors() -> AppResult<Vec<MonitorWallpaperInfo>> {
        Ok(vec![MonitorWallpaperInfo {
            monitor_id: "DISPLAY1".into(),
            device_name: "Display 1 (Simulated)".into(),
            wallpaper_path: None,
            width: 2560,
            height: 1440,
            is_primary: true,
        }])
    }

    #[cfg(target_os = "windows")]
    pub fn set_wallpaper(path: &Path, monitor_id: Option<&str>, mode: WallpaperMode) -> AppResult<()> {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_APARTMENTTHREADED,
        };
        use windows::Win32::UI::Shell::{
            DesktopWallpaper, IDesktopWallpaper, DESKTOP_WALLPAPER_POSITION, DWPOS_CENTER,
            DWPOS_FILL, DWPOS_FIT, DWPOS_SPAN, DWPOS_STRETCH, DWPOS_TILE,
        };

        if !path.is_file() {
            return Err(AppError::NotFound(format!(
                "Wallpaper image not found: {}",
                path.display()
            )));
        }

        let pos: DESKTOP_WALLPAPER_POSITION = match mode {
            WallpaperMode::Fill => DWPOS_FILL,
            WallpaperMode::Fit => DWPOS_FIT,
            WallpaperMode::Stretch => DWPOS_STRETCH,
            WallpaperMode::Tile => DWPOS_TILE,
            WallpaperMode::Center => DWPOS_CENTER,
            WallpaperMode::Span => DWPOS_SPAN,
        };

        let wp_wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let monitor_wide: Option<Vec<u16>> =
            monitor_id.map(|m| OsStr::new(m).encode_wide().chain(Some(0)).collect());

        unsafe {
            let hr_init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let should_uninit = hr_init.is_ok();
            let res = (|| -> AppResult<()> {
                let dw: IDesktopWallpaper =
                    CoCreateInstance(&DesktopWallpaper, None, CLSCTX_ALL)
                        .map_err(|e| AppError::WindowsApi(format!("IDesktopWallpaper init failed: {e}")))?;
                dw.SetPosition(pos)
                    .map_err(|e| AppError::WindowsApi(format!("SetPosition failed: {e}")))?;
                let monitor_ptr = monitor_wide
                    .as_ref()
                    .map(|v| PCWSTR(v.as_ptr()))
                    .unwrap_or(PCWSTR::null());
                dw.SetWallpaper(monitor_ptr, PCWSTR(wp_wide.as_ptr()))
                    .map_err(|e| AppError::WindowsApi(format!("SetWallpaper failed: {e}")))?;
                Ok(())
            })();
            if should_uninit {
                CoUninitialize();
            }
            res
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn set_wallpaper(path: &Path, _monitor_id: Option<&str>, _mode: WallpaperMode) -> AppResult<()> {
        if !path.is_file() {
            return Err(AppError::NotFound(format!(
                "Wallpaper image not found: {}",
                path.display()
            )));
        }
        Ok(())
    }

    pub fn get_primary_wallpaper() -> AppResult<Option<String>> {
        let monitors = Self::list_monitors()?;
        Ok(monitors.into_iter().find_map(|m| m.wallpaper_path))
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

    /// Opens native Windows IFileOpenDialog for choosing a wallpaper image.
    #[cfg(target_os = "windows")]
    pub fn pick_image_file() -> AppResult<Option<String>> {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::ERROR_CANCELLED;
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_APARTMENTTHREADED,
        };
        use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
        use windows::Win32::UI::Shell::{
            FileOpenDialog, IFileOpenDialog, FOS_FILEMUSTEXIST, SIGDN_FILESYSPATH,
        };

        let name_w: Vec<u16> = OsStr::new("Wallpaper Images").encode_wide().chain(Some(0)).collect();
        let spec_w: Vec<u16> = OsStr::new("*.jpg;*.jpeg;*.png;*.webp;*.bmp")
            .encode_wide()
            .chain(Some(0))
            .collect();

        unsafe {
            let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let should_uninit = hr.is_ok();
            let res = (|| -> AppResult<Option<String>> {
                let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_ALL)
                    .map_err(|e| AppError::WindowsApi(format!("FileOpenDialog failed: {e}")))?;
                let filter = [COMDLG_FILTERSPEC {
                    pszName: PCWSTR(name_w.as_ptr()),
                    pszSpec: PCWSTR(spec_w.as_ptr()),
                }];
                let _ = dialog.SetFileTypes(&filter);
                let _ = dialog.SetOptions(FOS_FILEMUSTEXIST);
                match dialog.Show(None) {
                    Ok(()) => {
                        let item = dialog
                            .GetResult()
                            .map_err(|e| AppError::WindowsApi(format!("GetResult failed: {e}")))?;
                        let path_pwstr = item
                            .GetDisplayName(SIGDN_FILESYSPATH)
                            .map_err(|e| AppError::WindowsApi(format!("GetDisplayName failed: {e}")))?;
                        Ok(path_pwstr.to_string().ok())
                    }
                    Err(e) if e.code() == ERROR_CANCELLED.to_hresult() => Ok(None),
                    Err(e) => Err(AppError::WindowsApi(format!("File dialog error: {e}"))),
                }
            })();
            if should_uninit {
                CoUninitialize();
            }
            res
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn pick_image_file() -> AppResult<Option<String>> {
        Ok(None)
    }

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
    pub fn notify_shell_assoc_changed() {
        use windows::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
        unsafe {
            SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None);
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn notify_shell_assoc_changed() {}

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
