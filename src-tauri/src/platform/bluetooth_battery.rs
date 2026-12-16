//! Battery level of connected Bluetooth devices, as Windows reports it.
//!
//! Headsets that support the Hands-Free battery indicator (and many BLE HID devices) publish
//! their level on their device node under `{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2`, the same
//! value Settings → Bluetooth & devices shows. The device instance id contains the device's
//! Bluetooth address, which is how a level is matched to a connected device. Devices that do not
//! report a level simply have none (never guessed).

/// Battery percent for the device with this address (`AA:BB:CC:DD:EE:FF`), if Windows has one.
#[cfg(target_os = "windows")]
pub fn battery_for(address: &str) -> Option<u8> {
    use windows::core::{GUID, PCWSTR};
    use windows::Win32::Devices::DeviceAndDriverInstallation::{
        SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInfo, SetupDiGetClassDevsW,
        SetupDiGetDeviceInstanceIdW, SetupDiGetDevicePropertyW, DIGCF_ALLCLASSES, DIGCF_PRESENT,
        SP_DEVINFO_DATA,
    };
    use windows::Win32::Devices::Properties::{DEVPROPTYPE, DEVPROP_TYPE_BYTE};
    use windows::Win32::Foundation::DEVPROPKEY;

    const BATTERY_KEY: DEVPROPKEY = DEVPROPKEY {
        fmtid: GUID::from_u128(0x104ea319_6ee2_4701_bd47_8ddbf425bbe5),
        pid: 2,
    };

    let needle = mac_token(address)?;
    let mut best: Option<u8> = None;
    for enumerator in ["BTHENUM", "BTHLE", "BTHLEDEVICE"] {
        let wide: Vec<u16> = enumerator.encode_utf16().chain(Some(0)).collect();
        unsafe {
            let Ok(set) = SetupDiGetClassDevsW(
                None,
                PCWSTR(wide.as_ptr()),
                None,
                DIGCF_PRESENT | DIGCF_ALLCLASSES,
            ) else {
                continue;
            };
            let mut index = 0u32;
            loop {
                let mut info = SP_DEVINFO_DATA {
                    cbSize: std::mem::size_of::<SP_DEVINFO_DATA>() as u32,
                    ..Default::default()
                };
                if SetupDiEnumDeviceInfo(set, index, &mut info).is_err() {
                    break;
                }
                index += 1;

                let mut id = [0u16; 512];
                let mut id_len = 0u32;
                if SetupDiGetDeviceInstanceIdW(set, &info, Some(&mut id), Some(&mut id_len))
                    .is_err()
                {
                    continue;
                }
                let end = id.iter().position(|c| *c == 0).unwrap_or(id.len());
                let instance = String::from_utf16_lossy(&id[..end]).to_ascii_uppercase();
                if !instance.contains(&needle) {
                    continue;
                }

                let mut prop_type = DEVPROPTYPE::default();
                let mut value = [0u8; 4];
                let mut size = 0u32;
                if SetupDiGetDevicePropertyW(
                    set,
                    &info,
                    &BATTERY_KEY,
                    &mut prop_type,
                    Some(&mut value),
                    Some(&mut size),
                    0,
                )
                .is_ok()
                    && prop_type == DEVPROP_TYPE_BYTE
                    && size >= 1
                    && value[0] <= 100
                {
                    best = Some(best.map_or(value[0], |b| b.max(value[0])));
                }
            }
            let _ = SetupDiDestroyDeviceInfoList(set);
        }
    }
    best
}

#[cfg(not(target_os = "windows"))]
pub fn battery_for(_address: &str) -> Option<u8> {
    None
}

/// `AA:BB:CC:DD:EE:FF` → `AABBCCDDEEFF` (the form used inside device instance ids).
pub fn mac_token(address: &str) -> Option<String> {
    let hex: String = address
        .chars()
        .filter(|c| c.is_ascii_hexdigit())
        .collect::<String>()
        .to_ascii_uppercase();
    (hex.len() == 12 && hex != "000000000000").then_some(hex)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mac_tokens_match_instance_id_form() {
        assert_eq!(
            mac_token("a0:e9:db:12:34:56").as_deref(),
            Some("A0E9DB123456")
        );
        assert_eq!(mac_token("00:00:00:00:00:00"), None);
        assert_eq!(mac_token("A0:E9"), None);
        let instance = r"BTHENUM\{0000111E-0000-1000-8000-00805F9B34FB}_VID&0001005D_PID&223B\7&2B1FDBA&0&A0E9DB123456_C00000000";
        assert!(instance.contains(&mac_token("A0:E9:DB:12:34:56").unwrap()));
    }

    #[test]
    fn lookup_of_an_unknown_device_is_none() {
        assert_eq!(battery_for("not a mac"), None);
        // A real lookup must not panic even with no Bluetooth hardware.
        let _ = battery_for("12:34:56:78:9A:BC");
    }
}
