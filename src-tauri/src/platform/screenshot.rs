//! Native Windows screenshot support:
//! 1) Interactive Snipping Overlay (`ms-screenclip:` / `SnippingTool.exe /clip`)
//! 2) Direct 1:1 Win32 GDI active-monitor capture -> PNG file in `Pictures\Screenshots`
//!    and `CF_DIB` copy to the Windows clipboard (`clipboard::write_image`).

use std::path::PathBuf;

use chrono::Local;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::errors::{AppError, AppResult};
use crate::platform::{clipboard, displays::DisplayPlatform, win32::Win32Platform};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenshotOutcome {
    /// `"snip"` (Windows Snipping Overlay) or `"capture"` (direct monitor PNG + clipboard).
    pub method: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub saved_path: Option<String>,
    pub copied_to_clipboard: bool,
}

/// Pure selector for the monitor rect containing `cursor`, falling back to the primary or first
/// monitor rect so headless tests and multi-monitor edge cases behave deterministically.
pub(crate) fn select_monitor_rect(
    cursor: Option<(i32, i32)>,
    rects: &[(i32, i32, i32, i32)],
) -> Option<(i32, i32, i32, i32)> {
    if let Some((cx, cy)) = cursor {
        if let Some(&hit) = rects
            .iter()
            .find(|&&(x, y, w, h)| cx >= x && cx < x + w && cy >= y && cy < y + h)
        {
            return Some(hit);
        }
    }
    rects
        .iter()
        .copied()
        .find(|&(x, y, _, _)| x == 0 && y == 0)
        .or_else(|| rects.first().copied())
}

pub(crate) fn format_screenshot_filename(now: chrono::DateTime<Local>) -> String {
    format!("WinTheme_{}.png", now.format("%Y%m%d_%H%M%S"))
}

fn resolve_screenshots_dir() -> AppResult<PathBuf> {
    let candidates: Vec<PathBuf> = [
        std::env::var_os("USERPROFILE").map(|u| PathBuf::from(&u).join("Pictures").join("Screenshots")),
        std::env::var_os("USERPROFILE").map(|u| PathBuf::from(&u).join("Pictures")),
        std::env::var_os("LOCALAPPDATA").map(|l| PathBuf::from(&l).join("WinThemeStudio").join("Screenshots")),
    ]
    .into_iter()
    .flatten()
    .collect();

    for dir in &candidates {
        if std::fs::create_dir_all(dir).is_ok() {
            return Ok(dir.clone());
        }
    }

    Err(AppError::WindowsApi(
        "Unable to access or create a writable Screenshots folder".into(),
    ))
}

#[cfg(target_os = "windows")]
fn cursor_position() -> Option<(i32, i32)> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

    let mut pt = POINT::default();
    unsafe { GetCursorPos(&mut pt).ok() }.map(|_| (pt.x, pt.y))
}

#[cfg(target_os = "windows")]
fn capture_rect_rgba(x: i32, y: i32, w: i32, h: i32) -> AppResult<Vec<u8>> {
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC,
        SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, SRCCOPY,
    };

    if w <= 0 || h <= 0 {
        return Err(AppError::WindowsApi("Invalid monitor capture dimensions".into()));
    }

    unsafe {
        let screen = GetDC(None);
        if screen.is_invalid() {
            return Err(AppError::WindowsApi(
                "GetDC(None) failed (desktop may be locked or UAC-protected)".into(),
            ));
        }
        let mem = CreateCompatibleDC(Some(screen));
        if mem.is_invalid() {
            ReleaseDC(None, screen);
            return Err(AppError::WindowsApi("CreateCompatibleDC failed".into()));
        }

        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h, // top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };

        let mut bits: *mut std::ffi::c_void = std::ptr::null_mut();
        let Ok(dib) = CreateDIBSection(Some(mem), &info, DIB_RGB_COLORS, &mut bits, None, 0) else {
            let _ = DeleteDC(mem);
            ReleaseDC(None, screen);
            return Err(AppError::WindowsApi("CreateDIBSection failed".into()));
        };

        let old = SelectObject(mem, dib.into());
        let bitblt_res = BitBlt(mem, 0, 0, w, h, Some(screen), x, y, SRCCOPY | CAPTUREBLT).or_else(
            |first_err| {
                // Retry without CAPTUREBLT in case layered/protected windows blocked composite capture,
                // but preserve the initial ACCESS_DENIED error if both fail on a locked/restricted desktop.
                BitBlt(mem, 0, 0, w, h, Some(screen), x, y, SRCCOPY).map_err(|retry_err| {
                    if first_err.code().0 as u32 == 0x8007_0005 {
                        first_err
                    } else {
                        retry_err
                    }
                })
            },
        );

        let result = match bitblt_res {
            Ok(()) if !bits.is_null() => {
                let n = (w as usize) * (h as usize);
                let src = std::slice::from_raw_parts(bits as *const u8, n * 4);
                let mut rgba = src.to_vec();
                clipboard::bgra_top_down_to_rgba(&mut rgba);
                Ok(rgba)
            }
            Ok(()) => Err(AppError::WindowsApi("BitBlt returned empty pixel buffer".into())),
            Err(e) if e.code().0 as u32 == 0x8007_0005 => Err(AppError::PermissionDenied(
                "Screen capture permission denied (desktop may be locked, UAC-protected, or restricted)".into(),
            )),
            Err(e) => Err(AppError::WindowsApi(format!("BitBlt failed to capture screen pixels: {e}"))),
        };

        SelectObject(mem, old);
        let _ = DeleteObject(dib.into());
        let _ = DeleteDC(mem);
        ReleaseDC(None, screen);
        result
    }
}

#[cfg(not(target_os = "windows"))]
fn cursor_position() -> Option<(i32, i32)> {
    None
}

#[cfg(not(target_os = "windows"))]
fn capture_rect_rgba(_x: i32, _y: i32, _w: i32, _h: i32) -> AppResult<Vec<u8>> {
    Err(AppError::WindowsApi(
        "Screen capture is only supported on Windows".into(),
    ))
}

#[cfg(target_os = "windows")]
fn try_snipping_tool_exe() -> AppResult<()> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let mut candidates: Vec<PathBuf> = vec![PathBuf::from("SnippingTool.exe")];
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        candidates.push(PathBuf::from(local).join("Microsoft").join("WindowsApps").join("SnippingTool.exe"));
    }
    if let Some(win) = std::env::var_os("SystemRoot") {
        candidates.push(PathBuf::from(win).join("System32").join("SnippingTool.exe"));
    }

    for exe in candidates {
        if std::process::Command::new(&exe)
            .arg("/clip")
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .is_ok()
        {
            return Ok(());
        }
    }
    Err(AppError::WindowsApi(
        "Windows Snipping Tool is unavailable".into(),
    ))
}

#[cfg(not(target_os = "windows"))]
fn try_snipping_tool_exe() -> AppResult<()> {
    Err(AppError::WindowsApi("Unsupported OS".into()))
}

fn set_overlay_exclude_blocking(app: &AppHandle, hwnd: isize, exclude: bool) {
    let (tx, rx) = std::sync::mpsc::channel();
    if app
        .run_on_main_thread(move || {
            let _ = tx.send(Win32Platform::set_exclude_from_capture(hwnd, exclude));
        })
        .is_ok()
    {
        let _ = rx.recv_timeout(std::time::Duration::from_millis(300));
    }
}

/// Captures the monitor under the cursor as PNG (`Pictures\Screenshots`) and copies it to clipboard.
pub fn capture_active_monitor(
    app: &AppHandle,
    image_cache_dir: Option<&std::path::Path>,
) -> AppResult<ScreenshotOutcome> {
    let rects = DisplayPlatform::enumerate_monitor_full_rects();
    let (x, y, w, h) = select_monitor_rect(cursor_position(), &rects)
        .ok_or_else(|| AppError::WindowsApi("No display available for screenshot".into()))?;

    // Temporarily exclude the Dynamic Island overlay if it is visible and not already excluded.
    let island_hwnd = app
        .get_webview_window(crate::windows::island_window::DYNAMIC_ISLAND_LABEL)
        .filter(|win| win.is_visible().unwrap_or(false))
        .and_then(|win| win.hwnd().ok())
        .map(|h| h.0 as isize);

    let was_lensing = crate::commands::island::is_overlay_excluded_from_capture();
    let temp_excluded = if let Some(hwnd) = island_hwnd {
        if !was_lensing {
            set_overlay_exclude_blocking(app, hwnd, true);
            std::thread::sleep(std::time::Duration::from_millis(30));
            true
        } else {
            false
        }
    } else {
        false
    };

    let capture_res = capture_rect_rgba(x, y, w, h);

    if temp_excluded {
        if let Some(hwnd) = island_hwnd {
            set_overlay_exclude_blocking(app, hwnd, false);
        }
    }

    let rgba = capture_res?;
    let png_bytes = clipboard::encode_png_rgba(w as u32, h as u32, &rgba)
        .map_err(|e| AppError::WindowsApi(format!("PNG encode failed: {e}")))?;

    let dir = resolve_screenshots_dir()?;
    let path = dir.join(format_screenshot_filename(Local::now()));
    std::fs::write(&path, &png_bytes)
        .map_err(|e| AppError::WindowsApi(format!("Failed saving screenshot to {}: {e}", path.display())))?;

    let saved_str = path.to_string_lossy().to_string();
    let copied = clipboard::write_image(Some(&saved_str), None).is_ok();
    if copied {
        if let Some(entry) = clipboard::read_entry(image_cache_dir) {
            let _ = app.emit(clipboard::EVENT_CLIPBOARD_CHANGED, &entry);
        }
    }

    Ok(ScreenshotOutcome {
        method: "capture".into(),
        width: Some(w as u32),
        height: Some(h as u32),
        saved_path: Some(saved_str),
        copied_to_clipboard: copied,
    })
}

/// Runs screenshot according to `mode` (`"snip"` interactive overlay with fallback to native
/// monitor capture, or `"screen"` direct monitor capture to disk + clipboard).
pub fn trigger(
    app: &AppHandle,
    image_cache_dir: Option<&std::path::Path>,
    mode: Option<&str>,
) -> AppResult<ScreenshotOutcome> {
    if matches!(mode, Some("screen")) {
        return capture_active_monitor(app, image_cache_dir);
    }

    // Primary interactive region/window snip (`ms-screenclip:`, then `SnippingTool.exe /clip`).
    if Win32Platform::launch_shell_target("ms-screenclip:").is_ok()
        || try_snipping_tool_exe().is_ok()
    {
        return Ok(ScreenshotOutcome {
            method: "snip".into(),
            width: None,
            height: None,
            saved_path: None,
            copied_to_clipboard: false,
        });
    }

    // Interactive snipping is unavailable (e.g. LTSC / disabled Store app): fall back to native GDI capture.
    capture_active_monitor(app, image_cache_dir)
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::{format_screenshot_filename, select_monitor_rect};
    use crate::platform::clipboard::encode_png_rgba;

    #[test]
    fn selects_monitor_containing_cursor_with_primary_fallback() {
        let monitors = vec![(0, 0, 1920, 1080), (1920, 0, 2560, 1440)];
        assert_eq!(
            select_monitor_rect(Some((2200, 400)), &monitors),
            Some((1920, 0, 2560, 1440))
        );
        assert_eq!(
            select_monitor_rect(Some((5000, 5000)), &monitors),
            Some((0, 0, 1920, 1080))
        );
        assert_eq!(select_monitor_rect(None, &[]), None);
    }

    #[test]
    fn formats_predictable_timestamped_png_filenames() {
        let dt = chrono::Local.with_ymd_and_hms(2026, 12, 12, 19, 5, 9).unwrap();
        assert_eq!(format_screenshot_filename(dt), "WinTheme_20261212_190509.png");
    }

    #[test]
    fn encodes_valid_png_signature_for_captured_pixels() {
        let rgba = vec![12u8, 34, 56, 255, 78, 90, 12, 255, 200, 100, 50, 255, 0, 0, 0, 255];
        let png = encode_png_rgba(2, 2, &rgba).expect("PNG encodes cleanly");
        assert!(png.starts_with(&[137, 80, 78, 71, 13, 10, 26, 10]));
    }
}
