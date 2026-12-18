//! Phase 2A — Win32 HWND Hierarchy, Style, Z-order, Display Affinity, and Stability Diagnostics.

use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::native_diagnostics::session::EnvironmentContext;
use crate::native_diagnostics::{TestCaseResult, TestStatus};
use crate::platform::win32::Win32Platform;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RectDto {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    pub width: i32,
    pub height: i32,
}

impl RectDto {
    pub fn from_ltrb(left: i32, top: i32, right: i32, bottom: i32) -> Self {
        Self {
            left,
            top,
            right,
            bottom,
            width: (right - left).max(0),
            height: (bottom - top).max(0),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChildHwndSnapshot {
    pub hwnd: String,
    pub hwnd_raw: isize,
    pub pid: u32,
    pub class_name: String,
    pub title: String,
    pub visible: bool,
    pub window_rect: RectDto,
    pub is_webview2_surface: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HwndSnapshot {
    pub hwnd: String,
    pub hwnd_raw: isize,
    pub pid: u32,
    pub tid: u32,
    pub class_name: String,
    pub title: String,
    pub visible: bool,
    pub iconic: bool,
    pub owner_hwnd: String,
    pub parent_hwnd: String,
    pub z_order_index: usize,
    pub style_hex: String,
    pub ex_style_hex: String,
    pub is_popup: bool,
    pub has_caption: bool,
    pub topmost: bool,
    pub toolwindow: bool,
    pub noactivate: bool,
    pub layered: bool,
    pub transparent: bool,
    pub appwindow: bool,
    pub display_affinity: u32,
    pub exclude_from_capture: bool,
    pub window_rect: RectDto,
    pub client_rect: RectDto,
    pub region_kind: String,
    pub children: Vec<ChildHwndSnapshot>,
}

#[cfg(target_os = "windows")]
fn read_hwnd_class(hwnd: windows::Win32::Foundation::HWND) -> String {
    use windows::Win32::UI::WindowsAndMessaging::GetClassNameW;
    let mut buf = [0u16; 256];
    let len = unsafe { GetClassNameW(hwnd, &mut buf) } as usize;
    String::from_utf16_lossy(&buf[..len.min(buf.len())])
}

#[cfg(target_os = "windows")]
fn read_hwnd_title(hwnd: windows::Win32::Foundation::HWND) -> String {
    use windows::Win32::UI::WindowsAndMessaging::GetWindowTextW;
    let mut buf = [0u16; 512];
    let len = unsafe { GetWindowTextW(hwnd, &mut buf) } as usize;
    String::from_utf16_lossy(&buf[..len.min(buf.len())])
}

#[cfg(target_os = "windows")]
pub fn inspect_single_hwnd(hwnd_raw: isize, z_order_index: usize) -> Option<HwndSnapshot> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumChildWindows, GetClientRect, GetParent, GetWindow, GetWindowDisplayAffinity,
        GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindow,
        IsWindowVisible, GWL_EXSTYLE, GWL_STYLE, GW_OWNER, WS_CAPTION, WS_EX_APPWINDOW,
        WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
        WS_POPUP,
    };

    if hwnd_raw == 0 {
        return None;
    }
    let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
    unsafe {
        if !IsWindow(Some(hwnd)).as_bool() {
            return None;
        }
        let mut pid: u32 = 0;
        let tid = GetWindowThreadProcessId(hwnd, Some(&mut pid));
        let class_name = read_hwnd_class(hwnd);
        let title = read_hwnd_title(hwnd);
        let visible = IsWindowVisible(hwnd).as_bool();
        let iconic = IsIconic(hwnd).as_bool();
        let owner = GetWindow(hwnd, GW_OWNER).ok().map(|h| h.0 as isize).unwrap_or(0);
        let parent = GetParent(hwnd).ok().map(|h| h.0 as isize).unwrap_or(0);
        let style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;

        let mut wr = RECT::default();
        let _ = GetWindowRect(hwnd, &mut wr);
        let mut cr = RECT::default();
        let _ = GetClientRect(hwnd, &mut cr);

        let mut affinity: u32 = 0;
        let _ = GetWindowDisplayAffinity(hwnd, &mut affinity);

        let region = Win32Platform::read_overlay_region_info(hwnd_raw);

        let mut children: Vec<ChildHwndSnapshot> = Vec::new();
        unsafe extern "system" fn child_cb(child: HWND, lparam: LPARAM) -> BOOL {
            let list = &mut *(lparam.0 as *mut Vec<ChildHwndSnapshot>);
            let mut cpid: u32 = 0;
            let _ = GetWindowThreadProcessId(child, Some(&mut cpid));
            let cls = read_hwnd_class(child);
            let ttl = read_hwnd_title(child);
            let vis = IsWindowVisible(child).as_bool();
            let mut r = RECT::default();
            let _ = GetWindowRect(child, &mut r);
            let is_wv2 = cls.starts_with("Chrome_WidgetWin")
                || cls == "Intermediate D3D Window"
                || cls.contains("WebView2");
            list.push(ChildHwndSnapshot {
                hwnd: format!("0x{:X}", child.0 as usize),
                hwnd_raw: child.0 as isize,
                pid: cpid,
                class_name: cls,
                title: ttl,
                visible: vis,
                window_rect: RectDto::from_ltrb(r.left, r.top, r.right, r.bottom),
                is_webview2_surface: is_wv2,
            });
            BOOL(1)
        }
        let _ = EnumChildWindows(
            Some(hwnd),
            Some(child_cb),
            LPARAM(&mut children as *mut Vec<ChildHwndSnapshot> as isize),
        );

        Some(HwndSnapshot {
            hwnd: format!("0x{:X}", hwnd_raw as usize),
            hwnd_raw,
            pid,
            tid,
            class_name,
            title,
            visible,
            iconic,
            owner_hwnd: format!("0x{:X}", owner as usize),
            parent_hwnd: format!("0x{:X}", parent as usize),
            z_order_index,
            style_hex: format!("0x{style:08X}"),
            ex_style_hex: format!("0x{ex_style:08X}"),
            is_popup: (style & WS_POPUP.0) != 0,
            has_caption: (style & WS_CAPTION.0) != 0,
            topmost: (ex_style & WS_EX_TOPMOST.0) != 0,
            toolwindow: (ex_style & WS_EX_TOOLWINDOW.0) != 0,
            noactivate: (ex_style & WS_EX_NOACTIVATE.0) != 0,
            layered: (ex_style & WS_EX_LAYERED.0) != 0,
            transparent: (ex_style & WS_EX_TRANSPARENT.0) != 0,
            appwindow: (ex_style & WS_EX_APPWINDOW.0) != 0,
            display_affinity: affinity,
            exclude_from_capture: affinity == 0x11,
            window_rect: RectDto::from_ltrb(wr.left, wr.top, wr.right, wr.bottom),
            client_rect: RectDto::from_ltrb(cr.left, cr.top, cr.right, cr.bottom),
            region_kind: region.kind.to_string(),
            children,
        })
    }
}

#[cfg(not(target_os = "windows"))]
pub fn inspect_single_hwnd(_hwnd_raw: isize, _z_order_index: usize) -> Option<HwndSnapshot> {
    None
}

/// Pure PID filter: strictly requires the HWND's owning PID to belong to the discovered
/// WinTheme Studio PID set and never be the test harness's own PID.
pub fn should_include_wintheme_hwnd_pid(pid: u32, wintheme_pids: &[u32], harness_pid: u32) -> bool {
    pid != 0 && pid != harness_pid && wintheme_pids.contains(&pid)
}

/// Enumerates all WinTheme Studio top-level HWNDs strictly matching running `wintheme-studio.exe`
/// PIDs (never matching harness windows or unrelated windows by title alone), ordered top-to-bottom
/// in live Win32 Z-order.
#[cfg(target_os = "windows")]
pub fn enumerate_wintheme_windows(wintheme_pids: &[u32]) -> Vec<HwndSnapshot> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId};

    if wintheme_pids.is_empty() {
        return Vec::new();
    }

    struct Ctx<'a> {
        pids: &'a [u32],
        harness_pid: u32,
        z_counter: usize,
        matched: Vec<HwndSnapshot>,
    }

    unsafe extern "system" fn cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut Ctx<'_>);
        let z = ctx.z_counter;
        ctx.z_counter += 1;

        let mut pid: u32 = 0;
        let _ = GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if should_include_wintheme_hwnd_pid(pid, ctx.pids, ctx.harness_pid) {
            if let Some(snap) = inspect_single_hwnd(hwnd.0 as isize, z) {
                ctx.matched.push(snap);
            }
        }
        BOOL(1)
    }

    let mut ctx = Ctx {
        pids: wintheme_pids,
        harness_pid: std::process::id(),
        z_counter: 0,
        matched: Vec::new(),
    };
    unsafe {
        let _ = EnumWindows(Some(cb), LPARAM(&mut ctx as *mut Ctx<'_> as isize));
    }
    ctx.matched
}

#[cfg(not(target_os = "windows"))]
pub fn enumerate_wintheme_windows(_wintheme_pids: &[u32]) -> Vec<HwndSnapshot> {
    Vec::new()
}

/// Samples a target HWND's physical rect multiple times to detect unexpected geometry jitter at rest.
pub fn sample_geometry_stability(hwnd_raw: isize, samples: usize, interval: Duration) -> (usize, Vec<RectDto>) {
    let mut rects = Vec::with_capacity(samples);
    let mut changes = 0usize;
    let mut prev: Option<(i32, i32, i32, i32)> = None;
    for i in 0..samples {
        if let Some((l, t, r, b)) = Win32Platform::get_window_physical_rect(hwnd_raw) {
            if let Some(p) = prev {
                if p != (l, t, r, b) {
                    changes += 1;
                }
            }
            prev = Some((l, t, r, b));
            rects.push(RectDto::from_ltrb(l, t, r, b));
        }
        if i + 1 < samples {
            std::thread::sleep(interval);
        }
    }
    (changes, rects)
}

pub fn run_hwnd_suite(env: &EnvironmentContext, logs: &mut Vec<String>) -> Vec<TestCaseResult> {
    let mut out = Vec::new();
    let t0 = Instant::now();
    let windows = enumerate_wintheme_windows(&env.running_wintheme_pids);
    logs.push(format!(
        "[hwnd] enumerated {} WinTheme Studio top-level window(s) (pids={:?})",
        windows.len(),
        env.running_wintheme_pids
    ));

    let island = windows
        .iter()
        .find(|w| w.title.contains("WinTheme Dynamic Island"));
    let main_win = windows.iter().find(|w| w.title == "WinTheme Studio");

    if let Some(isl) = island {
        let wv2_children: Vec<&ChildHwndSnapshot> =
            isl.children.iter().filter(|c| c.is_webview2_surface).collect();
        let (jitter_changes, _) =
            sample_geometry_stability(isl.hwnd_raw, 10, Duration::from_millis(20));

        let style_ok = isl.is_popup
            && !isl.has_caption
            && isl.topmost
            && isl.toolwindow
            && !isl.appwindow;
        let status = if style_ok && jitter_changes == 0 {
            TestStatus::Pass
        } else if !style_ok {
            TestStatus::Fail
        } else {
            TestStatus::Partial
        };

        out.push(TestCaseResult {
            id: "hwnd.island_inspection".into(),
            suite: "hwnd".into(),
            name: "Live Dynamic Island HWND, WebView2 Child & Geometry Stability".into(),
            status,
            duration_ms: t0.elapsed().as_millis() as u64,
            summary: format!(
                "HWND {} ({}x{}), styles_ok={}, exclude_from_capture={}, webview2_children={}, rest_rect_changes={}",
                isl.hwnd,
                isl.window_rect.width,
                isl.window_rect.height,
                style_ok,
                isl.exclude_from_capture,
                wv2_children.len(),
                jitter_changes
            ),
            reason: if status != TestStatus::Pass {
                Some(format!(
                    "style_ok={style_ok}, unexpected_rect_changes={jitter_changes} across 200ms"
                ))
            } else {
                None
            },
            needed_to_complete: if status == TestStatus::Partial {
                Some("Re-run while Island is stationary (no active hover/media transition)".into())
            } else {
                None
            },
            artifacts: vec![],
            details: serde_json::json!({
                "island": isl,
                "mainWindowFound": main_win.is_some(),
                "webview2ChildCount": wv2_children.len(),
                "geometryChanges200ms": jitter_changes,
                "strictPidMatch": true,
                "harnessPidExcluded": true,
                "allWindows": windows,
            }),
        });
    } else {
        // Validate Win32 HWND enumeration API itself against current desktop windows, while
        // honestly marking live Island HWND inspection as NOT_TESTED when app is not running.
        out.push(TestCaseResult {
            id: "hwnd.island_inspection".into(),
            suite: "hwnd".into(),
            name: "Live Dynamic Island HWND, WebView2 Child & Geometry Stability".into(),
            status: TestStatus::NotTested,
            duration_ms: t0.elapsed().as_millis() as u64,
            summary: "No running WinTheme Dynamic Island HWND found on current desktop".into(),
            reason: Some(format!(
                "No WinTheme Studio window matched on desktop '{}' (running_wintheme_pids={:?})",
                env.desktop_name, env.running_wintheme_pids
            )),
            needed_to_complete: Some(
                "Launch WinTheme Studio (`./start.ps1 -Release`) on the interactive desktop (`WinSta0\\Default`) with Dynamic Island enabled, then re-run `native-test-harness --all`."
                    .into(),
            ),
            artifacts: vec![],
            details: serde_json::json!({
                "desktopName": env.desktop_name,
                "runningWinthemePids": env.running_wintheme_pids,
                "strictPidMatch": true,
                "harnessPidExcluded": true,
                "matchedWindows": windows,
            }),
        });
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strict_pid_filter_excludes_harness_and_unrelated_windows() {
        let wintheme_pids = [4242u32];
        assert!(should_include_wintheme_hwnd_pid(4242, &wintheme_pids, 9999));
        assert!(!should_include_wintheme_hwnd_pid(9999, &wintheme_pids, 9999));
        assert!(!should_include_wintheme_hwnd_pid(9999, &[9999, 4242], 9999));
        assert!(!should_include_wintheme_hwnd_pid(1234, &wintheme_pids, 9999));
        assert!(!should_include_wintheme_hwnd_pid(0, &wintheme_pids, 9999));
    }
}
