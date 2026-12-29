//! Phase 2E — Win32 Hit-Testing (`WM_NCHITTEST`), `WS_EX_NOACTIVATE`, and Click-Through Diagnostics.
//!
//! Strictly read-only against any live production WinTheme Studio HWND (never alters production
//! styles). Additionally verifies the OS-level `WS_EX_NOACTIVATE` + `WS_EX_TRANSPARENT` +
//! `WM_NCHITTEST -> HTTRANSPARENT` mechanics on an isolated, ephemeral harness-owned Win32 window.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use crate::native_diagnostics::hwnd::enumerate_wintheme_windows;
use crate::native_diagnostics::session::EnvironmentContext;
use crate::native_diagnostics::{TestCaseResult, TestStatus};

#[cfg(target_os = "windows")]
static HARNESS_CLICK_THROUGH: AtomicBool = AtomicBool::new(true);

#[cfg(target_os = "windows")]
fn send_nchittest(hwnd_raw: isize, screen_x: i32, screen_y: i32) -> Option<isize> {
    use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        SendMessageTimeoutW, SMTO_ABORTIFHUNG, WM_NCHITTEST,
    };
    let lp = (((screen_y as i16 as u16) as u32) << 16) | ((screen_x as i16 as u16) as u32);
    let mut res: usize = 0;
    let ok = unsafe {
        SendMessageTimeoutW(
            HWND(hwnd_raw as *mut std::ffi::c_void),
            WM_NCHITTEST,
            WPARAM(0),
            LPARAM(lp as isize),
            SMTO_ABORTIFHUNG,
            250,
            Some(&mut res),
        )
    };
    if ok.0 != 0 {
        Some(res as isize)
    } else {
        None
    }
}

#[cfg(target_os = "windows")]
fn run_ephemeral_overlay_contract_check() -> Result<serde_json::Value, String> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, GetForegroundWindow, GetWindowLongPtrW,
        RegisterClassW, SetForegroundWindow, SetLayeredWindowAttributes, SetWindowLongPtrW,
        ShowWindow, UnregisterClassW, WindowFromPoint, GWL_EXSTYLE, HTCLIENT, HTTRANSPARENT,
        LWA_ALPHA, SW_SHOW, SW_SHOWNOACTIVATE, WM_NCHITTEST, WNDCLASSW, WS_EX_LAYERED,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
    };

    unsafe extern "system" fn overlay_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if msg == WM_NCHITTEST {
            if HARNESS_CLICK_THROUGH.load(Ordering::Relaxed) {
                return LRESULT(HTTRANSPARENT as isize);
            }
            return LRESULT(HTCLIENT as isize);
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    unsafe extern "system" fn bg_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    let cls_overlay = w!("WinThemeHarnessHitOverlay");
    let cls_bg = w!("WinThemeHarnessHitBg");

    unsafe {
        let hinst = GetModuleHandleW(None).map_err(|e| format!("GetModuleHandleW: {e}"))?;
        let wc_ov = WNDCLASSW {
            lpfnWndProc: Some(overlay_proc),
            hInstance: hinst.into(),
            lpszClassName: cls_overlay,
            ..Default::default()
        };
        let _ = RegisterClassW(&wc_ov);

        let wc_bg = WNDCLASSW {
            lpfnWndProc: Some(bg_proc),
            hInstance: hinst.into(),
            lpszClassName: cls_bg,
            ..Default::default()
        };
        let _ = RegisterClassW(&wc_bg);

        let bg_hwnd = CreateWindowExW(
            Default::default(),
            cls_bg,
            w!("HarnessBg"),
            WS_POPUP,
            120,
            120,
            240,
            120,
            None,
            None,
            Some(hinst.into()),
            None,
        )
        .map_err(|e| format!("CreateWindowExW bg: {e}"))?;
        let _ = ShowWindow(bg_hwnd, SW_SHOW);
        let _ = SetForegroundWindow(bg_hwnd);
        let fg_before = GetForegroundWindow();

        HARNESS_CLICK_THROUGH.store(true, Ordering::SeqCst);
        let ov_ex =
            WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_LAYERED | WS_EX_TRANSPARENT;
        let ov_hwnd = CreateWindowExW(
            ov_ex,
            cls_overlay,
            w!("HarnessOverlay"),
            WS_POPUP,
            120,
            120,
            240,
            60,
            None,
            None,
            Some(hinst.into()),
            None,
        )
        .map_err(|e| {
            let _ = DestroyWindow(bg_hwnd);
            format!("CreateWindowExW overlay: {e}")
        })?;
        let _ = SetLayeredWindowAttributes(ov_hwnd, windows::Win32::Foundation::COLORREF(0), 255, LWA_ALPHA);
        let _ = ShowWindow(ov_hwnd, SW_SHOWNOACTIVATE);

        let fg_after_show = GetForegroundWindow();
        let no_focus_steal = fg_after_show != ov_hwnd && fg_after_show == fg_before;

        let read_ex = GetWindowLongPtrW(ov_hwnd, GWL_EXSTYLE) as u32;
        let has_noactivate = (read_ex & WS_EX_NOACTIVATE.0) != 0;
        let has_transparent = (read_ex & WS_EX_TRANSPARENT.0) != 0;
        let has_topmost = (read_ex & WS_EX_TOPMOST.0) != 0;

        let ht_pass_through = send_nchittest(ov_hwnd.0 as isize, 200, 140);
        let wfp_pass_through = WindowFromPoint(POINT { x: 200, y: 140 });
        let click_through_reached_bg = wfp_pass_through == bg_hwnd && wfp_pass_through != ov_hwnd;

        // Toggle interactive (remove WS_EX_TRANSPARENT while preserving WS_EX_NOACTIVATE)
        HARNESS_CLICK_THROUGH.store(false, Ordering::SeqCst);
        let next_ex = read_ex & !(WS_EX_TRANSPARENT.0 | WS_EX_LAYERED.0);
        let _ = SetWindowLongPtrW(ov_hwnd, GWL_EXSTYLE, next_ex as isize);
        let ht_interactive = send_nchittest(ov_hwnd.0 as isize, 200, 140);
        let wfp_interactive = WindowFromPoint(POINT { x: 200, y: 140 });
        let interactive_hit_overlay = wfp_interactive == ov_hwnd;

        let _ = DestroyWindow(ov_hwnd);
        let _ = DestroyWindow(bg_hwnd);
        let _ = UnregisterClassW(PCWSTR(cls_overlay.as_ptr()), Some(hinst.into()));
        let _ = UnregisterClassW(PCWSTR(cls_bg.as_ptr()), Some(hinst.into()));

        if !has_noactivate || !has_transparent || !has_topmost {
            return Err(format!(
                "Overlay ExStyle invariant failed: noactivate={has_noactivate}, transparent={has_transparent}, topmost={has_topmost}"
            ));
        }
        if ht_pass_through != Some(HTTRANSPARENT as isize) {
            return Err(format!(
                "Expected HTTRANSPARENT (-1) in pass-through mode, got {ht_pass_through:?}"
            ));
        }
        if ht_interactive != Some(HTCLIENT as isize) {
            return Err(format!(
                "Expected HTCLIENT (1) in interactive mode, got {ht_interactive:?}"
            ));
        }
        if !no_focus_steal {
            return Err("SW_SHOWNOACTIVATE overlay stole foreground activation from background window".into());
        }
        if !click_through_reached_bg {
            return Err(format!(
                "WindowFromPoint in pass-through mode did not pass through overlay to background window (got 0x{:X}, bg=0x{:X}, ov=0x{:X})",
                wfp_pass_through.0 as usize, bg_hwnd.0 as usize, ov_hwnd.0 as usize
            ));
        }
        if !interactive_hit_overlay {
            return Err(format!(
                "WindowFromPoint in interactive mode did not resolve to overlay window (got 0x{:X}, ov=0x{:X})",
                wfp_interactive.0 as usize, ov_hwnd.0 as usize
            ));
        }

        Ok(serde_json::json!({
            "hasNoActivate": has_noactivate,
            "hasTransparent": has_transparent,
            "hasTopmost": has_topmost,
            "noFocusSteal": no_focus_steal,
            "htPassThrough": ht_pass_through,
            "htInteractive": ht_interactive,
            "windowFromPointClickThroughToBg": click_through_reached_bg,
            "windowFromPointInteractiveHitOverlay": interactive_hit_overlay,
        }))
    }
}

pub fn run_hittest_suite(env: &EnvironmentContext, logs: &mut Vec<String>) -> Vec<TestCaseResult> {
    let mut results = Vec::new();

    // 1. Ephemeral Win32 overlay hit-test & WS_EX_NOACTIVATE contract check (runs anywhere)
    let t0 = Instant::now();
    #[cfg(target_os = "windows")]
    match run_ephemeral_overlay_contract_check() {
        Ok(details) => {
            logs.push("[hittest] ephemeral Win32 overlay WS_EX_NOACTIVATE & WM_NCHITTEST contract passed".into());
            results.push(TestCaseResult {
                id: "hittest.win32_overlay_contract".into(),
                suite: "hittest".into(),
                name: "Win32 WS_EX_NOACTIVATE & WM_NCHITTEST Click-Through Contract".into(),
                status: TestStatus::Pass,
                duration_ms: t0.elapsed().as_millis() as u64,
                summary: "Overlay verified: HTTRANSPARENT (-1) pass-through, HTCLIENT (1) interactive, zero focus steal".into(),
                reason: None,
                needed_to_complete: None,
                artifacts: vec![],
                details,
            });
        }
        Err(err) => {
            logs.push(format!("[hittest] contract error: {err}"));
            results.push(TestCaseResult {
                id: "hittest.win32_overlay_contract".into(),
                suite: "hittest".into(),
                name: "Win32 WS_EX_NOACTIVATE & WM_NCHITTEST Click-Through Contract".into(),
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

    // 2. Read-only live Island HWND hit-test & style audit (never alters production styles)
    let t1 = Instant::now();
    let wins = enumerate_wintheme_windows(&env.running_wintheme_pids);
    if let Some(isl) = wins.iter().find(|w| w.title.contains("WinTheme Dynamic Island")) {
        let cx = isl.window_rect.left + isl.window_rect.width / 2;
        let cy = isl.window_rect.top + (isl.window_rect.height / 2).max(1);
        let corner_x = isl.window_rect.left + 2;
        let corner_y = isl.window_rect.top + 2;

        #[cfg(target_os = "windows")]
        let (ht_center, ht_corner, wfp_center, wfp_corner) = {
            use windows::Win32::Foundation::POINT;
            use windows::Win32::UI::WindowsAndMessaging::WindowFromPoint;
            let wc = unsafe { WindowFromPoint(POINT { x: cx, y: cy }) }.0 as isize;
            let wm = unsafe { WindowFromPoint(POINT { x: corner_x, y: corner_y }) }.0 as isize;
            (
                send_nchittest(isl.hwnd_raw, cx, cy),
                send_nchittest(isl.hwnd_raw, corner_x, corner_y),
                Some(format!("0x{:X}", wc as usize)),
                Some(format!("0x{:X}", wm as usize)),
            )
        };
        #[cfg(not(target_os = "windows"))]
        let (ht_center, ht_corner, wfp_center, wfp_corner): (
            Option<isize>,
            Option<isize>,
            Option<String>,
            Option<String>,
        ) = (None, None, None, None);

        let noactivate_ok = isl.noactivate;
        let pass_ok = noactivate_ok && ht_center.is_some();
        logs.push(format!(
            "[hittest] live Island {} noactivate={}, transparent={}, ht_center={:?}, ht_corner={:?}, wfp_center={:?}, wfp_corner={:?}",
            isl.hwnd, isl.noactivate, isl.transparent, ht_center, ht_corner, wfp_center, wfp_corner
        ));
        results.push(TestCaseResult {
            id: "hittest.live_island_readonly".into(),
            suite: "hittest".into(),
            name: "Live Dynamic Island WS_EX_NOACTIVATE & WM_NCHITTEST Audit".into(),
            status: if pass_ok { TestStatus::Pass } else { TestStatus::Fail },
            duration_ms: t1.elapsed().as_millis() as u64,
            summary: format!(
                "HWND {}: noactivate={}, transparent={}, WM_NCHITTEST(center)={:?}, WM_NCHITTEST(margin)={:?}",
                isl.hwnd, isl.noactivate, isl.transparent, ht_center, ht_corner
            ),
            reason: (!pass_ok).then(|| "Live Island missing WS_EX_NOACTIVATE or unresponsive to WM_NCHITTEST".into()),
            needed_to_complete: None,
            artifacts: vec![],
            details: serde_json::json!({
                "hwnd": isl.hwnd,
                "noactivate": isl.noactivate,
                "transparent": isl.transparent,
                "layered": isl.layered,
                "htCenter": ht_center,
                "htMarginCorner": ht_corner,
                "windowFromPointCenter": wfp_center,
                "windowFromPointMarginCorner": wfp_corner,
            }),
        });
    } else {
        results.push(TestCaseResult {
            id: "hittest.live_island_readonly".into(),
            suite: "hittest".into(),
            name: "Live Dynamic Island WS_EX_NOACTIVATE & WM_NCHITTEST Audit".into(),
            status: TestStatus::NotTested,
            duration_ms: t1.elapsed().as_millis() as u64,
            summary: "No live Dynamic Island HWND present on current desktop".into(),
            reason: Some(format!("WinTheme Studio is not running on desktop '{}'", env.desktop_name)),
            needed_to_complete: Some("Launch WinTheme Studio on `WinSta0\\Default` and re-run to validate live Island hit-testing.".into()),
            artifacts: vec![],
            details: serde_json::json!({}),
        });
    }

    results
}
