//! Phase 5 — Native Performance Instrumentation, Resource Leak Audit & WPR/PresentMon Tooling.

use std::path::Path;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::native_diagnostics::dwm::query_dwm_timing;
use crate::native_diagnostics::session::{find_pids_by_exe_names, EnvironmentContext};
use crate::native_diagnostics::{TestCaseResult, TestStatus};
use crate::platform::backdrop_sampler::GdiRectCapturer;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessPerfSample {
    pub pid: u32,
    pub name: String,
    pub working_set_mb: f64,
    pub private_bytes_mb: f64,
    pub gdi_objects: u32,
    pub user_objects: u32,
    pub cpu_kernel_ms: f64,
    pub cpu_user_ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfilingToolchainStatus {
    pub wpr_path: Option<String>,
    pub wpa_path: Option<String>,
    pub presentmon_path: Option<String>,
    pub logman_path: Option<String>,
}

fn first_existing(candidates: &[&str]) -> Option<String> {
    candidates
        .iter()
        .find(|p| Path::new(p).exists())
        .map(|s| (*s).to_string())
}

pub fn detect_profiling_toolchain() -> ProfilingToolchainStatus {
    ProfilingToolchainStatus {
        wpr_path: first_existing(&[r"C:\Windows\System32\wpr.exe"]),
        wpa_path: first_existing(&[
            r"C:\Program Files (x86)\Windows Kits\10\Windows Performance Toolkit\wpa.exe",
            r"C:\Program Files\Windows Kits\10\Windows Performance Toolkit\wpa.exe",
        ]),
        presentmon_path: first_existing(&[
            r"C:\Program Files\Intel\PresentMon\PresentMon.exe",
            r"C:\Program Files\PresentMon\PresentMon.exe",
        ]),
        logman_path: first_existing(&[r"C:\Windows\System32\logman.exe"]),
    }
}

#[cfg(target_os = "windows")]
mod win_gui_resources {
    use std::ffi::c_void;
    pub const GR_GDIOBJECTS: u32 = 0;
    pub const GR_USEROBJECTS: u32 = 1;
    #[link(name = "user32")]
    extern "system" {
        pub fn GetGuiResources(hProcess: *mut c_void, uiFlags: u32) -> u32;
    }
}

#[cfg(target_os = "windows")]
pub fn sample_process_perf(pid: u32, name: &str) -> Option<ProcessPerfSample> {
    use windows::Win32::Foundation::{CloseHandle, FILETIME};
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX};
    use windows::Win32::System::Threading::{
        GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    let ft_to_ms = |ft: FILETIME| -> f64 {
        let ticks = ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64);
        ticks as f64 / 10_000.0
    };

    unsafe {
        let Ok(hproc) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return None;
        };
        let mut pmc = PROCESS_MEMORY_COUNTERS_EX {
            cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32,
            ..Default::default()
        };
        let _ = GetProcessMemoryInfo(
            hproc,
            &mut pmc as *mut _ as *mut _,
            std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32,
        );
        let gdi_objects =
            win_gui_resources::GetGuiResources(hproc.0, win_gui_resources::GR_GDIOBJECTS);
        let user_objects =
            win_gui_resources::GetGuiResources(hproc.0, win_gui_resources::GR_USEROBJECTS);

        let mut c = FILETIME::default();
        let mut e = FILETIME::default();
        let mut k = FILETIME::default();
        let mut u = FILETIME::default();
        let _ = GetProcessTimes(hproc, &mut c, &mut e, &mut k, &mut u);
        let _ = CloseHandle(hproc);

        Some(ProcessPerfSample {
            pid,
            name: name.to_string(),
            working_set_mb: pmc.WorkingSetSize as f64 / (1024.0 * 1024.0),
            private_bytes_mb: pmc.PrivateUsage as f64 / (1024.0 * 1024.0),
            gdi_objects,
            user_objects,
            cpu_kernel_ms: ft_to_ms(k),
            cpu_user_ms: ft_to_ms(u),
        })
    }
}

#[cfg(not(target_os = "windows"))]
pub fn sample_process_perf(_pid: u32, _name: &str) -> Option<ProcessPerfSample> {
    None
}

fn percentile_sorted(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let idx = ((sorted.len() - 1) as f64 * p.clamp(0.0, 1.0)).round() as usize;
    sorted[idx.min(sorted.len() - 1)]
}

pub fn run_perf_suite(
    env: &EnvironmentContext,
    artifact_dir: &Path,
    wpr_seconds: Option<u64>,
    logs: &mut Vec<String>,
) -> Vec<TestCaseResult> {
    let mut results = Vec::new();
    let tools = detect_profiling_toolchain();

    // 1. Production GdiRectCapturer latency distribution (448x186 Island region) & GDI handle leak check
    let t0 = Instant::now();
    let self_pid = std::process::id();
    let self_before = sample_process_perf(self_pid, "native-test-harness.exe");
    let mut cap = GdiRectCapturer::new();
    let mut buf = Vec::new();
    let mut samples_us = Vec::with_capacity(60);
    // Warmup
    let _ = cap.capture_into(0, 0, 448, 186, 448, 186, &mut buf);
    for _ in 0..60 {
        let s = Instant::now();
        if cap.capture_into(0, 0, 448, 186, 448, 186, &mut buf) {
            samples_us.push(s.elapsed().as_secs_f64() * 1_000_000.0);
        }
    }
    drop(cap);
    let self_after = sample_process_perf(self_pid, "native-test-harness.exe");
    samples_us.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let p50 = percentile_sorted(&samples_us, 0.50);
    let p95 = percentile_sorted(&samples_us, 0.95);
    let p99 = percentile_sorted(&samples_us, 0.99);
    let mean = if samples_us.is_empty() {
        0.0
    } else {
        samples_us.iter().sum::<f64>() / samples_us.len() as f64
    };

    let gdi_delta = match (&self_before, &self_after) {
        (Some(b), Some(a)) => a.gdi_objects as i64 - b.gdi_objects as i64,
        _ => 0,
    };
    let leak_free = gdi_delta <= 1;
    logs.push(format!(
        "[perf] GdiRectCapturer 448x186 (n={}): p50={p50:.0}us, p95={p95:.0}us, p99={p99:.0}us, gdi_handle_delta={gdi_delta}",
        samples_us.len()
    ));

    let perf_status = if !leak_free {
        TestStatus::Fail
    } else if samples_us.len() == 60 {
        if env.is_interactive_default_desktop {
            TestStatus::Pass
        } else {
            TestStatus::Partial
        }
    } else if !env.is_interactive_default_desktop {
        TestStatus::Partial
    } else {
        TestStatus::Fail
    };

    results.push(TestCaseResult {
        id: "perf.gdi_capture_latency".into(),
        suite: "perf".into(),
        name: "Production GdiRectCapturer Latency & GDI Handle Leak Audit (448x186)".into(),
        status: perf_status,
        duration_ms: t0.elapsed().as_millis() as u64,
        summary: if samples_us.is_empty() {
            format!(
                "GDI handle delta={gdi_delta} (leak-free={leak_free}); screen BitBlt denied on isolated desktop '{}' (n=0)",
                env.desktop_name
            )
        } else {
            format!(
                "n={}, p50={p50:.0}us, p95={p95:.0}us, p99={p99:.0}us, mean={mean:.0}us, GDI handle delta={gdi_delta}",
                samples_us.len()
            )
        },
        reason: if !leak_free {
            Some(format!("GDI object handle count increased by {gdi_delta} after capturer drop"))
        } else if !env.is_interactive_default_desktop {
            Some(format!(
                "Screen BitBlt cannot sample composed desktop pixels on isolated desktop '{}' (GDI handle leak audit still verified delta={gdi_delta})",
                env.desktop_name
            ))
        } else if samples_us.len() < 60 {
            Some(format!("Only {}/60 GDI captures succeeded on interactive desktop", samples_us.len()))
        } else {
            None
        },
        needed_to_complete: (!env.is_interactive_default_desktop).then(|| {
            "Re-run on `WinSta0\\Default` to measure real composed-desktop capture latency and DXGI frame pacing.".into()
        }),
        artifacts: vec![],
        details: serde_json::json!({
            "samples": samples_us.len(),
            "p50Us": p50,
            "p95Us": p95,
            "p99Us": p99,
            "meanUs": mean,
            "gdiHandleDelta": gdi_delta,
            "selfBefore": self_before,
            "selfAfter": self_after,
            "profilingToolchain": tools,
        }),
    });

    // 2. Live DWM Frame Pacing + WinTheme Studio Process Resource Sample (500ms window)
    let t1 = Instant::now();
    let dwm_a = query_dwm_timing();
    let procs_before: Vec<ProcessPerfSample> =
        find_pids_by_exe_names(&["wintheme-studio.exe", "msedgewebview2.exe"])
            .into_iter()
            .filter_map(|(pid, name)| sample_process_perf(pid, &name))
            .collect();
    std::thread::sleep(Duration::from_millis(500));
    let dwm_b = query_dwm_timing();
    let procs_after: Vec<ProcessPerfSample> =
        find_pids_by_exe_names(&["wintheme-studio.exe", "msedgewebview2.exe"])
            .into_iter()
            .filter_map(|(pid, name)| sample_process_perf(pid, &name))
            .collect();

    let frames_disp = dwm_b.frames_displayed.saturating_sub(dwm_a.frames_displayed);
    let frames_drop = dwm_b.frames_dropped.saturating_sub(dwm_a.frames_dropped);
    let frames_miss = dwm_b.frames_missed.saturating_sub(dwm_a.frames_missed);
    let has_live_app = !env.running_wintheme_pids.is_empty();

    let pacing_status = if env.is_interactive_default_desktop && dwm_a.ok && dwm_b.ok && has_live_app {
        TestStatus::Pass
    } else if dwm_a.ok && dwm_b.ok {
        TestStatus::Partial
    } else {
        TestStatus::NotTested
    };

    logs.push(format!(
        "[perf] DWM 500ms window: ok={}, hz={:.2}, displayed_delta={frames_disp}, dropped_delta={frames_drop}, missed_delta={frames_miss}, live_app_procs={}",
        dwm_a.ok && dwm_b.ok,
        dwm_b.refresh_rate_hz,
        procs_after.len()
    ));

    results.push(TestCaseResult {
        id: "perf.dwm_pacing_and_app_resources".into(),
        suite: "perf".into(),
        name: "Live DWM Frame Pacing & WinTheme Studio / WebView2 Resource Telemetry".into(),
        status: pacing_status,
        duration_ms: t1.elapsed().as_millis() as u64,
        summary: format!(
            "DWM {:.2}Hz (500ms: displayed+={}, dropped+={}, missed+={}); live app/WebView2 procs sampled={}",
            dwm_b.refresh_rate_hz,
            frames_disp,
            frames_drop,
            frames_miss,
            procs_after.len()
        ),
        reason: (pacing_status != TestStatus::Pass).then(|| {
            if !env.is_interactive_default_desktop {
                format!("Isolated desktop '{}' without live physical DWM desktop presentation", env.desktop_name)
            } else if !has_live_app {
                "WinTheme Studio is not currently running".into()
            } else {
                format!("DwmGetCompositionTimingInfo unavailable ({})", dwm_a.hresult_hex)
            }
        }),
        needed_to_complete: (pacing_status != TestStatus::Pass).then(|| {
            "Launch WinTheme Studio on `WinSta0\\Default` and re-run `native-test-harness --all` (optionally with `--wpr-seconds 5` in an elevated shell for ETW/GPU trace).".into()
        }),
        artifacts: vec![],
        details: serde_json::json!({
            "dwmBefore": dwm_a,
            "dwmAfter": dwm_b,
            "framesDisplayedDelta": frames_disp,
            "framesDroppedDelta": frames_drop,
            "framesMissedDelta": frames_miss,
            "processesBefore": procs_before,
            "processesAfter": procs_after,
            "toolchain": tools,
        }),
    });

    // 3. Optional WPR ETW Trace capture when explicitly requested via `--wpr-seconds N`
    if let Some(secs) = wpr_seconds {
        let t2 = Instant::now();
        if let Some(ref wpr) = tools.wpr_path {
            let etl_path = artifact_dir.join("wintheme_wpr_trace.etl");
            let start = std::process::Command::new(wpr)
                .args(["-start", "GeneralProfile", "-start", "GPU"])
                .output();
            match start {
                Ok(out) if out.status.success() => {
                    std::thread::sleep(Duration::from_secs(secs.clamp(1, 60)));
                    let stop = std::process::Command::new(wpr)
                        .args(["-stop", &etl_path.to_string_lossy()])
                        .output();
                    let ok = stop.as_ref().map(|o| o.status.success()).unwrap_or(false);
                    results.push(TestCaseResult {
                        id: "perf.wpr_etw_capture".into(),
                        suite: "perf".into(),
                        name: "Windows Performance Recorder (WPR/ETW) GPU & CPU Trace".into(),
                        status: if ok { TestStatus::Pass } else { TestStatus::Fail },
                        duration_ms: t2.elapsed().as_millis() as u64,
                        summary: if ok {
                            format!("Recorded {secs}s WPR ETL trace to {}", etl_path.display())
                        } else {
                            "WPR stop failed".into()
                        },
                        reason: (!ok).then(|| format!("wpr -stop error: {:?}", stop.ok().map(|o| String::from_utf8_lossy(&o.stderr).to_string()))),
                        needed_to_complete: None,
                        artifacts: if ok { vec![etl_path.to_string_lossy().to_string()] } else { vec![] },
                        details: serde_json::json!({ "wprPath": wpr, "seconds": secs }),
                    });
                }
                Ok(out) => {
                    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                    results.push(TestCaseResult {
                        id: "perf.wpr_etw_capture".into(),
                        suite: "perf".into(),
                        name: "Windows Performance Recorder (WPR/ETW) GPU & CPU Trace".into(),
                        status: TestStatus::Partial,
                        duration_ms: t2.elapsed().as_millis() as u64,
                        summary: format!("wpr.exe detected, but start requires Administrator elevation ({stderr})"),
                        reason: Some(stderr),
                        needed_to_complete: Some("Run from an elevated PowerShell prompt on `WinSta0\\Default` with `--wpr-seconds 5`.".into()),
                        artifacts: vec![],
                        details: serde_json::json!({ "wprPath": wpr }),
                    });
                }
                Err(err) => {
                    results.push(TestCaseResult {
                        id: "perf.wpr_etw_capture".into(),
                        suite: "perf".into(),
                        name: "Windows Performance Recorder (WPR/ETW) GPU & CPU Trace".into(),
                        status: TestStatus::Fail,
                        duration_ms: t2.elapsed().as_millis() as u64,
                        summary: format!("Failed to spawn wpr.exe: {err}"),
                        reason: Some(err.to_string()),
                        needed_to_complete: None,
                        artifacts: vec![],
                        details: serde_json::json!({}),
                    });
                }
            }
        } else {
            results.push(TestCaseResult {
                id: "perf.wpr_etw_capture".into(),
                suite: "perf".into(),
                name: "Windows Performance Recorder (WPR/ETW) GPU & CPU Trace".into(),
                status: TestStatus::NotTested,
                duration_ms: t2.elapsed().as_millis() as u64,
                summary: "wpr.exe not found on PATH / System32".into(),
                reason: Some("Windows Performance Recorder binary missing".into()),
                needed_to_complete: Some("Install Windows Assessment and Deployment Kit (WPT).".into()),
                artifacts: vec![],
                details: serde_json::json!({}),
            });
        }
    }

    results
}
