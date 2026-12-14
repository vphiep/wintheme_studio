//! Native Windows System Monitor:
//! - Live CPU %, RAM %, Disk throughput (PDH), Network throughput (GetIfTable),
//!   GPU utilization & temperature (NVML dynamic load + PDH GPU Engine fallback).
//! - Process list aggregated by executable with per-app CPU %, Memory MB, native icon URI,
//!   protected/admin detection, and safe user-process termination.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde::Serialize;

use crate::services::app_identity_service::ApplicationIdentityService;

#[derive(Debug, Clone, Serialize, Default)]
pub struct SystemProcessEntry {
    pub key: String,
    pub name: String,
    pub exe_path: Option<String>,
    pub icon_uri: Option<String>,
    pub pids: Vec<u32>,
    pub cpu_percent: f32,
    pub memory_mb: u64,
    pub is_admin_or_protected: bool,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct SystemMonitorSnapshot {
    pub cpu_percent: f32,
    pub ram_percent: f32,
    pub gpu_percent: Option<f32>,
    pub gpu_temp_c: Option<f32>,
    pub disk_bytes_per_sec: u64,
    pub net_bytes_per_sec: u64,
    pub processes: Vec<SystemProcessEntry>,
}

const PROTECTED_PROCESS_KEYS: &[&str] = &[
    "system",
    "system idle process",
    "registry",
    "memory compression",
    "smss.exe",
    "csrss.exe",
    "wininit.exe",
    "services.exe",
    "lsass.exe",
    "svchost.exe",
    "winlogon.exe",
    "dwm.exe",
    "fontdrvhost.exe",
    "sihost.exe",
    "ctfmon.exe",
    "taskhostw.exe",
    "runtimebroker.exe",
    "wintheme-studio.exe",
];

pub fn is_protected_process_key(key_lower: &str) -> bool {
    PROTECTED_PROCESS_KEYS.contains(&key_lower)
}

pub fn normalize_process_display_name(exe_name: &str, resolved_title: Option<&str>) -> String {
    if let Some(title) = resolved_title {
        let trimmed = title.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    let stem = exe_name
        .strip_suffix(".exe")
        .or_else(|| exe_name.strip_suffix(".EXE"))
        .unwrap_or(exe_name);
    if stem.eq_ignore_ascii_case("explorer") {
        return "Windows Explorer".to_string();
    }
    if stem.eq_ignore_ascii_case("System") {
        return "System".to_string();
    }
    stem.to_string()
}

#[cfg(target_os = "windows")]
mod imp {
    use super::*;
    use std::ffi::c_void;
    use std::sync::OnceLock;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, FILETIME, HMODULE};
    use windows::Win32::NetworkManagement::IpHelper::{GetIfTable, MIB_IFTABLE};
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    use windows::Win32::System::Performance::{
        PdhAddEnglishCounterW, PdhCollectQueryData, PdhGetFormattedCounterValue, PdhOpenQueryW,
        PDH_FMT_COUNTERVALUE, PDH_FMT_DOUBLE, PDH_HCOUNTER, PDH_HQUERY,
    };
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows::Win32::System::SystemInformation::{
        GetSystemInfo, GlobalMemoryStatusEx, MEMORYSTATUSEX, SYSTEM_INFO,
    };
    use windows::Win32::System::Threading::{
        GetCurrentProcessId, GetProcessTimes, GetSystemTimes, OpenProcess,
        QueryFullProcessImageNameW, TerminateProcess, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
    };

    #[derive(Clone, Copy)]
    struct CpuSample {
        idle: u64,
        kernel: u64,
        user: u64,
    }

    struct PdhSampler {
        query: PDH_HQUERY,
        disk_counter: PDH_HCOUNTER,
        gpu_counter: Option<PDH_HCOUNTER>,
    }

    // PDH query handles are serialized behind MonitorState Mutex.
    unsafe impl Send for PdhSampler {}
    unsafe impl Sync for PdhSampler {}

    struct NetSample {
        at: Instant,
        bytes: u64,
    }

    struct MonitorState {
        cpu: Option<CpuSample>,
        net: Option<NetSample>,
        last_proc_sample_at: Option<Instant>,
        pid_cpu_times: HashMap<u32, u64>,
        pdh: Option<PdhSampler>,
        pdh_init_attempted: bool,
        identity_cache: HashMap<String, (Option<String>, Option<String>)>,
    }

    impl Default for MonitorState {
        fn default() -> Self {
            Self {
                cpu: None,
                net: None,
                last_proc_sample_at: None,
                pid_cpu_times: HashMap::new(),
                pdh: None,
                pdh_init_attempted: false,
                identity_cache: HashMap::new(),
            }
        }
    }

    static MONITOR_STATE: OnceLock<Mutex<MonitorState>> = OnceLock::new();

    fn state_lock() -> &'static Mutex<MonitorState> {
        MONITOR_STATE.get_or_init(|| Mutex::new(MonitorState::default()))
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct NvmlUtilization {
        gpu: u32,
        memory: u32,
    }

    type NvmlInitFn = unsafe extern "C" fn() -> i32;
    type NvmlDeviceGetHandleByIndexFn = unsafe extern "C" fn(u32, *mut *mut c_void) -> i32;
    type NvmlDeviceGetUtilRatesFn = unsafe extern "C" fn(*mut c_void, *mut NvmlUtilization) -> i32;
    type NvmlDeviceGetTempFn = unsafe extern "C" fn(*mut c_void, u32, *mut u32) -> i32;

    struct NvmlApi {
        _module: isize,
        get_handle: NvmlDeviceGetHandleByIndexFn,
        get_util: NvmlDeviceGetUtilRatesFn,
        get_temp: NvmlDeviceGetTempFn,
    }

    static NVML_API: OnceLock<Option<NvmlApi>> = OnceLock::new();

    fn nvml() -> Option<&'static NvmlApi> {
        NVML_API
            .get_or_init(|| unsafe {
                let wide: Vec<u16> = "nvml.dll\0".encode_utf16().collect();
                let h: HMODULE = LoadLibraryW(PCWSTR(wide.as_ptr())).ok()?;
                if h.0.is_null() {
                    return None;
                }
                let init_sym = GetProcAddress(h, windows::core::s!("nvmlInit_v2"))?;
                let init: NvmlInitFn = std::mem::transmute(init_sym);
                if init() != 0 {
                    return None;
                }
                let h_sym = GetProcAddress(h, windows::core::s!("nvmlDeviceGetHandleByIndex_v2"))?;
                let u_sym = GetProcAddress(h, windows::core::s!("nvmlDeviceGetUtilizationRates"))?;
                let t_sym = GetProcAddress(h, windows::core::s!("nvmlDeviceGetTemperature"))?;
                Some(NvmlApi {
                    _module: h.0 as isize,
                    get_handle: std::mem::transmute(h_sym),
                    get_util: std::mem::transmute(u_sym),
                    get_temp: std::mem::transmute(t_sym),
                })
            })
            .as_ref()
    }

    fn sample_nvml_gpu() -> (Option<f32>, Option<f32>) {
        let Some(api) = nvml() else {
            return (None, None);
        };
        unsafe {
            let mut dev: *mut c_void = std::ptr::null_mut();
            if (api.get_handle)(0, &mut dev) != 0 || dev.is_null() {
                return (None, None);
            }
            let mut util = NvmlUtilization::default();
            let pct = if (api.get_util)(dev, &mut util) == 0 {
                Some((util.gpu as f32).clamp(0.0, 100.0))
            } else {
                None
            };
            let mut temp: u32 = 0;
            // NVML_TEMPERATURE_GPU = 0
            let temp_c = if (api.get_temp)(dev, 0, &mut temp) == 0 && temp > 0 && temp < 130 {
                Some(temp as f32)
            } else {
                None
            };
            (pct, temp_c)
        }
    }

    fn ft_to_u64(ft: FILETIME) -> u64 {
        ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
    }

    fn sample_cpu(prev: &mut Option<CpuSample>) -> f32 {
        let mut idle = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();
        if unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)) }.is_err() {
            return 0.0;
        }
        let cur = CpuSample {
            idle: ft_to_u64(idle),
            kernel: ft_to_u64(kernel),
            user: ft_to_u64(user),
        };
        let pct = if let Some(p) = *prev {
            let di = cur.idle.saturating_sub(p.idle);
            let dk = cur.kernel.saturating_sub(p.kernel);
            let du = cur.user.saturating_sub(p.user);
            let total = dk + du;
            if total > 0 {
                (((total.saturating_sub(di)) as f64 / total as f64) * 100.0).clamp(0.0, 100.0)
                    as f32
            } else {
                0.0
            }
        } else {
            0.0
        };
        *prev = Some(cur);
        pct
    }

    fn sample_ram() -> f32 {
        let mut status = MEMORYSTATUSEX {
            dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        if unsafe { GlobalMemoryStatusEx(&mut status) }.is_ok() {
            status.dwMemoryLoad as f32
        } else {
            0.0
        }
    }

    fn init_pdh() -> Option<PdhSampler> {
        unsafe {
            let mut query = PDH_HQUERY::default();
            if PdhOpenQueryW(PCWSTR::null(), 0, &mut query) != 0 {
                return None;
            }
            let disk_path: Vec<u16> = "\\PhysicalDisk(_Total)\\Disk Bytes/sec\0"
                .encode_utf16()
                .collect();
            let mut disk_counter = PDH_HCOUNTER::default();
            if PdhAddEnglishCounterW(query, PCWSTR(disk_path.as_ptr()), 0, &mut disk_counter) != 0 {
                return None;
            }

            let gpu_path: Vec<u16> = "\\GPU Engine(*engtype_3D)\\Utilization Percentage\0"
                .encode_utf16()
                .collect();
            let mut gpu_counter = PDH_HCOUNTER::default();
            let gpu_opt = if PdhAddEnglishCounterW(
                query,
                PCWSTR(gpu_path.as_ptr()),
                0,
                &mut gpu_counter,
            ) == 0
            {
                Some(gpu_counter)
            } else {
                None
            };

            let _ = PdhCollectQueryData(query);
            Some(PdhSampler {
                query,
                disk_counter,
                gpu_counter: gpu_opt,
            })
        }
    }

    fn sample_pdh(state: &mut MonitorState) -> (u64, Option<f32>) {
        if state.pdh.is_none() && !state.pdh_init_attempted {
            state.pdh_init_attempted = true;
            state.pdh = init_pdh();
        }
        let Some(ref pdh) = state.pdh else {
            return (0, None);
        };
        unsafe {
            if PdhCollectQueryData(pdh.query) != 0 {
                return (0, None);
            }
            let mut disk_val = PDH_FMT_COUNTERVALUE::default();
            let disk_bps = if PdhGetFormattedCounterValue(
                pdh.disk_counter,
                PDH_FMT_DOUBLE,
                None,
                &mut disk_val,
            ) == 0
            {
                disk_val.Anonymous.doubleValue.max(0.0) as u64
            } else {
                0
            };
            let gpu_pct = pdh.gpu_counter.and_then(|gc| {
                let mut gval = PDH_FMT_COUNTERVALUE::default();
                if PdhGetFormattedCounterValue(gc, PDH_FMT_DOUBLE, None, &mut gval) == 0 {
                    Some((gval.Anonymous.doubleValue as f32).clamp(0.0, 100.0))
                } else {
                    None
                }
            });
            (disk_bps, gpu_pct)
        }
    }

    fn sample_network_bps(prev: &mut Option<NetSample>) -> u64 {
        unsafe {
            let mut size: u32 = 0;
            let _ = GetIfTable(None, &mut size, false);
            if size == 0 || size > 4 * 1024 * 1024 {
                return 0;
            }
            let mut buf = vec![0u8; size as usize];
            let table_ptr = buf.as_mut_ptr() as *mut MIB_IFTABLE;
            if GetIfTable(Some(table_ptr), &mut size, false) != 0 {
                return 0;
            }
            let table = &*table_ptr;
            let count = (table.dwNumEntries as usize).min(256);
            let rows = std::slice::from_raw_parts(table.table.as_ptr(), count);
            let mut total_bytes: u64 = 0;
            for row in rows {
                // Exclude MIB_IF_TYPE_LOOPBACK (24) and down adapters
                if row.dwType == 24 {
                    continue;
                }
                total_bytes = total_bytes
                    .saturating_add(row.dwInOctets as u64)
                    .saturating_add(row.dwOutOctets as u64);
            }
            let now = Instant::now();
            let bps = if let Some(ref p) = *prev {
                let dt = now.duration_since(p.at).as_secs_f64();
                if dt > 0.05 && total_bytes >= p.bytes {
                    ((total_bytes - p.bytes) as f64 / dt) as u64
                } else {
                    0
                }
            } else {
                0
            };
            *prev = Some(NetSample {
                at: now,
                bytes: total_bytes,
            });
            bps
        }
    }

    fn logical_cpu_count() -> f64 {
        unsafe {
            let mut info = SYSTEM_INFO::default();
            GetSystemInfo(&mut info);
            (info.dwNumberOfProcessors.max(1)) as f64
        }
    }

    pub fn sample(app_identity: &Arc<ApplicationIdentityService>) -> SystemMonitorSnapshot {
        let mut st = state_lock().lock().unwrap_or_else(|p| p.into_inner());
        let cpu_percent = sample_cpu(&mut st.cpu);
        let ram_percent = sample_ram();
        let (disk_bytes_per_sec, pdh_gpu_pct) = sample_pdh(&mut st);
        let (nvml_gpu_pct, gpu_temp_c) = sample_nvml_gpu();
        let gpu_percent = nvml_gpu_pct.or(pdh_gpu_pct);
        let net_bytes_per_sec = sample_network_bps(&mut st.net);

        let now = Instant::now();
        let wall_100ns = st
            .last_proc_sample_at
            .map(|t| (now.duration_since(t).as_secs_f64() * 10_000_000.0).max(1.0));
        st.last_proc_sample_at = Some(now);
        let cpu_count = logical_cpu_count();
        let own_pid = unsafe { GetCurrentProcessId() };

        struct ProcAgg {
            key: String,
            exe_name: String,
            exe_path: Option<String>,
            pids: Vec<u32>,
            cpu_percent: f32,
            memory_bytes: u64,
            protected_or_admin: bool,
        }

        let mut agg: HashMap<String, ProcAgg> = HashMap::new();
        let mut next_pid_times: HashMap<u32, u64> = HashMap::new();

        unsafe {
            if let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) {
                let mut pe = PROCESSENTRY32W {
                    dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
                    ..Default::default()
                };
                if Process32FirstW(snap, &mut pe).is_ok() {
                    loop {
                        let pid = pe.th32ProcessID;
                        let len = pe
                            .szExeFile
                            .iter()
                            .position(|&c| c == 0)
                            .unwrap_or(pe.szExeFile.len());
                        let exe_name = String::from_utf16_lossy(&pe.szExeFile[..len]);
                        let key = exe_name.to_lowercase();

                        if pid != 0 && !key.is_empty() && key != "system idle process" {
                            let mut cpu_pct = 0.0f32;
                            let mut mem_bytes = 0u64;
                            let mut exe_path: Option<String> = None;
                            let mut protected =
                                is_protected_process_key(&key) || pid == own_pid || pid == 4;

                            if let Ok(handle) =
                                OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
                            {
                                let mut creation = FILETIME::default();
                                let mut exit = FILETIME::default();
                                let mut kernel = FILETIME::default();
                                let mut user = FILETIME::default();
                                if GetProcessTimes(
                                    handle,
                                    &mut creation,
                                    &mut exit,
                                    &mut kernel,
                                    &mut user,
                                )
                                .is_ok()
                                {
                                    let proc_100ns =
                                        ft_to_u64(kernel).saturating_add(ft_to_u64(user));
                                    next_pid_times.insert(pid, proc_100ns);
                                    if let (Some(&prev_100ns), Some(wall)) =
                                        (st.pid_cpu_times.get(&pid), wall_100ns)
                                    {
                                        let delta = proc_100ns.saturating_sub(prev_100ns) as f64;
                                        cpu_pct = ((delta / (wall * cpu_count)) * 100.0)
                                            .clamp(0.0, 100.0)
                                            as f32;
                                    }
                                }

                                let mut pmc = PROCESS_MEMORY_COUNTERS {
                                    cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
                                    ..Default::default()
                                };
                                if GetProcessMemoryInfo(
                                    handle,
                                    &mut pmc,
                                    std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
                                )
                                .is_ok()
                                {
                                    mem_bytes = pmc.WorkingSetSize as u64;
                                }

                                let mut path_buf = [0u16; 520];
                                let mut plen = path_buf.len() as u32;
                                if QueryFullProcessImageNameW(
                                    handle,
                                    PROCESS_NAME_WIN32,
                                    windows::core::PWSTR(path_buf.as_mut_ptr()),
                                    &mut plen,
                                )
                                .is_ok()
                                    && plen > 0
                                {
                                    exe_path =
                                        Some(String::from_utf16_lossy(&path_buf[..plen as usize]));
                                }

                                let _ = CloseHandle(handle);

                                if !protected {
                                    if let Ok(term_h) = OpenProcess(PROCESS_TERMINATE, false, pid) {
                                        let _ = CloseHandle(term_h);
                                    } else {
                                        protected = true;
                                    }
                                }
                            } else if pid != 4 {
                                protected = true;
                            }

                            let entry = agg.entry(key.clone()).or_insert_with(|| ProcAgg {
                                key,
                                exe_name,
                                exe_path: exe_path.clone(),
                                pids: Vec::new(),
                                cpu_percent: 0.0,
                                memory_bytes: 0,
                                protected_or_admin: protected,
                            });
                            if entry.exe_path.is_none() && exe_path.is_some() {
                                entry.exe_path = exe_path;
                            }
                            entry.pids.push(pid);
                            entry.cpu_percent += cpu_pct;
                            entry.memory_bytes = entry.memory_bytes.saturating_add(mem_bytes);
                            if protected {
                                entry.protected_or_admin = true;
                            }
                        }

                        if Process32NextW(snap, &mut pe).is_err() {
                            break;
                        }
                    }
                }
                let _ = CloseHandle(snap);
            }
        }
        st.pid_cpu_times = next_pid_times;

        let mut list: Vec<ProcAgg> = agg.into_values().collect();
        // Keep top ~48 relevant processes by CPU or memory so IPC stays compact
        list.sort_by(|a, b| {
            b.cpu_percent
                .partial_cmp(&a.cpu_percent)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| b.memory_bytes.cmp(&a.memory_bytes))
        });
        list.truncate(48);

        // Resolve icons + friendly names only for uncached exe paths
        let missing_paths: Vec<String> = list
            .iter()
            .filter_map(|p| p.exe_path.as_ref())
            .filter(|path| !st.identity_cache.contains_key(*path))
            .cloned()
            .collect::<HashSet<_>>()
            .into_iter()
            .collect();

        let id_cache_clone = if !missing_paths.is_empty() {
            // Release lock while calling identity service (avoid lock inversion)
            drop(st);
            let resolved = app_identity.resolve_targets(&missing_paths);
            let mut st_re = state_lock().lock().unwrap_or_else(|p| p.into_inner());
            for path in &missing_paths {
                st_re
                    .identity_cache
                    .entry(path.clone())
                    .or_insert((None, None));
            }
            for app in resolved {
                if let Some(ref exe) = app.executable_path {
                    st_re.identity_cache.insert(
                        exe.clone(),
                        (
                            Some(app.name.clone()),
                            app.icon.as_ref().map(|i| i.uri.clone()),
                        ),
                    );
                }
            }
            st_re.identity_cache.clone()
        } else {
            st.identity_cache.clone()
        };

        let processes = list
            .into_iter()
            .map(|p| {
                let cached = p
                    .exe_path
                    .as_ref()
                    .and_then(|path| id_cache_clone.get(path));
                let name = normalize_process_display_name(
                    &p.exe_name,
                    cached.and_then(|c| c.0.as_deref()),
                );
                let icon_uri = cached.and_then(|c| c.1.clone());
                SystemProcessEntry {
                    key: p.key,
                    name,
                    exe_path: p.exe_path,
                    icon_uri,
                    pids: p.pids,
                    cpu_percent: (p.cpu_percent * 10.0).round() / 10.0,
                    memory_mb: p.memory_bytes / (1024 * 1024),
                    is_admin_or_protected: p.protected_or_admin,
                }
            })
            .collect();

        SystemMonitorSnapshot {
            cpu_percent: (cpu_percent * 10.0).round() / 10.0,
            ram_percent: (ram_percent * 10.0).round() / 10.0,
            gpu_percent: gpu_percent.map(|g| (g * 10.0).round() / 10.0),
            gpu_temp_c,
            disk_bytes_per_sec,
            net_bytes_per_sec,
            processes,
        }
    }

    pub fn terminate_process_group(pids: &[u32], key: &str) -> Result<u32, String> {
        let lower = key.trim().to_lowercase();
        if is_protected_process_key(&lower) {
            return Err(format!(
                "Refusing to terminate protected system process: {key}"
            ));
        }
        let own_pid = unsafe { GetCurrentProcessId() };
        let mut terminated = 0u32;
        for &pid in pids {
            if pid == 0 || pid == 4 || pid == own_pid {
                continue;
            }
            unsafe {
                if let Ok(handle) = OpenProcess(PROCESS_TERMINATE, false, pid) {
                    if TerminateProcess(handle, 1).is_ok() {
                        terminated += 1;
                    }
                    let _ = CloseHandle(handle);
                }
            }
        }
        if terminated == 0 {
            Err("Unable to terminate process (may require administrator rights)".into())
        } else {
            Ok(terminated)
        }
    }

    pub fn open_task_manager() -> Result<(), String> {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("taskmgr.exe")
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Failed to open Task Manager: {e}"))
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    use super::*;

    pub fn sample(_app_identity: &Arc<ApplicationIdentityService>) -> SystemMonitorSnapshot {
        SystemMonitorSnapshot::default()
    }

    pub fn terminate_process_group(_pids: &[u32], _key: &str) -> Result<u32, String> {
        Err("Only supported on Windows".into())
    }

    pub fn open_task_manager() -> Result<(), String> {
        Err("Only supported on Windows".into())
    }
}

pub fn sample_system_monitor(
    app_identity: &Arc<ApplicationIdentityService>,
) -> SystemMonitorSnapshot {
    imp::sample(app_identity)
}

pub fn terminate_process_group(pids: &[u32], key: &str) -> Result<u32, String> {
    imp::terminate_process_group(pids, key)
}

pub fn open_task_manager() -> Result<(), String> {
    imp::open_task_manager()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protects_critical_os_processes_from_termination() {
        assert!(is_protected_process_key("system"));
        assert!(is_protected_process_key("dwm.exe"));
        assert!(is_protected_process_key("lsass.exe"));
        assert!(is_protected_process_key("wintheme-studio.exe"));
        assert!(!is_protected_process_key("notepad.exe"));
    }

    #[test]
    fn display_name_normalizes_explorer_and_resolved_titles() {
        assert_eq!(
            normalize_process_display_name("explorer.exe", None),
            "Windows Explorer"
        );
        assert_eq!(
            normalize_process_display_name("Antigravity.exe", Some("Antigravity")),
            "Antigravity"
        );
        assert_eq!(normalize_process_display_name("dwm.exe", None), "dwm");
    }
}
