//! Phase 2D — GDI Screen DC, DIBSection, BitBlt, PrintWindow, and Frame Integrity Diagnostics.

use std::path::Path;
use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::native_diagnostics::session::EnvironmentContext;
use crate::native_diagnostics::{write_png_rgba, TestCaseResult, TestStatus};
use crate::platform::backdrop_sampler::{frame_hash, GdiRectCapturer};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PixelHealthMetrics {
    pub width: u32,
    pub height: u32,
    pub hash: u64,
    pub all_black: bool,
    pub all_white: bool,
    pub mean_luma: f64,
    pub luma_stddev: f64,
    pub non_zero_pixels: usize,
    pub total_pixels: usize,
}

/// Inspects tightly packed RGBA8 pixels (`rgba.len() >= w * h * 4`) to detect black, white,
/// empty, or flat/invalid captures without relying on Win32 API return codes alone.
pub fn analyze_rgba_pixels(rgba: &[u8], width: u32, height: u32) -> PixelHealthMetrics {
    let total = (width as usize).saturating_mul(height as usize);
    if total == 0 || rgba.len() < total * 4 {
        return PixelHealthMetrics {
            width,
            height,
            hash: 0,
            all_black: true,
            all_white: false,
            mean_luma: 0.0,
            luma_stddev: 0.0,
            non_zero_pixels: 0,
            total_pixels: total,
        };
    }

    let mut non_zero = 0usize;
    let mut all_white = true;
    let mut sum_luma = 0.0f64;
    let mut sum_luma_sq = 0.0f64;

    for px in rgba[..total * 4].chunks_exact(4) {
        let (r, g, b) = (px[0], px[1], px[2]);
        if r != 0 || g != 0 || b != 0 {
            non_zero += 1;
        }
        if r < 252 || g < 252 || b < 252 {
            all_white = false;
        }
        let luma = (0.2126 * r as f64 + 0.7152 * g as f64 + 0.0722 * b as f64) / 255.0;
        sum_luma += luma;
        sum_luma_sq += luma * luma;
    }

    let mean = sum_luma / total as f64;
    let var = ((sum_luma_sq / total as f64) - mean * mean).max(0.0);
    PixelHealthMetrics {
        width,
        height,
        hash: frame_hash(&rgba[..total * 4]),
        all_black: non_zero == 0,
        all_white,
        mean_luma: mean,
        luma_stddev: var.sqrt(),
        non_zero_pixels: non_zero,
        total_pixels: total,
    }
}

#[cfg(target_os = "windows")]
mod win_print_window {
    use std::ffi::c_void;
    #[link(name = "user32")]
    extern "system" {
        pub fn PrintWindow(hwnd: *mut c_void, hdc_blt: *mut c_void, n_flags: u32) -> i32;
    }
}

/// Captures a specific Win32 HWND via `PrintWindow(hwnd, mem_dc, PW_RENDERFULLCONTENT)` into RGBA8.
#[cfg(target_os = "windows")]
pub fn capture_hwnd_print_window_rgba(hwnd_raw: isize, width: i32, height: i32) -> Result<Vec<u8>, String> {
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC,
        SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
    };

    if hwnd_raw == 0 || width <= 0 || height <= 0 {
        return Err("invalid HWND or capture dimensions".into());
    }
    let hwnd_ptr = hwnd_raw as *mut std::ffi::c_void;
    unsafe {
        let screen = GetDC(None);
        if screen.is_invalid() {
            return Err("GetDC(None) returned null".into());
        }
        let mem = CreateCompatibleDC(Some(screen));
        if mem.is_invalid() {
            ReleaseDC(None, screen);
            return Err("CreateCompatibleDC failed".into());
        }
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut std::ffi::c_void = std::ptr::null_mut();
        let dib = match CreateDIBSection(Some(mem), &info, DIB_RGB_COLORS, &mut bits, None, 0) {
            Ok(b) if !bits.is_null() => b,
            Ok(b) => {
                let _ = DeleteObject(b.into());
                let _ = DeleteDC(mem);
                ReleaseDC(None, screen);
                return Err("CreateDIBSection returned null pixel buffer".into());
            }
            Err(e) => {
                let _ = DeleteDC(mem);
                ReleaseDC(None, screen);
                return Err(format!("CreateDIBSection failed: {e}"));
            }
        };
        let old = SelectObject(mem, dib.into());
        // PW_RENDERFULLCONTENT = 0x00000002
        let ok = win_print_window::PrintWindow(hwnd_ptr, mem.0, 2) != 0;
        let mut rgba = Vec::new();
        if ok {
            let n = (width as usize) * (height as usize) * 4;
            let src = std::slice::from_raw_parts(bits as *const u8, n);
            rgba.resize(n, 255);
            for (s, d) in src.chunks_exact(4).zip(rgba.chunks_exact_mut(4)) {
                d[0] = s[2];
                d[1] = s[1];
                d[2] = s[0];
                d[3] = 255;
            }
        }
        SelectObject(mem, old);
        let _ = DeleteObject(dib.into());
        let _ = DeleteDC(mem);
        ReleaseDC(None, screen);
        if ok {
            Ok(rgba)
        } else {
            Err("PrintWindow(PW_RENDERFULLCONTENT) returned FALSE".into())
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn capture_hwnd_print_window_rgba(
    _hwnd_raw: isize,
    _width: i32,
    _height: i32,
) -> Result<Vec<u8>, String> {
    Err("PrintWindow requires Windows".into())
}

#[cfg(target_os = "windows")]
fn probe_gdi_primitives(x: i32, y: i32, w: i32, h: i32) -> serde_json::Value {
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC,
        SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, SRCCOPY,
    };
    unsafe {
        let screen = GetDC(None);
        let screen_dc_ok = !screen.is_invalid();
        if !screen_dc_ok {
            return serde_json::json!({
                "screenDcOk": false,
                "compatDcOk": false,
                "dibSectionOk": false,
                "bitBltOk": false,
                "bitBltError": "GetDC(None) returned null",
            });
        }
        let mem = CreateCompatibleDC(Some(screen));
        let compat_dc_ok = !mem.is_invalid();
        if !compat_dc_ok {
            ReleaseDC(None, screen);
            return serde_json::json!({
                "screenDcOk": true,
                "compatDcOk": false,
                "dibSectionOk": false,
                "bitBltOk": false,
                "bitBltError": "CreateCompatibleDC failed",
            });
        }
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut std::ffi::c_void = std::ptr::null_mut();
        let dib_res = CreateDIBSection(Some(mem), &info, DIB_RGB_COLORS, &mut bits, None, 0);
        let (dib_ok, bitblt_ok, bitblt_err) = match dib_res {
            Ok(dib) if !bits.is_null() => {
                let old = SelectObject(mem, dib.into());
                let blt = BitBlt(mem, 0, 0, w, h, Some(screen), x, y, SRCCOPY);
                SelectObject(mem, old);
                let _ = DeleteObject(dib.into());
                match blt {
                    Ok(()) => (true, true, None),
                    Err(e) => (
                        true,
                        false,
                        Some(format!("0x{:08X} ({})", e.code().0 as u32, e.message())),
                    ),
                }
            }
            Ok(dib) => {
                let _ = DeleteObject(dib.into());
                (false, false, Some("CreateDIBSection returned null bits".into()))
            }
            Err(e) => (
                false,
                false,
                Some(format!("CreateDIBSection 0x{:08X}", e.code().0 as u32)),
            ),
        };
        let _ = DeleteDC(mem);
        ReleaseDC(None, screen);
        serde_json::json!({
            "screenDcOk": screen_dc_ok,
            "compatDcOk": compat_dc_ok,
            "dibSectionOk": dib_ok,
            "bitBltOk": bitblt_ok,
            "bitBltError": bitblt_err,
        })
    }
}

#[cfg(target_os = "windows")]
static GDI_PRINT_FRAME_COLOR: std::sync::atomic::AtomicU32 =
    std::sync::atomic::AtomicU32::new(0x00E07020); // COLORREF BGR: blue-teal

#[cfg(target_os = "windows")]
fn run_gdi_printwindow_and_stale_probe() -> Result<serde_json::Value, String> {
    use std::sync::atomic::Ordering;
    use std::time::Duration;
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        BeginPaint, CreateSolidBrush, DeleteObject, EndPaint, FillRect, InvalidateRect,
        UpdateWindow, PAINTSTRUCT,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, PeekMessageW,
        RegisterClassW, ShowWindow, TranslateMessage, UnregisterClassW, MSG, PM_REMOVE,
        SW_SHOWNOACTIVATE, WM_PAINT, WNDCLASSW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP,
    };

    let pump = || unsafe {
        let mut msg = MSG::default();
        while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    };

    const W: i32 = 96;
    const H: i32 = 48;

    unsafe extern "system" fn proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if msg == WM_PAINT {
            let mut ps = PAINTSTRUCT::default();
            let hdc = BeginPaint(hwnd, &mut ps);
            if !hdc.is_invalid() {
                let col = GDI_PRINT_FRAME_COLOR.load(Ordering::Relaxed);
                let brush = CreateSolidBrush(COLORREF(col));
                let rc = RECT { left: 0, top: 0, right: W, bottom: H };
                let _ = FillRect(hdc, &rc, brush);
                let _ = DeleteObject(brush.into());
            }
            let _ = EndPaint(hwnd, &ps);
            return LRESULT(0);
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    let cls = w!("WinThemeHarnessGdiPrintWnd");
    unsafe {
        let hinst = GetModuleHandleW(None).map_err(|e| format!("GetModuleHandleW: {e}"))?;
        let _ = RegisterClassW(&WNDCLASSW {
            lpfnWndProc: Some(proc),
            hInstance: hinst.into(),
            lpszClassName: cls,
            ..Default::default()
        });
        GDI_PRINT_FRAME_COLOR.store(0x00E07020, Ordering::SeqCst);
        let hwnd = CreateWindowExW(
            WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            cls,
            w!("HarnessGdiPrint"),
            WS_POPUP,
            40,
            40,
            W,
            H,
            None,
            None,
            Some(hinst.into()),
            None,
        )
        .map_err(|e| format!("CreateWindowExW gdi print: {e}"))?;
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        let _ = InvalidateRect(Some(hwnd), None, false);
        let _ = UpdateWindow(hwnd);
        pump();
        std::thread::sleep(Duration::from_millis(40));
        pump();

        let f1 = capture_hwnd_print_window_rgba(hwnd.0 as isize, W, H)?;
        let h1 = analyze_rgba_pixels(&f1, W as u32, H as u32);

        GDI_PRINT_FRAME_COLOR.store(0x0024B8F2, Ordering::SeqCst); // distinct amber/gold
        let _ = InvalidateRect(Some(hwnd), None, false);
        let _ = UpdateWindow(hwnd);
        pump();
        std::thread::sleep(Duration::from_millis(40));
        pump();

        let f2 = capture_hwnd_print_window_rgba(hwnd.0 as isize, W, H)?;
        let h2 = analyze_rgba_pixels(&f2, W as u32, H as u32);

        let null_hwnd_rejected = capture_hwnd_print_window_rgba(0, W, H).is_err();
        let zero_dim_rejected = capture_hwnd_print_window_rgba(hwnd.0 as isize, 0, H).is_err();

        let _ = DestroyWindow(hwnd);
        let _ = UnregisterClassW(PCWSTR(cls.as_ptr()), Some(hinst.into()));

        let hash_changed = h1.hash != h2.hash;
        let ok = !h1.all_black && !h2.all_black && hash_changed && null_hwnd_rejected && zero_dim_rejected;
        let payload = serde_json::json!({
            "frame1": h1,
            "frame2": h2,
            "staleDetectionHashChanged": hash_changed,
            "nullHwndRejected": null_hwnd_rejected,
            "zeroDimRejected": zero_dim_rejected,
        });
        if ok {
            Ok(payload)
        } else {
            Err(format!("GDI PrintWindow / stale-frame check failed: {payload}"))
        }
    }
}

pub fn run_gdi_suite(
    env: &EnvironmentContext,
    artifact_dir: &Path,
    logs: &mut Vec<String>,
) -> Vec<TestCaseResult> {
    let mut results = Vec::new();
    let t0 = Instant::now();

    // Test production `GdiRectCapturer` (reusable compatible DC + DIBSection + BitBlt SRCCOPY)
    let (vx, vy, vw, vh) = env.virtual_screen;
    let cap_w = 320.min(vw.max(64));
    let cap_h = 120.min(vh.max(64));
    let cap_x = vx + ((vw - cap_w) / 2).max(0);
    let cap_y = vy;

    #[cfg(target_os = "windows")]
    let prim_probe = probe_gdi_primitives(cap_x, cap_y, cap_w, cap_h);
    #[cfg(not(target_os = "windows"))]
    let prim_probe = serde_json::json!({});

    let mut capturer = GdiRectCapturer::new();
    let mut pkt = Vec::new();
    let ok1 = capturer.capture_into(cap_x, cap_y, cap_w, cap_h, cap_w, cap_h, &mut pkt);
    let mut pkt2 = Vec::new();
    let ok2 = capturer.capture_into(cap_x, cap_y, cap_w, cap_h, cap_w, cap_h, &mut pkt2);

    if ok1 && ok2 && pkt.len() >= 8 + (cap_w as usize * cap_h as usize * 4) {
        let rgba = &pkt[8..];
        let health = analyze_rgba_pixels(rgba, cap_w as u32, cap_h as u32);
        let mut artifacts = Vec::new();
        let png_path = artifact_dir.join("gdi_screen_sample.png");
        if write_png_rgba(&png_path, cap_w as u32, cap_h as u32, rgba).is_ok() {
            artifacts.push(png_path.to_string_lossy().to_string());
        }

        logs.push(format!(
            "[gdi] screen BitBlt {}x{} ok (reuse ok2={ok2}), all_black={}, mean_luma={:.3}, stddev={:.4}, hash=0x{:X}",
            cap_w, cap_h, health.all_black, health.mean_luma, health.luma_stddev, health.hash
        ));

        let status = if !health.all_black {
            TestStatus::Pass
        } else if !env.is_interactive_default_desktop {
            TestStatus::Partial
        } else {
            TestStatus::Fail
        };

        results.push(TestCaseResult {
            id: "gdi.screen_dc_and_bitblt".into(),
            suite: "gdi".into(),
            name: "GDI Screen DC, Reusable DIBSection & BitBlt Integrity".into(),
            status,
            duration_ms: t0.elapsed().as_millis() as u64,
            summary: format!(
                "GdiRectCapturer {}x{} API ok; all_black={}, mean_luma={:.3}, non_zero={}/{}",
                cap_w, cap_h, health.all_black, health.mean_luma, health.non_zero_pixels, health.total_pixels
            ),
            reason: health.all_black.then(|| {
                if !env.is_interactive_default_desktop {
                    format!(
                        "BitBlt succeeded at API level but returned all-black pixels because desktop '{}' has no live desktop compositor output",
                        env.desktop_name
                    )
                } else {
                    "Screen BitBlt returned all-black pixels on interactive desktop".into()
                }
            }),
            needed_to_complete: health.all_black.then(|| {
                "Run on the interactive physical desktop (`WinSta0\\Default`) to verify non-black screen capture pixels.".into()
            }),
            artifacts,
            details: serde_json::json!({
                "captureRect": [cap_x, cap_y, cap_w, cap_h],
                "primitives": prim_probe,
                "reuseSecondCaptureOk": ok2,
                "pixelHealth": health,
            }),
        });
    } else {
        let dib_ok = prim_probe
            .get("dibSectionOk")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let blt_err = prim_probe
            .get("bitBltError")
            .and_then(|v| v.as_str())
            .unwrap_or("unknown");
        logs.push(format!(
            "[gdi] primitives dib_ok={dib_ok}, bitblt_err={blt_err}, GdiRectCapturer ok1={ok1}, ok2={ok2}"
        ));
        // On isolated non-input desktops (e.g. exebox-*), Windows allows GetDC/CompatibleDC/DIBSection
        // but rejects BitBlt from the disconnected screen surface; report PARTIAL rather than a false FAIL.
        let status = if dib_ok && !env.is_interactive_default_desktop {
            TestStatus::Partial
        } else {
            TestStatus::Fail
        };
        results.push(TestCaseResult {
            id: "gdi.screen_dc_and_bitblt".into(),
            suite: "gdi".into(),
            name: "GDI Screen DC, Reusable DIBSection & BitBlt Integrity".into(),
            status,
            duration_ms: t0.elapsed().as_millis() as u64,
            summary: format!(
                "GetDC/CompatibleDC/DIBSection ok={dib_ok}; screen BitBlt denied ({blt_err}) on desktop '{}'",
                env.desktop_name
            ),
            reason: Some(if dib_ok && !env.is_interactive_default_desktop {
                format!(
                    "Windows blocks screen-surface BitBlt ({blt_err}) on isolated non-input desktop '{}'",
                    env.desktop_name
                )
            } else {
                format!("GDI screen capture failed: {blt_err}")
            }),
            needed_to_complete: (status == TestStatus::Partial).then(|| {
                "Run `cargo run --manifest-path src-tauri/Cargo.toml --bin native-test-harness -- --suite gdi` on interactive desktop `WinSta0\\Default`.".into()
            }),
            artifacts: vec![],
            details: serde_json::json!({
                "captureRect": [cap_x, cap_y, cap_w, cap_h],
                "primitives": prim_probe,
                "ok1": ok1,
                "ok2": ok2,
                "bytes": pkt.len(),
            }),
        });
    }

    // 2. Direct PrintWindow + Stale-Frame + Invalid-Capture Rejection validation
    let t_pw = Instant::now();
    #[cfg(target_os = "windows")]
    match run_gdi_printwindow_and_stale_probe() {
        Ok(details) => {
            logs.push("[gdi] PrintWindow(PW_RENDERFULLCONTENT) non-black capture, stale-frame hash flip & invalid target rejection passed".into());
            results.push(TestCaseResult {
                id: "gdi.printwindow_and_stale_detection".into(),
                suite: "gdi".into(),
                name: "GDI PrintWindow Capture, Stale-Frame & Invalid Target Validation".into(),
                status: TestStatus::Pass,
                duration_ms: t_pw.elapsed().as_millis() as u64,
                summary: "PrintWindow(PW_RENDERFULLCONTENT) non-black across 2 distinct repaints, stale hash flip=true, null/zero rejected".into(),
                reason: None,
                needed_to_complete: None,
                artifacts: vec![],
                details,
            });
        }
        Err(err) => {
            logs.push(format!("[gdi] PrintWindow probe failed: {err}"));
            results.push(TestCaseResult {
                id: "gdi.printwindow_and_stale_detection".into(),
                suite: "gdi".into(),
                name: "GDI PrintWindow Capture, Stale-Frame & Invalid Target Validation".into(),
                status: TestStatus::Fail,
                duration_ms: t_pw.elapsed().as_millis() as u64,
                summary: err.clone(),
                reason: Some(err),
                needed_to_complete: None,
                artifacts: vec![],
                details: serde_json::json!({}),
            });
        }
    }

    results
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pixel_health_flags_all_black_and_validates_colorful_buffer() {
        let black = vec![0u8; 16 * 16 * 4];
        let h_black = analyze_rgba_pixels(&black, 16, 16);
        assert!(h_black.all_black);
        assert_eq!(h_black.non_zero_pixels, 0);

        let mut color = vec![0u8; 16 * 16 * 4];
        for (i, px) in color.chunks_exact_mut(4).enumerate() {
            px[0] = ((i * 17) % 255) as u8;
            px[1] = 120;
            px[2] = 200;
            px[3] = 255;
        }
        let h_col = analyze_rgba_pixels(&color, 16, 16);
        assert!(!h_col.all_black);
        assert!(!h_col.all_white);
        assert_eq!(h_col.non_zero_pixels, 256);
        assert!(h_col.luma_stddev > 0.01);
    }
}
