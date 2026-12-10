use serde::{Deserialize, Serialize};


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

    #[cfg(target_os = "windows")]
    pub fn enumerate_monitor_full_rects() -> Vec<(i32, i32, i32, i32)> {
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
            let list = &mut *(lparam.0 as *mut Vec<(i32, i32, i32, i32)>);
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if GetMonitorInfoW(hmonitor, &mut info).as_bool() {
                let r = info.rcMonitor;
                list.push((r.left, r.top, r.right, r.bottom));
            }
            BOOL(1)
        }

        let mut results: Vec<(i32, i32, i32, i32)> = Vec::new();
        unsafe {
            let _ = EnumDisplayMonitors(
                None,
                None,
                Some(callback),
                LPARAM(&mut results as *mut Vec<(i32, i32, i32, i32)> as isize),
            );
        }
        results
    }

    #[cfg(target_os = "windows")]
    pub fn monitor_full_rect(index: usize) -> Option<(i32, i32, i32, i32)> {
        let results = Self::enumerate_monitor_full_rects();
        if let Some(r) = results.get(index).copied() {
            return Some(r);
        }
        let primary = Self::resolve_monitor_index(index);
        results.get(primary).copied().or_else(|| results.first().copied())
    }

    pub fn resolve_monitor_index(preferred: usize) -> usize {
        let bounds = Self::enumerate_display_bounds();
        if preferred < bounds.len() {
            return preferred;
        }
        bounds
            .iter()
            .position(|d| d.is_primary)
            .unwrap_or(0)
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

    #[cfg(not(target_os = "windows"))]
    pub fn enumerate_monitor_full_rects() -> Vec<(i32, i32, i32, i32)> {
        vec![(0, 0, 2560, 1440)]
    }

    #[cfg(not(target_os = "windows"))]
    pub fn monitor_full_rect(_index: usize) -> Option<(i32, i32, i32, i32)> {
        Some((0, 0, 2560, 1440))
    }

    #[cfg(not(target_os = "windows"))]
    pub fn resolve_monitor_index(_preferred: usize) -> usize {
        0
    }
}
