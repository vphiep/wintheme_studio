//! Real network + microphone status for the island telemetry (read-only, cached briefly).
//!
//! - Network: WinRT `NetworkInformation::GetInternetConnectionProfile()` → connectivity level,
//!   connection type (Wi-Fi / Ethernet / cellular) and the SSID or profile name.
//! - Microphone: Windows' own privacy tracking under
//!   `HKCU\...\CapabilityAccessManager\ConsentStore\microphone` — an app whose
//!   `LastUsedTimeStop` is 0 (with a non-zero start) is using the mic right now. This is the same
//!   source the taskbar microphone indicator uses, so no audio capture is needed.

use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Debug, Clone)]
pub struct NetworkStatus {
    pub connected: bool,
    /// "wifi" | "ethernet" | "cellular" | "none"
    pub kind: String,
    pub label: String,
}

const CACHE_FOR: Duration = Duration::from_millis(1500);
static NETWORK_CACHE: Mutex<Option<(Instant, NetworkStatus)>> = Mutex::new(None);
static MIC_CACHE: Mutex<Option<(Instant, bool)>> = Mutex::new(None);

pub fn network_status() -> NetworkStatus {
    if let Ok(guard) = NETWORK_CACHE.lock() {
        if let Some((at, status)) = guard.as_ref() {
            if at.elapsed() < CACHE_FOR {
                return status.clone();
            }
        }
    }
    let status = read_network_status();
    if let Ok(mut guard) = NETWORK_CACHE.lock() {
        *guard = Some((Instant::now(), status.clone()));
    }
    status
}

pub fn microphone_in_use() -> bool {
    if let Ok(guard) = MIC_CACHE.lock() {
        if let Some((at, active)) = guard.as_ref() {
            if at.elapsed() < CACHE_FOR {
                return *active;
            }
        }
    }
    let active = read_microphone_in_use();
    if let Ok(mut guard) = MIC_CACHE.lock() {
        *guard = Some((Instant::now(), active));
    }
    active
}

#[cfg(target_os = "windows")]
fn read_network_status() -> NetworkStatus {
    use windows::Networking::Connectivity::{NetworkConnectivityLevel, NetworkInformation};

    let offline = NetworkStatus {
        connected: false,
        kind: "none".into(),
        label: "Offline".into(),
    };
    let Ok(profile) = NetworkInformation::GetInternetConnectionProfile() else {
        return offline;
    };
    let level = profile
        .GetNetworkConnectivityLevel()
        .unwrap_or(NetworkConnectivityLevel::None);
    // ConstrainedInternetAccess = captive portal / limited; still "connected" to a network.
    let connected = level == NetworkConnectivityLevel::InternetAccess
        || level == NetworkConnectivityLevel::ConstrainedInternetAccess;
    if !connected && level != NetworkConnectivityLevel::LocalAccess {
        return offline;
    }

    let is_wifi = profile.IsWlanConnectionProfile().unwrap_or(false);
    let is_cell = profile.IsWwanConnectionProfile().unwrap_or(false);
    let kind = if is_wifi {
        "wifi"
    } else if is_cell {
        "cellular"
    } else {
        "ethernet"
    };

    let ssid = if is_wifi {
        profile
            .WlanConnectionProfileDetails()
            .and_then(|d| d.GetConnectedSsid())
            .map(|s| s.to_string())
            .ok()
            .filter(|s| !s.is_empty())
    } else {
        None
    };
    let mut label = ssid
        .or_else(|| profile.ProfileName().ok().map(|s| s.to_string()))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| kind.to_string());
    if level == NetworkConnectivityLevel::LocalAccess {
        label.push_str(" · No internet");
    } else if level == NetworkConnectivityLevel::ConstrainedInternetAccess {
        label.push_str(" · Limited");
    }

    NetworkStatus {
        connected: level == NetworkConnectivityLevel::InternetAccess
            || level == NetworkConnectivityLevel::ConstrainedInternetAccess,
        kind: kind.into(),
        label,
    }
}

#[cfg(not(target_os = "windows"))]
fn read_network_status() -> NetworkStatus {
    NetworkStatus {
        connected: true,
        kind: "ethernet".into(),
        label: "Connected".into(),
    }
}

#[cfg(target_os = "windows")]
fn read_microphone_in_use() -> bool {
    const ROOT: &str =
        r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone";
    // Packaged apps are direct children; classic desktop apps live under `NonPackaged`.
    any_child_in_use(ROOT) || any_child_in_use(&format!(r"{ROOT}\NonPackaged"))
}

#[cfg(target_os = "windows")]
fn any_child_in_use(path: &str) -> bool {
    use windows::core::{HSTRING, PWSTR};
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegEnumKeyExW, RegGetValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
        RRF_RT_QWORD,
    };

    unsafe {
        let mut root = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, &HSTRING::from(path), Some(0), KEY_READ, &mut root)
            != ERROR_SUCCESS
        {
            return false;
        }

        let mut found = false;
        let mut index = 0u32;
        loop {
            let mut name = [0u16; 512];
            let mut len = name.len() as u32;
            let rc = RegEnumKeyExW(
                root,
                index,
                Some(PWSTR(name.as_mut_ptr())),
                &mut len,
                None,
                None,
                None,
                None,
            );
            if rc != ERROR_SUCCESS {
                break;
            }
            index += 1;
            let child = String::from_utf16_lossy(&name[..len as usize]);
            if child.eq_ignore_ascii_case("NonPackaged") {
                continue;
            }

            let read_qword = |value: &str| -> Option<u64> {
                let mut data = 0u64;
                let mut size = std::mem::size_of::<u64>() as u32;
                let rc = RegGetValueW(
                    root,
                    &HSTRING::from(child.as_str()),
                    &HSTRING::from(value),
                    RRF_RT_QWORD,
                    None,
                    Some(&mut data as *mut u64 as *mut _),
                    Some(&mut size),
                );
                (rc == ERROR_SUCCESS).then_some(data)
            };

            let start = read_qword("LastUsedTimeStart").unwrap_or(0);
            let stop = read_qword("LastUsedTimeStop").unwrap_or(1);
            if start > 0 && stop == 0 {
                found = true;
                break;
            }
        }
        let _ = RegCloseKey(root);
        found
    }
}

#[cfg(not(target_os = "windows"))]
fn read_microphone_in_use() -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_live_status_without_panicking() {
        let net = read_network_status();
        assert!(["wifi", "ethernet", "cellular", "none"].contains(&net.kind.as_str()));
        println!("network: {net:?}, mic in use: {}", read_microphone_in_use());
    }
}
