use crate::errors::{AppError, AppResult};
use crate::security::ensure_hkcu_allowlisted;

pub struct RegistryPlatform;

impl RegistryPlatform {
    pub fn hex_to_dwm_abgr(hex: &str) -> AppResult<u32> {
        let h = hex.strip_prefix('#').unwrap_or(hex);
        if h.len() != 6 {
            return Err(AppError::Validation(format!("Invalid hex color: {hex}")));
        }
        let r = u32::from_str_radix(&h[0..2], 16)
            .map_err(|_| AppError::Validation(format!("Invalid red channel in {hex}")))?;
        let g = u32::from_str_radix(&h[2..4], 16)
            .map_err(|_| AppError::Validation(format!("Invalid green channel in {hex}")))?;
        let b = u32::from_str_radix(&h[4..6], 16)
            .map_err(|_| AppError::Validation(format!("Invalid blue channel in {hex}")))?;
        Ok(0xFF00_0000 | (b << 16) | (g << 8) | r)
    }

    pub fn dwm_abgr_to_hex(abgr: u32) -> String {
        let r = abgr & 0xFF;
        let g = (abgr >> 8) & 0xFF;
        let b = (abgr >> 16) & 0xFF;
        format!("#{r:02X}{g:02X}{b:02X}")
    }

    #[cfg(target_os = "windows")]
    pub fn read_hkcu_dword(subkey: &str, value_name: &str) -> AppResult<Option<u32>> {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, WIN32_ERROR};
        use windows::Win32::System::Registry::{
            RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
            REG_DWORD, REG_VALUE_TYPE,
        };

        let subkey_w: Vec<u16> = OsStr::new(subkey).encode_wide().chain(Some(0)).collect();
        let val_w: Vec<u16> = OsStr::new(value_name).encode_wide().chain(Some(0)).collect();
        let mut hkey = HKEY::default();

        let open_res = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey_w.as_ptr()),
                Some(0),
                KEY_READ,
                &mut hkey,
            )
        };
        if open_res != WIN32_ERROR(0) {
            if open_res == ERROR_FILE_NOT_FOUND {
                return Ok(None);
            }
            return Err(AppError::Registry(format!(
                "Failed to open HKCU\\{subkey}: error {:?}",
                open_res
            )));
        }

        let mut data: u32 = 0;
        let mut data_size = std::mem::size_of::<u32>() as u32;
        let mut reg_type = REG_VALUE_TYPE::default();
        let query_res = unsafe {
            RegQueryValueExW(
                hkey,
                PCWSTR(val_w.as_ptr()),
                None,
                Some(&mut reg_type),
                Some(&mut data as *mut u32 as *mut u8),
                Some(&mut data_size),
            )
        };
        unsafe {
            let _ = RegCloseKey(hkey);
        }

        if query_res == ERROR_FILE_NOT_FOUND {
            return Ok(None);
        }
        if query_res != WIN32_ERROR(0) {
            return Err(AppError::Registry(format!(
                "Failed to read HKCU\\{subkey}\\{value_name}: error {:?}",
                query_res
            )));
        }
        if reg_type != REG_DWORD {
            return Ok(None);
        }
        Ok(Some(data))
    }

    #[cfg(not(target_os = "windows"))]
    pub fn read_hkcu_dword(_subkey: &str, _value_name: &str) -> AppResult<Option<u32>> {
        Ok(None)
    }

    #[cfg(target_os = "windows")]
    pub fn write_hkcu_dword(subkey: &str, value_name: &str, value: u32) -> AppResult<()> {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::{ERROR_ACCESS_DENIED, WIN32_ERROR};
        use windows::Win32::System::Registry::{
            RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE,
            REG_DWORD, REG_OPTION_NON_VOLATILE,
        };

        ensure_hkcu_allowlisted(subkey, value_name)?;

        let subkey_w: Vec<u16> = OsStr::new(subkey).encode_wide().chain(Some(0)).collect();
        let val_w: Vec<u16> = OsStr::new(value_name).encode_wide().chain(Some(0)).collect();
        let mut hkey = HKEY::default();

        let create_res = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey_w.as_ptr()),
                Some(0),
                None,
                REG_OPTION_NON_VOLATILE,
                KEY_WRITE,
                None,
                &mut hkey,
                None,
            )
        };
        if create_res == ERROR_ACCESS_DENIED {
            return Err(AppError::PermissionDenied(format!(
                "Windows denied write access to HKCU\\{subkey}\\{value_name} (OS policy protected)"
            )));
        }
        if create_res != WIN32_ERROR(0) {
            return Err(AppError::Registry(format!(
                "Failed to open/create HKCU\\{subkey}: error {:?}",
                create_res
            )));
        }

        let bytes = value.to_le_bytes();
        let set_res = unsafe {
            RegSetValueExW(
                hkey,
                PCWSTR(val_w.as_ptr()),
                Some(0),
                REG_DWORD,
                Some(&bytes),
            )
        };
        unsafe {
            let _ = RegCloseKey(hkey);
        }

        if set_res == ERROR_ACCESS_DENIED {
            return Err(AppError::PermissionDenied(format!(
                "Windows denied write access to HKCU\\{subkey}\\{value_name} (OS policy protected)"
            )));
        }
        if set_res != WIN32_ERROR(0) {
            return Err(AppError::Registry(format!(
                "Failed to write HKCU\\{subkey}\\{value_name}: error {:?}",
                set_res
            )));
        }
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    pub fn write_hkcu_dword(subkey: &str, value_name: &str, _value: u32) -> AppResult<()> {
        ensure_hkcu_allowlisted(subkey, value_name)
    }

    #[cfg(target_os = "windows")]
    fn read_root_string(
        root: windows::Win32::System::Registry::HKEY,
        root_label: &str,
        subkey: &str,
        value_name: &str,
    ) -> AppResult<Option<String>> {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, WIN32_ERROR};
        use windows::Win32::System::Registry::{
            RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, KEY_READ, REG_VALUE_TYPE,
        };

        let subkey_w: Vec<u16> = OsStr::new(subkey).encode_wide().chain(Some(0)).collect();
        let val_w: Vec<u16> = OsStr::new(value_name).encode_wide().chain(Some(0)).collect();
        let mut hkey = HKEY::default();

        let open_res =
            unsafe { RegOpenKeyExW(root, PCWSTR(subkey_w.as_ptr()), Some(0), KEY_READ, &mut hkey) };
        if open_res != WIN32_ERROR(0) {
            if open_res == ERROR_FILE_NOT_FOUND {
                return Ok(None);
            }
            return Err(AppError::Registry(format!(
                "Failed to open {root_label}\\{subkey}: error {:?}",
                open_res
            )));
        }

        let mut buf = vec![0u8; 1024];
        let mut buf_size = buf.len() as u32;
        let mut reg_type = REG_VALUE_TYPE::default();
        let query_res = unsafe {
            RegQueryValueExW(
                hkey,
                PCWSTR(val_w.as_ptr()),
                None,
                Some(&mut reg_type),
                Some(buf.as_mut_ptr()),
                Some(&mut buf_size),
            )
        };
        unsafe {
            let _ = RegCloseKey(hkey);
        }

        if query_res != WIN32_ERROR(0) {
            return Ok(None);
        }
        let u16_slice: Vec<u16> = buf[..buf_size as usize]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .take_while(|&ch| ch != 0)
            .collect();
        Ok(Some(String::from_utf16_lossy(&u16_slice)))
    }

    #[cfg(target_os = "windows")]
    pub fn read_hklm_string(subkey: &str, value_name: &str) -> AppResult<Option<String>> {
        Self::read_root_string(
            windows::Win32::System::Registry::HKEY_LOCAL_MACHINE,
            "HKLM",
            subkey,
            value_name,
        )
    }

    #[cfg(not(target_os = "windows"))]
    pub fn read_hklm_string(_subkey: &str, _value_name: &str) -> AppResult<Option<String>> {
        Ok(None)
    }

    #[cfg(target_os = "windows")]
    pub fn read_hkcu_string(subkey: &str, value_name: &str) -> AppResult<Option<String>> {
        Self::read_root_string(
            windows::Win32::System::Registry::HKEY_CURRENT_USER,
            "HKCU",
            subkey,
            value_name,
        )
    }

    #[cfg(not(target_os = "windows"))]
    pub fn read_hkcu_string(_subkey: &str, _value_name: &str) -> AppResult<Option<String>> {
        Ok(None)
    }

    #[cfg(target_os = "windows")]
    pub fn write_hkcu_string(subkey: &str, value_name: &str, value: &str) -> AppResult<()> {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::{ERROR_ACCESS_DENIED, WIN32_ERROR};
        use windows::Win32::System::Registry::{
            RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE,
            REG_OPTION_NON_VOLATILE, REG_SZ,
        };

        ensure_hkcu_allowlisted(subkey, value_name)?;

        let subkey_w: Vec<u16> = OsStr::new(subkey).encode_wide().chain(Some(0)).collect();
        let val_w: Vec<u16> = OsStr::new(value_name).encode_wide().chain(Some(0)).collect();
        let data_w: Vec<u16> = OsStr::new(value).encode_wide().chain(Some(0)).collect();
        let bytes: Vec<u8> = data_w.iter().flat_map(|c| c.to_le_bytes()).collect();

        let mut hkey = HKEY::default();
        let create_res = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey_w.as_ptr()),
                Some(0),
                None,
                REG_OPTION_NON_VOLATILE,
                KEY_WRITE,
                None,
                &mut hkey,
                None,
            )
        };
        if create_res == ERROR_ACCESS_DENIED {
            return Err(AppError::PermissionDenied(format!(
                "Windows denied write access to HKCU\\{subkey}\\{value_name}"
            )));
        }
        if create_res != WIN32_ERROR(0) {
            return Err(AppError::Registry(format!(
                "Failed to open/create HKCU\\{subkey}: error {:?}",
                create_res
            )));
        }

        let set_res = unsafe {
            RegSetValueExW(
                hkey,
                PCWSTR(val_w.as_ptr()),
                Some(0),
                REG_SZ,
                Some(&bytes),
            )
        };
        unsafe {
            let _ = RegCloseKey(hkey);
        }

        if set_res == ERROR_ACCESS_DENIED {
            return Err(AppError::PermissionDenied(format!(
                "Windows denied write access to HKCU\\{subkey}\\{value_name}"
            )));
        }
        if set_res != WIN32_ERROR(0) {
            return Err(AppError::Registry(format!(
                "Failed to write HKCU\\{subkey}\\{value_name}: error {:?}",
                set_res
            )));
        }
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    pub fn write_hkcu_string(subkey: &str, value_name: &str, _value: &str) -> AppResult<()> {
        ensure_hkcu_allowlisted(subkey, value_name)
    }

    #[cfg(target_os = "windows")]
    pub fn delete_hkcu_value(subkey: &str, value_name: &str) -> AppResult<()> {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::{ERROR_ACCESS_DENIED, ERROR_FILE_NOT_FOUND, WIN32_ERROR};
        use windows::Win32::System::Registry::{
            RegCloseKey, RegDeleteValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_SET_VALUE,
        };

        ensure_hkcu_allowlisted(subkey, value_name)?;

        let subkey_w: Vec<u16> = OsStr::new(subkey).encode_wide().chain(Some(0)).collect();
        let val_w: Vec<u16> = OsStr::new(value_name).encode_wide().chain(Some(0)).collect();
        let mut hkey = HKEY::default();
        let open_res = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey_w.as_ptr()),
                Some(0),
                KEY_SET_VALUE,
                &mut hkey,
            )
        };
        if open_res == ERROR_FILE_NOT_FOUND {
            return Ok(());
        }
        if open_res != WIN32_ERROR(0) {
            return Err(AppError::Registry(format!(
                "Failed to open HKCU\\{subkey}: error {:?}",
                open_res
            )));
        }
        let del_res = unsafe { RegDeleteValueW(hkey, PCWSTR(val_w.as_ptr())) };
        unsafe {
            let _ = RegCloseKey(hkey);
        }
        if del_res == ERROR_FILE_NOT_FOUND || del_res == WIN32_ERROR(0) {
            return Ok(());
        }
        if del_res == ERROR_ACCESS_DENIED {
            return Err(AppError::PermissionDenied(format!(
                "Windows denied delete access to HKCU\\{subkey}\\{value_name}"
            )));
        }
        Err(AppError::Registry(format!(
            "Failed to delete HKCU\\{subkey}\\{value_name}: error {:?}",
            del_res
        )))
    }

    #[cfg(not(target_os = "windows"))]
    pub fn delete_hkcu_value(subkey: &str, value_name: &str) -> AppResult<()> {
        ensure_hkcu_allowlisted(subkey, value_name)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_hex_and_dwm_abgr_round_trip() {
        let abgr = RegistryPlatform::hex_to_dwm_abgr("#0A84FF").unwrap();
        assert_eq!(abgr, 0xFFFF_840A);
        assert_eq!(RegistryPlatform::dwm_abgr_to_hex(abgr), "#0A84FF");
    }
}
