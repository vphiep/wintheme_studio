//! Phase 2F — Native Geometry, Per-Monitor DPI, `WM_DPICHANGED`, Multi-Monitor & Hidden Space Diagnostics.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::models::liquid_glass::DynamicIslandConfig;
use crate::native_diagnostics::hwnd::enumerate_wintheme_windows;
use crate::native_diagnostics::session::EnvironmentContext;
use crate::native_diagnostics::{TestCaseResult, TestStatus};
use crate::platform::backdrop_capture::{CaptureBackendKind, CaptureTarget, LatestFrameSlot};
use crate::platform::backdrop_sampler::clamp_capture_box_to_monitor;
use crate::windows::dynamic_window_manager::DynamicWindowManager;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorDpiInfo {
    pub index: usize,
    pub is_primary: bool,
    pub full_rect: (i32, i32, i32, i32),
    pub work_rect: (i32, i32, i32, i32),
    pub dpi_x: u32,
    pub dpi_y: u32,
    pub scale_factor: f64,
    pub logical_size: (f64, f64),
}

#[cfg(target_os = "windows")]
pub fn enumerate_monitors_with_dpi() -> Vec<MonitorDpiInfo> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO,
    };
    use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};

    unsafe extern "system" fn cb(
        hmon: HMONITOR,
        _hdc: HDC,
        _rect: *mut RECT,
        lparam: LPARAM,
    ) -> BOOL {
        let list = &mut *(lparam.0 as *mut Vec<MonitorDpiInfo>);
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if GetMonitorInfoW(hmon, &mut info).as_bool() {
            let mut dx: u32 = 96;
            let mut dy: u32 = 96;
            let _ = GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, &mut dx, &mut dy);
            let scale = (dx as f64 / 96.0).max(0.5);
            let full = (
                info.rcMonitor.left,
                info.rcMonitor.top,
                info.rcMonitor.right,
                info.rcMonitor.bottom,
            );
            let work = (
                info.rcWork.left,
                info.rcWork.top,
                info.rcWork.right,
                info.rcWork.bottom,
            );
            let lw = (work.2 - work.0) as f64 / scale;
            let lh = (work.3 - work.1) as f64 / scale;
            list.push(MonitorDpiInfo {
                index: list.len(),
                is_primary: (info.dwFlags & 1) != 0,
                full_rect: full,
                work_rect: work,
                dpi_x: dx,
                dpi_y: dy,
                scale_factor: scale,
                logical_size: (lw, lh),
            });
        }
        BOOL(1)
    }

    let mut out = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(
            None,
            None,
            Some(cb),
            LPARAM(&mut out as *mut Vec<MonitorDpiInfo> as isize),
        );
    }
    out
}

#[cfg(not(target_os = "windows"))]
pub fn enumerate_monitors_with_dpi() -> Vec<MonitorDpiInfo> {
    Vec::new()
}

#[cfg(target_os = "windows")]
static DPI_MSG_RECEIVED: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "windows")]
fn test_wm_dpichanged_dispatch() -> Result<bool, String> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, RegisterClassW, SendMessageTimeoutW,
        UnregisterClassW, SMTO_ABORTIFHUNG, WM_DPICHANGED, WNDCLASSW, WS_POPUP,
    };

    unsafe extern "system" fn proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if msg == WM_DPICHANGED {
            DPI_MSG_RECEIVED.store(true, Ordering::SeqCst);
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    DPI_MSG_RECEIVED.store(false, Ordering::SeqCst);
    let cls = w!("WinThemeHarnessDpiWnd");
    unsafe {
        let hinst = GetModuleHandleW(None).map_err(|e| format!("GetModuleHandleW: {e}"))?;
        let wc = WNDCLASSW {
            lpfnWndProc: Some(proc),
            hInstance: hinst.into(),
            lpszClassName: cls,
            ..Default::default()
        };
        let _ = RegisterClassW(&wc);
        let hwnd = CreateWindowExW(
            Default::default(),
            cls,
            w!("HarnessDpi"),
            WS_POPUP,
            0,
            0,
            300,
            80,
            None,
            None,
            Some(hinst.into()),
            None,
        )
        .map_err(|e| format!("CreateWindowExW dpi: {e}"))?;

        let suggested = RECT {
            left: 100,
            top: 0,
            right: 550,
            bottom: 120,
        };
        let dpi_144: usize = (144 << 16) | 144;
        let mut res = 0usize;
        let sent = SendMessageTimeoutW(
            hwnd,
            WM_DPICHANGED,
            WPARAM(dpi_144),
            LPARAM(&suggested as *const RECT as isize),
            SMTO_ABORTIFHUNG,
            250,
            Some(&mut res),
        );
        let _ = DestroyWindow(hwnd);
        let _ = UnregisterClassW(PCWSTR(cls.as_ptr()), Some(hinst.into()));

        Ok(sent.0 != 0 && DPI_MSG_RECEIVED.load(Ordering::SeqCst))
    }
}

pub fn run_geometry_suite(env: &EnvironmentContext, logs: &mut Vec<String>) -> Vec<TestCaseResult> {
    let mut results = Vec::new();
    let t0 = Instant::now();
    let monitors = enumerate_monitors_with_dpi();
    let cfg = DynamicIslandConfig::default();

    // 1. Validate production DynamicWindowManager coordinate math on every real connected monitor
    // AND across mixed-DPI multi-monitor topologies (negative left monitor, 4K 200%, portrait).
    let mut scenarios: Vec<(String, (i32, i32, i32, i32, f64))> = monitors
        .iter()
        .map(|m| {
            (
                format!("real_monitor_{} ({}dpi)", m.index, m.dpi_x),
                (
                    m.work_rect.0,
                    m.work_rect.1,
                    (m.work_rect.2 - m.work_rect.0).max(1),
                    (m.work_rect.3 - m.work_rect.1).max(1),
                    m.scale_factor,
                ),
            )
        })
        .collect();
    scenarios.push(("synthetic_left_negative_125pct".into(), (-1920, 0, 1920, 1040, 1.25)));
    scenarios.push(("synthetic_4k_200pct".into(), (0, 0, 3840, 2120, 2.0)));
    scenarios.push(("synthetic_portrait_150pct".into(), (3840, 0, 1080, 1880, 1.5)));

    let mut failures = Vec::new();
    let mut evaluated = Vec::new();
    for (label, target) in &scenarios {
        for &(cw, ch, notch, popover) in &[
            (264.0, 42.0, false, false),
            (264.0, 42.0, true, false),
            (476.0, 372.0, false, true),
        ] {
            let rect = DynamicWindowManager::compute_physical_rect_for_monitor(
                *target, &cfg, cw, ch, notch, popover, 320.0, None, 0.0,
            );
            let (mx, my, mw, mh, scale) = *target;
            let in_x = rect.px >= mx && rect.px + rect.pw <= mx + mw + 1;
            let in_y = rect.py >= my && rect.py + rect.ph <= my + mh + 1;
            let scale_ok = ((rect.pw as f64 / rect.logical_w) - scale).abs() < 0.05;
            if !in_x || !in_y || !scale_ok {
                failures.push(format!(
                    "{label} (notch={notch}, popover={popover}): rect=({},{},{}x{}) out of bounds ({},{},{}x{})",
                    rect.px, rect.py, rect.pw, rect.ph, mx, my, mw, mh
                ));
            }
            evaluated.push(serde_json::json!({
                "scenario": label,
                "notch": notch,
                "popover": popover,
                "physical": [rect.px, rect.py, rect.pw, rect.ph],
                "logical": [rect.logical_w, rect.logical_h],
                "scale": rect.scale,
            }));
        }
    }

    #[cfg(target_os = "windows")]
    let wm_dpi_ok = test_wm_dpichanged_dispatch().unwrap_or(false);
    #[cfg(not(target_os = "windows"))]
    let wm_dpi_ok = false;

    logs.push(format!(
        "[geometry] monitors={}, evaluated_cases={}, failures={}, wm_dpichanged_ok={wm_dpi_ok}",
        monitors.len(),
        evaluated.len(),
        failures.len()
    ));

    let geo_status = if failures.is_empty() && wm_dpi_ok {
        TestStatus::Pass
    } else {
        TestStatus::Fail
    };

    results.push(TestCaseResult {
        id: "geometry.dpi_math_and_wm_dpichanged".into(),
        suite: "geometry".into(),
        name: "Logical/Physical DPI Math, Synthetic Topologies & WM_DPICHANGED".into(),
        status: geo_status,
        duration_ms: t0.elapsed().as_millis() as u64,
        summary: format!(
            "{} real monitor(s) + 3 synthetic mixed-DPI topologies ({} cases, failures={}), WM_DPICHANGED dispatch={wm_dpi_ok}",
            monitors.len(),
            evaluated.len(),
            failures.len()
        ),
        reason: (!failures.is_empty()).then(|| failures.join("; ")),
        needed_to_complete: None,
        artifacts: vec![],
        details: serde_json::json!({
            "scope": "connected_plus_synthetic_coordinate_math",
            "monitors": monitors,
            "wmDpiChangedDispatchOk": wm_dpi_ok,
            "failures": failures,
            "cases": evaluated,
        }),
    });

    // 1A-2. Comprehensive 9-Scenario Multi-Monitor & Mixed-DPI Contract Matrix (SIMULATED —
    // explicitly separated from physical multi-monitor hardware acceptance below).
    let t_mm = Instant::now();
    let (mm_scenarios, mm_failures) = evaluate_multimonitor_contract_matrix(&cfg, wm_dpi_ok);
    logs.push(format!(
        "[geometry] simulated_multimonitor_contract: scenarios={}, failures={}",
        mm_scenarios.len(),
        mm_failures.len()
    ));
    results.push(TestCaseResult {
        id: "geometry.multimonitor_mixed_dpi_contract".into(),
        suite: "geometry".into(),
        name: "Simulated Multi-Monitor, Mixed-DPI, Orientation, Resolution & DXGI Transition Contract (9 Scenarios)".into(),
        status: if mm_failures.is_empty() {
            TestStatus::Pass
        } else {
            TestStatus::Fail
        },
        duration_ms: t_mm.elapsed().as_millis() as u64,
        summary: format!(
            "SIMULATED contract matrix: {}/9 scenarios passed (failures={}); does NOT replace physical dual-monitor acceptance",
            mm_scenarios.len().saturating_sub(mm_failures.len()),
            mm_failures.len()
        ),
        reason: (!mm_failures.is_empty()).then(|| mm_failures.join("; ")),
        needed_to_complete: None,
        artifacts: vec![],
        details: serde_json::json!({
            "executionKind": "simulated_contract",
            "isPhysicalHardwareTest": false,
            "scenarioCount": mm_scenarios.len(),
            "failures": mm_failures,
            "scenarios": mm_scenarios,
        }),
    });

    // 1B. Honest physical multi-monitor & mixed-DPI verification (NEVER marks synthetic math as physical PASS)
    let distinct_dpis: std::collections::BTreeSet<u32> = monitors.iter().map(|m| m.dpi_x).collect();
    let has_physical_multimon = monitors.len() >= 2;
    let has_mixed_dpi = distinct_dpis.len() >= 2;
    let physical_mm_status = if has_physical_multimon && has_mixed_dpi {
        TestStatus::Pass
    } else {
        TestStatus::Partial
    };
    results.push(TestCaseResult {
        id: "geometry.physical_multimonitor_and_mixed_dpi".into(),
        suite: "geometry".into(),
        name: "Physical Multi-Monitor, Mixed-DPI & Cross-Monitor Verification".into(),
        status: physical_mm_status,
        duration_ms: 0,
        summary: if has_physical_multimon {
            format!(
                "{} physical monitors detected, distinct DPIs={:?} (mixed_dpi={has_mixed_dpi})",
                monitors.len(),
                distinct_dpis
            )
        } else {
            format!(
                "Only {} physical monitor attached ({}dpi); multi-monitor & mixed-DPI physical tests require >= 2 displays",
                monitors.len(),
                monitors.first().map(|m| m.dpi_x).unwrap_or(96)
            )
        },
        reason: (physical_mm_status != TestStatus::Pass).then(|| {
            if !has_physical_multimon {
                format!(
                    "Host currently has only {} physical monitor attached; synthetic multi-monitor math is NOT counted as physical validation.",
                    monitors.len()
                )
            } else {
                format!(
                    "{} monitors attached, but all share identical DPI ({:?}); mixed-DPI physical transition not exercised.",
                    monitors.len(),
                    distinct_dpis
                )
            }
        }),
        needed_to_complete: (physical_mm_status != TestStatus::Pass).then(|| {
            "Connect a second physical display with different Windows scaling (e.g. 100% + 125%/150%), move Dynamic Island across monitors, and re-run `--suite geometry`.".into()
        }),
        artifacts: vec![],
        details: serde_json::json!({
            "physicalMonitorCount": monitors.len(),
            "distinctDpis": distinct_dpis,
            "hasPhysicalMultiMonitor": has_physical_multimon,
            "hasMixedDpi": has_mixed_dpi,
            "monitors": monitors,
        }),
    });

    // 2. Hidden window screen-space leakage check on live WinTheme Studio windows
    let t1 = Instant::now();
    let wins = enumerate_wintheme_windows(&env.running_wintheme_pids);
    if !wins.is_empty() {
        let hidden_blocking: Vec<String> = wins
            .iter()
            .filter(|w| is_hidden_screen_space_anomaly(w))
            .map(|w| format!("{} ({}, {}x{})", w.hwnd, w.title, w.window_rect.width, w.window_rect.height))
            .collect();
        results.push(TestCaseResult {
            id: "geometry.hidden_screen_space".into(),
            suite: "geometry".into(),
            name: "Hidden Overlay Screen-Space & Input Leakage Audit".into(),
            status: if hidden_blocking.is_empty() {
                TestStatus::Pass
            } else {
                TestStatus::Fail
            },
            duration_ms: t1.elapsed().as_millis() as u64,
            summary: format!(
                "Inspected {} WinTheme window(s); hidden input-blocking anomalies={}",
                wins.len(),
                hidden_blocking.len()
            ),
            reason: (!hidden_blocking.is_empty()).then(|| hidden_blocking.join(", ")),
            needed_to_complete: None,
            artifacts: vec![],
            details: serde_json::json!({ "windows": wins, "anomalies": hidden_blocking }),
        });
    } else {
        results.push(TestCaseResult {
            id: "geometry.hidden_screen_space".into(),
            suite: "geometry".into(),
            name: "Hidden Overlay Screen-Space & Input Leakage Audit".into(),
            status: TestStatus::NotTested,
            duration_ms: t1.elapsed().as_millis() as u64,
            summary: "No live WinTheme Studio HWNDs found to inspect hidden screen-space state".into(),
            reason: Some(format!("WinTheme Studio is not running on desktop '{}'", env.desktop_name)),
            needed_to_complete: Some("Run while WinTheme Studio is active (and toggle Island hidden) on `WinSta0\\Default`.".into()),
            artifacts: vec![],
            details: serde_json::json!({}),
        });
    }

    results
}

/// Evaluates all 9 required multi-monitor & mixed-DPI transition scenarios against production
/// `DynamicWindowManager`, `backdrop_sampler`, and `LatestFrameSlot` logic.
///
/// Strictly classified as `simulated_contract` — never reported as physical dual-monitor PASS.
pub fn evaluate_multimonitor_contract_matrix(
    cfg: &DynamicIslandConfig,
    wm_dpi_dispatch_ok: bool,
) -> (Vec<serde_json::Value>, Vec<String>) {
    let mut scenarios = Vec::new();
    let mut failures = Vec::new();

    let check_monitor_rect = |name: &str,
                              mon: (i32, i32, i32, i32, f64),
                              cw: f64,
                              ch: f64,
                              notch: bool,
                              popover: bool|
     -> Result<serde_json::Value, String> {
        let rect = DynamicWindowManager::compute_physical_rect_for_monitor(
            mon, cfg, cw, ch, notch, popover, 320.0, None, 0.0,
        );
        let (mx, my, mw, mh, scale) = mon;
        let in_x = rect.px >= mx && rect.px + rect.pw <= mx + mw + 1;
        let in_y = rect.py >= my && rect.py + rect.ph <= my + mh + 1;
        let scale_ok = ((rect.pw as f64 / rect.logical_w) - scale).abs() < 0.05;
        let mon_bounds = (mx, my, mx + mw, my + mh);
        let clamped = clamp_capture_box_to_monitor(
            rect.px,
            rect.py - 5, // notch top overhang
            rect.pw,
            rect.ph,
            mon_bounds,
        );
        let capture_ok = clamped
            .as_ref()
            .map(|r| r.src_x1 <= mw as u32 && r.src_y1 <= mh as u32 && r.copy_w() > 0 && r.copy_h() > 0)
            .unwrap_or(false);
        if !in_x || !in_y || !scale_ok || !capture_ok {
            return Err(format!(
                "{name}: in_x={in_x} in_y={in_y} scale_ok={scale_ok} capture_ok={capture_ok} rect=({},{},{}x{}) mon=({},{},{}x{}@{scale})",
                rect.px, rect.py, rect.pw, rect.ph, mx, my, mw, mh
            ));
        }
        Ok(serde_json::json!({
            "rect": [rect.px, rect.py, rect.pw, rect.ph],
            "logical": [rect.logical_w, rect.logical_h],
            "scale": rect.scale,
            "captureClampedOk": capture_ok,
        }))
    };

    // 1. Primary 100% DPI + Secondary 125% DPI
    let s1 = (
        check_monitor_rect("s1_primary_100", (0, 0, 1920, 1040, 1.0), 476.0, 316.0, false, false),
        check_monitor_rect("s1_secondary_125", (1920, 0, 1920, 1040, 1.25), 476.0, 316.0, false, false),
    );
    match s1 {
        (Ok(a), Ok(b)) => scenarios.push(serde_json::json!({ "id": "1_primary_100_secondary_125", "mode": "simulated", "pass": true, "primary": a, "secondary": b })),
        (Err(e), _) | (_, Err(e)) => {
            failures.push(e.clone());
            scenarios.push(serde_json::json!({ "id": "1_primary_100_secondary_125", "mode": "simulated", "pass": false, "error": e }));
        }
    }

    // 2. Primary 125% DPI + Secondary 150% DPI
    let s2 = (
        check_monitor_rect("s2_primary_125", (0, 0, 1920, 1040, 1.25), 476.0, 372.0, false, true),
        check_monitor_rect("s2_secondary_150", (1920, 0, 2560, 1400, 1.5), 476.0, 372.0, false, true),
    );
    match s2 {
        (Ok(a), Ok(b)) => scenarios.push(serde_json::json!({ "id": "2_primary_125_secondary_150", "mode": "simulated", "pass": true, "primary": a, "secondary": b })),
        (Err(e), _) | (_, Err(e)) => {
            failures.push(e.clone());
            scenarios.push(serde_json::json!({ "id": "2_primary_125_secondary_150", "mode": "simulated", "pass": false, "error": e }));
        }
    }

    // 3. Island crossing monitor boundaries (negative left + right boundary clamping without cross-monitor bleed)
    let left_mon = (-1920, 0, 0, 1080);
    let right_mon = (0, 0, 1920, 1080);
    let straddle_left = clamp_capture_box_to_monitor(-200, 0, 400, 100, left_mon);
    let straddle_right = clamp_capture_box_to_monitor(-200, 0, 400, 100, right_mon);
    let boundary_ok = straddle_left
        .as_ref()
        .map(|r| r.src_x0 == 1720 && r.src_x1 == 1920 && r.copy_w() == 200)
        .unwrap_or(false)
        && straddle_right
            .as_ref()
            .map(|r| r.src_x0 == 0 && r.src_x1 == 200 && r.copy_w() == 200)
            .unwrap_or(false);
    if !boundary_ok {
        failures.push("3_cross_monitor_boundary: capture box clamping failed across monitor seam".into());
    }
    scenarios.push(serde_json::json!({
        "id": "3_cross_monitor_boundary",
        "mode": "simulated",
        "pass": boundary_ok,
        "leftSliceWidthPx": straddle_left.map(|r| r.copy_w()),
        "rightSliceWidthPx": straddle_right.map(|r| r.copy_w()),
    }));

    // 4. Monitor orientation change (Landscape 1920x1080 -> Portrait 1080x1920 @ 150%)
    let s4 = (
        check_monitor_rect("s4_landscape", (0, 0, 1920, 1040, 1.25), 476.0, 316.0, true, false),
        check_monitor_rect("s4_portrait", (0, 0, 1080, 1880, 1.5), 476.0, 316.0, true, false),
    );
    match s4 {
        (Ok(l), Ok(p)) => scenarios.push(serde_json::json!({
            "id": "4_orientation_landscape_to_portrait",
            "mode": "simulated",
            "pass": true,
            "landscape": l,
            "portrait": p,
            "rotatedDxgiFallbackPolicy": "gdi_fallback_on_non_identity_rotation",
        })),
        (Err(e), _) | (_, Err(e)) => {
            failures.push(e.clone());
            scenarios.push(serde_json::json!({ "id": "4_orientation_landscape_to_portrait", "mode": "simulated", "pass": false, "error": e }));
        }
    }

    // 5. Primary monitor change (primary origin swaps from 1920x1080@125% to 2560x1440@150%, old display becomes negative-left)
    let s5 = (
        check_monitor_rect("s5_new_primary", (0, 0, 2560, 1400, 1.5), 476.0, 316.0, false, false),
        check_monitor_rect("s5_old_primary_now_neg_left", (-1920, 0, 1920, 1040, 1.25), 476.0, 316.0, false, false),
    );
    match s5 {
        (Ok(a), Ok(b)) => scenarios.push(serde_json::json!({ "id": "5_primary_monitor_change", "mode": "simulated", "pass": true, "newPrimary": a, "demotedLeft": b })),
        (Err(e), _) | (_, Err(e)) => {
            failures.push(e.clone());
            scenarios.push(serde_json::json!({ "id": "5_primary_monitor_change", "mode": "simulated", "pass": false, "error": e }));
        }
    }

    // 6. Monitor disconnect / reconnect (active target on M1 falls back cleanly to M0 on disconnect, restores on reconnect)
    let m0 = (0, 0, 1920, 1040, 1.25);
    let m1 = (1920, 0, 2560, 1400, 1.5);
    let before_disc = check_monitor_rect("s6_on_m1", m1, 264.0, 42.0, true, false);
    let after_disc = check_monitor_rect("s6_fallback_m0", m0, 264.0, 42.0, true, false);
    let after_reconn = check_monitor_rect("s6_reconnected_m1", m1, 264.0, 42.0, true, false);
    let s6_ok = before_disc.is_ok() && after_disc.is_ok() && after_reconn.is_ok();
    if !s6_ok {
        failures.push("6_monitor_disconnect_reconnect: monitor fallback/restore rect invalid".into());
    }
    scenarios.push(serde_json::json!({
        "id": "6_monitor_disconnect_reconnect",
        "mode": "simulated",
        "pass": s6_ok,
    }));

    // 7. Resolution changes (1920x1080 -> 2560x1440 -> 1280x720)
    let r1 = check_monitor_rect("s7_1080p", (0, 0, 1920, 1040, 1.25), 476.0, 316.0, false, false);
    let r2 = check_monitor_rect("s7_1440p", (0, 0, 2560, 1400, 1.25), 476.0, 316.0, false, false);
    let r3 = check_monitor_rect("s7_720p", (0, 0, 1280, 680, 1.0), 476.0, 316.0, false, false);
    let s7_ok = r1.is_ok() && r2.is_ok() && r3.is_ok();
    if !s7_ok {
        failures.push("7_resolution_change: resolution clamping failed".into());
    }
    scenarios.push(serde_json::json!({
        "id": "7_resolution_change",
        "mode": "simulated",
        "pass": s7_ok,
    }));

    // 8. Runtime DPI changes while running (WM_DPICHANGED + logical size invariance across 100/125/150/200%)
    let mut dpi_logical_ok = wm_dpi_dispatch_ok;
    let mut dpi_samples = Vec::new();
    for scale in [1.0_f64, 1.25, 1.5, 2.0] {
        let mon = (0, 0, (1920.0 * scale) as i32, (1040.0 * scale) as i32, scale);
        let rect = DynamicWindowManager::compute_physical_rect_for_monitor(
            mon, cfg, 264.0, 42.0, true, false, 320.0, None, 0.0,
        );
        let ratio = rect.pw as f64 / rect.logical_w;
        if (ratio - scale).abs() >= 0.05 {
            dpi_logical_ok = false;
        }
        dpi_samples.push(serde_json::json!({ "scale": scale, "pw": rect.pw, "logicalW": rect.logical_w }));
    }
    if !dpi_logical_ok {
        failures.push(format!("8_runtime_dpi_change: wm_dpi_dispatch_ok={wm_dpi_dispatch_ok} or logical invariance failed"));
    }
    scenarios.push(serde_json::json!({
        "id": "8_runtime_dpi_change_wm_dpichanged",
        "mode": "simulated_plus_live_win32_msg",
        "pass": dpi_logical_ok,
        "wmDpiChangedDispatchOk": wm_dpi_dispatch_ok,
        "samples": dpi_samples,
    }));

    // 9. DXGI duplication recreation after monitor transition (stale frame cleared, new monitor target delivered cleanly)
    let mut slot = LatestFrameSlot::new();
    let mon_a_target = CaptureTarget { x: 765, y: 0, width: 390, height: 98, out_width: 8, out_height: 8 };
    let mon_b_target = CaptureTarget { x: 2685, y: 0, width: 390, height: 98, out_width: 8, out_height: 8 };
    let mut pkt_a = vec![11u8; 8 + 8 * 8 * 4];
    pkt_a[0..4].copy_from_slice(&8u32.to_le_bytes());
    pkt_a[4..8].copy_from_slice(&8u32.to_le_bytes());
    let mut pkt_b = vec![22u8; 8 + 8 * 8 * 4];
    pkt_b[0..4].copy_from_slice(&8u32.to_le_bytes());
    pkt_b[4..8].copy_from_slice(&8u32.to_le_bytes());
    slot.publish(mon_a_target, pkt_a, 800, CaptureBackendKind::Dxgi);
    slot.clear_frames();
    slot.record_recovery();
    let (pub_b, _) = slot.publish(mon_b_target, pkt_b, 850, CaptureBackendKind::Dxgi);
    let m_after = slot.snapshot_metrics(true, true, mon_b_target);
    let s9_ok = pub_b && m_after.recovery_restarts == 1 && m_after.queue_depth == 1 && m_after.dxgi_frames_captured == 2;
    if !s9_ok {
        failures.push("9_dxgi_duplication_recreation: recovery / stale-frame clear invariant failed".into());
    }
    scenarios.push(serde_json::json!({
        "id": "9_dxgi_duplication_recreation_after_transition",
        "mode": "simulated",
        "pass": s9_ok,
        "recoveryRestarts": m_after.recovery_restarts,
        "queueDepth": m_after.queue_depth,
    }));

    (scenarios, failures)
}

/// Identifies hidden WinTheme application windows that still reserve non-zero topmost opaque
/// screen space (excluding zero-area OS-injected IME helper windows such as `IME` / `MSCTFIME UI`).
pub fn is_hidden_screen_space_anomaly(w: &crate::native_diagnostics::hwnd::HwndSnapshot) -> bool {
    let is_os_ime = w.class_name == "IME" || w.class_name == "MSCTFIME UI";
    let has_area = w.window_rect.width > 0 && w.window_rect.height > 0;
    !is_os_ime && !w.visible && w.topmost && !w.transparent && has_area
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native_diagnostics::hwnd::{HwndSnapshot, RectDto};

    fn dummy_hwnd(class_name: &str, visible: bool, topmost: bool, transparent: bool, w: i32, h: i32) -> HwndSnapshot {
        HwndSnapshot {
            hwnd: "0x1".into(),
            hwnd_raw: 1,
            pid: 1,
            tid: 1,
            class_name: class_name.into(),
            title: class_name.into(),
            visible,
            iconic: false,
            owner_hwnd: "0x0".into(),
            parent_hwnd: "0x0".into(),
            z_order_index: 0,
            style_hex: "0x0".into(),
            ex_style_hex: "0x0".into(),
            is_popup: true,
            has_caption: false,
            topmost,
            toolwindow: true,
            noactivate: true,
            layered: false,
            transparent,
            appwindow: false,
            display_affinity: 0,
            exclude_from_capture: false,
            window_rect: RectDto::from_ltrb(0, 0, w, h),
            client_rect: RectDto::from_ltrb(0, 0, w, h),
            region_kind: "none".into(),
            children: vec![],
        }
    }

    #[test]
    fn hidden_screen_space_ignores_os_ime_and_catches_real_hidden_topmost_overlay() {
        let ime = dummy_hwnd("IME", false, true, false, 0, 0);
        let msctf = dummy_hwnd("MSCTFIME UI", false, true, false, 0, 0);
        let leaked = dummy_hwnd("Tauri Window", false, true, false, 390, 98);
        let safe_hidden = dummy_hwnd("Tauri Window", false, true, true, 390, 98);

        assert!(!is_hidden_screen_space_anomaly(&ime));
        assert!(!is_hidden_screen_space_anomaly(&msctf));
        assert!(is_hidden_screen_space_anomaly(&leaked));
        assert!(!is_hidden_screen_space_anomaly(&safe_hidden));
    }

    #[test]
    fn simulated_multimonitor_contract_matrix_covers_all_9_scenarios() {
        let cfg = DynamicIslandConfig::default();
        let (scenarios, failures) = evaluate_multimonitor_contract_matrix(&cfg, true);
        assert_eq!(scenarios.len(), 9);
        assert!(failures.is_empty(), "unexpected failures: {failures:?}");
    }
}
