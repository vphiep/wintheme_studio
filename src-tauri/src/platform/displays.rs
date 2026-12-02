use serde::{Deserialize, Serialize};

use crate::errors::AppResult;
use crate::models::settings::MonitorWallpaperInfo;
use crate::platform::win32::Win32Platform;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DisplayBounds {
    pub index: usize,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub is_primary: bool,
}

pub struct DisplayPlatform;

impl DisplayPlatform {
    pub fn list_wallpaper_monitors() -> AppResult<Vec<MonitorWallpaperInfo>> {
        Win32Platform::list_monitors()
    }

    #[cfg(target_os = "windows")]
    pub fn enumerate_display_bounds() -> Vec<DisplayBounds> {
        use windows::core::BOOL;
        use windows::Win32::Foundation::{LPARAM, RECT};
        use windows::Win32::Graphics::Gdi::{
            EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO,
        };

        unsafe extern "system" fn callback(
            hmonitor: HMONITOR,
            _hdc: HDC,
            _rect: *mut RECT,
            lparam: LPARAM,
        ) -> BOOL {
            let list = &mut *(lparam.0 as *mut Vec<DisplayBounds>);
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if GetMonitorInfoW(hmonitor, &mut info).as_bool() {
                let r = info.rcWork;
                let idx = list.len();
                list.push(DisplayBounds {
                    index: idx,
                    x: r.left,
                    y: r.top,
                    width: r.right - r.left,
                    height: r.bottom - r.top,
                    is_primary: (info.dwFlags & 1) != 0,
                });
            }
            BOOL(1)
        }

        let mut results: Vec<DisplayBounds> = Vec::new();
        unsafe {
            let _ = EnumDisplayMonitors(
                None,
                None,
                Some(callback),
                LPARAM(&mut results as *mut Vec<DisplayBounds> as isize),
            );
        }
        if results.is_empty() {
            results.push(DisplayBounds {
                index: 0,
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
                is_primary: true,
            });
        }
        results
    }

    #[cfg(not(target_os = "windows"))]
    pub fn enumerate_display_bounds() -> Vec<DisplayBounds> {
        vec![DisplayBounds {
            index: 0,
            x: 0,
            y: 0,
            width: 2560,
            height: 1440,
            is_primary: true,
        }]
    }
}
