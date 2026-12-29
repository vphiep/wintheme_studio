//! Phase 5 — Native Performance Instrumentation, DXGI vs GDI Latency Audit,
//! Process-Tree Resource Attribution, Leak/Growth Tracking & WPR/PresentMon Tooling.

use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::native_diagnostics::dwm::query_dwm_timing;
use crate::native_diagnostics::hwnd::enumerate_wintheme_windows;
use crate::native_diagnostics::session::{
    classify_process_role, collect_process_tree, read_process_command_line, snapshot_all_processes,
    EnvironmentContext, ProcessTreeEntry,
};
use crate::native_diagnostics::{TestCaseResult, TestStatus};
use crate::platform::backdrop_capture::any_dxgi_change_intersects;
use crate::platform::backdrop_sampler::{
    clamp_capture_box_to_monitor, pack_bgra_region_to_rgba, GdiRectCapturer,
};
use crate::platform::win32::Win32Platform;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessPerfSample {
    pub pid: u32,
    #[serde(default)]
    pub parent_pid: u32,
    pub name: String,
    #[serde(default)]
    pub role: String,
    pub working_set_mb: f64,
    pub private_bytes_mb: f64,
    pub gdi_objects: u32,
    pub user_objects: u32,
    #[serde(default)]
    pub handle_count: u32,
    pub cpu_kernel_ms: f64,
    pub cpu_user_ms: f64,
    #[serde(default)]
    pub uptime_sec: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gpu_percent: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessGrowthSummary {
    pub pid: u32,
    pub parent_pid: u32,
    pub name: String,
    pub role: String,
    pub working_set_mb: f64,
    pub working_set_delta_mb: f64,
    pub private_bytes_mb: f64,
    pub private_bytes_delta_mb: f64,
    pub cpu_percent: f64,
    pub gpu_percent: Option<f64>,
    pub gdi_objects: u32,
    pub gdi_objects_delta: i64,
    pub user_objects: u32,
    pub handle_count: u32,
    pub handle_count_delta: i64,
    pub uptime_sec: f64,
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
mod win_proc_extras {
    use std::ffi::c_void;
    pub const GR_GDIOBJECTS: u32 = 0;
    pub const GR_USEROBJECTS: u32 = 1;
    #[link(name = "user32")]
    extern "system" {
        pub fn GetGuiResources(hProcess: *mut c_void, uiFlags: u32) -> u32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        pub fn GetProcessHandleCount(hProcess: *mut c_void, pdwHandleCount: *mut u32) -> i32;
    }
}

#[cfg(target_os = "windows")]
pub fn sample_process_perf_entry(entry: &ProcessTreeEntry) -> Option<ProcessPerfSample> {
    use windows::Win32::Foundation::{CloseHandle, FILETIME};
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX};
    use windows::Win32::System::SystemInformation::GetSystemTimeAsFileTime;
    use windows::Win32::System::Threading::{
        GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    let ft_to_ticks = |ft: FILETIME| -> u64 {
        ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
    };
    let ft_to_ms = |ft: FILETIME| -> f64 { ft_to_ticks(ft) as f64 / 10_000.0 };

    unsafe {
        let Ok(hproc) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, entry.pid) else {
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
            win_proc_extras::GetGuiResources(hproc.0, win_proc_extras::GR_GDIOBJECTS);
        let user_objects =
            win_proc_extras::GetGuiResources(hproc.0, win_proc_extras::GR_USEROBJECTS);
        let mut handle_count: u32 = 0;
        let _ = win_proc_extras::GetProcessHandleCount(hproc.0, &mut handle_count);

        let mut c = FILETIME::default();
        let mut e = FILETIME::default();
        let mut k = FILETIME::default();
        let mut u = FILETIME::default();
        let _ = GetProcessTimes(hproc, &mut c, &mut e, &mut k, &mut u);
        let _ = CloseHandle(hproc);

        let now_ft = GetSystemTimeAsFileTime();
        let uptime_sec = ft_to_ticks(now_ft)
            .saturating_sub(ft_to_ticks(c)) as f64
            / 10_000_000.0;

        let cmd = read_process_command_line(entry.pid);
        let role = classify_process_role(&entry.name, cmd.as_deref());

        Some(ProcessPerfSample {
            pid: entry.pid,
            parent_pid: entry.parent_pid,
            name: entry.name.clone(),
            role,
            working_set_mb: pmc.WorkingSetSize as f64 / (1024.0 * 1024.0),
            private_bytes_mb: pmc.PrivateUsage as f64 / (1024.0 * 1024.0),
            gdi_objects,
            user_objects,
            handle_count,
            cpu_kernel_ms: ft_to_ms(k),
            cpu_user_ms: ft_to_ms(u),
            uptime_sec,
            gpu_percent: None,
        })
    }
}

#[cfg(target_os = "windows")]
pub fn sample_process_perf(pid: u32, name: &str) -> Option<ProcessPerfSample> {
    let entry = ProcessTreeEntry {
        pid,
        parent_pid: 0,
        name: name.to_string(),
    };
    sample_process_perf_entry(&entry)
}

#[cfg(not(target_os = "windows"))]
pub fn sample_process_perf_entry(_entry: &ProcessTreeEntry) -> Option<ProcessPerfSample> {
    None
}

#[cfg(not(target_os = "windows"))]
pub fn sample_process_perf(_pid: u32, _name: &str) -> Option<ProcessPerfSample> {
    None
}

/// Parses a Windows PDH `\GPU Engine(...)` instance name like
/// `pid_12345_luid_0x00000000_0x0000F123_phys_0_eng_0_engtype_3D` into its PID (`12345`).
pub fn parse_pdh_gpu_instance_pid(instance_name: &str) -> Option<u32> {
    let rest = instance_name.strip_prefix("pid_")?;
    let digits = rest.split('_').next()?;
    digits.parse::<u32>().ok()
}

/// Stateful Windows PDH query for per-PID GPU Engine utilization (`\GPU Engine(*)\Utilization Percentage`).
#[cfg(target_os = "windows")]
struct PdhGpuSampler {
    query: windows::Win32::System::Performance::PDH_HQUERY,
    counter: windows::Win32::System::Performance::PDH_HCOUNTER,
}

#[cfg(target_os = "windows")]
impl PdhGpuSampler {
    fn open() -> Option<Self> {
        use windows::core::w;
        use windows::Win32::System::Performance::{
            PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhOpenQueryW,
            PDH_HCOUNTER, PDH_HQUERY,
        };
        unsafe {
            let mut query = PDH_HQUERY::default();
            if PdhOpenQueryW(None, 0, &mut query) != 0 || query.is_invalid() {
                return None;
            }
            let mut counter = PDH_HCOUNTER::default();
            let status = PdhAddEnglishCounterW(
                query,
                w!(r"\GPU Engine(*)\Utilization Percentage"),
                0,
                &mut counter,
            );
            if status != 0 || counter.is_invalid() {
                let _ = PdhCloseQuery(query);
                return None;
            }
            // Prime baseline sample (PDH rate counters require >= 2 collections).
            let _ = PdhCollectQueryData(query);
            Some(Self { query, counter })
        }
    }

    fn collect_by_pid(&self) -> HashMap<u32, f64> {
        use windows::Win32::System::Performance::{
            PdhCollectQueryData, PdhGetFormattedCounterArrayW, PDH_FMT_COUNTERVALUE_ITEM_W,
            PDH_FMT_DOUBLE,
        };
        let mut by_pid: HashMap<u32, f64> = HashMap::new();
        unsafe {
            if PdhCollectQueryData(self.query) != 0 {
                return by_pid;
            }
            let mut buf_size: u32 = 0;
            let mut item_count: u32 = 0;
            let _ = PdhGetFormattedCounterArrayW(
                self.counter,
                PDH_FMT_DOUBLE,
                &mut buf_size,
                &mut item_count,
                None,
            );
            if buf_size == 0 || buf_size > 16 * 1024 * 1024 {
                return by_pid;
            }
            let mut raw = vec![0u8; buf_size as usize];
            let status = PdhGetFormattedCounterArrayW(
                self.counter,
                PDH_FMT_DOUBLE,
                &mut buf_size,
                &mut item_count,
                Some(raw.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W),
            );
            if status != 0 {
                return by_pid;
            }
            let items = std::slice::from_raw_parts(
                raw.as_ptr() as *const PDH_FMT_COUNTERVALUE_ITEM_W,
                item_count as usize,
            );
            for item in items {
                if item.FmtValue.CStatus != 0 || item.szName.is_null() {
                    continue;
                }
                let mut len = 0usize;
                while len < 512 && *item.szName.0.add(len) != 0 {
                    len += 1;
                }
                let name = String::from_utf16_lossy(std::slice::from_raw_parts(item.szName.0, len));
                if let Some(pid) = parse_pdh_gpu_instance_pid(&name) {
                    let val = item.FmtValue.Anonymous.doubleValue;
                    if val.is_finite() && val >= 0.0 {
                        *by_pid.entry(pid).or_insert(0.0) += val;
                    }
                }
            }
        }
        by_pid
    }
}

#[cfg(target_os = "windows")]
impl Drop for PdhGpuSampler {
    fn drop(&mut self) {
        use windows::Win32::System::Performance::PdhCloseQuery;
        unsafe {
            if !self.query.is_invalid() {
                let _ = PdhCloseQuery(self.query);
            }
        }
    }
}

fn percentile_sorted(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let idx = ((sorted.len() - 1) as f64 * p.clamp(0.0, 1.0)).round() as usize;
    sorted[idx.min(sorted.len() - 1)]
}

#[cfg(target_os = "windows")]
static DXGI_BENCH_FRAME: AtomicU32 = AtomicU32::new(0);

#[cfg(target_os = "windows")]
struct DxgiBenchOutcome {
    copy_map_swizzle_us: Vec<f64>,
    total_acquire_us: Vec<f64>,
    timeouts: usize,
    dirty_rect_culled: bool,
    dirty_rect_probe_frames: usize,
    backend_api: String,
    monitor_rect: (i32, i32, i32, i32),
}

/// Benchmarks real DXGI Desktop Duplication (`DuplicateOutput1`/`DuplicateOutput` +
/// `CopySubresourceRegion` + `Map` + `pack_bgra_region_to_rgba`) on a 448x186 region using a
/// tiny animating harness window so DWM actually presents new frames every VBlank, and verifies
/// dirty-rect culling against an out-of-region corner repaint.
#[cfg(target_os = "windows")]
fn run_dxgi_capture_benchmark(env: &EnvironmentContext) -> Result<DxgiBenchOutcome, String> {
    use windows::core::{w, Interface, PCWSTR};
    use windows::Win32::Foundation::{HMODULE, HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows::Win32::Graphics::Direct3D::{
        D3D_DRIVER_TYPE_UNKNOWN, D3D_FEATURE_LEVEL_11_0,
    };
    use windows::Win32::Graphics::Direct3D11::{
        D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Resource, ID3D11Texture2D,
        D3D11_BOX, D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
        D3D11_CREATE_DEVICE_SINGLETHREADED, D3D11_MAP_READ, D3D11_MAPPED_SUBRESOURCE,
        D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
    };
    use windows::Win32::Graphics::Dwm::DwmFlush;
    use windows::Win32::Graphics::Dxgi::Common::{
        DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC,
    };
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIFactory1, IDXGIOutput1, IDXGIOutput5, IDXGIResource,
        DXGI_ERROR_NOT_FOUND, DXGI_ERROR_WAIT_TIMEOUT, DXGI_OUTDUPL_FRAME_INFO,
        DXGI_OUTDUPL_MOVE_RECT,
    };
    use windows::Win32::Graphics::Gdi::{
        BeginPaint, CreateSolidBrush, DeleteObject, EndPaint, FillRect, InvalidateRect,
        UpdateWindow, PAINTSTRUCT,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, PeekMessageW,
        RegisterClassW, ShowWindow, TranslateMessage, UnregisterClassW, MSG, PM_REMOVE,
        SW_SHOWNOACTIVATE, WM_PAINT, WNDCLASSW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        WS_EX_TOPMOST, WS_POPUP,
    };

    const CAP_W: i32 = 448;
    const CAP_H: i32 = 186;

    unsafe extern "system" fn anim_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if msg == WM_PAINT {
            let mut ps = PAINTSTRUCT::default();
            let hdc = BeginPaint(hwnd, &mut ps);
            if !hdc.is_invalid() {
                let tick = DXGI_BENCH_FRAME.load(Ordering::Relaxed);
                let r = ((tick * 37) % 220 + 20) as u32;
                let g = ((tick * 73) % 220 + 20) as u32;
                let b = ((tick * 113) % 220 + 20) as u32;
                let colorref = r | (g << 8) | (b << 16);
                let brush = CreateSolidBrush(windows::Win32::Foundation::COLORREF(colorref));
                let rc = RECT {
                    left: 0,
                    top: 0,
                    right: CAP_W,
                    bottom: CAP_H,
                };
                let _ = FillRect(hdc, &rc, brush);
                let _ = DeleteObject(brush.into());
            }
            let _ = EndPaint(hwnd, &ps);
            return LRESULT(0);
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    let pump = || unsafe {
        let mut msg = MSG::default();
        while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    };

    let (vx, vy, vw, vh) = env.virtual_screen;
    // Place the animating window safely below the top-center Dynamic Island so we never overlap it.
    let wx = vx + 64;
    let wy = vy + 260.min((vh - CAP_H - 16).max(0));
    let corner_x = vx + (vw - 88).max(wx + CAP_W + 32);
    let corner_y = vy + (vh - 88).max(wy + CAP_H + 32);

    unsafe {
        // 1. Open DXGI Output Duplication on the output covering (wx, wy)
        let factory: IDXGIFactory1 =
            CreateDXGIFactory1().map_err(|e| format!("CreateDXGIFactory1: {e}"))?;
        let mut chosen = None;
        let mut aidx = 0u32;
        loop {
            let adapter = match factory.EnumAdapters1(aidx) {
                Ok(a) => a,
                Err(e) if e.code() == DXGI_ERROR_NOT_FOUND => break,
                Err(_) => break,
            };
            aidx += 1;
            let mut oidx = 0u32;
            loop {
                let output = match adapter.EnumOutputs(oidx) {
                    Ok(o) => o,
                    Err(e) if e.code() == DXGI_ERROR_NOT_FOUND => break,
                    Err(_) => break,
                };
                oidx += 1;
                let Ok(desc) = output.GetDesc() else { continue };
                if !desc.AttachedToDesktop.as_bool() {
                    continue;
                }
                let r = desc.DesktopCoordinates;
                if wx >= r.left && wx < r.right && wy >= r.top && wy < r.bottom {
                    if let Ok(out1) = output.cast::<IDXGIOutput1>() {
                        chosen = Some((adapter.clone(), out1, (r.left, r.top, r.right, r.bottom)));
                        break;
                    }
                }
            }
            if chosen.is_some() {
                break;
            }
        }
        let (adapter, output1, monitor_rect) =
            chosen.ok_or_else(|| "No attached DXGI output covers benchmark region".to_string())?;

        let levels = [D3D_FEATURE_LEVEL_11_0];
        let mut device: Option<ID3D11Device> = None;
        let mut context: Option<ID3D11DeviceContext> = None;
        D3D11CreateDevice(
            &adapter,
            D3D_DRIVER_TYPE_UNKNOWN,
            HMODULE::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_SINGLETHREADED,
            Some(&levels),
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            Some(&mut context),
        )
        .map_err(|e| format!("D3D11CreateDevice: {e}"))?;
        let device = device.ok_or_else(|| "D3D11CreateDevice returned null device".to_string())?;
        let context =
            context.ok_or_else(|| "D3D11CreateDevice returned null context".to_string())?;

        let (duplication, backend_api) = if let Ok(out5) = output1.cast::<IDXGIOutput5>() {
            let fmts = [DXGI_FORMAT_B8G8R8A8_UNORM];
            match out5.DuplicateOutput1(&device, 0, &fmts) {
                Ok(d) => (d, "IDXGIOutput5::DuplicateOutput1".to_string()),
                Err(_) => (
                    output1
                        .DuplicateOutput(&device)
                        .map_err(|e| format!("DuplicateOutput 0x{:08X}", e.code().0 as u32))?,
                    "IDXGIOutput1::DuplicateOutput".to_string(),
                ),
            }
        } else {
            (
                output1
                    .DuplicateOutput(&device)
                    .map_err(|e| format!("DuplicateOutput 0x{:08X}", e.code().0 as u32))?,
                "IDXGIOutput1::DuplicateOutput".to_string(),
            )
        };

        let region = clamp_capture_box_to_monitor(wx, wy, CAP_W, CAP_H, monitor_rect)
            .ok_or_else(|| "Failed to clamp DXGI benchmark rect to monitor".to_string())?;

        let staging_desc = D3D11_TEXTURE2D_DESC {
            Width: region.copy_w(),
            Height: region.copy_h(),
            MipLevels: 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Usage: D3D11_USAGE_STAGING,
            BindFlags: 0,
            CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
            MiscFlags: 0,
        };
        let mut staging: Option<ID3D11Texture2D> = None;
        device
            .CreateTexture2D(&staging_desc, None, Some(&mut staging))
            .map_err(|e| format!("CreateTexture2D staging: {e}"))?;
        let staging = staging.ok_or_else(|| "staging texture null".to_string())?;
        let dst_res: ID3D11Resource = staging
            .cast()
            .map_err(|e| format!("staging cast ID3D11Resource: {e}"))?;

        // 2. Create tiny animating pattern window & distant corner window for dirty-rect culling probe
        let cls = w!("WinThemeHarnessDxgiBenchWnd");
        let hinst = GetModuleHandleW(None).map_err(|e| format!("GetModuleHandleW: {e}"))?;
        let _ = RegisterClassW(&WNDCLASSW {
            lpfnWndProc: Some(anim_wnd_proc),
            hInstance: hinst.into(),
            lpszClassName: cls,
            ..Default::default()
        });
        let anim_hwnd = CreateWindowExW(
            WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST,
            cls,
            w!("HarnessDxgiAnim"),
            WS_POPUP,
            wx,
            wy,
            CAP_W,
            CAP_H,
            None,
            None,
            Some(hinst.into()),
            None,
        )
        .map_err(|e| format!("CreateWindowExW anim: {e}"))?;
        let corner_hwnd = CreateWindowExW(
            WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST,
            cls,
            w!("HarnessDxgiCorner"),
            WS_POPUP,
            corner_x,
            corner_y,
            64,
            64,
            None,
            None,
            Some(hinst.into()),
            None,
        )
        .map_err(|e| {
            let _ = DestroyWindow(anim_hwnd);
            format!("CreateWindowExW corner: {e}")
        })?;
        let _ = ShowWindow(anim_hwnd, SW_SHOWNOACTIVATE);
        let _ = ShowWindow(corner_hwnd, SW_SHOWNOACTIVATE);
        pump();

        let src_box = D3D11_BOX {
            left: region.src_x0,
            top: region.src_y0,
            front: 0,
            right: region.src_x1,
            bottom: region.src_y1,
            back: 1,
        };

        let mut copy_map_us = Vec::with_capacity(45);
        let mut total_acq_us = Vec::with_capacity(45);
        let mut timeouts = 0usize;
        let mut out_rgba = Vec::with_capacity(8 + (CAP_W as usize) * (CAP_H as usize) * 4);
        let bench_deadline = Instant::now() + Duration::from_millis(2500);

        // Warmup 2 frames so DWM & staging buffers are resident.
        for warm in 0..47u32 {
            if Instant::now() >= bench_deadline || copy_map_us.len() >= 45 {
                break;
            }
            DXGI_BENCH_FRAME.store(warm + 1, Ordering::Relaxed);
            let _ = InvalidateRect(Some(anim_hwnd), None, false);
            let _ = UpdateWindow(anim_hwnd);
            pump();
            let _ = DwmFlush();

            let t_total = Instant::now();
            let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
            let mut resource: Option<IDXGIResource> = None;
            match duplication.AcquireNextFrame(80, &mut info, &mut resource) {
                Ok(()) => {
                    let t_copy = Instant::now();
                    if let Some(res) = resource {
                        if let Ok(tex) = res.cast::<ID3D11Texture2D>() {
                            if let Ok(src_res) = tex.cast::<ID3D11Resource>() {
                                context.CopySubresourceRegion(
                                    &dst_res,
                                    0,
                                    0,
                                    0,
                                    0,
                                    &src_res,
                                    0,
                                    Some(&src_box),
                                );
                                let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
                                if context
                                    .Map(&dst_res, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                                    .is_ok()
                                {
                                    if !mapped.pData.is_null() {
                                        let pitch = mapped.RowPitch as usize;
                                        let total_mapped =
                                            pitch.saturating_mul(region.copy_h() as usize);
                                        let slice = std::slice::from_raw_parts(
                                            mapped.pData as *const u8,
                                            total_mapped,
                                        );
                                        let _ = pack_bgra_region_to_rgba(
                                            slice,
                                            pitch,
                                            &region,
                                            CAP_W as usize,
                                            CAP_H as usize,
                                            &mut out_rgba,
                                        );
                                    }
                                    context.Unmap(&dst_res, 0);
                                    if warm >= 2 {
                                        copy_map_us
                                            .push(t_copy.elapsed().as_secs_f64() * 1_000_000.0);
                                        total_acq_us
                                            .push(t_total.elapsed().as_secs_f64() * 1_000_000.0);
                                    }
                                }
                            }
                        }
                    }
                    let _ = duplication.ReleaseFrame();
                }
                Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => {
                    timeouts += 1;
                }
                Err(_) => break,
            }
        }

        // 3. Live dirty-rect culling verification: repaint ONLY the distant corner window
        let mut dirty_rect_culled = false;
        let mut dirty_probe_frames = 0usize;
        let mut dirty_buf: Vec<RECT> = Vec::new();
        let mut move_buf: Vec<DXGI_OUTDUPL_MOVE_RECT> = Vec::new();
        for attempt in 0..6u32 {
            DXGI_BENCH_FRAME.store(500 + attempt, Ordering::Relaxed);
            let _ = InvalidateRect(Some(corner_hwnd), None, false);
            let _ = UpdateWindow(corner_hwnd);
            pump();
            let _ = DwmFlush();

            let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
            let mut resource: Option<IDXGIResource> = None;
            if duplication.AcquireNextFrame(80, &mut info, &mut resource).is_ok() {
                dirty_probe_frames += 1;
                if info.LastPresentTime != 0 && info.TotalMetadataBufferSize > 0 {
                    let max_b = info.TotalMetadataBufferSize as usize;
                    let mcap = (max_b / std::mem::size_of::<DXGI_OUTDUPL_MOVE_RECT>()).max(1);
                    move_buf.resize(mcap, DXGI_OUTDUPL_MOVE_RECT::default());
                    let mut mreq = 0u32;
                    let mut move_tuples = Vec::new();
                    if duplication
                        .GetFrameMoveRects(
                            (move_buf.len() * std::mem::size_of::<DXGI_OUTDUPL_MOVE_RECT>()) as u32,
                            move_buf.as_mut_ptr(),
                            &mut mreq,
                        )
                        .is_ok()
                    {
                        let cnt =
                            (mreq as usize) / std::mem::size_of::<DXGI_OUTDUPL_MOVE_RECT>();
                        for m in &move_buf[..cnt] {
                            move_tuples.push((
                                (
                                    m.DestinationRect.left,
                                    m.DestinationRect.top,
                                    m.DestinationRect.right,
                                    m.DestinationRect.bottom,
                                ),
                                (m.SourcePoint.x, m.SourcePoint.y),
                            ));
                        }
                    }

                    let dcap = (max_b / std::mem::size_of::<RECT>()).max(1);
                    dirty_buf.resize(dcap, RECT::default());
                    let mut dreq = 0u32;
                    let mut dirty_tuples = Vec::new();
                    if duplication
                        .GetFrameDirtyRects(
                            (dirty_buf.len() * std::mem::size_of::<RECT>()) as u32,
                            dirty_buf.as_mut_ptr(),
                            &mut dreq,
                        )
                        .is_ok()
                    {
                        let cnt = (dreq as usize) / std::mem::size_of::<RECT>();
                        for r in &dirty_buf[..cnt] {
                            dirty_tuples.push((r.left, r.top, r.right, r.bottom));
                        }
                    }

                    if (!dirty_tuples.is_empty() || !move_tuples.is_empty())
                        && !any_dxgi_change_intersects(&region, &dirty_tuples, &move_tuples)
                    {
                        dirty_rect_culled = true;
                    }
                }
                let _ = duplication.ReleaseFrame();
                if dirty_rect_culled {
                    break;
                }
            }
        }

        let _ = DestroyWindow(corner_hwnd);
        let _ = DestroyWindow(anim_hwnd);
        let _ = UnregisterClassW(PCWSTR(cls.as_ptr()), Some(hinst.into()));

        Ok(DxgiBenchOutcome {
            copy_map_swizzle_us: copy_map_us,
            total_acquire_us: total_acq_us,
            timeouts,
            dirty_rect_culled,
            dirty_rect_probe_frames: dirty_probe_frames,
            backend_api,
            monitor_rect,
        })
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeWindowUpdateRate {
    pub island_hwnd: Option<String>,
    pub sample_count: usize,
    pub window_ms: f64,
    pub geometry_changes: usize,
    pub geometry_updates_per_sec: f64,
    pub style_changes: usize,
    pub region_changes: usize,
}

#[cfg(target_os = "windows")]
fn read_hwnd_ex_style(hwnd_raw: isize) -> Option<isize> {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, IsWindow, GWL_EXSTYLE};
    if hwnd_raw == 0 {
        return None;
    }
    let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
    unsafe {
        if !IsWindow(Some(hwnd)).as_bool() {
            return None;
        }
        Some(GetWindowLongPtrW(hwnd, GWL_EXSTYLE))
    }
}

#[cfg(not(target_os = "windows"))]
fn read_hwnd_ex_style(_hwnd_raw: isize) -> Option<isize> {
    None
}

pub fn run_perf_suite(
    env: &EnvironmentContext,
    artifact_dir: &Path,
    wpr_seconds: Option<u64>,
    presentmon_seconds: Option<u64>,
    logs: &mut Vec<String>,
) -> Vec<TestCaseResult> {
    let mut results = Vec::new();
    let tools = detect_profiling_toolchain();

    // 1. Primary DXGI Desktop Duplication Latency & Dirty-Rect Culling Benchmark (448x186)
    let t_dxgi = Instant::now();
    #[cfg(target_os = "windows")]
    match run_dxgi_capture_benchmark(env) {
        Ok(mut out) => {
            out.copy_map_swizzle_us
                .sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            out.total_acquire_us
                .sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let n = out.copy_map_swizzle_us.len();
            let c_p50 = percentile_sorted(&out.copy_map_swizzle_us, 0.50);
            let c_p95 = percentile_sorted(&out.copy_map_swizzle_us, 0.95);
            let c_p99 = percentile_sorted(&out.copy_map_swizzle_us, 0.99);
            let c_max = out.copy_map_swizzle_us.last().copied().unwrap_or(0.0);
            let c_mean = if n > 0 {
                out.copy_map_swizzle_us.iter().sum::<f64>() / n as f64
            } else {
                0.0
            };
            let t_p50 = percentile_sorted(&out.total_acquire_us, 0.50);
            let t_p95 = percentile_sorted(&out.total_acquire_us, 0.95);
            let spikes_120 = out
                .copy_map_swizzle_us
                .iter()
                .filter(|&&v| v > 8_333.0)
                .count();
            let spikes_60 = out
                .copy_map_swizzle_us
                .iter()
                .filter(|&&v| v > 16_667.0)
                .count();

            logs.push(format!(
                "[perf] DXGI Desktop Duplication 448x186 ({}, n={n}): copy+map+swizzle p50={c_p50:.0}us, p95={c_p95:.0}us, p99={c_p99:.0}us, max={c_max:.0}us; acquire+copy p50={t_p50:.0}us; dirty_rect_culled={}",
                out.backend_api, out.dirty_rect_culled
            ));

            let dxgi_status = if n >= 20 && env.is_interactive_default_desktop {
                TestStatus::Pass
            } else if n > 0 {
                TestStatus::Partial
            } else {
                TestStatus::Fail
            };
            results.push(TestCaseResult {
                id: "perf.dxgi_capture_latency".into(),
                suite: "perf".into(),
                name: "Primary DXGI Desktop Duplication Capture Latency & Dirty-Rect Culling (448x186)".into(),
                status: dxgi_status,
                duration_ms: t_dxgi.elapsed().as_millis() as u64,
                summary: format!(
                    "n={n} ({}), copy+map+swizzle p50={c_p50:.0}us, p95={c_p95:.0}us, p99={c_p99:.0}us, max={c_max:.0}us (spikes>8.33ms={spikes_120}), dirty_rect_culled={}",
                    out.backend_api, out.dirty_rect_culled
                ),
                reason: (dxgi_status != TestStatus::Pass).then(|| {
                    format!("Collected only {n} DXGI frames (timeouts={})", out.timeouts)
                }),
                needed_to_complete: (dxgi_status != TestStatus::Pass).then(|| {
                    "Run on interactive desktop (`WinSta0\\Default`) with unobstructed DWM composition.".into()
                }),
                artifacts: vec![],
                details: serde_json::json!({
                    "backendApi": out.backend_api,
                    "monitorRect": out.monitor_rect,
                    "samples": n,
                    "timeouts": out.timeouts,
                    "copyMapSwizzleP50Us": c_p50,
                    "copyMapSwizzleP95Us": c_p95,
                    "copyMapSwizzleP99Us": c_p99,
                    "copyMapSwizzleMaxUs": c_max,
                    "copyMapSwizzleMeanUs": c_mean,
                    "totalAcquireAndCopyP50Us": t_p50,
                    "totalAcquireAndCopyP95Us": t_p95,
                    "spikesOver8333Us": spikes_120,
                    "spikesOver16667Us": spikes_60,
                    "dirtyRectCullingVerified": out.dirty_rect_culled,
                    "dirtyRectProbeFrames": out.dirty_rect_probe_frames,
                }),
            });
        }
        Err(err) => {
            logs.push(format!("[perf] DXGI benchmark unavailable: {err}"));
            let status = if !env.is_interactive_default_desktop {
                TestStatus::Partial
            } else {
                TestStatus::Fail
            };
            results.push(TestCaseResult {
                id: "perf.dxgi_capture_latency".into(),
                suite: "perf".into(),
                name: "Primary DXGI Desktop Duplication Capture Latency & Dirty-Rect Culling (448x186)".into(),
                status,
                duration_ms: t_dxgi.elapsed().as_millis() as u64,
                summary: format!("DXGI Desktop Duplication benchmark unavailable: {err}"),
                reason: Some(err),
                needed_to_complete: Some(
                    "Run on interactive physical desktop (`WinSta0\\Default`) with hardware GPU."
                        .into(),
                ),
                artifacts: vec![],
                details: serde_json::json!({}),
            });
        }
    }

    // 2. Fallback GdiRectCapturer latency distribution (448x186) & GDI handle leak check
    let t0 = Instant::now();
    let self_pid = std::process::id();
    let self_before = sample_process_perf(self_pid, "native-test-harness.exe");
    let mut cap = GdiRectCapturer::new();
    let mut buf = Vec::new();
    let mut samples_us = Vec::with_capacity(60);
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
    let max_us = samples_us.last().copied().unwrap_or(0.0);
    let spikes_over_120hz = samples_us.iter().filter(|&&v| v > 8_333.0).count();
    let spikes_over_60hz = samples_us.iter().filter(|&&v| v > 16_667.0).count();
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
        "[perf] GDI Fallback GdiRectCapturer 448x186 (n={}): p50={p50:.0}us, p95={p95:.0}us, p99={p99:.0}us, max={max_us:.0}us, gdi_handle_delta={gdi_delta}",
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
        name: "GDI Fallback (GdiRectCapturer) Latency & Handle Leak Audit (448x186)".into(),
        status: perf_status,
        duration_ms: t0.elapsed().as_millis() as u64,
        summary: if samples_us.is_empty() {
            format!(
                "GDI handle delta={gdi_delta} (leak-free={leak_free}); screen BitBlt denied on isolated desktop '{}' (n=0)",
                env.desktop_name
            )
        } else {
            format!(
                "FALLBACK PATH n={}, p50={p50:.0}us, p95={p95:.0}us, p99={p99:.0}us, max={max_us:.0}us, GDI handle delta={gdi_delta}",
                samples_us.len()
            )
        },
        reason: if !leak_free {
            Some(format!(
                "GDI object handle count increased by {gdi_delta} after capturer drop"
            ))
        } else if !env.is_interactive_default_desktop {
            Some(format!(
                "Screen BitBlt cannot sample composed desktop pixels on isolated desktop '{}' (GDI handle leak audit still verified delta={gdi_delta})",
                env.desktop_name
            ))
        } else if samples_us.len() < 60 {
            Some(format!(
                "Only {}/60 GDI fallback captures succeeded on interactive desktop",
                samples_us.len()
            ))
        } else {
            None
        },
        needed_to_complete: (!env.is_interactive_default_desktop).then(|| {
            "Re-run on `WinSta0\\Default` to measure real composed-desktop GDI fallback latency."
                .into()
        }),
        artifacts: vec![],
        details: serde_json::json!({
            "capturePathRole": "gdi_fallback_and_static_seed",
            "samples": samples_us.len(),
            "p50Us": p50,
            "p95Us": p95,
            "p99Us": p99,
            "maxUs": max_us,
            "meanUs": mean,
            "spikesOver8333Us": spikes_over_120hz,
            "spikesOver16667Us": spikes_over_60hz,
            "gdiHandleDelta": gdi_delta,
            "selfBefore": self_before,
            "selfAfter": self_after,
            "profilingToolchain": tools,
        }),
    });

    // 3. Live DWM Frame Pacing + Strictly Attributed WinTheme Process-Tree Telemetry (2000ms growth window)
    let t1 = Instant::now();
    const WINDOW_MS: u64 = 2000;
    const STEPS: u64 = 3;
    let dwm_a = query_dwm_timing();

    #[cfg(target_os = "windows")]
    let pdh_gpu = PdhGpuSampler::open();

    let snap_tree = |wintheme_roots: &[u32]| -> (Vec<ProcessPerfSample>, usize, f64) {
        let all = snapshot_all_processes();
        let tree = collect_process_tree(&all, wintheme_roots);
        let tree_pids: std::collections::HashSet<u32> = tree.iter().map(|p| p.pid).collect();
        let wintheme_samples: Vec<ProcessPerfSample> = tree
            .iter()
            .filter_map(sample_process_perf_entry)
            .collect();
        let unrelated_wv2: Vec<ProcessPerfSample> = all
            .iter()
            .filter(|p| {
                p.name.eq_ignore_ascii_case("msedgewebview2.exe") && !tree_pids.contains(&p.pid)
            })
            .filter_map(sample_process_perf_entry)
            .collect();
        let unrelated_ws: f64 = unrelated_wv2.iter().map(|p| p.working_set_mb).sum();
        (wintheme_samples, unrelated_wv2.len(), unrelated_ws)
    };

    let (procs_start, _, _) = snap_tree(&env.running_wintheme_pids);
    let mut growth_timeline = Vec::with_capacity((STEPS + 1) as usize);
    growth_timeline.push(serde_json::json!({
        "elapsedMs": 0,
        "winthemeProcessCount": procs_start.len(),
        "totalWorkingSetMb": procs_start.iter().map(|p| p.working_set_mb).sum::<f64>(),
        "totalPrivateBytesMb": procs_start.iter().map(|p| p.private_bytes_mb).sum::<f64>(),
        "totalHandles": procs_start.iter().map(|p| p.handle_count).sum::<u32>(),
        "totalGdiObjects": procs_start.iter().map(|p| p.gdi_objects).sum::<u32>(),
    }));

    let live_island_hwnd = enumerate_wintheme_windows(&env.running_wintheme_pids)
        .into_iter()
        .find(|w| w.title.contains("WinTheme Dynamic Island"))
        .map(|w| (w.hwnd, w.hwnd_raw));

    let mut hwnd_samples = 0usize;
    let mut hwnd_geo_changes = 0usize;
    let mut hwnd_style_changes = 0usize;
    let mut hwnd_region_changes = 0usize;
    let mut prev_rect: Option<(i32, i32, i32, i32)> = None;
    let mut prev_ex: Option<isize> = None;
    let mut prev_rgn: Option<(&'static str, Option<(i32, i32, i32, i32)>)> = None;

    let mut procs_end = procs_start.clone();
    let mut unrelated_wv2_count = 0usize;
    let mut unrelated_wv2_ws_mb = 0.0f64;
    let sub_ticks_per_step: u64 = 25;
    let tick_ms = (WINDOW_MS / STEPS / sub_ticks_per_step).max(16);
    for step in 1..=STEPS {
        for _ in 0..sub_ticks_per_step {
            if let Some((_, raw)) = live_island_hwnd {
                let r = Win32Platform::get_window_physical_rect(raw);
                let ex = read_hwnd_ex_style(raw);
                let rgn_info = Win32Platform::read_overlay_region_info(raw);
                let rgn = Some((rgn_info.kind, rgn_info.box_physical));
                if let Some(cur_r) = r {
                    if let Some(pr) = prev_rect {
                        if pr != cur_r {
                            hwnd_geo_changes += 1;
                        }
                    }
                    prev_rect = Some(cur_r);
                    hwnd_samples += 1;
                }
                if let Some(cur_ex) = ex {
                    if let Some(pe) = prev_ex {
                        if pe != cur_ex {
                            hwnd_style_changes += 1;
                        }
                    }
                    prev_ex = Some(cur_ex);
                }
                if prev_rgn.is_some() && prev_rgn != rgn {
                    hwnd_region_changes += 1;
                }
                prev_rgn = rgn;
            }
            std::thread::sleep(Duration::from_millis(tick_ms));
        }
        let (snap, u_cnt, u_ws) = snap_tree(&env.running_wintheme_pids);
        growth_timeline.push(serde_json::json!({
            "elapsedMs": (WINDOW_MS * step) / STEPS,
            "winthemeProcessCount": snap.len(),
            "totalWorkingSetMb": snap.iter().map(|p| p.working_set_mb).sum::<f64>(),
            "totalPrivateBytesMb": snap.iter().map(|p| p.private_bytes_mb).sum::<f64>(),
            "totalHandles": snap.iter().map(|p| p.handle_count).sum::<u32>(),
            "totalGdiObjects": snap.iter().map(|p| p.gdi_objects).sum::<u32>(),
        }));
        procs_end = snap;
        unrelated_wv2_count = u_cnt;
        unrelated_wv2_ws_mb = u_ws;
    }

    let actual_window_ms = t1.elapsed().as_secs_f64() * 1000.0;
    let native_window_update_rate = NativeWindowUpdateRate {
        island_hwnd: live_island_hwnd.as_ref().map(|(h, _)| h.clone()),
        sample_count: hwnd_samples,
        window_ms: actual_window_ms,
        geometry_changes: hwnd_geo_changes,
        geometry_updates_per_sec: if actual_window_ms > 0.0 {
            (hwnd_geo_changes as f64) / (actual_window_ms / 1000.0)
        } else {
            0.0
        },
        style_changes: hwnd_style_changes,
        region_changes: hwnd_region_changes,
    };
    let dwm_b = query_dwm_timing();

    #[cfg(target_os = "windows")]
    let gpu_map: HashMap<u32, f64> = pdh_gpu
        .as_ref()
        .map(|s| s.collect_by_pid())
        .unwrap_or_default();
    #[cfg(not(target_os = "windows"))]
    let gpu_map: HashMap<u32, f64> = HashMap::new();

    for p in &mut procs_end {
        if let Some(&gpu) = gpu_map.get(&p.pid) {
            p.gpu_percent = Some(gpu);
        }
    }

    let refresh_delta = dwm_b.refresh_count.saturating_sub(dwm_a.refresh_count);
    let refresh_confirmed_delta = dwm_b
        .refresh_confirmed
        .saturating_sub(dwm_a.refresh_confirmed);
    let frames_disp = dwm_b.frames_displayed.saturating_sub(dwm_a.frames_displayed);
    let frames_drop = dwm_b.frames_dropped.saturating_sub(dwm_a.frames_dropped);
    let frames_miss = dwm_b.frames_missed.saturating_sub(dwm_a.frames_missed);
    let has_live_app = !env.running_wintheme_pids.is_empty();

    let logical_cpus = std::thread::available_parallelism()
        .map(|n| n.get() as f64)
        .unwrap_or(1.0);

    let mut per_process_breakdown: Vec<ProcessGrowthSummary> = Vec::new();
    let mut role_counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut total_cpu_delta_ms = 0.0f64;

    for after in &procs_end {
        *role_counts.entry(after.role.clone()).or_insert(0) += 1;
        let before = procs_start.iter().find(|p| p.pid == after.pid);
        let cpu_ms = before
            .map(|b| {
                ((after.cpu_kernel_ms - b.cpu_kernel_ms) + (after.cpu_user_ms - b.cpu_user_ms))
                    .max(0.0)
            })
            .unwrap_or(0.0);
        total_cpu_delta_ms += cpu_ms;
        let cpu_pct = (cpu_ms / (actual_window_ms.max(1.0) * logical_cpus)) * 100.0;
        per_process_breakdown.push(ProcessGrowthSummary {
            pid: after.pid,
            parent_pid: after.parent_pid,
            name: after.name.clone(),
            role: after.role.clone(),
            working_set_mb: after.working_set_mb,
            working_set_delta_mb: before
                .map(|b| after.working_set_mb - b.working_set_mb)
                .unwrap_or(0.0),
            private_bytes_mb: after.private_bytes_mb,
            private_bytes_delta_mb: before
                .map(|b| after.private_bytes_mb - b.private_bytes_mb)
                .unwrap_or(0.0),
            cpu_percent: cpu_pct,
            gpu_percent: after.gpu_percent,
            gdi_objects: after.gdi_objects,
            gdi_objects_delta: before
                .map(|b| after.gdi_objects as i64 - b.gdi_objects as i64)
                .unwrap_or(0),
            user_objects: after.user_objects,
            handle_count: after.handle_count,
            handle_count_delta: before
                .map(|b| after.handle_count as i64 - b.handle_count as i64)
                .unwrap_or(0),
            uptime_sec: after.uptime_sec,
        });
    }

    let aggregate_cpu_pct =
        (total_cpu_delta_ms / (actual_window_ms.max(1.0) * logical_cpus)) * 100.0;
    let total_ws_start: f64 = procs_start.iter().map(|p| p.working_set_mb).sum();
    let total_ws_end: f64 = procs_end.iter().map(|p| p.working_set_mb).sum();
    let total_priv_end: f64 = procs_end.iter().map(|p| p.private_bytes_mb).sum();
    let total_gdi: u32 = procs_end.iter().map(|p| p.gdi_objects).sum();
    let total_user: u32 = procs_end.iter().map(|p| p.user_objects).sum();
    let total_handles: u32 = procs_end.iter().map(|p| p.handle_count).sum();
    let total_gpu_pct: Option<f64> = if procs_end.iter().any(|p| p.gpu_percent.is_some()) {
        Some(procs_end.iter().filter_map(|p| p.gpu_percent).sum())
    } else {
        None
    };
    let ws_growth_mb = total_ws_end - total_ws_start;

    let pacing_status = if env.is_interactive_default_desktop
        && dwm_a.ok
        && dwm_b.ok
        && refresh_delta > 0
        && has_live_app
    {
        TestStatus::Pass
    } else if dwm_a.ok && dwm_b.ok {
        TestStatus::Partial
    } else {
        TestStatus::NotTested
    };

    logs.push(format!(
        "[perf] DWM {actual_window_ms:.0}ms window: hz={:.2}, cRefresh+={refresh_delta}, cRefreshConfirmed+={refresh_confirmed_delta}, dropped+={frames_drop}, missed+={frames_miss}; WinTheme tree={} procs (WS={total_ws_end:.1}MB, Priv={total_priv_end:.1}MB, delta={ws_growth_mb:+.2}MB, CPU={aggregate_cpu_pct:.2}%, GPU={:?}, GDI={total_gdi}, Handles={total_handles}); excluded_unrelated_os_wv2={} ({unrelated_wv2_ws_mb:.1}MB)",
        dwm_b.refresh_rate_hz,
        procs_end.len(),
        total_gpu_pct,
        unrelated_wv2_count,
    ));

    results.push(TestCaseResult {
        id: "perf.dwm_pacing_and_app_resources".into(),
        suite: "perf".into(),
        name: "Live DWM Frame Pacing & WinTheme Process-Tree Resource Audit (2s Window)".into(),
        status: pacing_status,
        duration_ms: t1.elapsed().as_millis() as u64,
        summary: format!(
            "DWM {:.2}Hz (2s: cRefresh+={refresh_delta}, dropped+={frames_drop}, missed+={frames_miss}); WinTheme tree: {} procs, WS={total_ws_end:.1}MB ({ws_growth_mb:+.1}MB), Priv={total_priv_end:.1}MB, CPU={aggregate_cpu_pct:.2}%, GDI={total_gdi}, Handles={total_handles} (excluded {unrelated_wv2_count} unrelated OS WebView2 procs = {unrelated_wv2_ws_mb:.1}MB)",
            dwm_b.refresh_rate_hz,
            procs_end.len(),
        ),
        reason: (pacing_status != TestStatus::Pass).then(|| {
            if !env.is_interactive_default_desktop {
                format!(
                    "Isolated desktop '{}' without live physical DWM desktop presentation",
                    env.desktop_name
                )
            } else if !has_live_app {
                "WinTheme Studio is not currently running".into()
            } else if refresh_delta == 0 {
                "DWM cRefresh counter did not advance during 2s sampling window".into()
            } else {
                format!("DwmGetCompositionTimingInfo unavailable ({})", dwm_a.hresult_hex)
            }
        }),
        needed_to_complete: (pacing_status != TestStatus::Pass).then(|| {
            "Launch WinTheme Studio on `WinSta0\\Default` and re-run `native-test-harness --all`."
                .into()
        }),
        artifacts: vec![],
        details: serde_json::json!({
            "windowMs": actual_window_ms,
            "dwmBefore": dwm_a,
            "dwmAfter": dwm_b,
            "dwmRefreshCountDelta": refresh_delta,
            "dwmRefreshConfirmedDelta": refresh_confirmed_delta,
            "framesDisplayedDeltaNullHwnd": frames_disp,
            "framesDroppedDelta": frames_drop,
            "framesMissedDelta": frames_miss,
            "winthemeProcessCount": procs_end.len(),
            "winthemeRoleCounts": role_counts,
            "winthemeAggregateCpuPercent": aggregate_cpu_pct,
            "winthemeAggregateGpuPercent": total_gpu_pct,
            "winthemeTotalWorkingSetMb": total_ws_end,
            "winthemeWorkingSetDeltaMb": ws_growth_mb,
            "winthemeTotalPrivateBytesMb": total_priv_end,
            "winthemeTotalGdiObjects": total_gdi,
            "winthemeTotalUserObjects": total_user,
            "winthemeTotalHandles": total_handles,
            "winthemeProcesses": per_process_breakdown,
            "growthTimeline": growth_timeline,
            "nativeWindowUpdateRate": native_window_update_rate,
            "unrelatedOsWebView2Count": unrelated_wv2_count,
            "unrelatedOsWebView2WorkingSetMb": unrelated_wv2_ws_mb,
            "toolchain": tools,
        }),
    });

    // 4. Optional WPR ETW Trace capture when explicitly requested via `--wpr-seconds N`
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
                        reason: (!ok).then(|| {
                            format!(
                                "wpr -stop error: {:?}",
                                stop.ok()
                                    .map(|o| String::from_utf8_lossy(&o.stderr).to_string())
                            )
                        }),
                        needed_to_complete: None,
                        artifacts: if ok {
                            vec![etl_path.to_string_lossy().to_string()]
                        } else {
                            vec![]
                        },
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
                        summary: format!(
                            "wpr.exe detected, but start requires Administrator elevation ({stderr})"
                        ),
                        reason: Some(stderr),
                        needed_to_complete: Some(
                            "Run from an elevated PowerShell prompt on `WinSta0\\Default` with `--wpr-seconds 5`."
                                .into(),
                        ),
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
                needed_to_complete: Some(
                    "Install Windows Assessment and Deployment Kit (WPT).".into(),
                ),
                artifacts: vec![],
                details: serde_json::json!({}),
            });
        }
    }

    // 5. Optional Intel PresentMon CSV frame-pacing capture when requested via `--presentmon-seconds N`
    if let Some(secs) = presentmon_seconds {
        let t3 = Instant::now();
        if let Some(ref pm) = tools.presentmon_path {
            let csv_path = artifact_dir.join("wintheme_presentmon.csv");
            let dur_str = secs.clamp(1, 60).to_string();
            let out = std::process::Command::new(pm)
                .args([
                    "--timed",
                    &dur_str,
                    "--terminate_after_timed",
                    "--no_console_stats",
                    "--output_file",
                    &csv_path.to_string_lossy(),
                ])
                .output();
            match out {
                Ok(res) if res.status.success() && csv_path.exists() => {
                    results.push(TestCaseResult {
                        id: "perf.presentmon_capture".into(),
                        suite: "perf".into(),
                        name: "PresentMon Frame-Pacing & Present-Latency CSV Capture".into(),
                        status: TestStatus::Pass,
                        duration_ms: t3.elapsed().as_millis() as u64,
                        summary: format!("Recorded {secs}s PresentMon CSV to {}", csv_path.display()),
                        reason: None,
                        needed_to_complete: None,
                        artifacts: vec![csv_path.to_string_lossy().to_string()],
                        details: serde_json::json!({ "presentMonPath": pm, "seconds": secs }),
                    });
                }
                Ok(res) => {
                    let stderr = String::from_utf8_lossy(&res.stderr).trim().to_string();
                    results.push(TestCaseResult {
                        id: "perf.presentmon_capture".into(),
                        suite: "perf".into(),
                        name: "PresentMon Frame-Pacing & Present-Latency CSV Capture".into(),
                        status: TestStatus::Partial,
                        duration_ms: t3.elapsed().as_millis() as u64,
                        summary: format!("PresentMon exited non-zero (often requires elevation): {stderr}"),
                        reason: Some(stderr),
                        needed_to_complete: Some(
                            "Run from an elevated PowerShell prompt on `WinSta0\\Default` with `--presentmon-seconds 5`."
                                .into(),
                        ),
                        artifacts: vec![],
                        details: serde_json::json!({ "presentMonPath": pm, "seconds": secs }),
                    });
                }
                Err(err) => {
                    results.push(TestCaseResult {
                        id: "perf.presentmon_capture".into(),
                        suite: "perf".into(),
                        name: "PresentMon Frame-Pacing & Present-Latency CSV Capture".into(),
                        status: TestStatus::Fail,
                        duration_ms: t3.elapsed().as_millis() as u64,
                        summary: format!("Failed to spawn PresentMon.exe: {err}"),
                        reason: Some(err.to_string()),
                        needed_to_complete: None,
                        artifacts: vec![],
                        details: serde_json::json!({}),
                    });
                }
            }
        } else {
            results.push(TestCaseResult {
                id: "perf.presentmon_capture".into(),
                suite: "perf".into(),
                name: "PresentMon Frame-Pacing & Present-Latency CSV Capture".into(),
                status: TestStatus::NotTested,
                duration_ms: t3.elapsed().as_millis() as u64,
                summary: "PresentMon.exe not installed on host".into(),
                reason: Some("PresentMon binary not found under Program Files".into()),
                needed_to_complete: Some(
                    "Install Intel PresentMon and re-run with `--presentmon-seconds 5` on `WinSta0\\Default`."
                        .into(),
                ),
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
    fn pdh_gpu_instance_name_extracts_pid() {
        assert_eq!(
            parse_pdh_gpu_instance_pid("pid_14820_luid_0x00000000_0x0000D5C8_phys_0_eng_0_engtype_3D"),
            Some(14820)
        );
        assert_eq!(parse_pdh_gpu_instance_pid("invalid_instance"), None);
    }
}
