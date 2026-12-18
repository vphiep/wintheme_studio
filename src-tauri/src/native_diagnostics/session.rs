//! Windows Session, Desktop Boundary, and Process Discovery diagnostics.
//!
//! Explicitly distinguishes the interactive physical desktop (`WinSta0\Default`) from isolated
//! harness/service desktops (`exebox-*`, `Service-*`, RDP) so integration tests never misreport
//! isolated captures as physical desktop verification.

use std::collections::{HashMap, HashSet, VecDeque};

use serde::{Deserialize, Serialize};

use crate::platform::displays::DisplayPlatform;
use crate::platform::win32::Win32Platform;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessTreeEntry {
    pub pid: u32,
    pub parent_pid: u32,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentContext {
    pub os_name: String,
    pub display_version: String,
    pub build_number: u32,
    pub session_id: u32,
    pub desktop_name: String,
    pub is_remote_session: bool,
    pub is_interactive_default_desktop: bool,
    pub virtual_screen: (i32, i32, i32, i32),
    pub monitor_count: usize,
    pub running_wintheme_pids: Vec<u32>,
    /// All OS-wide `msedgewebview2.exe` PIDs (kept for backward visibility; NOT all belong to WinTheme).
    pub running_webview2_pids: Vec<u32>,
    /// Strictly `msedgewebview2.exe` PIDs whose ancestor is a running `wintheme-studio.exe` PID.
    #[serde(default)]
    pub wintheme_webview2_pids: Vec<u32>,
    /// Count of unrelated OS `msedgewebview2.exe` processes (Widgets, Search, Teams, etc.).
    #[serde(default)]
    pub unrelated_os_webview2_count: usize,
}

#[cfg(target_os = "windows")]
mod win_desktop {
    use std::ffi::c_void;

    #[link(name = "user32")]
    extern "system" {
        fn GetThreadDesktop(dwThreadId: u32) -> *mut c_void;
        fn GetUserObjectInformationW(
            hObj: *mut c_void,
            nIndex: i32,
            pvInfo: *mut c_void,
            nLength: u32,
            lpnLengthNeeded: *mut u32,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn ProcessIdToSessionId(dwProcessId: u32, pSessionId: *mut u32) -> i32;
    }

    const UOI_NAME: i32 = 2;

    pub fn current_session_id(pid: u32) -> u32 {
        let mut sid: u32 = 0;
        unsafe {
            let _ = ProcessIdToSessionId(pid, &mut sid);
        }
        sid
    }

    pub fn current_desktop_name() -> String {
        use windows::Win32::System::Threading::GetCurrentThreadId;
        unsafe {
            let tid = GetCurrentThreadId();
            let hdesk = GetThreadDesktop(tid);
            if hdesk.is_null() {
                return "unknown".into();
            }
            let mut buf = [0u16; 256];
            let mut needed: u32 = 0;
            let ok = GetUserObjectInformationW(
                hdesk,
                UOI_NAME,
                buf.as_mut_ptr() as *mut c_void,
                (buf.len() * std::mem::size_of::<u16>()) as u32,
                &mut needed,
            );
            if ok == 0 {
                return "unknown".into();
            }
            let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            String::from_utf16_lossy(&buf[..len])
        }
    }
}

#[cfg(target_os = "windows")]
pub fn snapshot_all_processes() -> Vec<ProcessTreeEntry> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    let mut out = Vec::new();
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return out;
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                let len = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
                out.push(ProcessTreeEntry {
                    pid: entry.th32ProcessID,
                    parent_pid: entry.th32ParentProcessID,
                    name,
                });
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
    }
    out
}

#[cfg(not(target_os = "windows"))]
pub fn snapshot_all_processes() -> Vec<ProcessTreeEntry> {
    Vec::new()
}

/// Pure BFS over a process snapshot: returns all entries rooted at `root_pids` (inclusive of roots
/// and all transitive child/grandchild processes), completely excluding unrelated OS processes.
pub fn collect_process_tree(
    all: &[ProcessTreeEntry],
    root_pids: &[u32],
) -> Vec<ProcessTreeEntry> {
    if root_pids.is_empty() {
        return Vec::new();
    }
    let mut children_by_parent: HashMap<u32, Vec<usize>> = HashMap::new();
    let mut index_by_pid: HashMap<u32, usize> = HashMap::new();
    for (idx, entry) in all.iter().enumerate() {
        index_by_pid.insert(entry.pid, idx);
        children_by_parent
            .entry(entry.parent_pid)
            .or_default()
            .push(idx);
    }
    let mut visited: HashSet<u32> = HashSet::new();
    let mut queue: VecDeque<u32> = VecDeque::new();
    let mut result: Vec<ProcessTreeEntry> = Vec::new();
    for &rp in root_pids {
        if visited.insert(rp) {
            queue.push_back(rp);
        }
    }
    while let Some(pid) = queue.pop_front() {
        if let Some(&idx) = index_by_pid.get(&pid) {
            result.push(all[idx].clone());
        }
        if let Some(child_indices) = children_by_parent.get(&pid) {
            for &cidx in child_indices {
                let cpid = all[cidx].pid;
                if visited.insert(cpid) {
                    queue.push_back(cpid);
                }
            }
        }
    }
    result
}

pub fn find_wintheme_process_tree(root_pids: &[u32]) -> Vec<ProcessTreeEntry> {
    let all = snapshot_all_processes();
    collect_process_tree(&all, root_pids)
}

pub fn is_pid_in_wintheme_tree(pid: u32, root_pids: &[u32]) -> bool {
    if root_pids.is_empty() || pid == 0 {
        return false;
    }
    find_wintheme_process_tree(root_pids)
        .iter()
        .any(|p| p.pid == pid)
}

#[cfg(target_os = "windows")]
mod win_cmdline {
    use std::ffi::c_void;

    #[repr(C)]
    struct UnicodeString {
        length: u16,
        maximum_length: u16,
        buffer: *const u16,
    }

    const PROCESS_COMMAND_LINE_INFORMATION: u32 = 60;

    #[link(name = "ntdll")]
    extern "system" {
        fn NtQueryInformationProcess(
            process_handle: *mut c_void,
            process_information_class: u32,
            process_information: *mut c_void,
            process_information_length: u32,
            return_length: *mut u32,
        ) -> i32;
    }

    /// Reads a process's command line using `NtQueryInformationProcess(ProcessCommandLineInformation)`
    /// which works on Windows 8.1+ with only `PROCESS_QUERY_LIMITED_INFORMATION`.
    pub fn query_process_command_line(pid: u32) -> Option<String> {
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

        unsafe {
            let hproc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut needed: u32 = 0;
            let _ = NtQueryInformationProcess(
                hproc.0,
                PROCESS_COMMAND_LINE_INFORMATION,
                std::ptr::null_mut(),
                0,
                &mut needed,
            );
            if needed < std::mem::size_of::<UnicodeString>() as u32 || needed > 65536 {
                let _ = CloseHandle(hproc);
                return None;
            }
            let mut buf = vec![0u8; needed as usize + 64];
            let mut ret_len: u32 = 0;
            let status = NtQueryInformationProcess(
                hproc.0,
                PROCESS_COMMAND_LINE_INFORMATION,
                buf.as_mut_ptr() as *mut c_void,
                buf.len() as u32,
                &mut ret_len,
            );
            let _ = CloseHandle(hproc);
            if status < 0 {
                return None;
            }
            let us = &*(buf.as_ptr() as *const UnicodeString);
            if us.buffer.is_null() || us.length == 0 {
                return None;
            }
            let char_count = (us.length as usize) / 2;
            let slice = std::slice::from_raw_parts(us.buffer, char_count);
            Some(String::from_utf16_lossy(slice))
        }
    }
}

#[cfg(target_os = "windows")]
pub fn read_process_command_line(pid: u32) -> Option<String> {
    win_cmdline::query_process_command_line(pid)
}

#[cfg(not(target_os = "windows"))]
pub fn read_process_command_line(_pid: u32) -> Option<String> {
    None
}

/// Pure role classifier for WinTheme Studio + WebView2 child processes based on executable name
/// and Chromium command-line switches (`--type=...`, `--utility-sub-type=...`).
pub fn classify_process_role(exe_name: &str, command_line: Option<&str>) -> String {
    let lower_exe = exe_name.to_ascii_lowercase();
    if lower_exe == "wintheme-studio.exe" {
        return "tauri_main_host".into();
    }
    if lower_exe == "msedgewebview2.exe" {
        let cmd = command_line.unwrap_or("");
        if cmd.contains("--type=gpu-process") {
            return "webview2_gpu".into();
        }
        if cmd.contains("--type=renderer") {
            return "webview2_renderer".into();
        }
        if cmd.contains("--type=crashpad-handler") {
            return "webview2_crashpad".into();
        }
        if cmd.contains("--type=utility") {
            if cmd.contains("NetworkService") {
                return "webview2_utility_network".into();
            }
            if cmd.contains("AudioService") {
                return "webview2_utility_audio".into();
            }
            if cmd.contains("StorageService") {
                return "webview2_utility_storage".into();
            }
            return "webview2_utility".into();
        }
        return "webview2_browser".into();
    }
    format!("helper({lower_exe})")
}

#[cfg(target_os = "windows")]
pub fn find_pids_by_exe_names(targets_lower: &[&str]) -> Vec<(u32, String)> {
    snapshot_all_processes()
        .into_iter()
        .filter(|p| {
            let lower = p.name.to_ascii_lowercase();
            targets_lower.iter().any(|t| *t == lower)
        })
        .map(|p| (p.pid, p.name))
        .collect()
}

#[cfg(not(target_os = "windows"))]
pub fn find_pids_by_exe_names(_targets_lower: &[&str]) -> Vec<(u32, String)> {
    Vec::new()
}

pub fn detect_environment() -> EnvironmentContext {
    let ver = Win32Platform::probe_windows_version();
    let monitors = DisplayPlatform::enumerate_display_bounds();

    #[cfg(target_os = "windows")]
    let (session_id, desktop_name, is_remote_session, virtual_screen) = {
        use windows::Win32::System::Threading::GetCurrentProcessId;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_REMOTESESSION,
            SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
        };
        unsafe {
            let sid = win_desktop::current_session_id(GetCurrentProcessId());
            let desk = win_desktop::current_desktop_name();
            let remote = GetSystemMetrics(SM_REMOTESESSION) != 0;
            let vscreen = (
                GetSystemMetrics(SM_XVIRTUALSCREEN),
                GetSystemMetrics(SM_YVIRTUALSCREEN),
                GetSystemMetrics(SM_CXVIRTUALSCREEN),
                GetSystemMetrics(SM_CYVIRTUALSCREEN),
            );
            (sid, desk, remote, vscreen)
        }
    };

    #[cfg(not(target_os = "windows"))]
    let (session_id, desktop_name, is_remote_session, virtual_screen) =
        (0u32, "non-windows".to_string(), false, (0, 0, 1920, 1080));

    let is_interactive_default_desktop =
        desktop_name.eq_ignore_ascii_case("Default") && session_id != 0 && !is_remote_session;

    let all_procs = snapshot_all_processes();
    let running_wintheme_pids: Vec<u32> = all_procs
        .iter()
        .filter(|p| p.name.eq_ignore_ascii_case("wintheme-studio.exe"))
        .map(|p| p.pid)
        .collect();
    let running_webview2_pids: Vec<u32> = all_procs
        .iter()
        .filter(|p| p.name.eq_ignore_ascii_case("msedgewebview2.exe"))
        .map(|p| p.pid)
        .collect();
    let tree = collect_process_tree(&all_procs, &running_wintheme_pids);
    let wintheme_webview2_pids: Vec<u32> = tree
        .iter()
        .filter(|p| p.name.eq_ignore_ascii_case("msedgewebview2.exe"))
        .map(|p| p.pid)
        .collect();
    let unrelated_os_webview2_count = running_webview2_pids
        .iter()
        .filter(|pid| !wintheme_webview2_pids.contains(pid))
        .count();

    EnvironmentContext {
        os_name: ver.os_name,
        display_version: ver.display_version,
        build_number: ver.build_number,
        session_id,
        desktop_name,
        is_remote_session,
        is_interactive_default_desktop,
        virtual_screen,
        monitor_count: monitors.len(),
        running_wintheme_pids,
        running_webview2_pids,
        wintheme_webview2_pids,
        unrelated_os_webview2_count,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detect_environment_returns_valid_session_and_virtual_screen() {
        let env = detect_environment();
        assert!(!env.os_name.is_empty());
        assert!(!env.desktop_name.is_empty());
        assert!(env.monitor_count >= 1);
    }

    #[test]
    fn process_tree_separates_wintheme_webview2_from_unrelated_os_webview2() {
        let all = vec![
            ProcessTreeEntry { pid: 100, parent_pid: 4, name: "explorer.exe".into() },
            ProcessTreeEntry { pid: 200, parent_pid: 100, name: "Widgets.exe".into() },
            ProcessTreeEntry { pid: 201, parent_pid: 200, name: "msedgewebview2.exe".into() },
            ProcessTreeEntry { pid: 500, parent_pid: 100, name: "wintheme-studio.exe".into() },
            ProcessTreeEntry { pid: 501, parent_pid: 500, name: "msedgewebview2.exe".into() },
            ProcessTreeEntry { pid: 502, parent_pid: 501, name: "msedgewebview2.exe".into() },
            ProcessTreeEntry { pid: 503, parent_pid: 501, name: "msedgewebview2.exe".into() },
        ];
        let tree = collect_process_tree(&all, &[500]);
        let pids: Vec<u32> = tree.iter().map(|p| p.pid).collect();
        assert_eq!(pids, vec![500, 501, 502, 503]);
        assert!(!pids.contains(&201));
    }

    #[test]
    fn classify_process_role_identifies_tauri_and_webview2_subprocesses() {
        assert_eq!(classify_process_role("wintheme-studio.exe", None), "tauri_main_host");
        assert_eq!(
            classify_process_role("msedgewebview2.exe", Some("msedgewebview2.exe --embedded-browser-webview=1")),
            "webview2_browser"
        );
        assert_eq!(
            classify_process_role("msedgewebview2.exe", Some("msedgewebview2.exe --type=gpu-process")),
            "webview2_gpu"
        );
        assert_eq!(
            classify_process_role("msedgewebview2.exe", Some("msedgewebview2.exe --type=renderer")),
            "webview2_renderer"
        );
        assert_eq!(
            classify_process_role(
                "msedgewebview2.exe",
                Some("msedgewebview2.exe --type=utility --utility-sub-type=network.mojom.NetworkService")
            ),
            "webview2_utility_network"
        );
        assert_eq!(
            classify_process_role("msedgewebview2.exe", Some("msedgewebview2.exe --type=crashpad-handler")),
            "webview2_crashpad"
        );
    }
}
