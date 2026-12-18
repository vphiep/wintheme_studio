//! Phase 2F — Native Geometry, Per-Monitor DPI, `WM_DPICHANGED`, Multi-Monitor & Hidden Space Diagnostics.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::models::liquid_glass::DynamicIslandConfig;
use crate::native_diagnostics::hwnd::enumerate_wintheme_windows;
use crate::native_diagnostics::session::EnvironmentContext;
use crate::native_diagnostics::{TestCaseResult, TestStatus};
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
        id: "geometry.dpi_and_multimonitor".into(),
        suite: "geometry".into(),
        name: "Logical/Physical DPI Scaling, Multi-Monitor Bounds & WM_DPICHANGED".into(),
        status: geo_status,
        duration_ms: t0.elapsed().as_millis() as u64,
        summary: format!(
            "{} real monitor(s), {} geometry cases validated (failures={}), WM_DPICHANGED dispatch={wm_dpi_ok}",
            monitors.len(),
            evaluated.len(),
            failures.len()
        ),
        reason: (!failures.is_empty()).then(|| failures.join("; ")),
        needed_to_complete: None,
        artifacts: vec![],
        details: serde_json::json!({
            "monitors": monitors,
            "wmDpiChangedDispatchOk": wm_dpi_ok,
            "failures": failures,
            "cases": evaluated,
        }),
    });

    // 2. Hidden window screen-space leakage check on live WinTheme Studio windows
    let t1 = Instant::now();
    let wins = enumerate_wintheme_windows(&env.running_wintheme_pids);
    if !wins.is_empty() {
        let hidden_blocking: Vec<String> = wins
            .iter()
            .filter(|w| !w.visible && w.topmost && !w.transparent)
            .map(|w| format!("{} ({})", w.hwnd, w.title))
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
