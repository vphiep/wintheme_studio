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
pub struct QuickControlsSnapshot {
    pub volume_percent: u8,
    pub muted: bool,
    pub mic_muted: bool,
    pub brightness_percent: u8,
    pub brightness_supported: bool,
    pub output_devices: Vec<AudioOutputDevice>,
    pub bluetooth_on: Option<bool>,
    pub wifi_on: Option<bool>,
    pub airplane_mode: bool,
    pub energy_saver: bool,
    pub live_captions: bool,
    pub night_light: Option<bool>,
    pub dark_mode: bool,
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
    use std::ffi::c_void;
    use windows::core::{IUnknown, GUID, HRESULT, PCWSTR};
    use windows::Devices::Radios::{Radio, RadioAccessStatus, RadioKind, RadioState};
    use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::Media::Audio::{
        eCommunications, eConsole, eMultimedia, eRender, IMMDeviceEnumerator, MMDeviceEnumerator,
        DEVICE_STATE_ACTIVE,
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
    use windows::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};
    use windows::Win32::System::Variant::VT_LPWSTR;

    const NIGHT_LIGHT_SUBKEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\CloudStore\\Store\\DefaultAccount\\Current\\default$windows.data.bluelightreduction.bluelightreductionstate\\windows.data.bluelightreduction.bluelightreductionstate";

    pub fn enumerate_audio_output_devices() -> Vec<AudioOutputDevice> {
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
                    .GetDefaultAudioEndpoint(eRender, eConsole)
                    .ok()
                    .and_then(|d| {
                        let ptr = d.GetId().ok()?;
                        let s = ptr.to_string().ok();
                        CoTaskMemFree(Some(ptr.0 as *const c_void));
                        s
                    })
                    .unwrap_or_default();

                let Ok(col) = enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) else {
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
                        .unwrap_or_else(|| "Audio Output".to_string());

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
        let (brightness_percent, brightness_supported) = AudioPlatform::get_brightness_cached();
        let output_devices = enumerate_audio_output_devices();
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
            brightness_percent,
            brightness_supported,
            output_devices,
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
}
