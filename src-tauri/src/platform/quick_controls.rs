//! Native Windows Quick Controls backend:
//! - Audio output device enumeration (`IMMDeviceEnumerator`) & default endpoint switching (`IPolicyConfig`).
//! - Bluetooth / Wi-Fi radio read & toggle (`Windows.Devices.Radios.Radio`).
//! - Night Light read & toggle (Windows CloudStore registry state).
//! - Airplane mode read, Energy Saver read/toggle, Live Captions process toggle.
//! - Allowlisted `ms-settings:` navigation.

use serde::Serialize;

use crate::platform::audio::AudioPlatform;
use crate::platform::win32::Win32Platform;

#[derive(Debug, Clone, Serialize, Default)]
pub struct AudioOutputDevice {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct AudioMixerSession {
    pub session_id: String,
    pub pid: u32,
    pub name: String,
    pub exe_path: Option<String>,
    pub icon_uri: Option<String>,
    pub is_system_sounds: bool,
    pub volume_percent: u8,
    pub muted: bool,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct WifiNetworkInfo {
    pub ssid: String,
    pub signal_percent: u8,
    pub secured: bool,
    pub auth_label: String,
    pub connected: bool,
    pub has_profile: bool,
    pub profile_name: String,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct WifiNetworksResponse {
    pub wifi_on: Option<bool>,
    pub connected_ssid: Option<String>,
    pub networks: Vec<WifiNetworkInfo>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct BluetoothDeviceInfo {
    pub id: String,
    pub address: String,
    pub name: String,
    pub category: String,
    pub connected: bool,
    pub paired: bool,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct BluetoothDevicesResponse {
    pub bluetooth_on: Option<bool>,
    pub devices: Vec<BluetoothDeviceInfo>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct QuickControlsSnapshot {
    pub volume_percent: u8,
    pub muted: bool,
    pub mic_muted: bool,
    pub mic_volume_percent: u8,
    pub brightness_percent: u8,
    pub brightness_supported: bool,
    pub output_devices: Vec<AudioOutputDevice>,
    pub input_devices: Vec<AudioOutputDevice>,
    pub bluetooth_on: Option<bool>,
    pub wifi_on: Option<bool>,
    pub airplane_mode: bool,
    pub energy_saver: bool,
    pub live_captions: bool,
    pub night_light: Option<bool>,
    pub dark_mode: bool,
}

pub fn xml_escape(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

pub fn build_wlan_profile_xml(ssid: &str, password: Option<&str>, auth_label: &str) -> String {
    let escaped_ssid = xml_escape(ssid);
    let security = match password {
        Some(pass) if !pass.is_empty() => {
            let escaped_pass = xml_escape(pass);
            let auth = if auth_label.eq_ignore_ascii_case("WPA3") {
                "WPA3SAE"
            } else {
                "WPA2PSK"
            };
            format!(
                "<security><authEncryption><authentication>{auth}</authentication><encryption>AES</encryption><useOneX>false</useOneX></authEncryption><sharedKey><keyType>passPhrase</keyType><protected>false</protected><keyMaterial>{escaped_pass}</keyMaterial></sharedKey></security>"
            )
        }
        _ => "<security><authEncryption><authentication>open</authentication><encryption>none</encryption><useOneX>false</useOneX></authEncryption></security>".to_string(),
    };
    format!(
        "<?xml version=\"1.0\"?><WLANProfile xmlns=\"http://www.microsoft.com/networking/WLAN/profile/v1\"><name>{escaped_ssid}</name><SSIDConfig><SSID><name>{escaped_ssid}</name></SSID></SSIDConfig><connectionType>ESS</connectionType><connectionMode>auto</connectionMode><MSM>{security}</MSM></WLANProfile>"
    )
}

pub fn classify_bluetooth_cod(cod: u32) -> &'static str {
    let major = (cod >> 8) & 0x1F;
    match major {
        4 => "audio",       // Audio/Video (headphones, speakers, earbuds)
        5 => "peripheral",  // Keyboard, mouse, gamepad
        2 => "phone",       // Phone
        1 => "computer",    // Computer
        6 => "imaging",     // Printer/camera
        _ => "other",
    }
}

pub fn format_bluetooth_mac(addr: u64) -> String {
    format!(
        "{:02X}:{:02X}:{:02X}:{:02X}:{:02X}:{:02X}",
        (addr >> 40) & 0xFF,
        (addr >> 32) & 0xFF,
        (addr >> 24) & 0xFF,
        (addr >> 16) & 0xFF,
        (addr >> 8) & 0xFF,
        addr & 0xFF
    )
}

pub fn parse_bluetooth_mac(text: &str) -> Option<u64> {
    let hex: String = text.chars().filter(|c| c.is_ascii_hexdigit()).collect();
    if hex.len() != 12 {
        return None;
    }
    u64::from_str_radix(&hex, 16).ok()
}

pub fn resolve_settings_uri(page: &str) -> Option<&'static str> {
    match page {
        "bluetooth" => Some("ms-settings:bluetooth"),
        "airplane" => Some("ms-settings:network-airplanemode"),
        "accessibility" => Some("ms-settings:easeofaccess"),
        "energy_saver" => Some("ms-settings:powersaver"),
        "live_captions" => Some("ms-settings:easeofaccess-closedcaptioning"),
        "night_light" => Some("ms-settings:nightlight"),
        "audio_mixer" => Some("ms-settings:apps-volume"),
        "display" => Some("ms-settings:display"),
        "wifi" => Some("ms-settings:network-wifi"),
        "sound" => Some("ms-settings:sound"),
        _ => None,
    }
}

/// Parses the Night Light enabled boolean from Windows 10/11 CloudStore `Data` REG_BINARY.
/// When index 18 == 0x15, enabled flag is stored at byte[23] == 0x10 and byte[24] == 0x00.
/// Otherwise (short ~41-byte buffer without 0x10 0x00 sequence), Night Light is off.
pub fn parse_night_light_bytes(data: &[u8]) -> Option<bool> {
    if data.len() < 25 {
        return None;
    }
    Some(data[18] == 0x15 && data[23] == 0x10 && data[24] == 0x00)
}

/// Produces updated Windows CloudStore `Data` bytes with Night Light toggled cleanly.
pub fn toggle_night_light_bytes(data: &[u8]) -> Option<Vec<u8>> {
    if data.len() < 25 {
        return None;
    }
    let currently_on = parse_night_light_bytes(data)?;
    let mut out = data.to_vec();

    // Advance timestamp counter slightly in bytes 10..15 so Windows Shell picks up change immediately
    for i in 10..15 {
        if let Some(slot) = out.get_mut(i) {
            if *slot != 0xff {
                *slot = slot.wrapping_add(1);
                break;
            }
        }
    }

    if currently_on {
        out[18] = 0x13;
        // Shift trailing payload left by 2 bytes, removing the (0x10, 0x00) marker at 23..25
        let mut collapsed = Vec::with_capacity(out.len().saturating_sub(2));
        collapsed.extend_from_slice(&out[..23]);
        collapsed.extend_from_slice(&out[25..]);
        Some(collapsed)
    } else {
        out[18] = 0x15;
        let mut expanded = Vec::with_capacity(out.len() + 2);
        expanded.extend_from_slice(&out[..23]);
        expanded.push(0x10);
        expanded.push(0x00);
        expanded.extend_from_slice(&out[23..]);
        Some(expanded)
    }
}

#[cfg(target_os = "windows")]
mod imp {
    use super::*;
    use std::collections::HashMap;
    use std::ffi::c_void;
    use windows::core::{IUnknown, GUID, HRESULT, PCWSTR};
    use windows::Devices::Radios::{Radio, RadioAccessStatus, RadioKind, RadioState};
    use windows::Win32::Devices::Bluetooth::{
        BluetoothFindDeviceClose, BluetoothFindFirstDevice, BluetoothFindNextDevice,
        BluetoothSetServiceState, BLUETOOTH_DEVICE_INFO, BLUETOOTH_DEVICE_SEARCH_PARAMS,
        BLUETOOTH_SERVICE_DISABLE, BLUETOOTH_SERVICE_ENABLE,
    };
    use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::Media::Audio::{
        eCapture, eCommunications, eConsole, eMultimedia, eRender, AudioSessionStateActive,
        AudioSessionStateExpired, EDataFlow, IAudioSessionControl2, IAudioSessionManager2,
        IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
    };
    use windows::Win32::NetworkManagement::WiFi::{
        dot11_BSS_type_infrastructure, wlan_connection_mode_profile,
        wlan_intf_opcode_current_connection, WlanCloseHandle, WlanConnect, WlanDisconnect,
        WlanEnumInterfaces, WlanFreeMemory, WlanGetAvailableNetworkList, WlanOpenHandle,
        WlanQueryInterface, WlanScan, WlanSetProfile, DOT11_AUTH_ALGO_RSNA,
        DOT11_AUTH_ALGO_RSNA_PSK, DOT11_AUTH_ALGO_WPA, DOT11_AUTH_ALGO_WPA3,
        DOT11_AUTH_ALGO_WPA3_ENT, DOT11_AUTH_ALGO_WPA3_SAE, DOT11_AUTH_ALGO_WPA_PSK, DOT11_SSID,
        WLAN_AVAILABLE_NETWORK, WLAN_AVAILABLE_NETWORK_LIST, WLAN_CONNECTION_ATTRIBUTES,
        WLAN_CONNECTION_PARAMETERS, WLAN_INTERFACE_INFO_LIST,
    };
    use windows::Win32::System::Com::StructuredStorage::PropVariantClear;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_MULTITHREADED, STGM_READ,
    };
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    use windows::Win32::System::Registry::{
        RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE,
        KEY_READ, KEY_WRITE, REG_BINARY, REG_DWORD,
    };
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, TerminateProcess, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
    };
    use windows::Win32::System::Variant::VT_LPWSTR;

    const NIGHT_LIGHT_SUBKEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\CloudStore\\Store\\DefaultAccount\\Current\\default$windows.data.bluelightreduction.bluelightreductionstate\\windows.data.bluelightreduction.bluelightreductionstate";

    pub fn enumerate_audio_devices(flow: EDataFlow) -> Vec<AudioOutputDevice> {
        unsafe {
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            let should_uninit = hr.is_ok();
            let list = (|| -> Vec<AudioOutputDevice> {
                let Ok(enumerator): Result<IMMDeviceEnumerator, _> =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                else {
                    return Vec::new();
                };
                let default_id = enumerator
                    .GetDefaultAudioEndpoint(flow, eConsole)
                    .ok()
                    .and_then(|d| {
                        let ptr = d.GetId().ok()?;
                        let s = ptr.to_string().ok();
                        CoTaskMemFree(Some(ptr.0 as *const c_void));
                        s
                    })
                    .unwrap_or_default();

                let Ok(col) = enumerator.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE) else {
                    return Vec::new();
                };
                let count = col.GetCount().unwrap_or(0);
                let mut out = Vec::with_capacity(count as usize);
                for idx in 0..count {
                    let Ok(dev) = col.Item(idx) else { continue };
                    let Some(id) = (|| {
                        let ptr = dev.GetId().ok()?;
                        let s = ptr.to_string().ok();
                        CoTaskMemFree(Some(ptr.0 as *const c_void));
                        s
                    })() else {
                        continue;
                    };
                    let fallback = if flow == eCapture {
                        "Microphone"
                    } else {
                        "Audio Output"
                    };
                    let name = dev
                        .OpenPropertyStore(STGM_READ)
                        .ok()
                        .and_then(|store| {
                            let mut prop = store.GetValue(&PKEY_Device_FriendlyName).ok()?;
                            let val = if prop.Anonymous.Anonymous.vt == VT_LPWSTR {
                                let p = prop.Anonymous.Anonymous.Anonymous.pwszVal;
                                if !p.is_null() {
                                    p.to_string().ok()
                                } else {
                                    None
                                }
                            } else {
                                None
                            };
                            let _ = PropVariantClear(&mut prop);
                            val
                        })
                        .unwrap_or_else(|| fallback.to_string());

                    out.push(AudioOutputDevice {
                        is_default: id == default_id,
                        id,
                        name,
                    });
                }
                out
            })();
            if should_uninit {
                CoUninitialize();
            }
            list
        }
    }

    pub fn enumerate_audio_output_devices() -> Vec<AudioOutputDevice> {
        enumerate_audio_devices(eRender)
    }

    pub fn enumerate_audio_input_devices() -> Vec<AudioOutputDevice> {
        enumerate_audio_devices(eCapture)
    }

    fn process_exe_path(pid: u32) -> Option<String> {
        if pid == 0 {
            return None;
        }
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = vec![0u16; 512];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                windows::core::PWSTR(buf.as_mut_ptr()),
                &mut len,
            )
            .is_ok();
            let _ = CloseHandle(handle);
            if ok && len > 0 {
                Some(String::from_utf16_lossy(&buf[..len as usize]))
            } else {
                None
            }
        }
    }

    pub fn get_audio_mixer_sessions() -> Result<Vec<AudioMixerSession>, String> {
        use windows::core::Interface;
        unsafe {
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            let should_uninit = hr.is_ok();
            let res = (|| -> Result<Vec<AudioMixerSession>, String> {
                let enumerator: IMMDeviceEnumerator =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                        .map_err(|e| format!("Audio enumerator failed: {e}"))?;
                let device = enumerator
                    .GetDefaultAudioEndpoint(eRender, eConsole)
                    .map_err(|e| format!("Default render endpoint failed: {e}"))?;
                let mgr: IAudioSessionManager2 = device
                    .Activate(CLSCTX_ALL, None)
                    .map_err(|e| format!("IAudioSessionManager2 unavailable: {e}"))?;
                let sessions = mgr
                    .GetSessionEnumerator()
                    .map_err(|e| format!("GetSessionEnumerator failed: {e}"))?;
                let count = sessions.GetCount().unwrap_or(0);
                let mut list = Vec::new();
                for i in 0..count {
                    let Ok(ctl) = sessions.GetSession(i) else { continue };
                    let Ok(ctl2) = ctl.cast::<IAudioSessionControl2>() else { continue };
                    let state = ctl.GetState().unwrap_or(AudioSessionStateExpired);
                    if state == AudioSessionStateExpired {
                        continue;
                    }
                    let Ok(vol) = ctl.cast::<ISimpleAudioVolume>() else { continue };
                    let pid = ctl2.GetProcessId().unwrap_or(0);
                    let is_sys = ctl2.IsSystemSoundsSession() == HRESULT(0);

                    let session_id = ctl2
                        .GetSessionInstanceIdentifier()
                        .ok()
                        .and_then(|p| {
                            let s = p.to_string().ok();
                            CoTaskMemFree(Some(p.0 as *const c_void));
                            s
                        })
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| {
                            if is_sys {
                                "sys:sounds".to_string()
                            } else {
                                format!("pid:{pid}")
                            }
                        });

                    let raw_display = ctl
                        .GetDisplayName()
                        .ok()
                        .and_then(|p| {
                            let s = p.to_string().ok();
                            CoTaskMemFree(Some(p.0 as *const c_void));
                            s
                        })
                        .unwrap_or_default();

                    let exe_path = process_exe_path(pid);
                    let exe_stem = exe_path
                        .as_deref()
                        .and_then(|p| std::path::Path::new(p).file_stem())
                        .and_then(|s| s.to_str())
                        .unwrap_or("")
                        .to_string();

                    let name = if is_sys {
                        "System Sounds".to_string()
                    } else if !raw_display.is_empty() && !raw_display.starts_with('@') {
                        raw_display
                    } else if !exe_stem.is_empty() {
                        exe_stem
                    } else {
                        format!("App #{pid}")
                    };

                    let scalar = vol.GetMasterVolume().unwrap_or(1.0).clamp(0.0, 1.0);
                    let muted = vol.GetMute().map(|b| b.as_bool()).unwrap_or(false);

                    list.push(AudioMixerSession {
                        session_id,
                        pid,
                        name,
                        exe_path,
                        icon_uri: None,
                        is_system_sounds: is_sys,
                        volume_percent: (scalar * 100.0).round() as u8,
                        muted,
                        active: state == AudioSessionStateActive,
                    });
                }
                list.sort_by(|a, b| {
                    b.active
                        .cmp(&a.active)
                        .then_with(|| a.is_system_sounds.cmp(&b.is_system_sounds))
                        .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
                });
                Ok(list)
            })();
            if should_uninit {
                CoUninitialize();
            }
            res
        }
    }

    pub fn set_audio_session_volume(
        session_id: &str,
        volume_percent: Option<u8>,
        muted: Option<bool>,
    ) -> Result<(), String> {
        use windows::core::Interface;
        unsafe {
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            let should_uninit = hr.is_ok();
            let res = (|| -> Result<(), String> {
                let enumerator: IMMDeviceEnumerator =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                        .map_err(|e| format!("Audio enumerator failed: {e}"))?;
                let device = enumerator
                    .GetDefaultAudioEndpoint(eRender, eConsole)
                    .map_err(|e| format!("Default render endpoint failed: {e}"))?;
                let mgr: IAudioSessionManager2 = device
                    .Activate(CLSCTX_ALL, None)
                    .map_err(|e| format!("IAudioSessionManager2 unavailable: {e}"))?;
                let sessions = mgr
                    .GetSessionEnumerator()
                    .map_err(|e| format!("GetSessionEnumerator failed: {e}"))?;
                let count = sessions.GetCount().unwrap_or(0);
                for i in 0..count {
                    let Ok(ctl) = sessions.GetSession(i) else { continue };
                    let Ok(ctl2) = ctl.cast::<IAudioSessionControl2>() else { continue };
                    let pid = ctl2.GetProcessId().unwrap_or(0);
                    let is_sys = ctl2.IsSystemSoundsSession() == HRESULT(0);
                    let cur_id = ctl2
                        .GetSessionInstanceIdentifier()
                        .ok()
                        .and_then(|p| {
                            let s = p.to_string().ok();
                            CoTaskMemFree(Some(p.0 as *const c_void));
                            s
                        })
                        .unwrap_or_default();
                    let matches = cur_id == session_id
                        || (is_sys && session_id == "sys:sounds")
                        || session_id == format!("pid:{pid}");
                    if !matches {
                        continue;
                    }
                    let vol: ISimpleAudioVolume = ctl
                        .cast()
                        .map_err(|e| format!("ISimpleAudioVolume unavailable: {e}"))?;
                    if let Some(pct) = volume_percent {
                        let scalar = (pct.min(100) as f32) / 100.0;
                        vol.SetMasterVolume(scalar, std::ptr::null())
                            .map_err(|e| format!("SetMasterVolume failed: {e}"))?;
                    }
                    if let Some(m) = muted {
                        vol.SetMute(m, std::ptr::null())
                            .map_err(|e| format!("SetMute failed: {e}"))?;
                    }
                    return Ok(());
                }
                Err("Audio session no longer active".into())
            })();
            if should_uninit {
                CoUninitialize();
            }
            res
        }
    }

    fn utf16_array_to_string(slice: &[u16]) -> String {
        let len = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
        String::from_utf16_lossy(&slice[..len])
    }

    fn auth_label(algo: windows::Win32::NetworkManagement::WiFi::DOT11_AUTH_ALGORITHM) -> &'static str {
        match algo {
            x if x == DOT11_AUTH_ALGO_WPA3 || x == DOT11_AUTH_ALGO_WPA3_SAE || x == DOT11_AUTH_ALGO_WPA3_ENT => "WPA3",
            x if x == DOT11_AUTH_ALGO_RSNA || x == DOT11_AUTH_ALGO_RSNA_PSK => "WPA2",
            x if x == DOT11_AUTH_ALGO_WPA || x == DOT11_AUTH_ALGO_WPA_PSK => "WPA",
            _ => "Open",
        }
    }

    pub fn list_wifi_networks(trigger_scan: bool) -> Result<WifiNetworksResponse, String> {
        let wifi_on = read_radio_state(RadioKind::WiFi);
        if wifi_on == Some(false) {
            return Ok(WifiNetworksResponse {
                wifi_on,
                connected_ssid: None,
                networks: Vec::new(),
            });
        }

        unsafe {
            let mut negotiated: u32 = 0;
            let mut client = HANDLE::default();
            let err = WlanOpenHandle(2, None, &mut negotiated, &mut client);
            if err != 0 {
                return Err(format!("WlanOpenHandle failed (code {err})"));
            }

            let res = (|| -> Result<WifiNetworksResponse, String> {
                let mut if_list_ptr: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
                let err_if = WlanEnumInterfaces(client, None, &mut if_list_ptr);
                if err_if != 0 || if_list_ptr.is_null() {
                    return Ok(WifiNetworksResponse {
                        wifi_on,
                        connected_ssid: None,
                        networks: Vec::new(),
                    });
                }
                let if_count = (*if_list_ptr).dwNumberOfItems as usize;
                let ifaces = std::slice::from_raw_parts(
                    (*if_list_ptr).InterfaceInfo.as_ptr(),
                    if_count,
                );
                let Some(primary_iface) = ifaces.first() else {
                    WlanFreeMemory(if_list_ptr as *const c_void);
                    return Ok(WifiNetworksResponse {
                        wifi_on,
                        connected_ssid: None,
                        networks: Vec::new(),
                    });
                };
                let guid = primary_iface.InterfaceGuid;
                WlanFreeMemory(if_list_ptr as *const c_void);

                if trigger_scan {
                    let _ = WlanScan(client, &guid, None, None, None);
                    std::thread::sleep(std::time::Duration::from_millis(280));
                }

                let mut conn_size: u32 = 0;
                let mut conn_ptr: *mut c_void = std::ptr::null_mut();
                let mut connected_ssid: Option<String> = None;
                if WlanQueryInterface(
                    client,
                    &guid,
                    wlan_intf_opcode_current_connection,
                    None,
                    &mut conn_size,
                    &mut conn_ptr,
                    None,
                ) == 0
                    && !conn_ptr.is_null()
                {
                    let attrs = &*(conn_ptr as *const WLAN_CONNECTION_ATTRIBUTES);
                    let raw_ssid = &attrs.wlanAssociationAttributes.dot11Ssid;
                    let len = (raw_ssid.uSSIDLength as usize).min(raw_ssid.ucSSID.len());
                    let s = String::from_utf8_lossy(&raw_ssid.ucSSID[..len]).to_string();
                    if !s.is_empty() {
                        connected_ssid = Some(s);
                    }
                    WlanFreeMemory(conn_ptr);
                }

                let mut net_list_ptr: *mut WLAN_AVAILABLE_NETWORK_LIST = std::ptr::null_mut();
                let err_net = WlanGetAvailableNetworkList(
                    client,
                    &guid,
                    3, // include adhoc + manual/hidden profiles
                    None,
                    &mut net_list_ptr,
                );
                if err_net != 0 || net_list_ptr.is_null() {
                    return Ok(WifiNetworksResponse {
                        wifi_on,
                        connected_ssid,
                        networks: Vec::new(),
                    });
                }

                let count = (*net_list_ptr).dwNumberOfItems as usize;
                let entries = std::slice::from_raw_parts(
                    (*net_list_ptr).Network.as_ptr() as *const WLAN_AVAILABLE_NETWORK,
                    count,
                );
                let mut dedup: HashMap<String, WifiNetworkInfo> = HashMap::new();
                for net in entries {
                    let ssid_len =
                        (net.dot11Ssid.uSSIDLength as usize).min(net.dot11Ssid.ucSSID.len());
                    let ssid = String::from_utf8_lossy(&net.dot11Ssid.ucSSID[..ssid_len]).to_string();
                    if ssid.trim().is_empty() {
                        continue;
                    }
                    let profile_name = utf16_array_to_string(&net.strProfileName);
                    let connected = (net.dwFlags & 1) != 0
                        || connected_ssid.as_deref() == Some(ssid.as_str());
                    let has_profile = (net.dwFlags & 2) != 0 || !profile_name.is_empty();
                    let secured = net.bSecurityEnabled.as_bool();
                    let signal_percent = net.wlanSignalQuality.min(100) as u8;
                    let label = if secured {
                        auth_label(net.dot11DefaultAuthAlgorithm).to_string()
                    } else {
                        "Open".to_string()
                    };

                    let candidate = WifiNetworkInfo {
                        ssid: ssid.clone(),
                        signal_percent,
                        secured,
                        auth_label: label,
                        connected,
                        has_profile,
                        profile_name: if profile_name.is_empty() {
                            ssid.clone()
                        } else {
                            profile_name
                        },
                    };
                    dedup
                        .entry(ssid)
                        .and_modify(|existing| {
                            if (candidate.connected && !existing.connected)
                                || (candidate.connected == existing.connected
                                    && (candidate.has_profile && !existing.has_profile
                                        || candidate.signal_percent > existing.signal_percent))
                            {
                                *existing = candidate.clone();
                            }
                        })
                        .or_insert(candidate);
                }
                WlanFreeMemory(net_list_ptr as *const c_void);

                let mut networks: Vec<WifiNetworkInfo> = dedup.into_values().collect();
                networks.sort_by(|a, b| {
                    b.connected
                        .cmp(&a.connected)
                        .then_with(|| b.has_profile.cmp(&a.has_profile))
                        .then_with(|| b.signal_percent.cmp(&a.signal_percent))
                        .then_with(|| a.ssid.to_lowercase().cmp(&b.ssid.to_lowercase()))
                });

                Ok(WifiNetworksResponse {
                    wifi_on,
                    connected_ssid,
                    networks,
                })
            })();

            let _ = WlanCloseHandle(client, None);
            res
        }
    }

    pub fn connect_wifi_network(
        ssid: &str,
        password: Option<&str>,
        auth_label: Option<&str>,
    ) -> Result<(), String> {
        let trimmed_ssid = ssid.trim();
        if trimmed_ssid.is_empty() || trimmed_ssid.len() > 32 {
            return Err("Invalid Wi-Fi SSID".into());
        }
        unsafe {
            let mut negotiated: u32 = 0;
            let mut client = HANDLE::default();
            let err = WlanOpenHandle(2, None, &mut negotiated, &mut client);
            if err != 0 {
                return Err(format!("WlanOpenHandle failed (code {err})"));
            }

            let res = (|| -> Result<(), String> {
                let mut if_list_ptr: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
                let err_if = WlanEnumInterfaces(client, None, &mut if_list_ptr);
                if err_if != 0 || if_list_ptr.is_null() {
                    return Err("No active Wi-Fi adapter found".into());
                }
                let if_count = (*if_list_ptr).dwNumberOfItems as usize;
                let ifaces = std::slice::from_raw_parts(
                    (*if_list_ptr).InterfaceInfo.as_ptr(),
                    if_count,
                );
                let Some(primary_iface) = ifaces.first() else {
                    WlanFreeMemory(if_list_ptr as *const c_void);
                    return Err("No active Wi-Fi adapter found".into());
                };
                let guid = primary_iface.InterfaceGuid;
                WlanFreeMemory(if_list_ptr as *const c_void);

                let auth = auth_label.unwrap_or("WPA2");
                if password.is_some() || auth.eq_ignore_ascii_case("Open") {
                    let xml = build_wlan_profile_xml(trimmed_ssid, password, auth);
                    let xml_wide: Vec<u16> = xml.encode_utf16().chain(std::iter::once(0)).collect();
                    let mut reason: u32 = 0;
                    let set_err = WlanSetProfile(
                        client,
                        &guid,
                        0,
                        PCWSTR(xml_wide.as_ptr()),
                        None,
                        true,
                        None,
                        &mut reason,
                    );
                    if set_err != 0 {
                        return Err(format!("Failed to save Wi-Fi profile (code {set_err}, reason {reason})"));
                    }
                }

                let profile_wide: Vec<u16> = trimmed_ssid
                    .encode_utf16()
                    .chain(std::iter::once(0))
                    .collect();
                let mut dot11_ssid = DOT11_SSID::default();
                let bytes = trimmed_ssid.as_bytes();
                let copy_len = bytes.len().min(dot11_ssid.ucSSID.len());
                dot11_ssid.uSSIDLength = copy_len as u32;
                dot11_ssid.ucSSID[..copy_len].copy_from_slice(&bytes[..copy_len]);

                let params = WLAN_CONNECTION_PARAMETERS {
                    wlanConnectionMode: wlan_connection_mode_profile,
                    strProfile: PCWSTR(profile_wide.as_ptr()),
                    pDot11Ssid: &mut dot11_ssid,
                    pDesiredBssidList: std::ptr::null_mut(),
                    dot11BssType: dot11_BSS_type_infrastructure,
                    dwFlags: 0,
                };
                let conn_err = WlanConnect(client, &guid, &params, None);
                if conn_err != 0 {
                    return Err(format!("WlanConnect failed (code {conn_err})"));
                }
                Ok(())
            })();

            let _ = WlanCloseHandle(client, None);
            res
        }
    }

    pub fn disconnect_wifi_network() -> Result<(), String> {
        unsafe {
            let mut negotiated: u32 = 0;
            let mut client = HANDLE::default();
            let err = WlanOpenHandle(2, None, &mut negotiated, &mut client);
            if err != 0 {
                return Err(format!("WlanOpenHandle failed (code {err})"));
            }
            let mut if_list_ptr: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
            let err_if = WlanEnumInterfaces(client, None, &mut if_list_ptr);
            if err_if == 0 && !if_list_ptr.is_null() {
                let if_count = (*if_list_ptr).dwNumberOfItems as usize;
                let ifaces = std::slice::from_raw_parts(
                    (*if_list_ptr).InterfaceInfo.as_ptr(),
                    if_count,
                );
                for iface in ifaces {
                    let _ = WlanDisconnect(client, &iface.InterfaceGuid, None);
                }
                WlanFreeMemory(if_list_ptr as *const c_void);
            }
            let _ = WlanCloseHandle(client, None);
            Ok(())
        }
    }

    pub fn list_bluetooth_devices(scan_inquiry: bool) -> Result<BluetoothDevicesResponse, String> {
        let bluetooth_on = read_radio_state(RadioKind::Bluetooth);
        if bluetooth_on == Some(false) {
            return Ok(BluetoothDevicesResponse {
                bluetooth_on,
                devices: Vec::new(),
            });
        }

        let mut dedup: HashMap<u64, BluetoothDeviceInfo> = HashMap::new();
        unsafe {
            let params = BLUETOOTH_DEVICE_SEARCH_PARAMS {
                dwSize: std::mem::size_of::<BLUETOOTH_DEVICE_SEARCH_PARAMS>() as u32,
                fReturnAuthenticated: true.into(),
                fReturnRemembered: true.into(),
                fReturnUnknown: scan_inquiry.into(),
                fReturnConnected: true.into(),
                fIssueInquiry: scan_inquiry.into(),
                cTimeoutMultiplier: if scan_inquiry { 2 } else { 0 },
                hRadio: HANDLE::default(),
            };
            let mut info = BLUETOOTH_DEVICE_INFO {
                dwSize: std::mem::size_of::<BLUETOOTH_DEVICE_INFO>() as u32,
                ..Default::default()
            };
            if let Ok(find_handle) = BluetoothFindFirstDevice(&params, &mut info) {
                loop {
                    let addr = info.Address.Anonymous.ullLong;
                    let name = utf16_array_to_string(&info.szName);
                    if addr != 0 && !name.trim().is_empty() {
                        let mac = format_bluetooth_mac(addr);
                        let connected = info.fConnected.as_bool();
                        let paired = info.fAuthenticated.as_bool() || info.fRemembered.as_bool();
                        let category = classify_bluetooth_cod(info.ulClassofDevice).to_string();
                        dedup.insert(
                            addr,
                            BluetoothDeviceInfo {
                                id: mac.clone(),
                                address: mac,
                                name,
                                category,
                                connected,
                                paired,
                            },
                        );
                    }
                    info = BLUETOOTH_DEVICE_INFO {
                        dwSize: std::mem::size_of::<BLUETOOTH_DEVICE_INFO>() as u32,
                        ..Default::default()
                    };
                    if BluetoothFindNextDevice(find_handle, &mut info).is_err() {
                        break;
                    }
                }
                let _ = BluetoothFindDeviceClose(find_handle);
            }
        }

        let mut devices: Vec<BluetoothDeviceInfo> = dedup.into_values().collect();
        devices.sort_by(|a, b| {
            b.connected
                .cmp(&a.connected)
                .then_with(|| b.paired.cmp(&a.paired))
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });

        Ok(BluetoothDevicesResponse {
            bluetooth_on,
            devices,
        })
    }

    pub fn connect_bluetooth_device(address: &str, connect: bool) -> Result<bool, String> {
        let Some(target_addr) = parse_bluetooth_mac(address) else {
            return Err("Invalid Bluetooth MAC address".into());
        };
        unsafe {
            let params = BLUETOOTH_DEVICE_SEARCH_PARAMS {
                dwSize: std::mem::size_of::<BLUETOOTH_DEVICE_SEARCH_PARAMS>() as u32,
                fReturnAuthenticated: true.into(),
                fReturnRemembered: true.into(),
                fReturnUnknown: false.into(),
                fReturnConnected: true.into(),
                fIssueInquiry: false.into(),
                cTimeoutMultiplier: 0,
                hRadio: HANDLE::default(),
            };
            let mut info = BLUETOOTH_DEVICE_INFO {
                dwSize: std::mem::size_of::<BLUETOOTH_DEVICE_INFO>() as u32,
                ..Default::default()
            };
            let Ok(find_handle) = BluetoothFindFirstDevice(&params, &mut info) else {
                return Err("Bluetooth device enumeration unavailable".into());
            };
            let mut matched: Option<BLUETOOTH_DEVICE_INFO> = None;
            loop {
                if info.Address.Anonymous.ullLong == target_addr {
                    matched = Some(info);
                    break;
                }
                info = BLUETOOTH_DEVICE_INFO {
                    dwSize: std::mem::size_of::<BLUETOOTH_DEVICE_INFO>() as u32,
                    ..Default::default()
                };
                if BluetoothFindNextDevice(find_handle, &mut info).is_err() {
                    break;
                }
            }
            let _ = BluetoothFindDeviceClose(find_handle);

            let Some(dev_info) = matched else {
                return Err("Bluetooth device is not paired on this PC".into());
            };

            let service_guids: [GUID; 4] = [
                // AudioSink (A2DP)
                GUID::from_u128(0x0000110b_0000_1000_8000_00805f9b34fb),
                // Handsfree (HFP)
                GUID::from_u128(0x0000111e_0000_1000_8000_00805f9b34fb),
                // Headset (HSP)
                GUID::from_u128(0x00001108_0000_1000_8000_00805f9b34fb),
                // HumanInterfaceDevice (HID)
                GUID::from_u128(0x00001124_0000_1000_8000_00805f9b34fb),
            ];
            let flag = if connect {
                BLUETOOTH_SERVICE_ENABLE
            } else {
                BLUETOOTH_SERVICE_DISABLE
            };
            let mut any_ok = false;
            let mut last_err: u32 = 0;
            for guid in service_guids {
                let code = BluetoothSetServiceState(None, &dev_info, &guid, flag);
                if code == 0 {
                    any_ok = true;
                } else {
                    last_err = code;
                }
            }
            if !any_ok {
                return Err(format!(
                    "Windows could not toggle Bluetooth services directly (code {last_err})"
                ));
            }
            Ok(connect)
        }
    }

    const CLSID_POLICY_CONFIG_CLIENT: GUID =
        GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
    const IID_IPOLICY_CONFIG: GUID = GUID::from_u128(0xf8679f50_850a_41cf_9c72_430f290290c8);

    pub fn set_default_audio_output_device(device_id: &str) -> Result<(), String> {
        use windows::core::Interface;
        unsafe {
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            let should_uninit = hr.is_ok();
            let res = (|| -> Result<(), String> {
                let unk: IUnknown = CoCreateInstance(&CLSID_POLICY_CONFIG_CLIENT, None, CLSCTX_ALL)
                    .map_err(|e| format!("PolicyConfig unavailable: {e}"))?;
                let mut pc_ptr: *mut c_void = std::ptr::null_mut();
                let qi = unk.query(&IID_IPOLICY_CONFIG, &mut pc_ptr);
                if qi.is_err() || pc_ptr.is_null() {
                    return Err(format!("IPolicyConfig QI failed: {:?}", qi));
                }
                // Hold COM ownership via IUnknown so Release() runs reliably when dropped
                let _pc_guard = IUnknown::from_raw(pc_ptr);
                let vtable = *(pc_ptr as *const *const usize);
                type SetDefaultEndpointFn =
                    unsafe extern "system" fn(*mut c_void, PCWSTR, u32) -> HRESULT;
                // Slot 13 in IPolicyConfig vtable = SetDefaultEndpoint
                let set_default_endpoint: SetDefaultEndpointFn =
                    std::mem::transmute(*vtable.add(13));
                let wide: Vec<u16> = device_id.encode_utf16().chain(std::iter::once(0)).collect();
                for role in [
                    eConsole.0 as u32,
                    eMultimedia.0 as u32,
                    eCommunications.0 as u32,
                ] {
                    let h = set_default_endpoint(pc_ptr, PCWSTR(wide.as_ptr()), role);
                    if h.is_err() {
                        return Err(format!("SetDefaultEndpoint failed: {:?}", h));
                    }
                }
                Ok(())
            })();
            if should_uninit {
                CoUninitialize();
            }
            res
        }
    }

    fn read_radio_state(kind: RadioKind) -> Option<bool> {
        let radios = Radio::GetRadiosAsync().ok()?.join().ok()?;
        let mut found: Option<bool> = None;
        for radio in radios {
            if radio.Kind().ok() == Some(kind) {
                let on = radio.State().ok() == Some(RadioState::On);
                found = Some(found.unwrap_or(false) || on);
            }
        }
        found
    }

    pub fn toggle_radio(kind: RadioKind) -> Result<Option<bool>, String> {
        let access = Radio::RequestAccessAsync()
            .map_err(|e| format!("Radio access check failed: {e}"))?
            .join()
            .map_err(|e| format!("Radio access join failed: {e}"))?;
        if access != RadioAccessStatus::Allowed {
            return Err("Radio permission denied".into());
        }
        let radios = Radio::GetRadiosAsync()
            .map_err(|e| format!("Radio enumeration failed: {e}"))?
            .join()
            .map_err(|e| format!("Radio join failed: {e}"))?;
        let matching: Vec<Radio> = radios
            .into_iter()
            .filter(|r| r.Kind().ok() == Some(kind))
            .collect();
        if matching.is_empty() {
            return Ok(None);
        }
        let any_on = matching
            .iter()
            .any(|r| r.State().ok() == Some(RadioState::On));
        let target = if any_on {
            RadioState::Off
        } else {
            RadioState::On
        };
        for r in matching {
            let _ = r.SetStateAsync(target).and_then(|op| op.join());
        }
        Ok(Some(!any_on))
    }

    pub fn read_airplane_mode() -> bool {
        unsafe {
            let sub: Vec<u16> =
                "SYSTEM\\CurrentControlSet\\Control\\RadioManagement\\SystemRadioState\0"
                    .encode_utf16()
                    .collect();
            let mut hkey = Default::default();
            if RegOpenKeyExW(
                HKEY_LOCAL_MACHINE,
                PCWSTR(sub.as_ptr()),
                Some(0),
                KEY_READ,
                &mut hkey,
            )
            .is_err()
            {
                return false;
            }
            let mut val: u32 = 0;
            let mut len = std::mem::size_of::<u32>() as u32;
            let mut rtype = REG_DWORD;
            let ok = RegQueryValueExW(
                hkey,
                PCWSTR::null(),
                None,
                Some(&mut rtype),
                Some(&mut val as *mut u32 as *mut u8),
                Some(&mut len),
            )
            .is_ok();
            let _ = windows::Win32::System::Registry::RegCloseKey(hkey);
            ok && val != 0
        }
    }

    pub fn read_energy_saver() -> bool {
        unsafe {
            let mut power = SYSTEM_POWER_STATUS::default();
            if GetSystemPowerStatus(&mut power).is_ok() {
                (power.SystemStatusFlag & 1) != 0
            } else {
                false
            }
        }
    }

    pub fn toggle_energy_saver() -> Result<bool, String> {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let current = read_energy_saver();
        let next_threshold = if current { "0" } else { "100" };
        let status = std::process::Command::new("powercfg.exe")
            .args([
                "/setdcvalueindex",
                "SCHEME_CURRENT",
                "SUB_ENERGYSAVER",
                "ESBATTTHRESHOLD",
                next_threshold,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map_err(|e| format!("powercfg failed: {e}"))?;
        if !status.success() {
            return Err("Energy saver threshold update unavailable".into());
        }
        let _ = std::process::Command::new("powercfg.exe")
            .args(["/setactive", "SCHEME_CURRENT"])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
        Ok(read_energy_saver())
    }

    fn find_live_captions_pids() -> Vec<u32> {
        let mut pids = Vec::new();
        unsafe {
            if let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) {
                let mut pe = PROCESSENTRY32W {
                    dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
                    ..Default::default()
                };
                if Process32FirstW(snap, &mut pe).is_ok() {
                    loop {
                        let len = pe
                            .szExeFile
                            .iter()
                            .position(|&c| c == 0)
                            .unwrap_or(pe.szExeFile.len());
                        let name = String::from_utf16_lossy(&pe.szExeFile[..len]);
                        if name.eq_ignore_ascii_case("LiveCaptions.exe") {
                            pids.push(pe.th32ProcessID);
                        }
                        if Process32NextW(snap, &mut pe).is_err() {
                            break;
                        }
                    }
                }
                let _ = CloseHandle(snap);
            }
        }
        pids
    }

    pub fn is_live_captions_running() -> bool {
        !find_live_captions_pids().is_empty()
    }

    pub fn toggle_live_captions() -> Result<bool, String> {
        let pids = find_live_captions_pids();
        if !pids.is_empty() {
            for pid in pids {
                unsafe {
                    if let Ok(h) = OpenProcess(PROCESS_TERMINATE, false, pid) {
                        let _ = TerminateProcess(h, 0);
                        let _ = CloseHandle(h);
                    }
                }
            }
            return Ok(false);
        }
        let sys_root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
        let exe = format!("{sys_root}\\System32\\LiveCaptions.exe");
        if !std::path::Path::new(&exe).exists() {
            return Err("Live Captions is not available on this Windows version".into());
        }
        std::process::Command::new(&exe)
            .spawn()
            .map(|_| true)
            .map_err(|e| format!("Failed to start Live Captions: {e}"))
    }

    fn read_night_light_raw() -> Option<Vec<u8>> {
        unsafe {
            let sub: Vec<u16> = NIGHT_LIGHT_SUBKEY
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            let val_name: Vec<u16> = "Data\0".encode_utf16().collect();
            let mut hkey = Default::default();
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(sub.as_ptr()),
                Some(0),
                KEY_READ,
                &mut hkey,
            )
            .is_err()
            {
                return None;
            }
            let mut size: u32 = 0;
            let mut rtype = REG_BINARY;
            let ok = RegQueryValueExW(
                hkey,
                PCWSTR(val_name.as_ptr()),
                None,
                Some(&mut rtype),
                None,
                Some(&mut size),
            )
            .is_ok();
            if !ok || size == 0 || size > 4096 {
                let _ = windows::Win32::System::Registry::RegCloseKey(hkey);
                return None;
            }
            let mut buf = vec![0u8; size as usize];
            let ok2 = RegQueryValueExW(
                hkey,
                PCWSTR(val_name.as_ptr()),
                None,
                Some(&mut rtype),
                Some(buf.as_mut_ptr()),
                Some(&mut size),
            )
            .is_ok();
            let _ = windows::Win32::System::Registry::RegCloseKey(hkey);
            if ok2 {
                Some(buf)
            } else {
                None
            }
        }
    }

    pub fn read_night_light() -> Option<bool> {
        let raw = read_night_light_raw()?;
        parse_night_light_bytes(&raw)
    }

    pub fn toggle_night_light() -> Result<Option<bool>, String> {
        let Some(raw) = read_night_light_raw() else {
            return Ok(None);
        };
        let Some(updated) = toggle_night_light_bytes(&raw) else {
            return Ok(None);
        };
        let next_on = parse_night_light_bytes(&updated);
        unsafe {
            let sub: Vec<u16> = NIGHT_LIGHT_SUBKEY
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            let val_name: Vec<u16> = "Data\0".encode_utf16().collect();
            let mut hkey = Default::default();
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(sub.as_ptr()),
                Some(0),
                KEY_WRITE,
                &mut hkey,
            )
            .is_err()
            {
                return Err("Unable to open Night Light registry key".into());
            }
            let res = RegSetValueExW(
                hkey,
                PCWSTR(val_name.as_ptr()),
                Some(0),
                REG_BINARY,
                Some(&updated),
            );
            let _ = windows::Win32::System::Registry::RegCloseKey(hkey);
            if res.is_err() {
                return Err("Failed to update Night Light registry state".into());
            }
        }
        Ok(next_on)
    }

    pub fn snapshot() -> QuickControlsSnapshot {
        let (volume_percent, muted) = AudioPlatform::get_master_audio().unwrap_or((64, false));
        let mic_muted = AudioPlatform::get_mic_muted().unwrap_or(false);
        let mic_volume_percent = AudioPlatform::get_mic_volume().unwrap_or(100);
        let (brightness_percent, brightness_supported) = AudioPlatform::get_brightness_cached();
        let output_devices = enumerate_audio_output_devices();
        let input_devices = enumerate_audio_input_devices();
        let bluetooth_on = read_radio_state(RadioKind::Bluetooth);
        let wifi_on = read_radio_state(RadioKind::WiFi);
        let airplane_mode = read_airplane_mode();
        let energy_saver = read_energy_saver();
        let live_captions = is_live_captions_running();
        let night_light = read_night_light();
        let dark_mode = Win32Platform::read_current_appearance()
            .map(|a| matches!(a.app_mode, crate::models::settings::ThemeMode::Dark))
            .unwrap_or(true);

        QuickControlsSnapshot {
            volume_percent,
            muted,
            mic_muted,
            mic_volume_percent,
            brightness_percent,
            brightness_supported,
            output_devices,
            input_devices,
            bluetooth_on,
            wifi_on,
            airplane_mode,
            energy_saver,
            live_captions,
            night_light,
            dark_mode,
        }
    }

    pub fn toggle_bluetooth() -> Result<Option<bool>, String> {
        toggle_radio(RadioKind::Bluetooth)
    }

    pub fn toggle_wifi() -> Result<Option<bool>, String> {
        toggle_radio(RadioKind::WiFi)
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    use super::*;
    pub fn snapshot() -> QuickControlsSnapshot {
        QuickControlsSnapshot::default()
    }
    pub fn set_default_audio_output_device(_device_id: &str) -> Result<(), String> {
        Err("Only supported on Windows".into())
    }
    pub fn get_audio_mixer_sessions() -> Result<Vec<AudioMixerSession>, String> {
        Ok(Vec::new())
    }
    pub fn set_audio_session_volume(
        _session_id: &str,
        _volume_percent: Option<u8>,
        _muted: Option<bool>,
    ) -> Result<(), String> {
        Err("Only supported on Windows".into())
    }
    pub fn list_wifi_networks(_trigger_scan: bool) -> Result<WifiNetworksResponse, String> {
        Ok(WifiNetworksResponse::default())
    }
    pub fn connect_wifi_network(
        _ssid: &str,
        _password: Option<&str>,
        _auth_label: Option<&str>,
    ) -> Result<(), String> {
        Err("Only supported on Windows".into())
    }
    pub fn disconnect_wifi_network() -> Result<(), String> {
        Err("Only supported on Windows".into())
    }
    pub fn list_bluetooth_devices(_scan_inquiry: bool) -> Result<BluetoothDevicesResponse, String> {
        Ok(BluetoothDevicesResponse::default())
    }
    pub fn connect_bluetooth_device(_address: &str, _connect: bool) -> Result<bool, String> {
        Err("Only supported on Windows".into())
    }
    pub fn toggle_bluetooth() -> Result<Option<bool>, String> {
        Err("Only supported on Windows".into())
    }
    pub fn toggle_wifi() -> Result<Option<bool>, String> {
        Err("Only supported on Windows".into())
    }
    pub fn toggle_night_light() -> Result<Option<bool>, String> {
        Err("Only supported on Windows".into())
    }
    pub fn toggle_live_captions() -> Result<bool, String> {
        Err("Only supported on Windows".into())
    }
    pub fn toggle_energy_saver() -> Result<bool, String> {
        Err("Only supported on Windows".into())
    }
}

pub fn get_quick_controls_snapshot() -> QuickControlsSnapshot {
    imp::snapshot()
}

pub fn set_default_audio_output_device(device_id: &str) -> Result<(), String> {
    imp::set_default_audio_output_device(device_id)
}

pub fn set_default_audio_input_device(device_id: &str) -> Result<(), String> {
    imp::set_default_audio_output_device(device_id)
}

pub fn get_audio_mixer_sessions() -> Result<Vec<AudioMixerSession>, String> {
    imp::get_audio_mixer_sessions()
}

pub fn set_audio_session_volume(
    session_id: &str,
    volume_percent: Option<u8>,
    muted: Option<bool>,
) -> Result<(), String> {
    imp::set_audio_session_volume(session_id, volume_percent, muted)
}

pub fn list_wifi_networks(trigger_scan: bool) -> Result<WifiNetworksResponse, String> {
    imp::list_wifi_networks(trigger_scan)
}

pub fn connect_wifi_network(
    ssid: &str,
    password: Option<&str>,
    auth_label: Option<&str>,
) -> Result<(), String> {
    imp::connect_wifi_network(ssid, password, auth_label)
}

pub fn disconnect_wifi_network() -> Result<(), String> {
    imp::disconnect_wifi_network()
}

pub fn list_bluetooth_devices(scan_inquiry: bool) -> Result<BluetoothDevicesResponse, String> {
    imp::list_bluetooth_devices(scan_inquiry)
}

pub fn connect_bluetooth_device(address: &str, connect: bool) -> Result<bool, String> {
    imp::connect_bluetooth_device(address, connect)
}

pub fn toggle_bluetooth() -> Result<Option<bool>, String> {
    imp::toggle_bluetooth()
}

pub fn toggle_wifi() -> Result<Option<bool>, String> {
    imp::toggle_wifi()
}

pub fn toggle_night_light() -> Result<Option<bool>, String> {
    imp::toggle_night_light()
}

pub fn toggle_live_captions() -> Result<bool, String> {
    imp::toggle_live_captions()
}

pub fn toggle_energy_saver() -> Result<bool, String> {
    imp::toggle_energy_saver()
}

pub fn open_windows_settings_page(page: &str) -> Result<(), String> {
    let uri =
        resolve_settings_uri(page).ok_or_else(|| format!("Unsupported settings page: {page}"))?;
    Win32Platform::launch_shell_target(uri).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_only_allowlisted_windows_settings_uris() {
        assert_eq!(
            resolve_settings_uri("bluetooth"),
            Some("ms-settings:bluetooth")
        );
        assert_eq!(
            resolve_settings_uri("night_light"),
            Some("ms-settings:nightlight")
        );
        assert_eq!(
            resolve_settings_uri("audio_mixer"),
            Some("ms-settings:apps-volume")
        );
        assert_eq!(resolve_settings_uri("cmd.exe /c calc"), None);
    }

    #[test]
    fn night_light_cloudstore_bytes_toggle_round_trips_cleanly() {
        // Off buffer (41 bytes, byte[18] = 0x13)
        let mut off_buf = vec![0u8; 41];
        off_buf[18] = 0x13;
        assert_eq!(parse_night_light_bytes(&off_buf), Some(false));

        let on_buf = toggle_night_light_bytes(&off_buf).unwrap();
        assert_eq!(on_buf.len(), 43);
        assert_eq!(parse_night_light_bytes(&on_buf), Some(true));

        let back_off = toggle_night_light_bytes(&on_buf).unwrap();
        assert_eq!(back_off.len(), 41);
        assert_eq!(parse_night_light_bytes(&back_off), Some(false));
    }

    #[test]
    fn wlan_profile_xml_escapes_special_characters() {
        let xml = build_wlan_profile_xml("Café & <Test>", Some("p@\"s'<&>"), "WPA3");
        assert!(xml.contains("Caf&eacute;") == false);
        assert!(xml.contains("<name>Café &amp; &lt;Test&gt;</name>"));
        assert!(xml.contains("<authentication>WPA3SAE</authentication>"));
        assert!(xml.contains("<keyMaterial>p@&quot;s&apos;&lt;&amp;&gt;</keyMaterial>"));

        let open_xml = build_wlan_profile_xml("FreeGuest", None, "Open");
        assert!(open_xml.contains("<authentication>open</authentication>"));
        assert!(!open_xml.contains("<sharedKey>"));
    }

    #[test]
    fn bluetooth_cod_and_mac_helpers_parse_cleanly() {
        // Major Class 4 (Audio) = 0x0400, 5 (Peripheral) = 0x0500, 2 (Phone) = 0x0200
        assert_eq!(classify_bluetooth_cod(0x240404), "audio");
        assert_eq!(classify_bluetooth_cod(0x000540), "peripheral");
        assert_eq!(classify_bluetooth_cod(0x5A020C), "phone");

        let addr = parse_bluetooth_mac("aa:bb:cc:11:22:33").unwrap();
        assert_eq!(format_bluetooth_mac(addr), "AA:BB:CC:11:22:33");
        assert_eq!(parse_bluetooth_mac("invalid"), None);
    }
}
