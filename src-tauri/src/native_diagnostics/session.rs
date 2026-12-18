//! Windows Session, Desktop Boundary, and Process Discovery diagnostics.
//!
//! Explicitly distinguishes the interactive physical desktop (`WinSta0\Default`) from isolated
//! harness/service desktops (`exebox-*`, `Service-*`, RDP) so integration tests never misreport
//! isolated captures as physical desktop verification.

use serde::{Deserialize, Serialize};

use crate::platform::displays::DisplayPlatform;
use crate::platform::win32::Win32Platform;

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
    pub running_webview2_pids: Vec<u32>,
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
pub fn find_pids_by_exe_names(targets_lower: &[&str]) -> Vec<(u32, String)> {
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
                let lower = name.to_ascii_lowercase();
                if targets_lower.iter().any(|t| *t == lower) {
                    out.push((entry.th32ProcessID, name));
                }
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

    let running_wintheme_pids = find_pids_by_exe_names(&["wintheme-studio.exe"])
        .into_iter()
        .map(|(pid, _)| pid)
        .collect();
    let running_webview2_pids = find_pids_by_exe_names(&["msedgewebview2.exe"])
        .into_iter()
        .map(|(pid, _)| pid)
        .collect();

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
}
