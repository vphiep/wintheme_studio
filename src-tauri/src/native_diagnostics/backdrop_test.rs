//! Phase 3 — Deterministic Backdrop Capture Validation, Pixel Accuracy, Exclusion & Recovery Tests.
//!
//! Spawns a harness-owned Win32 pattern window rendering deterministic quadrant colors + linear
//! gradient behind the Island region, validates pixel fidelity against the analytical reference,
//! verifies dynamic updates (stale-frame detection), window movement / Z-order (Alt+Tab) changes,
//! `WDA_EXCLUDEFROMCAPTURE`, and recovery after transient capture failures.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::native_diagnostics::gdi::{analyze_rgba_pixels, capture_hwnd_print_window_rgba};
use crate::native_diagnostics::hwnd::enumerate_wintheme_windows;
use crate::native_diagnostics::session::EnvironmentContext;
use crate::native_diagnostics::{write_png_rgba, TestCaseResult, TestStatus};
use crate::platform::backdrop_capture::{CaptureBackendKind, CaptureTarget, FrameTakeResult, LatestFrameSlot};
use crate::platform::backdrop_sampler::{frame_hash, GdiRectCapturer};

const PAT_W: i32 = 320;
const PAT_H: i32 = 128;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PixelComparisonMetrics {
    pub mean_abs_error: f64,
    pub max_channel_error: u8,
    pub matched_within_tolerance_pct: f64,
    pub quadrant_rgb_actual: [[u8; 3]; 4],
    pub quadrant_rgb_expected: [[u8; 3]; 4],
}

/// Deterministic test pattern generator (4 quadrant blocks + bottom horizontal RGB gradient).
/// `inverted = false` -> Pattern A; `inverted = true` -> Pattern B (for stale-frame detection).
pub fn pattern_pixel_rgb(x: u32, y: u32, w: u32, h: u32, inverted: bool) -> [u8; 3] {
    let grad_y = (h * 3) / 4;
    if y >= grad_y {
        let t = (x as f64 / (w.saturating_sub(1).max(1)) as f64).clamp(0.0, 1.0);
        if !inverted {
            // Cyan -> Magenta horizontal linear gradient
            let r = (24.0 + 216.0 * t).round() as u8;
            let g = (210.0 * (1.0 - t) + 32.0 * t).round() as u8;
            let b = (232.0 - 40.0 * t).round() as u8;
            [r, g, b]
        } else {
            // Gold -> Indigo horizontal linear gradient
            let r = (240.0 * (1.0 - t) + 48.0 * t).round() as u8;
            let g = (188.0 * (1.0 - t) + 52.0 * t).round() as u8;
            let b = (36.0 * (1.0 - t) + 230.0 * t).round() as u8;
            [r, g, b]
        }
    } else {
        let right = x >= w / 2;
        let bottom = y >= grad_y / 2;
        let palette = if !inverted {
            [
                [230u8, 46, 45],  // Top-left: Red
                [36, 196, 90],    // Top-right: Green
                [40, 116, 240],   // Bottom-left: Blue
                [242, 184, 36],   // Bottom-right: Gold
            ]
        } else {
            [
                [40u8, 116, 240], // Top-left: Blue
                [242, 184, 36],   // Top-right: Gold
                [230, 46, 45],    // Bottom-left: Red
                [36, 196, 90],    // Bottom-right: Green
            ]
        };
        let idx = (if bottom { 2 } else { 0 }) + (if right { 1 } else { 0 });
        palette[idx]
    }
}

pub fn render_deterministic_pattern_rgba(w: u32, h: u32, inverted: bool) -> Vec<u8> {
    let mut out = vec![255u8; (w as usize) * (h as usize) * 4];
    for y in 0..h {
        for x in 0..w {
            let rgb = pattern_pixel_rgb(x, y, w, h, inverted);
            let i = ((y * w + x) as usize) * 4;
            out[i] = rgb[0];
            out[i + 1] = rgb[1];
            out[i + 2] = rgb[2];
            out[i + 3] = 255;
        }
    }
    out
}

pub fn compare_rgba_against_reference(
    actual: &[u8],
    reference: &[u8],
    w: u32,
    h: u32,
    tolerance: u8,
) -> PixelComparisonMetrics {
    let n = (w as usize) * (h as usize);
    if n == 0 || actual.len() < n * 4 || reference.len() < n * 4 {
        return PixelComparisonMetrics {
            mean_abs_error: 255.0,
            max_channel_error: 255,
            matched_within_tolerance_pct: 0.0,
            quadrant_rgb_actual: [[0; 3]; 4],
            quadrant_rgb_expected: [[0; 3]; 4],
        };
    }

    let mut sum_err = 0u64;
    let mut max_err = 0u8;
    let mut matched = 0usize;
    for i in 0..n {
        let base = i * 4;
        let dr = actual[base].abs_diff(reference[base]);
        let dg = actual[base + 1].abs_diff(reference[base + 1]);
        let db = actual[base + 2].abs_diff(reference[base + 2]);
        let m = dr.max(dg).max(db);
        if m > max_err {
            max_err = m;
        }
        if m <= tolerance {
            matched += 1;
        }
        sum_err += (dr as u64) + (dg as u64) + (db as u64);
    }

    let sample_quad = |buf: &[u8], qx: u32, qy: u32| -> [u8; 3] {
        let idx = ((qy.min(h - 1) * w + qx.min(w - 1)) as usize) * 4;
        [buf[idx], buf[idx + 1], buf[idx + 2]]
    };
    let q_coords = [
        (w / 4, h / 6),
        ((w * 3) / 4, h / 6),
        (w / 4, h / 2),
        ((w * 3) / 4, h / 2),
    ];
    let mut q_act = [[0u8; 3]; 4];
    let mut q_exp = [[0u8; 3]; 4];
    for (qi, &(qx, qy)) in q_coords.iter().enumerate() {
        q_act[qi] = sample_quad(actual, qx, qy);
        q_exp[qi] = sample_quad(reference, qx, qy);
    }

    PixelComparisonMetrics {
        mean_abs_error: sum_err as f64 / (n as f64 * 3.0),
        max_channel_error: max_err,
        matched_within_tolerance_pct: (matched as f64 / n as f64) * 100.0,
        quadrant_rgb_actual: q_act,
        quadrant_rgb_expected: q_exp,
    }
}

#[cfg(target_os = "windows")]
static PATTERN_INVERTED: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "windows")]
fn pump_messages_briefly() {
    use windows::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, PeekMessageW, TranslateMessage, MSG, PM_REMOVE,
    };
    let mut msg = MSG::default();
    unsafe {
        while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
}

#[cfg(target_os = "windows")]
struct BackdropPatternRun {
    placed_behind_live_island: bool,
    live_island_hwnd: Option<String>,
    print_window_a: PixelComparisonMetrics,
    print_window_b: PixelComparisonMetrics,
    print_window_hashes_differ: bool,
    screen_a_all_black: bool,
    screen_a_cmp: PixelComparisonMetrics,
    screen_b_hashes_differ: bool,
    screen_scaled_ok: bool,
    screen_moved_ok: bool,
    screen_zorder_ok: bool,
    wda_set_ok: bool,
    wda_verified_affinity: u32,
    wda_excluded_overlay_transparent: bool,
    artifacts: Vec<String>,
}

#[cfg(target_os = "windows")]
fn execute_win32_pattern_validation(
    env: &EnvironmentContext,
    artifact_dir: &Path,
) -> Result<BackdropPatternRun, String> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        BeginPaint, EndPaint, InvalidateRect, StretchDIBits, UpdateWindow, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, PAINTSTRUCT, SRCCOPY,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, GetWindowDisplayAffinity, RegisterClassW,
        SetWindowDisplayAffinity, SetWindowPos, ShowWindow, UnregisterClassW, HWND_BOTTOM,
        HWND_TOP, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SW_SHOWNOACTIVATE,
        WDA_EXCLUDEFROMCAPTURE, WM_PAINT, WNDCLASSW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        WS_EX_TOPMOST, WS_POPUP,
    };

    unsafe extern "system" fn pattern_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if msg == WM_PAINT {
            let mut ps = PAINTSTRUCT::default();
            let hdc = BeginPaint(hwnd, &mut ps);
            if !hdc.is_invalid() {
                let inv = PATTERN_INVERTED.load(Ordering::Relaxed);
                let mut bgra = vec![255u8; (PAT_W as usize) * (PAT_H as usize) * 4];
                for y in 0..(PAT_H as u32) {
                    for x in 0..(PAT_W as u32) {
                        let rgb = pattern_pixel_rgb(x, y, PAT_W as u32, PAT_H as u32, inv);
                        let i = ((y * (PAT_W as u32) + x) as usize) * 4;
                        bgra[i] = rgb[2];
                        bgra[i + 1] = rgb[1];
                        bgra[i + 2] = rgb[0];
                        bgra[i + 3] = 255;
                    }
                }
                let bi = BITMAPINFO {
                    bmiHeader: BITMAPINFOHEADER {
                        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                        biWidth: PAT_W,
                        biHeight: -PAT_H,
                        biPlanes: 1,
                        biBitCount: 32,
                        biCompression: BI_RGB.0,
                        ..Default::default()
                    },
                    ..Default::default()
                };
                let _ = StretchDIBits(
                    hdc,
                    0,
                    0,
                    PAT_W,
                    PAT_H,
                    0,
                    0,
                    PAT_W,
                    PAT_H,
                    Some(bgra.as_ptr() as *const _),
                    &bi,
                    DIB_RGB_COLORS,
                    SRCCOPY,
                );
            }
            let _ = EndPaint(hwnd, &ps);
            return LRESULT(0);
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    unsafe extern "system" fn white_overlay_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if msg == WM_PAINT {
            let mut ps = PAINTSTRUCT::default();
            let hdc = BeginPaint(hwnd, &mut ps);
            if !hdc.is_invalid() {
                let bgra = vec![255u8; (PAT_W as usize) * (PAT_H as usize) * 4];
                let bi = BITMAPINFO {
                    bmiHeader: BITMAPINFOHEADER {
                        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                        biWidth: PAT_W,
                        biHeight: -PAT_H,
                        biPlanes: 1,
                        biBitCount: 32,
                        biCompression: BI_RGB.0,
                        ..Default::default()
                    },
                    ..Default::default()
                };
                let _ = StretchDIBits(
                    hdc,
                    0,
                    0,
                    PAT_W,
                    PAT_H,
                    0,
                    0,
                    PAT_W,
                    PAT_H,
                    Some(bgra.as_ptr() as *const _),
                    &bi,
                    DIB_RGB_COLORS,
                    SRCCOPY,
                );
            }
            let _ = EndPaint(hwnd, &ps);
            return LRESULT(0);
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    let ref_a = render_deterministic_pattern_rgba(PAT_W as u32, PAT_H as u32, false);
    let ref_b = render_deterministic_pattern_rgba(PAT_W as u32, PAT_H as u32, true);
    let mut artifacts = Vec::new();
    let ref_path = artifact_dir.join("backdrop_pattern_reference.png");
    if write_png_rgba(&ref_path, PAT_W as u32, PAT_H as u32, &ref_a).is_ok() {
        artifacts.push(ref_path.to_string_lossy().to_string());
    }

    let live_island = enumerate_wintheme_windows(&env.running_wintheme_pids)
        .into_iter()
        .find(|w| w.title.contains("WinTheme Dynamic Island") && w.visible && w.window_rect.width > 0);
    let placed_behind_live_island = live_island.is_some();
    let live_island_hwnd = live_island.as_ref().map(|w| w.hwnd.clone());
    let live_island_raw = live_island.as_ref().map(|w| w.hwnd_raw);

    let (vx, vy, vw, _vh) = env.virtual_screen;
    let (wx, wy) = if let Some(ref isl) = live_island {
        let cx = isl.window_rect.left + (isl.window_rect.width - PAT_W) / 2;
        (cx, isl.window_rect.top.max(vy))
    } else {
        (vx + ((vw - PAT_W) / 2).max(20), vy + 24)
    };

    let cls_pat = w!("WinThemeHarnessPatternWnd");
    let cls_ov = w!("WinThemeHarnessExcludeOv");

    unsafe {
        let hinst = GetModuleHandleW(None).map_err(|e| format!("GetModuleHandleW: {e}"))?;
        let _ = RegisterClassW(&WNDCLASSW {
            lpfnWndProc: Some(pattern_wnd_proc),
            hInstance: hinst.into(),
            lpszClassName: cls_pat,
            ..Default::default()
        });
        let _ = RegisterClassW(&WNDCLASSW {
            lpfnWndProc: Some(white_overlay_proc),
            hInstance: hinst.into(),
            lpszClassName: cls_ov,
            ..Default::default()
        });

        PATTERN_INVERTED.store(false, Ordering::SeqCst);
        let pat_hwnd = CreateWindowExW(
            WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST,
            cls_pat,
            w!("HarnessBackdropPattern"),
            WS_POPUP,
            wx,
            wy,
            PAT_W,
            PAT_H,
            None,
            None,
            Some(hinst.into()),
            None,
        )
        .map_err(|e| format!("CreateWindowExW pattern failed: {e}"))?;

        let _ = ShowWindow(pat_hwnd, SW_SHOWNOACTIVATE);
        // When a live Dynamic Island HWND is present, place the deterministic test pattern
        // immediately BEHIND the Island in Z-order so live screen capture verifies real capture
        // through the production Island's WDA_EXCLUDEFROMCAPTURE without occluding it.
        if let Some(isl_raw) = live_island_raw {
            let _ = SetWindowPos(
                pat_hwnd,
                Some(HWND(isl_raw as *mut std::ffi::c_void)),
                wx,
                wy,
                PAT_W,
                PAT_H,
                SWP_NOACTIVATE,
            );
        }
        let _ = InvalidateRect(Some(pat_hwnd), None, false);
        let _ = UpdateWindow(pat_hwnd);
        pump_messages_briefly();
        std::thread::sleep(Duration::from_millis(40));
        pump_messages_briefly();

        // 1. PrintWindow capture (Pattern A)
        let pw_a = capture_hwnd_print_window_rgba(pat_hwnd.0 as isize, PAT_W, PAT_H)?;
        let pw_a_cmp = compare_rgba_against_reference(&pw_a, &ref_a, PAT_W as u32, PAT_H as u32, 3);
        let pw_path = artifact_dir.join("backdrop_pattern_printwindow.png");
        if write_png_rgba(&pw_path, PAT_W as u32, PAT_H as u32, &pw_a).is_ok() {
            artifacts.push(pw_path.to_string_lossy().to_string());
        }

        // 2. Production GdiRectCapturer screen capture (Pattern A, 1:1 and 0.5x scaled)
        let mut capturer = GdiRectCapturer::new();
        let mut pkt_a = Vec::new();
        let _ = capturer.capture_into(wx, wy, PAT_W, PAT_H, PAT_W, PAT_H, &mut pkt_a);
        let screen_a_rgba = if pkt_a.len() >= 8 + (PAT_W as usize * PAT_H as usize * 4) {
            &pkt_a[8..]
        } else {
            &[]
        };
        let screen_a_health = analyze_rgba_pixels(screen_a_rgba, PAT_W as u32, PAT_H as u32);
        let screen_a_cmp =
            compare_rgba_against_reference(screen_a_rgba, &ref_a, PAT_W as u32, PAT_H as u32, 6);
        if !screen_a_rgba.is_empty() {
            let gdi_path = artifact_dir.join("backdrop_pattern_gdi_screen.png");
            if write_png_rgba(&gdi_path, PAT_W as u32, PAT_H as u32, screen_a_rgba).is_ok() {
                artifacts.push(gdi_path.to_string_lossy().to_string());
            }
        }

        let mut pkt_half = Vec::new();
        let scaled_cap_ok =
            capturer.capture_into(wx, wy, PAT_W, PAT_H, PAT_W / 2, PAT_H / 2, &mut pkt_half);
        let ref_half = render_deterministic_pattern_rgba((PAT_W / 2) as u32, (PAT_H / 2) as u32, false);
        let screen_scaled_ok = scaled_cap_ok
            && !screen_a_health.all_black
            && pkt_half.len() >= 8 + ((PAT_W / 2) as usize * (PAT_H / 2) as usize * 4)
            && compare_rgba_against_reference(
                &pkt_half[8..],
                &ref_half,
                (PAT_W / 2) as u32,
                (PAT_H / 2) as u32,
                16,
            )
            .matched_within_tolerance_pct
                > 90.0;

        // 3. Switch to Pattern B (stale-frame detection)
        PATTERN_INVERTED.store(true, Ordering::SeqCst);
        let _ = InvalidateRect(Some(pat_hwnd), None, false);
        let _ = UpdateWindow(pat_hwnd);
        pump_messages_briefly();
        std::thread::sleep(Duration::from_millis(40));
        pump_messages_briefly();

        let pw_b = capture_hwnd_print_window_rgba(pat_hwnd.0 as isize, PAT_W, PAT_H)?;
        let pw_b_cmp = compare_rgba_against_reference(&pw_b, &ref_b, PAT_W as u32, PAT_H as u32, 3);
        let pw_hashes_differ = frame_hash(&pw_a) != frame_hash(&pw_b);

        let mut pkt_b = Vec::new();
        let _ = capturer.capture_into(wx, wy, PAT_W, PAT_H, PAT_W, PAT_H, &mut pkt_b);
        let screen_b_hashes_differ = !screen_a_health.all_black
            && pkt_b.len() == pkt_a.len()
            && frame_hash(&pkt_a) != frame_hash(&pkt_b);

        // 4. Move window +32px horizontally & re-capture (window movement validation)
        let z_anchor = live_island_raw
            .map(|raw| HWND(raw as *mut std::ffi::c_void))
            .unwrap_or(HWND_TOPMOST);
        let moved_x = wx + 32;
        let _ = SetWindowPos(
            pat_hwnd,
            Some(z_anchor),
            moved_x,
            wy,
            PAT_W,
            PAT_H,
            SWP_NOACTIVATE,
        );
        pump_messages_briefly();
        std::thread::sleep(Duration::from_millis(35));
        let mut pkt_moved = Vec::new();
        let _ = capturer.capture_into(moved_x, wy, PAT_W, PAT_H, PAT_W, PAT_H, &mut pkt_moved);
        let screen_moved_ok = !screen_a_health.all_black
            && pkt_moved.len() >= 8 + (PAT_W as usize * PAT_H as usize * 4)
            && compare_rgba_against_reference(
                &pkt_moved[8..],
                &ref_b,
                PAT_W as u32,
                PAT_H as u32,
                8,
            )
            .matched_within_tolerance_pct
                > 90.0;

        // 5. Z-order switch (Alt+Tab equivalent: send to bottom then restore behind Island / topmost)
        let _ = SetWindowPos(pat_hwnd, Some(HWND_BOTTOM), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        pump_messages_briefly();
        let _ = SetWindowPos(pat_hwnd, Some(HWND_TOP), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        let _ = SetWindowPos(pat_hwnd, Some(z_anchor), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        pump_messages_briefly();
        std::thread::sleep(Duration::from_millis(35));
        let mut pkt_z = Vec::new();
        let _ = capturer.capture_into(moved_x, wy, PAT_W, PAT_H, PAT_W, PAT_H, &mut pkt_z);
        let screen_zorder_ok = !screen_a_health.all_black
            && pkt_z.len() >= 8 + (PAT_W as usize * PAT_H as usize * 4)
            && compare_rgba_against_reference(&pkt_z[8..], &ref_b, PAT_W as u32, PAT_H as u32, 8)
                .matched_within_tolerance_pct
                > 90.0;

        // 6. WDA_EXCLUDEFROMCAPTURE verification: place opaque white topmost overlay over pattern
        let ov_hwnd = CreateWindowExW(
            WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST,
            cls_ov,
            w!("HarnessExcludeOverlay"),
            WS_POPUP,
            moved_x,
            wy,
            PAT_W,
            PAT_H,
            None,
            None,
            Some(hinst.into()),
            None,
        )
        .map_err(|e| {
            let _ = DestroyWindow(pat_hwnd);
            format!("CreateWindowExW exclude overlay failed: {e}")
        })?;
        let _ = ShowWindow(ov_hwnd, SW_SHOWNOACTIVATE);
        let _ = UpdateWindow(ov_hwnd);
        let wda_set_ok = SetWindowDisplayAffinity(ov_hwnd, WDA_EXCLUDEFROMCAPTURE).is_ok();
        let mut aff: u32 = 0;
        let _ = GetWindowDisplayAffinity(ov_hwnd, &mut aff);
        pump_messages_briefly();
        std::thread::sleep(Duration::from_millis(40));

        let mut pkt_wda = Vec::new();
        let _ = capturer.capture_into(moved_x, wy, PAT_W, PAT_H, PAT_W, PAT_H, &mut pkt_wda);
        let wda_excluded_overlay_transparent = !screen_a_health.all_black
            && pkt_wda.len() >= 8 + (PAT_W as usize * PAT_H as usize * 4)
            && compare_rgba_against_reference(
                &pkt_wda[8..],
                &ref_b,
                PAT_W as u32,
                PAT_H as u32,
                8,
            )
            .matched_within_tolerance_pct
                > 90.0;

        let _ = DestroyWindow(ov_hwnd);
        let _ = DestroyWindow(pat_hwnd);
        let _ = UnregisterClassW(PCWSTR(cls_ov.as_ptr()), Some(hinst.into()));
        let _ = UnregisterClassW(PCWSTR(cls_pat.as_ptr()), Some(hinst.into()));

        Ok(BackdropPatternRun {
            placed_behind_live_island,
            live_island_hwnd,
            print_window_a: pw_a_cmp,
            print_window_b: pw_b_cmp,
            print_window_hashes_differ: pw_hashes_differ,
            screen_a_all_black: screen_a_health.all_black,
            screen_a_cmp,
            screen_b_hashes_differ,
            screen_scaled_ok,
            screen_moved_ok,
            screen_zorder_ok,
            wda_set_ok,
            wda_verified_affinity: aff,
            wda_excluded_overlay_transparent,
            artifacts,
        })
    }
}

pub fn run_backdrop_suite(
    env: &EnvironmentContext,
    artifact_dir: &Path,
    logs: &mut Vec<String>,
) -> Vec<TestCaseResult> {
    let mut results = Vec::new();

    // Test 1 & 2: Pattern rendering, PrintWindow exact pixel validation, screen capture & WDA_EXCLUDEFROMCAPTURE
    let t0 = Instant::now();
    #[cfg(target_os = "windows")]
    match execute_win32_pattern_validation(env, artifact_dir) {
        Ok(run) => {
            let pw_ok = run.print_window_a.matched_within_tolerance_pct >= 99.0
                && run.print_window_b.matched_within_tolerance_pct >= 99.0
                && run.print_window_hashes_differ;
            logs.push(format!(
                "[backdrop] PrintWindow match A={:.1}% (MAE={:.2}), B={:.1}% (MAE={:.2}), hash_changed={}, WDA_set={} (aff=0x{:X}), screen_all_black={}",
                run.print_window_a.matched_within_tolerance_pct,
                run.print_window_a.mean_abs_error,
                run.print_window_b.matched_within_tolerance_pct,
                run.print_window_b.mean_abs_error,
                run.print_window_hashes_differ,
                run.wda_set_ok,
                run.wda_verified_affinity,
                run.screen_a_all_black
            ));

            results.push(TestCaseResult {
                id: "backdrop.deterministic_pattern_printwindow".into(),
                suite: "backdrop".into(),
                name: "Deterministic Color/Gradient Window Render, PrintWindow Pixel Match & Stale Detection".into(),
                status: if pw_ok && run.wda_set_ok && run.wda_verified_affinity == 0x11 {
                    TestStatus::Pass
                } else {
                    TestStatus::Fail
                },
                duration_ms: t0.elapsed().as_millis() as u64,
                summary: format!(
                    "Pattern A match={:.1}% (MAE {:.2}), Pattern B match={:.1}% (MAE {:.2}), stale-check hash changed={}, WDA_EXCLUDEFROMCAPTURE=0x{:X}",
                    run.print_window_a.matched_within_tolerance_pct,
                    run.print_window_a.mean_abs_error,
                    run.print_window_b.matched_within_tolerance_pct,
                    run.print_window_b.mean_abs_error,
                    run.print_window_hashes_differ,
                    run.wda_verified_affinity
                ),
                reason: (!pw_ok).then(|| "Captured deterministic test pattern deviated from reference".into()),
                needed_to_complete: None,
                artifacts: run.artifacts.clone(),
                details: serde_json::json!({
                    "patternA": run.print_window_a,
                    "patternB": run.print_window_b,
                    "hashesDiffer": run.print_window_hashes_differ,
                    "wdaSetOk": run.wda_set_ok,
                    "wdaAffinity": format!("0x{:X}", run.wda_verified_affinity),
                }),
            });

            let screen_full_pass = !run.screen_a_all_black
                && run.screen_a_cmp.matched_within_tolerance_pct >= 90.0
                && run.screen_b_hashes_differ
                && run.screen_scaled_ok
                && run.screen_moved_ok
                && run.screen_zorder_ok
                && run.wda_excluded_overlay_transparent;

            let screen_status = if screen_full_pass {
                TestStatus::Pass
            } else if run.screen_a_all_black && !env.is_interactive_default_desktop {
                TestStatus::Partial
            } else {
                TestStatus::Fail
            };

            results.push(TestCaseResult {
                id: "backdrop.live_screen_capture_and_exclusion".into(),
                suite: "backdrop".into(),
                name: "Live Screen Backdrop Capture (1:1, Scaled, Moved, Z-Order & WDA_EXCLUDEFROMCAPTURE)".into(),
                status: screen_status,
                duration_ms: t0.elapsed().as_millis() as u64,
                summary: if run.screen_a_all_black {
                    format!(
                        "Screen capture returned all-black pixels on isolated desktop '{}' (WDA API verified 0x{:X}; PrintWindow verified {:.1}%)",
                        env.desktop_name, run.wda_verified_affinity, run.print_window_a.matched_within_tolerance_pct
                    )
                } else {
                    format!(
                        "Screen match={:.1}%, stale_flip={}, 0.5x_scale={}, moved={}, z_order={}, wda_passthrough={}",
                        run.screen_a_cmp.matched_within_tolerance_pct,
                        run.screen_b_hashes_differ,
                        run.screen_scaled_ok,
                        run.screen_moved_ok,
                        run.screen_zorder_ok,
                        run.wda_excluded_overlay_transparent
                    )
                },
                reason: (!screen_full_pass).then(|| {
                    if run.screen_a_all_black && !env.is_interactive_default_desktop {
                        format!(
                            "Isolated desktop '{}' cannot observe real DWM desktop composition via screen BitBlt/DXGI; pixels are all-black",
                            env.desktop_name
                        )
                    } else {
                        "One or more live screen backdrop assertions failed".into()
                    }
                }),
                needed_to_complete: (!screen_full_pass).then(|| {
                    "Execute `cargo run --manifest-path src-tauri/Cargo.toml --bin native-test-harness -- --suite backdrop` on interactive desktop `WinSta0\\Default`."
                        .into()
                }),
                artifacts: run.artifacts,
                details: serde_json::json!({
                    "desktopName": env.desktop_name,
                    "placedBehindLiveIsland": run.placed_behind_live_island,
                    "liveIslandHwnd": run.live_island_hwnd,
                    "screenAllBlack": run.screen_a_all_black,
                    "screenPatternAComparison": run.screen_a_cmp,
                    "screenPatternBHashChanged": run.screen_b_hashes_differ,
                    "scaled05xOk": run.screen_scaled_ok,
                    "movedWindowOk": run.screen_moved_ok,
                    "zOrderRecoveryOk": run.screen_zorder_ok,
                    "wdaExcludePassthroughOk": run.wda_excluded_overlay_transparent,
                }),
            });
        }
        Err(err) => {
            logs.push(format!("[backdrop] pattern test error: {err}"));
            results.push(TestCaseResult {
                id: "backdrop.deterministic_pattern_printwindow".into(),
                suite: "backdrop".into(),
                name: "Deterministic Color/Gradient Window Render & Backdrop Capture".into(),
                status: TestStatus::Fail,
                duration_ms: t0.elapsed().as_millis() as u64,
                summary: err.clone(),
                reason: Some(err),
                needed_to_complete: None,
                artifacts: vec![],
                details: serde_json::json!({}),
            });
        }
    }

    // Test 3: Recovery after temporary capture failure + LatestFrameSlot resilience
    let t1 = Instant::now();
    let mut cap = GdiRectCapturer::new();
    let mut buf = Vec::new();
    let invalid_rejected = !cap.capture_into(0, 0, 0, 0, 0, 0, &mut buf);
    let screen_recovered = cap.capture_into(0, 0, 128, 64, 128, 64, &mut buf);
    let invalid_hwnd_rejected = capture_hwnd_print_window_rgba(0, 64, 64).is_err();

    let mut slot = LatestFrameSlot::new();
    let target = CaptureTarget {
        x: 0,
        y: 0,
        width: 128,
        height: 64,
        out_width: 128,
        out_height: 64,
    };
    let mut f1 = vec![0u8; 8 + 128 * 64 * 4];
    f1[0..4].copy_from_slice(&128u32.to_le_bytes());
    f1[4..8].copy_from_slice(&64u32.to_le_bytes());
    f1[8] = 10;
    let mut f2 = vec![0u8; 8 + 128 * 64 * 4];
    f2[0..4].copy_from_slice(&128u32.to_le_bytes());
    f2[4..8].copy_from_slice(&64u32.to_le_bytes());
    f2[8] = 240;
    slot.record_recovery();
    let _ = slot.publish(target, f1, 200, CaptureBackendKind::GdiFallback);
    let _ = slot.publish(target, f2, 180, CaptureBackendKind::Dxgi);
    let latest_wins = match slot.take_latest(false) {
        FrameTakeResult::NewFrame(fr) => {
            fr.seq == 2 && fr.bytes[8] == 240 && fr.backend == CaptureBackendKind::Dxgi
        }
        _ => false,
    };
    let core_recovery_ok = invalid_rejected && invalid_hwnd_rejected && latest_wins;
    let status = if core_recovery_ok && screen_recovered {
        TestStatus::Pass
    } else if core_recovery_ok && !env.is_interactive_default_desktop {
        TestStatus::Partial
    } else {
        TestStatus::Fail
    };
    logs.push(format!(
        "[backdrop] recovery check: invalid_rejected={invalid_rejected}, invalid_hwnd_rejected={invalid_hwnd_rejected}, screen_recovered={screen_recovered}, latest_wins={latest_wins}"
    ));

    results.push(TestCaseResult {
        id: "backdrop.failure_recovery_and_queue_bounds".into(),
        suite: "backdrop".into(),
        name: "Temporary Capture Failure Recovery & Latest-Frame-Wins Queue".into(),
        status,
        duration_ms: t1.elapsed().as_millis() as u64,
        summary: format!(
            "Invalid target rejected={invalid_rejected}, LatestFrameSlot recovery & latest-wins={latest_wins}, live screen BitBlt recovery={screen_recovered}"
        ),
        reason: (status != TestStatus::Pass).then(|| {
            if status == TestStatus::Partial {
                format!(
                    "Queue/slot recovery passed; screen BitBlt recovery is OS-blocked on isolated desktop '{}'",
                    env.desktop_name
                )
            } else {
                "Backdrop recovery or latest-frame-wins invariant failed".into()
            }
        }),
        needed_to_complete: (status == TestStatus::Partial).then(|| {
            "Re-run on `WinSta0\\Default` to verify live screen-DC GdiRectCapturer recovery after failure.".into()
        }),
        artifacts: vec![],
        details: serde_json::json!({
            "invalidTargetRejected": invalid_rejected,
            "invalidHwndRejected": invalid_hwnd_rejected,
            "screenBitBltRecovered": screen_recovered,
            "latestFrameWins": latest_wins,
        }),
    });

    results
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deterministic_pattern_comparison_detects_exact_match_and_inversion() {
        let a = render_deterministic_pattern_rgba(64, 32, false);
        let b = render_deterministic_pattern_rgba(64, 32, true);
        let exact = compare_rgba_against_reference(&a, &a, 64, 32, 0);
        assert_eq!(exact.mean_abs_error, 0.0);
        assert_eq!(exact.max_channel_error, 0);
        assert_eq!(exact.matched_within_tolerance_pct, 100.0);

        let mismatch = compare_rgba_against_reference(&a, &b, 64, 32, 6);
        assert!(mismatch.mean_abs_error > 40.0);
        assert!(mismatch.matched_within_tolerance_pct < 10.0);
    }
}
