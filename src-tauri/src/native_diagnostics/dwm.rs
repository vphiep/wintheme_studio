//! Phase 2B — Desktop Window Manager (DWM) Composition, Attributes & Timing Diagnostics.

use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::native_diagnostics::hwnd::{enumerate_wintheme_windows, RectDto};
use crate::native_diagnostics::session::EnvironmentContext;
use crate::native_diagnostics::{TestCaseResult, TestStatus};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DwmTimingSnapshot {
    pub hresult_hex: String,
    pub ok: bool,
    pub refresh_rate_hz: f64,
    pub qpc_refresh_period: u64,
    #[serde(default)]
    pub refresh_count: u64,
    pub frames_displayed: u64,
    pub frames_dropped: u64,
    pub frames_missed: u64,
    pub refresh_confirmed: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DwmWindowAttributesSnapshot {
    pub hwnd: String,
    pub title: String,
    pub extended_frame_bounds: Option<RectDto>,
    pub extended_frame_hr: String,
    pub cloaked: Option<u32>,
    pub cloaked_hr: String,
    pub corner_preference: Option<u32>,
    pub corner_preference_hr: String,
    pub border_color: Option<u32>,
    pub border_color_hr: String,
    pub immersive_dark_mode: Option<u32>,
    pub system_backdrop_type: Option<u32>,
}

#[cfg(target_os = "windows")]
pub fn query_dwm_composition_enabled() -> (bool, String) {
    use windows::Win32::Graphics::Dwm::DwmIsCompositionEnabled;
    unsafe {
        match DwmIsCompositionEnabled() {
            Ok(b) => (b.as_bool(), "0x00000000".into()),
            Err(e) => (false, format!("0x{:08X} ({})", e.code().0 as u32, e.message())),
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn query_dwm_composition_enabled() -> (bool, String) {
    (false, "non-windows".into())
}

#[cfg(target_os = "windows")]
pub fn query_dwm_timing() -> DwmTimingSnapshot {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{DwmGetCompositionTimingInfo, DWM_TIMING_INFO};

    let mut info = DWM_TIMING_INFO {
        cbSize: std::mem::size_of::<DWM_TIMING_INFO>() as u32,
        ..Default::default()
    };
    unsafe {
        match DwmGetCompositionTimingInfo(HWND::default(), &mut info) {
            Ok(()) => {
                let hz = if info.rateRefresh.uiDenominator > 0 {
                    info.rateRefresh.uiNumerator as f64 / info.rateRefresh.uiDenominator as f64
                } else {
                    0.0
                };
                DwmTimingSnapshot {
                    hresult_hex: "0x00000000".into(),
                    ok: true,
                    refresh_rate_hz: hz,
                    qpc_refresh_period: info.qpcRefreshPeriod,
                    refresh_count: info.cRefresh,
                    frames_displayed: info.cFramesDisplayed,
                    frames_dropped: info.cFramesDropped,
                    frames_missed: info.cFramesMissed,
                    refresh_confirmed: info.cRefreshConfirmed,
                }
            }
            Err(e) => DwmTimingSnapshot {
                hresult_hex: format!("0x{:08X} ({})", e.code().0 as u32, e.message()),
                ok: false,
                refresh_rate_hz: 0.0,
                qpc_refresh_period: 0,
                refresh_count: 0,
                frames_displayed: 0,
                frames_dropped: 0,
                frames_missed: 0,
                refresh_confirmed: 0,
            },
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn query_dwm_timing() -> DwmTimingSnapshot {
    DwmTimingSnapshot {
        hresult_hex: "non-windows".into(),
        ok: false,
        refresh_rate_hz: 0.0,
        qpc_refresh_period: 0,
        refresh_count: 0,
        frames_displayed: 0,
        frames_dropped: 0,
        frames_missed: 0,
        refresh_confirmed: 0,
    }
}

#[cfg(target_os = "windows")]
pub fn query_dwm_window_attributes(hwnd_raw: isize, title: &str) -> DwmWindowAttributesSnapshot {
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::Graphics::Dwm::{
        DwmGetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
        DWMWA_SYSTEMBACKDROP_TYPE, DWMWA_USE_IMMERSIVE_DARK_MODE, DWMWA_WINDOW_CORNER_PREFERENCE,
    };

    let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
    let fmt_hr = |res: windows::core::Result<()>| -> String {
        match res {
            Ok(()) => "0x00000000".into(),
            Err(e) => format!("0x{:08X}", e.code().0 as u32),
        }
    };

    unsafe {
        let mut ext_rect = RECT::default();
        let ext_res = DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut ext_rect as *mut _ as *mut std::ffi::c_void,
            std::mem::size_of::<RECT>() as u32,
        );
        let extended_frame_bounds = ext_res.as_ref().ok().map(|_| {
            RectDto::from_ltrb(ext_rect.left, ext_rect.top, ext_rect.right, ext_rect.bottom)
        });

        let mut cloaked: u32 = 0;
        let cloaked_res = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut _ as *mut std::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        );

        let mut corner: u32 = 0;
        let corner_res = DwmGetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &mut corner as *mut _ as *mut std::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        );

        let mut border: u32 = 0;
        let border_res = DwmGetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            &mut border as *mut _ as *mut std::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        );

        let mut dark: u32 = 0;
        let dark_ok = DwmGetWindowAttribute(
            hwnd,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
            &mut dark as *mut _ as *mut std::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        )
        .is_ok();

        let mut backdrop: u32 = 0;
        let backdrop_ok = DwmGetWindowAttribute(
            hwnd,
            DWMWA_SYSTEMBACKDROP_TYPE,
            &mut backdrop as *mut _ as *mut std::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        )
        .is_ok();

        DwmWindowAttributesSnapshot {
            hwnd: format!("0x{:X}", hwnd_raw as usize),
            title: title.to_string(),
            extended_frame_bounds,
            extended_frame_hr: fmt_hr(ext_res),
            cloaked: cloaked_res.as_ref().ok().map(|_| cloaked),
            cloaked_hr: fmt_hr(cloaked_res),
            corner_preference: corner_res.as_ref().ok().map(|_| corner),
            corner_preference_hr: fmt_hr(corner_res),
            border_color: border_res.as_ref().ok().map(|_| border),
            border_color_hr: fmt_hr(border_res),
            immersive_dark_mode: dark_ok.then_some(dark),
            system_backdrop_type: backdrop_ok.then_some(backdrop),
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn query_dwm_window_attributes(hwnd_raw: isize, title: &str) -> DwmWindowAttributesSnapshot {
    DwmWindowAttributesSnapshot {
        hwnd: format!("0x{:X}", hwnd_raw as usize),
        title: title.to_string(),
        extended_frame_bounds: None,
        extended_frame_hr: "non-windows".into(),
        cloaked: None,
        cloaked_hr: "non-windows".into(),
        corner_preference: None,
        corner_preference_hr: "non-windows".into(),
        border_color: None,
        border_color_hr: "non-windows".into(),
        immersive_dark_mode: None,
        system_backdrop_type: None,
    }
}

#[cfg(target_os = "windows")]
mod win_dwm_ext {
    use std::ffi::c_void;
    #[repr(C)]
    pub struct Margins {
        pub cx_left_width: i32,
        pub cx_right_width: i32,
        pub cy_top_height: i32,
        pub cy_bottom_height: i32,
    }
    #[link(name = "dwmapi")]
    extern "system" {
        pub fn DwmExtendFrameIntoClientArea(hwnd: *mut c_void, p_mar_inset: *const Margins) -> i32;
    }
}

#[cfg(target_os = "windows")]
fn run_dwm_frame_extension_contract() -> Result<serde_json::Value, String> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows::Win32::Graphics::Dwm::{
        DwmGetWindowAttribute, DwmSetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS,
        DWMWA_NCRENDERING_ENABLED, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, GetWindowRect, RegisterClassW, ShowWindow,
        UnregisterClassW, SW_SHOWNOACTIVATE, WNDCLASSW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        WS_POPUP,
    };

    unsafe extern "system" fn proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    let cls = w!("WinThemeHarnessDwmFrameWnd");
    let fmt_hr = |res: &windows::core::Result<()>| -> String {
        match res {
            Ok(()) => "0x00000000".into(),
            Err(e) => format!("0x{:08X} ({})", e.code().0 as u32, e.message()),
        }
    };

    unsafe {
        let hinst = GetModuleHandleW(None).map_err(|e| format!("GetModuleHandleW: {e}"))?;
        let _ = RegisterClassW(&WNDCLASSW {
            lpfnWndProc: Some(proc),
            hInstance: hinst.into(),
            lpszClassName: cls,
            ..Default::default()
        });
        let hwnd = CreateWindowExW(
            WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            cls,
            w!("HarnessDwmFrame"),
            WS_POPUP,
            80,
            80,
            240,
            64,
            None,
            None,
            Some(hinst.into()),
            None,
        )
        .map_err(|e| format!("CreateWindowExW dwm: {e}"))?;
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);

        let margins = win_dwm_ext::Margins {
            cx_left_width: -1,
            cx_right_width: -1,
            cy_top_height: -1,
            cy_bottom_height: -1,
        };
        let extend_hr_raw = win_dwm_ext::DwmExtendFrameIntoClientArea(hwnd.0, &margins);
        let extend_ok = extend_hr_raw >= 0;
        let extend_hr_str = format!("0x{:08X}", extend_hr_raw as u32);
        let corner_val = DWMWCP_DONOTROUND.0;
        let set_corner_res = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corner_val as *const _ as *const std::ffi::c_void,
            std::mem::size_of_val(&corner_val) as u32,
        );
        let mut read_corner: u32 = 0;
        let get_corner_res = DwmGetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &mut read_corner as *mut _ as *mut std::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        );
        let mut nc_enabled: u32 = 0;
        let nc_res = DwmGetWindowAttribute(
            hwnd,
            DWMWA_NCRENDERING_ENABLED,
            &mut nc_enabled as *mut _ as *mut std::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        );
        let mut wr = RECT::default();
        let _ = GetWindowRect(hwnd, &mut wr);
        let mut ext_r = RECT::default();
        let ext_bounds_res = DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut ext_r as *mut _ as *mut std::ffi::c_void,
            std::mem::size_of::<RECT>() as u32,
        );

        let _ = DestroyWindow(hwnd);
        let _ = UnregisterClassW(PCWSTR(cls.as_ptr()), Some(hinst.into()));

        let bounds_match = ext_bounds_res.is_ok()
            && ext_r.left == wr.left
            && ext_r.top == wr.top
            && ext_r.right == wr.right
            && ext_r.bottom == wr.bottom;
        let corner_ok = set_corner_res.is_ok() && get_corner_res.is_ok() && read_corner == 1;
        let ok = extend_ok && corner_ok && bounds_match;

        let details = serde_json::json!({
            "extendFrameHr": extend_hr_str,
            "setCornerPrefHr": fmt_hr(&set_corner_res),
            "getCornerPrefHr": fmt_hr(&get_corner_res),
            "cornerPreferenceReadback": read_corner,
            "ncRenderingEnabledHr": fmt_hr(&nc_res),
            "ncRenderingEnabled": nc_res.is_ok().then_some(nc_enabled != 0),
            "extendedFrameBoundsHr": fmt_hr(&ext_bounds_res),
            "windowRect": [wr.left, wr.top, wr.right, wr.bottom],
            "extendedFrameBounds": ext_bounds_res.is_ok().then_some([ext_r.left, ext_r.top, ext_r.right, ext_r.bottom]),
            "boundsMatch": bounds_match,
            "ok": ok,
        });
        if ok {
            Ok(details)
        } else {
            Err(format!("DWM frame extension contract mismatch: {details}"))
        }
    }
}

pub fn run_dwm_suite(env: &EnvironmentContext, logs: &mut Vec<String>) -> Vec<TestCaseResult> {
    let mut results = Vec::new();
    let t0 = Instant::now();
    let (enabled, enabled_hr) = query_dwm_composition_enabled();
    let timing = query_dwm_timing();
    logs.push(format!(
        "[dwm] composition_enabled={enabled} (hr={enabled_hr}), timing_ok={}, hz={:.2}, dropped={}, missed={}",
        timing.ok, timing.refresh_rate_hz, timing.frames_dropped, timing.frames_missed
    ));

    let comp_status = if enabled && timing.ok && timing.refresh_rate_hz > 0.0 {
        TestStatus::Pass
    } else if enabled {
        TestStatus::Partial
    } else {
        TestStatus::Fail
    };
    results.push(TestCaseResult {
        id: "dwm.composition_and_timing".into(),
        suite: "dwm".into(),
        name: "DWM Composition Status & Timing Info".into(),
        status: comp_status,
        duration_ms: t0.elapsed().as_millis() as u64,
        summary: format!(
            "DWM enabled={enabled} ({enabled_hr}), refresh={:.2}Hz, dropped={}, missed={}",
            timing.refresh_rate_hz, timing.frames_dropped, timing.frames_missed
        ),
        reason: if comp_status != TestStatus::Pass {
            Some(format!("DwmGetCompositionTimingInfo hr={}", timing.hresult_hex))
        } else {
            None
        },
        needed_to_complete: if comp_status == TestStatus::Partial {
            Some("Run on interactive desktop (`WinSta0\\Default`) so DWM timing telemetry is populated.".into())
        } else {
            None
        },
        artifacts: vec![],
        details: serde_json::json!({
            "compositionEnabled": enabled,
            "compositionHr": enabled_hr,
            "timing": timing,
        }),
    });

    // Ephemeral Win32 DwmExtendFrameIntoClientArea & DWMWCP_DONOTROUND frame extension contract
    let t_ext = Instant::now();
    #[cfg(target_os = "windows")]
    match run_dwm_frame_extension_contract() {
        Ok(details) => {
            logs.push("[dwm] DwmExtendFrameIntoClientArea(-1) & DWMWCP_DONOTROUND contract passed".into());
            results.push(TestCaseResult {
                id: "dwm.frame_extension_contract".into(),
                suite: "dwm".into(),
                name: "DWM Frame Extension (MARGINS=-1) & Corner Preference Contract".into(),
                status: TestStatus::Pass,
                duration_ms: t_ext.elapsed().as_millis() as u64,
                summary: "DwmExtendFrameIntoClientArea(-1)=0x00000000, DWMWCP_DONOTROUND=1 verified, extended frame bounds match GetWindowRect".into(),
                reason: None,
                needed_to_complete: None,
                artifacts: vec![],
                details,
            });
        }
        Err(err) => {
            logs.push(format!("[dwm] frame extension contract failed: {err}"));
            results.push(TestCaseResult {
                id: "dwm.frame_extension_contract".into(),
                suite: "dwm".into(),
                name: "DWM Frame Extension (MARGINS=-1) & Corner Preference Contract".into(),
                status: TestStatus::Fail,
                duration_ms: t_ext.elapsed().as_millis() as u64,
                summary: err.clone(),
                reason: Some(err),
                needed_to_complete: None,
                artifacts: vec![],
                details: serde_json::json!({}),
            });
        }
    }

    // Live application DWM window attribute validation
    let t1 = Instant::now();
    let wins = enumerate_wintheme_windows(&env.running_wintheme_pids);
    if let Some(isl) = wins.iter().find(|w| w.title.contains("WinTheme Dynamic Island")) {
        let attrs = query_dwm_window_attributes(isl.hwnd_raw, &isl.title);
        // Validate WinTheme Studio's transparent overlay DWM frame contract without silently
        // treating failed DwmGetWindowAttribute calls as passing:
        // - DWMWA_EXTENDED_FRAME_BOUNDS must read back cleanly and match GetWindowRect
        // - DWMWA_WINDOW_CORNER_PREFERENCE must read back cleanly as DWMWCP_DONOTROUND (1)
        // - DWMWA_BORDER_COLOR is write-only on Windows 11 (returns E_INVALIDARG 0x80070057 on
        //   readback): explicitly disclose OS write-only status rather than faking readback PASS.
        let bounds_match = attrs.extended_frame_bounds.as_ref().map_or(false, |eb| {
            eb.left == isl.window_rect.left
                && eb.top == isl.window_rect.top
                && eb.width == isl.window_rect.width
                && eb.height == isl.window_rect.height
        });
        let corner_status = match attrs.corner_preference {
            Some(1) => "verified_donotround",
            Some(_) => "mismatch",
            None => "read_failed",
        };
        let corner_ok = attrs.corner_preference == Some(1);
        let border_status = match attrs.border_color {
            Some(0xFFFF_FFFE) => "verified_none",
            Some(_) => "mismatch",
            None if attrs.border_color_hr == "0x80070057" => "write_only_not_readable_by_os",
            None => "read_failed",
        };
        let border_ok = matches!(
            border_status,
            "verified_none" | "write_only_not_readable_by_os"
        );
        let frame_ok = bounds_match && corner_ok && border_ok;
        let status = if frame_ok { TestStatus::Pass } else { TestStatus::Fail };
        results.push(TestCaseResult {
            id: "dwm.island_attributes".into(),
            suite: "dwm".into(),
            name: "Live Island DWM Attributes & Extended Frame Bounds".into(),
            status,
            duration_ms: t1.elapsed().as_millis() as u64,
            summary: format!(
                "HWND {}, bounds_match={bounds_match}, corner_pref={:?} ({corner_status}), border_color={border_status} (hr={}), cloaked={:?}",
                isl.hwnd,
                attrs.corner_preference,
                attrs.border_color_hr,
                attrs.cloaked
            ),
            reason: (!frame_ok).then(|| format!(
                "DWM frame config mismatch: bounds_match={bounds_match}, corner_pref={corner_status} (hr={}), border_color={border_status} (hr={})",
                attrs.corner_preference_hr,
                attrs.border_color_hr
            )),
            needed_to_complete: (!frame_ok).then(|| "Inspect DWM border/corner/frame margins on live Island".into()),
            artifacts: vec![],
            details: serde_json::json!({
                "attributes": attrs,
                "windowRect": isl.window_rect,
                "boundsMatch": bounds_match,
                "cornerPreferenceStatus": corner_status,
                "cornerPreferenceOk": corner_ok,
                "borderColorStatus": border_status,
                "borderColorVerifiedReadback": border_status == "verified_none",
            }),
        });
    } else {
        results.push(TestCaseResult {
            id: "dwm.island_attributes".into(),
            suite: "dwm".into(),
            name: "Live Island DWM Attributes & Extended Frame Bounds".into(),
            status: TestStatus::NotTested,
            duration_ms: t1.elapsed().as_millis() as u64,
            summary: "No live Dynamic Island HWND present to query DWM attributes".into(),
            reason: Some(format!("WinTheme Studio is not running on desktop '{}'", env.desktop_name)),
            needed_to_complete: Some("Launch WinTheme Studio on the interactive desktop and re-run.".into()),
            artifacts: vec![],
            details: serde_json::json!({}),
        });
    }

    results
}
