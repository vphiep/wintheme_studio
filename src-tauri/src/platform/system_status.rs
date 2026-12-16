//! Real network + microphone / camera status for the island telemetry (read-only, cached briefly).
//!
//! - Network: WinRT `NetworkInformation::GetInternetConnectionProfile()` → connectivity level,
//!   connection type (Wi-Fi / Ethernet / cellular) and the SSID or profile name.
//! - Microphone: Windows' own privacy tracking under
//!   `HKCU\...\CapabilityAccessManager\ConsentStore\microphone` — an app whose
//!   `LastUsedTimeStop` is 0 (with a non-zero start) is using the mic right now. This is the same
//!   source the taskbar microphone indicator uses, so no audio capture is needed. The camera uses
//!   the sibling `webcam` key; the entry names give the apps' display names.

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
static PRIVACY_CACHE: Mutex<Option<(Instant, PrivacyUsage)>> = Mutex::new(None);

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PrivacyUsage {
    pub mic_apps: Vec<String>,
    pub camera_apps: Vec<String>,
}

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

/// Apps using the microphone / camera right now, from Windows' own privacy tracking (the same
/// source as the taskbar indicators), cached briefly.
pub fn privacy_usage() -> PrivacyUsage {
    if let Ok(guard) = PRIVACY_CACHE.lock() {
        if let Some((at, usage)) = guard.as_ref() {
            if at.elapsed() < CACHE_FOR {
                return usage.clone();
            }
        }
    }
    let usage = read_privacy_usage();
    if let Ok(mut guard) = PRIVACY_CACHE.lock() {
        *guard = Some((Instant::now(), usage.clone()));
    }
    usage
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

/// Display name for a ConsentStore entry: a packaged app's family name
/// (`Microsoft.WindowsCamera_8wekyb3d8bbwe` → `WindowsCamera`) or a desktop app's path with `#`
/// separators (`C:#Program Files#Zoom#bin#Zoom.exe` → `Zoom`).
pub fn consent_app_display_name(key: &str, packaged: bool) -> String {
    let name = if packaged {
        let family = key.split('_').next().unwrap_or(key);
        family.rsplit('.').next().unwrap_or(family).to_string()
    } else {
        let file = key.rsplit(['#', '\\', '/']).next().unwrap_or(key);
        file.strip_suffix(".exe")
            .or_else(|| file.strip_suffix(".EXE"))
            .unwrap_or(file)
            .to_string()
    };
    let trimmed = name.trim();
    if trimmed.is_empty() {
        key.to_string()
    } else {
        trimmed.to_string()
    }
}

#[cfg(target_os = "windows")]
fn read_privacy_usage() -> PrivacyUsage {
    const ROOT: &str = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore";
    let read = |capability: &str| -> Vec<String> {
        let base = format!(r"{ROOT}\{capability}");
        // Packaged apps are direct children; classic desktop apps live under `NonPackaged`.
        let mut apps = apps_in_use(&base, true);
        apps.extend(apps_in_use(&format!(r"{base}\NonPackaged"), false));
        apps.sort_by_key(|a| a.to_lowercase());
        apps.dedup_by(|a, b| a.eq_ignore_ascii_case(b));
        apps
    };
    PrivacyUsage {
        mic_apps: read("microphone"),
        camera_apps: read("webcam"),
    }
}

#[cfg(target_os = "windows")]
fn apps_in_use(path: &str, packaged: bool) -> Vec<String> {
    use windows::core::{HSTRING, PWSTR};
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegEnumKeyExW, RegGetValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
        RRF_RT_QWORD,
    };

    let mut found = Vec::new();
    unsafe {
        let mut root = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, &HSTRING::from(path), Some(0), KEY_READ, &mut root)
            != ERROR_SUCCESS
        {
            return found;
        }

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

            // In use right now: started, and not stopped since.
            let start = read_qword("LastUsedTimeStart").unwrap_or(0);
            let stop = read_qword("LastUsedTimeStop").unwrap_or(1);
            if start > 0 && stop == 0 {
                found.push(consent_app_display_name(&child, packaged));
            }
        }
        let _ = RegCloseKey(root);
    }
    found
}

#[cfg(not(target_os = "windows"))]
fn read_privacy_usage() -> PrivacyUsage {
    PrivacyUsage::default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_live_status_without_panicking() {
        let net = read_network_status();
        assert!(["wifi", "ethernet", "cellular", "none"].contains(&net.kind.as_str()));
        println!("network: {net:?}, privacy: {:?}", read_privacy_usage());
    }

    #[test]
    fn consent_entries_become_app_names() {
        assert_eq!(consent_app_display_name("Microsoft.WindowsCamera_8wekyb3d8bbwe", true), "WindowsCamera");
        assert_eq!(consent_app_display_name("C:#Program Files#Zoom#bin#Zoom.exe", false), "Zoom");
        assert_eq!(consent_app_display_name("C:#Users#me#AppData#Local#Discord#app-1.0#Discord.EXE", false), "Discord");
        assert_eq!(consent_app_display_name("weird", false), "weird");
    }
}
