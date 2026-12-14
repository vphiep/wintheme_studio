use std::path::Path;

use crate::models::app_identity::IconSourceDescriptor;

/// Resolved metadata from a Windows `.lnk` shortcut file.
#[derive(Debug, Clone, Default)]
pub struct LnkMetadata {
    pub target_path: Option<String>,
    pub arguments: Option<String>,
    pub icon_location: Option<String>,
    pub icon_index: i32,
    pub app_user_model_id: Option<String>,
}

/// Entry enumerated from `Shell:AppsFolder`.
#[derive(Debug, Clone)]
pub struct AppsFolderEntry {
    pub name: String,
    pub aumid: String,
    pub package_family_name: Option<String>,
    pub target_path: Option<String>,
    pub publisher: Option<String>,
    pub package_root: Option<String>,
}

/// Launchable application entry discovered from Windows Registry Uninstall keys.
#[derive(Debug, Clone)]
pub struct RegistryAppEntry {
    pub registry_key: String,
    pub name: String,
    pub publisher: Option<String>,
    pub install_location: Option<String>,
    pub executable_path: String,
    pub icon_path: Option<String>,
    pub icon_index: i32,
}

/// Parses Windows `DisplayIcon` strings such as `"C:\App\app.exe",0` or `C:\App\app.ico,-1`.
pub fn parse_display_icon_value(raw: &str) -> (Option<String>, i32) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return (None, 0);
    }
    if let Some(rest) = trimmed.strip_prefix('"') {
        if let Some(end_quote) = rest.find('"') {
            let path = rest[..end_quote].trim().to_string();
            let idx = rest[end_quote + 1..]
                .trim()
                .strip_prefix(',')
                .and_then(|s| s.trim().parse::<i32>().ok())
                .unwrap_or(0);
            return (Some(path).filter(|p| !p.is_empty()), idx);
        }
    }
    if let Some((left, right)) = trimmed.rsplit_once(',') {
        if let Ok(idx) = right.trim().parse::<i32>() {
            let path = left.trim().trim_matches('"').to_string();
            return (Some(path).filter(|p| !p.is_empty()), idx);
        }
    }
    (Some(trimmed.trim_matches('"').to_string()), 0)
}

/// Filters out drivers, runtimes, updates, and uninstall-only entries from Uninstall registry.
pub fn is_excluded_registry_name(display_name: &str) -> bool {
    let lower = display_name.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return true;
    }
    const EXCLUDED_FRAGMENTS: &[&str] = &[
        "redistributable",
        "microsoft .net",
        ".net runtime",
        ".net desktop runtime",
        "windows sdk",
        "update for ",
        "security update",
        "hotfix",
        "language pack",
        "mui ",
        "prerequisite",
        "uninstall",
        "driver package",
        "vulkan run time",
        "webview2 runtime",
        "gameinput",
    ];
    if EXCLUDED_FRAGMENTS.iter().any(|f| lower.contains(f)) {
        return true;
    }
    false
}

/// Enumerates launchable Win32 applications registered in HKCU/HKLM Uninstall registry hives.
#[cfg(target_os = "windows")]
pub fn enumerate_registry_uninstall_apps() -> Vec<RegistryAppEntry> {
    imp::enumerate_registry_uninstall_apps()
}

#[cfg(not(target_os = "windows"))]
pub fn enumerate_registry_uninstall_apps() -> Vec<RegistryAppEntry> {
    Vec::new()
}

/// Resolves metadata from a `.lnk` file on Windows via `IShellLinkW` and `IPropertyStore`.
#[cfg(target_os = "windows")]
pub fn resolve_lnk_metadata(lnk_path: &Path) -> Option<LnkMetadata> {
    imp::resolve_lnk_metadata(lnk_path)
}

#[cfg(not(target_os = "windows"))]
pub fn resolve_lnk_metadata(_lnk_path: &Path) -> Option<LnkMetadata> {
    None
}

/// Enumerates installed applications (including UWP/MSIX and Start Menu entries) via `FOLDERID_AppsFolder`.
#[cfg(target_os = "windows")]
pub fn enumerate_apps_folder(limit: usize) -> Vec<AppsFolderEntry> {
    imp::enumerate_apps_folder(limit)
}

#[cfg(not(target_os = "windows"))]
pub fn enumerate_apps_folder(_limit: usize) -> Vec<AppsFolderEntry> {
    Vec::new()
}

/// Resolves a builtin executable/URI target (e.g. `explorer.exe`, `wt.exe`, `ms-settings:`) into a concrete path or AUMID.
#[cfg(target_os = "windows")]
pub fn resolve_builtin_target(target: &str) -> (Option<String>, Option<String>) {
    imp::resolve_builtin_target(target)
}

#[cfg(not(target_os = "windows"))]
pub fn resolve_builtin_target(_target: &str) -> (Option<String>, Option<String>) {
    (None, None)
}

/// Expands Windows `%VAR%` environment placeholders cleanly.
#[cfg(target_os = "windows")]
pub fn expand_windows_env_vars(input: &str) -> String {
    imp::expand_windows_env_vars(input)
}

#[cfg(not(target_os = "windows"))]
pub fn expand_windows_env_vars(input: &str) -> String {
    input.to_string()
}

/// Extracts a normalized RGBA PNG byte vector for an `IconSourceDescriptor` at `target_size` px.
#[cfg(target_os = "windows")]
pub fn extract_icon_png(
    source: &IconSourceDescriptor,
    target_size: u32,
) -> Result<Vec<u8>, String> {
    imp::extract_icon_png(source, target_size)
}

#[cfg(not(target_os = "windows"))]
pub fn extract_icon_png(
    _source: &IconSourceDescriptor,
    _target_size: u32,
) -> Result<Vec<u8>, String> {
    Err("Native Windows icon extraction is only supported on Windows".to_string())
}

/// Validates whether a target string uses a safe AUMID character set for `shell:AppsFolder\<AUMID>`.
pub fn is_safe_aumid(aumid: &str) -> bool {
    !aumid.is_empty()
        && aumid.len() <= 256
        && aumid.bytes().all(|b| {
            b.is_ascii_alphanumeric()
                || matches!(
                    b,
                    b'.' | b'_' | b'-' | b'!' | b'{' | b'}' | b'\\' | b'/' | b' '
                )
        })
        && !aumid.contains("..")
}

#[cfg(target_os = "windows")]
mod imp {
    use std::collections::HashMap;
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::{Path, PathBuf};

    use windows::core::{Interface, GUID, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{HANDLE, MAX_PATH, PROPERTYKEY, RPC_E_CHANGED_MODE, SIZE};
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HGDIOBJ,
    };
    use windows::Win32::System::Com::StructuredStorage::{PropVariantClear, PROPVARIANT};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IPersistFile,
        CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STGM_READ,
    };
    use windows::Win32::System::Environment::ExpandEnvironmentStringsW;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegEnumKeyExW, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER,
        HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY, REG_DWORD, REG_EXPAND_SZ,
        REG_SZ, REG_VALUE_TYPE,
    };
    use windows::Win32::System::Variant::{VT_BSTR, VT_LPWSTR};
    use windows::Win32::UI::Shell::PropertiesSystem::{IPropertyStore, GPS_BESTEFFORT};
    use windows::Win32::UI::Shell::{
        BHID_EnumItems, ExtractIconExW, FOLDERID_AppsFolder, IEnumShellItems, IShellItem,
        IShellItem2, IShellItemImageFactory, IShellLinkW, SHCreateItemFromParsingName,
        SHCreateItemInKnownFolder, SHGetFileInfoW, SHGetKnownFolderItem, ShellLink,
        KF_FLAG_DEFAULT, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON, SHGFI_USEFILEATTRIBUTES,
        SIGDN_DESKTOPABSOLUTEPARSING, SIGDN_NORMALDISPLAY, SIIGBF_BIGGERSIZEOK, SIIGBF_ICONONLY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        DestroyIcon, GetIconInfo, PrivateExtractIconsW, HICON, ICONINFO,
    };

    use super::{
        is_excluded_registry_name, is_safe_aumid, parse_display_icon_value, AppsFolderEntry,
        LnkMetadata, RegistryAppEntry,
    };
    use crate::models::app_identity::IconSourceDescriptor;
    use crate::platform::clipboard::encode_png_rgba;

    const PKEY_APPUSERMODEL_ID: PROPERTYKEY = PROPERTYKEY {
        fmtid: GUID::from_u128(0x9F4C2855_9F79_4B39_A8D0_E1D42DE1D5F3),
        pid: 5,
    };
    const PKEY_APPUSERMODEL_PACKAGE_FAMILY_NAME: PROPERTYKEY = PROPERTYKEY {
        fmtid: GUID::from_u128(0x9F4C2855_9F79_4B39_A8D0_E1D42DE1D5F3),
        pid: 17,
    };
    const PKEY_LINK_TARGET_PARSING_PATH: PROPERTYKEY = PROPERTYKEY {
        fmtid: GUID::from_u128(0xB9B4B3FC_2B51_4A42_B5D8_324146AFBF25),
        pid: 2,
    };

    struct ComStaGuard {
        should_uninit: bool,
    }

    impl ComStaGuard {
        fn enter() -> Self {
            let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
            // Only uninitialize when CoInitializeEx succeeded cleanly (S_OK or S_FALSE);
            // RPC_E_CHANGED_MODE indicates the thread already uses another apartment.
            let should_uninit = hr.is_ok();
            let _ = RPC_E_CHANGED_MODE;
            Self { should_uninit }
        }
    }

    impl Drop for ComStaGuard {
        fn drop(&mut self) {
            if self.should_uninit {
                unsafe { CoUninitialize() };
            }
        }
    }

    struct OwnedHicon(HICON);
    impl Drop for OwnedHicon {
        fn drop(&mut self) {
            if !self.0 .0.is_null() {
                unsafe {
                    let _ = DestroyIcon(self.0);
                }
            }
        }
    }

    struct OwnedHbitmap(HBITMAP);
    impl Drop for OwnedHbitmap {
        fn drop(&mut self) {
            if !self.0 .0.is_null() {
                unsafe {
                    let _ = DeleteObject(HGDIOBJ(self.0 .0));
                }
            }
        }
    }

    struct OwnedPropVariant(PROPVARIANT);
    impl Drop for OwnedPropVariant {
        fn drop(&mut self) {
            unsafe {
                let _ = PropVariantClear(&mut self.0);
            }
        }
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(Some(0)).collect()
    }

    fn wide_buf_to_string(buf: &[u16]) -> String {
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..len])
    }

    unsafe fn take_pwstr(pwstr: PWSTR) -> Option<String> {
        if pwstr.0.is_null() {
            return None;
        }
        let s = pwstr.to_string().ok();
        CoTaskMemFree(Some(pwstr.0 as *const std::ffi::c_void));
        s.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
    }

    unsafe fn read_prop_string(store: &IPropertyStore, key: &PROPERTYKEY) -> Option<String> {
        let pv = OwnedPropVariant(store.GetValue(key).ok()?);
        let vt = pv.0.Anonymous.Anonymous.vt;
        if vt == VT_LPWSTR || vt == VT_BSTR {
            let ptr = pv.0.Anonymous.Anonymous.Anonymous.pwszVal;
            if !ptr.0.is_null() {
                return ptr
                    .to_string()
                    .ok()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
            }
        }
        None
    }

    pub fn expand_windows_env_vars(input: &str) -> String {
        if !input.contains('%') {
            return input.to_string();
        }
        let wide = to_wide_null(input);
        let mut out = vec![0u16; 1024];
        let written = unsafe { ExpandEnvironmentStringsW(PCWSTR(wide.as_ptr()), Some(&mut out)) };
        if written == 0 || written as usize > out.len() {
            return input.to_string();
        }
        wide_buf_to_string(&out)
    }

    pub fn resolve_lnk_metadata(lnk_path: &Path) -> Option<LnkMetadata> {
        if !lnk_path.is_file() {
            return None;
        }
        let _com = ComStaGuard::enter();
        unsafe {
            let shell_link: IShellLinkW =
                CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
            let persist: IPersistFile = shell_link.cast().ok()?;
            let wide_path = to_wide_null(&lnk_path.to_string_lossy());
            persist.Load(PCWSTR(wide_path.as_ptr()), STGM_READ).ok()?;

            let mut target_buf = vec![0u16; MAX_PATH as usize * 2];
            // SLGP_RAWPATH = 4
            let _ = shell_link.GetPath(&mut target_buf, std::ptr::null_mut(), 4);
            let mut target_path = wide_buf_to_string(&target_buf);
            if target_path.trim().is_empty() {
                let _ = shell_link.GetPath(&mut target_buf, std::ptr::null_mut(), 0);
                target_path = wide_buf_to_string(&target_buf);
            }
            let target_path =
                Some(expand_windows_env_vars(target_path.trim())).filter(|s| !s.is_empty());

            let mut args_buf = vec![0u16; 1024];
            let _ = shell_link.GetArguments(&mut args_buf);
            let arguments =
                Some(wide_buf_to_string(&args_buf).trim().to_string()).filter(|s| !s.is_empty());

            let mut icon_buf = vec![0u16; MAX_PATH as usize * 2];
            let mut icon_index: i32 = 0;
            let _ = shell_link.GetIconLocation(&mut icon_buf, &mut icon_index);
            let icon_location = Some(expand_windows_env_vars(
                wide_buf_to_string(&icon_buf).trim(),
            ))
            .filter(|s| !s.is_empty());

            let app_user_model_id = shell_link
                .cast::<IPropertyStore>()
                .ok()
                .and_then(|store| read_prop_string(&store, &PKEY_APPUSERMODEL_ID));

            Some(LnkMetadata {
                target_path,
                arguments,
                icon_location,
                icon_index,
                app_user_model_id,
            })
        }
    }

    #[derive(Debug, Clone)]
    struct PackageRepoMeta {
        publisher: Option<String>,
        package_root: Option<String>,
    }

    fn read_reg_string(hkey: HKEY, name: &str) -> Option<String> {
        let wide_name = to_wide_null(name);
        let mut reg_type = REG_VALUE_TYPE::default();
        let mut bytes_len = 0u32;
        let status = unsafe {
            RegQueryValueExW(
                hkey,
                PCWSTR(wide_name.as_ptr()),
                None,
                Some(&mut reg_type),
                None,
                Some(&mut bytes_len),
            )
        };
        if status.0 != 0
            || (reg_type != REG_SZ && reg_type != REG_EXPAND_SZ)
            || bytes_len < 2
            || bytes_len > 32_768
        {
            return None;
        }
        let mut buf = vec![0u16; (bytes_len as usize).div_ceil(2)];
        let status = unsafe {
            RegQueryValueExW(
                hkey,
                PCWSTR(wide_name.as_ptr()),
                None,
                Some(&mut reg_type),
                Some(buf.as_mut_ptr() as *mut u8),
                Some(&mut bytes_len),
            )
        };
        if status.0 != 0 {
            return None;
        }
        let val = wide_buf_to_string(&buf).trim().to_string();
        if val.is_empty() {
            None
        } else if reg_type == REG_EXPAND_SZ {
            Some(expand_windows_env_vars(&val))
        } else {
            Some(val)
        }
    }

    fn read_reg_dword(hkey: HKEY, name: &str) -> Option<u32> {
        let wide_name = to_wide_null(name);
        let mut reg_type = REG_VALUE_TYPE::default();
        let mut val: u32 = 0;
        let mut bytes_len = std::mem::size_of::<u32>() as u32;
        let status = unsafe {
            RegQueryValueExW(
                hkey,
                PCWSTR(wide_name.as_ptr()),
                None,
                Some(&mut reg_type),
                Some(&mut val as *mut u32 as *mut u8),
                Some(&mut bytes_len),
            )
        };
        if status.0 == 0 && reg_type == REG_DWORD {
            Some(val)
        } else {
            None
        }
    }

    fn is_installer_or_uninstaller_exe(exe_path: &Path) -> bool {
        let Some(fname) = exe_path.file_name().and_then(|s| s.to_str()) else {
            return true;
        };
        let lower = fname.to_ascii_lowercase();
        lower.starts_with("unins")
            || lower.contains("uninstall")
            || lower == "msiexec.exe"
            || lower.starts_with("setup")
            || lower.contains("installer")
            || lower == "update.exe"
    }

    fn resolve_registry_exe(
        display_name: &str,
        icon_path: Option<&str>,
        install_location: Option<&str>,
    ) -> Option<String> {
        if let Some(icon) = icon_path {
            let expanded = expand_windows_env_vars(icon);
            let p = Path::new(&expanded);
            if expanded.to_ascii_lowercase().ends_with(".exe")
                && p.is_file()
                && !is_installer_or_uninstaller_exe(p)
            {
                return Some(expanded);
            }
        }
        if let Some(loc) = install_location {
            let expanded_dir = expand_windows_env_vars(loc.trim().trim_matches('"'));
            let dir = Path::new(&expanded_dir);
            if dir.is_dir() {
                if let Ok(entries) = std::fs::read_dir(dir) {
                    let tokens: Vec<String> = display_name
                        .to_ascii_lowercase()
                        .split(|c: char| !c.is_ascii_alphanumeric())
                        .filter(|t| t.len() >= 3)
                        .map(str::to_string)
                        .collect();
                    let mut exes = Vec::new();
                    for entry in entries.flatten().take(40) {
                        let p = entry.path();
                        if p.extension()
                            .and_then(|e| e.to_str())
                            .map(|e| e.eq_ignore_ascii_case("exe"))
                            .unwrap_or(false)
                            && p.is_file()
                            && !is_installer_or_uninstaller_exe(&p)
                        {
                            exes.push(p);
                        }
                    }
                    if exes.len() == 1 {
                        return Some(exes[0].to_string_lossy().to_string());
                    }
                    if let Some(matched) = exes.into_iter().find(|p| {
                        let stem = p
                            .file_stem()
                            .and_then(|s| s.to_str())
                            .unwrap_or("")
                            .to_ascii_lowercase();
                        tokens.iter().any(|t| stem == *t || stem.contains(t))
                    }) {
                        return Some(matched.to_string_lossy().to_string());
                    }
                }
            }
        }
        None
    }

    pub fn enumerate_registry_uninstall_apps() -> Vec<RegistryAppEntry> {
        let mut results = Vec::new();
        let hives = [
            (
                HKEY_CURRENT_USER,
                r"Software\Microsoft\Windows\CurrentVersion\Uninstall",
                KEY_READ,
                "hkcu",
            ),
            (
                HKEY_LOCAL_MACHINE,
                r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
                KEY_READ | KEY_WOW64_64KEY,
                "hklm64",
            ),
            (
                HKEY_LOCAL_MACHINE,
                r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
                KEY_READ | KEY_WOW64_32KEY,
                "hklm32",
            ),
        ];

        for (root, subkey, access, scope) in hives {
            let wide_sub = to_wide_null(subkey);
            let mut hroot = HKEY::default();
            if unsafe {
                RegOpenKeyExW(root, PCWSTR(wide_sub.as_ptr()), Some(0), access, &mut hroot)
            }
            .0 != 0
            {
                continue;
            }
            let mut idx = 0u32;
            let mut name_buf = vec![0u16; 512];
            loop {
                let mut name_len = name_buf.len() as u32;
                let enum_res = unsafe {
                    RegEnumKeyExW(
                        hroot,
                        idx,
                        Some(PWSTR(name_buf.as_mut_ptr())),
                        &mut name_len,
                        None,
                        None,
                        None,
                        None,
                    )
                };
                if enum_res.0 != 0 {
                    break;
                }
                idx += 1;
                let key_name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
                let wide_child = to_wide_null(&key_name);
                let mut hchild = HKEY::default();
                if unsafe {
                    RegOpenKeyExW(
                        hroot,
                        PCWSTR(wide_child.as_ptr()),
                        Some(0),
                        access,
                        &mut hchild,
                    )
                }
                .0 != 0
                {
                    continue;
                }

                let system_component = read_reg_dword(hchild, "SystemComponent").unwrap_or(0);
                let parent_key = read_reg_string(hchild, "ParentKeyName");
                let parent_disp = read_reg_string(hchild, "ParentDisplayName");
                let release_type = read_reg_string(hchild, "ReleaseType");
                let display_name = read_reg_string(hchild, "DisplayName");
                let publisher = read_reg_string(hchild, "Publisher");
                let install_location = read_reg_string(hchild, "InstallLocation");
                let display_icon = read_reg_string(hchild, "DisplayIcon");
                unsafe {
                    let _ = RegCloseKey(hchild);
                }

                if system_component == 1 || parent_key.is_some() || parent_disp.is_some() {
                    continue;
                }
                if let Some(rt) = release_type.as_deref() {
                    let rtl = rt.to_ascii_lowercase();
                    if rtl.contains("update") || rtl.contains("hotfix") {
                        continue;
                    }
                }
                let Some(name) = display_name else {
                    continue;
                };
                if is_excluded_registry_name(&name) {
                    continue;
                }
                let (icon_path, icon_index) = display_icon
                    .as_deref()
                    .map(parse_display_icon_value)
                    .unwrap_or((None, 0));
                let icon_path = icon_path.map(|p| expand_windows_env_vars(&p));
                let Some(exe) =
                    resolve_registry_exe(&name, icon_path.as_deref(), install_location.as_deref())
                else {
                    continue;
                };
                results.push(RegistryAppEntry {
                    registry_key: format!("{scope}\\{key_name}"),
                    name,
                    publisher,
                    install_location,
                    executable_path: exe,
                    icon_path,
                    icon_index,
                });
            }
            unsafe {
                let _ = RegCloseKey(hroot);
            }
        }
        results
    }

    fn load_appx_package_repo_index() -> HashMap<String, PackageRepoMeta> {
        let mut map = HashMap::new();
        let subkey = to_wide_null(
            r"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages",
        );
        let mut root_key = HKEY::default();
        let open = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                Some(0),
                KEY_READ,
                &mut root_key,
            )
        };
        if open.0 != 0 {
            return map;
        }

        let mut idx = 0u32;
        let mut name_buf = vec![0u16; 512];
        loop {
            let mut name_len = name_buf.len() as u32;
            let enum_res = unsafe {
                RegEnumKeyExW(
                    root_key,
                    idx,
                    Some(PWSTR(name_buf.as_mut_ptr())),
                    &mut name_len,
                    None,
                    None,
                    None,
                    None,
                )
            };
            if enum_res.0 != 0 {
                break;
            }
            idx += 1;
            let full_name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
            // PackageFullName format: <Name>_<Version>_<Arch>_<ResourceId>_<PublisherId>
            // PackageFamilyName format: <Name>_<PublisherId>
            let parts: Vec<&str> = full_name.split('_').collect();
            if parts.len() < 5 {
                continue;
            }
            let pfn = format!("{}_{}", parts[0], parts[parts.len() - 1]).to_ascii_lowercase();
            let wide_child = to_wide_null(&full_name);
            let mut pkg_key = HKEY::default();
            if unsafe {
                RegOpenKeyExW(
                    root_key,
                    PCWSTR(wide_child.as_ptr()),
                    Some(0),
                    KEY_READ,
                    &mut pkg_key,
                )
            }
            .0 == 0
            {
                let package_root = read_reg_string(pkg_key, "PackageRootFolder");
                let publisher =
                    read_reg_string(pkg_key, "DisplayName").or_else(|| Some(parts[0].to_string()));
                unsafe {
                    let _ = RegCloseKey(pkg_key);
                }
                if package_root.is_some() {
                    map.entry(pfn).or_insert(PackageRepoMeta {
                        publisher: publisher.filter(|p| p.contains('.')).or(None),
                        package_root,
                    });
                }
            }
        }
        unsafe {
            let _ = RegCloseKey(root_key);
        }
        map
    }

    pub fn enumerate_apps_folder(limit: usize) -> Vec<AppsFolderEntry> {
        let _com = ComStaGuard::enter();
        let pkg_index = load_appx_package_repo_index();
        let mut out = Vec::new();
        unsafe {
            let Ok(folder): Result<IShellItem, _> = SHGetKnownFolderItem(
                &FOLDERID_AppsFolder,
                KF_FLAG_DEFAULT,
                Some(HANDLE::default()),
            ) else {
                return out;
            };
            let Ok(enum_items): Result<IEnumShellItems, _> =
                folder.BindToHandler(None, &BHID_EnumItems)
            else {
                return out;
            };

            let cap = limit.saturating_mul(2).max(200);
            loop {
                if out.len() >= cap {
                    break;
                }
                let mut batch: [Option<IShellItem>; 32] = Default::default();
                let mut fetched = 0u32;
                let hr = enum_items.Next(&mut batch, Some(&mut fetched));
                if fetched == 0 || hr.is_err() {
                    break;
                }
                for item_opt in batch.into_iter().take(fetched as usize) {
                    let Some(item) = item_opt else {
                        continue;
                    };
                    let Ok(item2) = item.cast::<IShellItem2>() else {
                        continue;
                    };
                    let Some(name) = item2
                        .GetDisplayName(SIGDN_NORMALDISPLAY)
                        .ok()
                        .and_then(|p| take_pwstr(p))
                    else {
                        continue;
                    };
                    if name.to_ascii_lowercase().contains("uninstall") {
                        continue;
                    }

                    let parsing_name = item2
                        .GetDisplayName(SIGDN_DESKTOPABSOLUTEPARSING)
                        .ok()
                        .and_then(|p| take_pwstr(p));

                    let store = item2.GetPropertyStore(GPS_BESTEFFORT).ok();
                    let aumid_prop = store
                        .as_ref()
                        .and_then(|s| read_prop_string(s, &PKEY_APPUSERMODEL_ID));
                    let pfn = store
                        .as_ref()
                        .and_then(|s| read_prop_string(s, &PKEY_APPUSERMODEL_PACKAGE_FAMILY_NAME));
                    let target_path = store
                        .as_ref()
                        .and_then(|s| read_prop_string(s, &PKEY_LINK_TARGET_PARSING_PATH))
                        .map(|p| expand_windows_env_vars(&p));

                    let Some(aumid) = aumid_prop.or(parsing_name) else {
                        continue;
                    };

                    let inferred_pfn = pfn.clone().or_else(|| {
                        if let Some((family, _)) = aumid.split_once('!') {
                            if family.contains('_') {
                                return Some(family.to_string());
                            }
                        }
                        None
                    });

                    let repo_meta = inferred_pfn
                        .as_ref()
                        .and_then(|f| pkg_index.get(&f.to_ascii_lowercase()));

                    out.push(AppsFolderEntry {
                        name,
                        aumid,
                        package_family_name: inferred_pfn,
                        target_path,
                        publisher: repo_meta.and_then(|m| m.publisher.clone()),
                        package_root: repo_meta.and_then(|m| m.package_root.clone()),
                    });
                }
            }
        }
        out
    }

    pub fn resolve_builtin_target(target: &str) -> (Option<String>, Option<String>) {
        let lower = target.trim().to_ascii_lowercase();
        let windir = std::env::var("WINDIR").unwrap_or_else(|_| r"C:\Windows".to_string());
        match lower.as_str() {
            "explorer.exe" => {
                let path = PathBuf::from(&windir).join("explorer.exe");
                if path.is_file() {
                    return (Some(path.to_string_lossy().to_string()), None);
                }
            }
            "notepad.exe" => {
                let path = PathBuf::from(&windir).join("System32").join("notepad.exe");
                if path.is_file() {
                    return (Some(path.to_string_lossy().to_string()), None);
                }
            }
            "taskmgr.exe" => {
                let path = PathBuf::from(&windir).join("System32").join("Taskmgr.exe");
                if path.is_file() {
                    return (Some(path.to_string_lossy().to_string()), None);
                }
            }
            "cmd.exe" => {
                let path = PathBuf::from(&windir).join("System32").join("cmd.exe");
                if path.is_file() {
                    return (Some(path.to_string_lossy().to_string()), None);
                }
            }
            "calc.exe" => {
                let path = PathBuf::from(&windir).join("System32").join("calc.exe");
                return (
                    path.is_file().then(|| path.to_string_lossy().to_string()),
                    Some("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App".to_string()),
                );
            }
            "wt.exe" => {
                if let Ok(local) = std::env::var("LOCALAPPDATA") {
                    let alias = PathBuf::from(local).join(r"Microsoft\WindowsApps\wt.exe");
                    let path_opt = alias.exists().then(|| alias.to_string_lossy().to_string());
                    return (
                        path_opt,
                        Some("Microsoft.WindowsTerminal_8wekyb3d8bbwe!App".to_string()),
                    );
                }
            }
            _ if lower.starts_with("ms-settings:") => {
                return (
                    None,
                    Some("windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel".to_string()),
                );
            }
            _ => {}
        }
        (None, None)
    }

    fn unpremultiply_or_fix_bitmap_alpha(rgba: &mut [u8]) -> bool {
        let mut any_non_zero_alpha = false;
        let mut any_non_black_rgb = false;
        for px in rgba.chunks_exact_mut(4) {
            // Input from GDI DIB is BGRA -> convert to RGBA
            px.swap(0, 2);
            if px[3] != 0 {
                any_non_zero_alpha = true;
            }
            if px[0] != 0 || px[1] != 0 || px[2] != 0 {
                any_non_black_rgb = true;
            }
        }
        if any_non_zero_alpha {
            // IShellItemImageFactory produces premultiplied ARGB; un-premultiply safely when RGB <= A.
            let mut looks_premultiplied = true;
            for px in rgba.chunks_exact(4) {
                let a = px[3];
                if a > 0 && a < 255 && (px[0] > a || px[1] > a || px[2] > a) {
                    looks_premultiplied = false;
                    break;
                }
            }
            if looks_premultiplied {
                for px in rgba.chunks_exact_mut(4) {
                    let a = px[3];
                    if a > 0 && a < 255 {
                        px[0] = ((px[0] as u16 * 255) / a as u16).min(255) as u8;
                        px[1] = ((px[1] as u16 * 255) / a as u16).min(255) as u8;
                        px[2] = ((px[2] as u16 * 255) / a as u16).min(255) as u8;
                    }
                }
            }
            return true;
        }
        any_non_black_rgb
    }

    unsafe fn hbitmap_to_rgba(hbitmap: HBITMAP) -> Option<(u32, u32, Vec<u8>)> {
        if hbitmap.0.is_null() {
            return None;
        }
        let mut bmp = BITMAP::default();
        if GetObjectW(
            HGDIOBJ(hbitmap.0),
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut bmp as *mut BITMAP as *mut std::ffi::c_void),
        ) == 0
        {
            return None;
        }
        let w = bmp.bmWidth.max(0) as u32;
        let h = bmp.bmHeight.abs().max(0) as u32;
        if w == 0 || h == 0 || w > 1024 || h > 1024 {
            return None;
        }

        let hdc = CreateCompatibleDC(None);
        if hdc.0.is_null() {
            return None;
        }
        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w as i32,
                biHeight: -(h as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut buf = vec![0u8; (w as usize) * (h as usize) * 4];
        let lines = GetDIBits(
            hdc,
            hbitmap,
            0,
            h,
            Some(buf.as_mut_ptr() as *mut std::ffi::c_void),
            &mut bmi,
            DIB_RGB_COLORS,
        );
        let _ = DeleteDC(hdc);
        if lines == 0 {
            return None;
        }

        let has_alpha_or_rgb = unpremultiply_or_fix_bitmap_alpha(&mut buf);
        if !has_alpha_or_rgb {
            return None;
        }
        // If legacy alpha=0 image had visible RGB, promote non-zero pixels or opaque frame.
        if buf.chunks_exact(4).all(|px| px[3] == 0) {
            for px in buf.chunks_exact_mut(4) {
                px[3] = 255;
            }
        }
        Some((w, h, buf))
    }

    unsafe fn read_raw_bitmap_32bpp(hbitmap: HBITMAP) -> Option<(u32, u32, Vec<u8>)> {
        let mut bmp = BITMAP::default();
        if GetObjectW(
            HGDIOBJ(hbitmap.0),
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut bmp as *mut BITMAP as *mut std::ffi::c_void),
        ) == 0
        {
            return None;
        }
        let w = bmp.bmWidth.max(0) as u32;
        let h = bmp.bmHeight.abs().max(0) as u32;
        if w == 0 || h == 0 || w > 1024 || h > 1024 {
            return None;
        }
        let hdc = CreateCompatibleDC(None);
        if hdc.0.is_null() {
            return None;
        }
        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w as i32,
                biHeight: -(h as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut buf = vec![0u8; (w as usize) * (h as usize) * 4];
        let lines = GetDIBits(
            hdc,
            hbitmap,
            0,
            h,
            Some(buf.as_mut_ptr() as *mut std::ffi::c_void),
            &mut bmi,
            DIB_RGB_COLORS,
        );
        let _ = DeleteDC(hdc);
        if lines == 0 {
            return None;
        }
        Some((w, h, buf))
    }

    unsafe fn hicon_to_png(hicon: HICON) -> Result<Vec<u8>, String> {
        let mut info = ICONINFO::default();
        GetIconInfo(hicon, &mut info).map_err(|e| format!("GetIconInfo failed: {e}"))?;
        let color_bmp = OwnedHbitmap(info.hbmColor);
        let mask_bmp = OwnedHbitmap(info.hbmMask);

        let (w, h, mut bgra) = if !color_bmp.0 .0.is_null() {
            read_raw_bitmap_32bpp(color_bmp.0)
                .ok_or_else(|| "Failed to read color bitmap bits".to_string())?
        } else {
            return Err("Icon does not have a color bitmap".to_string());
        };

        let mut any_alpha = false;
        for px in bgra.chunks_exact_mut(4) {
            px.swap(0, 2);
            if px[3] != 0 {
                any_alpha = true;
            }
        }

        if !any_alpha && !mask_bmp.0 .0.is_null() {
            if let Some((mw, mh, mask_bytes)) = read_raw_bitmap_32bpp(mask_bmp.0) {
                if mw == w && mh == h {
                    for (px, mpx) in bgra.chunks_exact_mut(4).zip(mask_bytes.chunks_exact(4)) {
                        // Mask bit == 0 (black) -> opaque pixel; mask == 255 (white) -> transparent
                        let masked_transparent = mpx[0] > 127 && mpx[1] > 127 && mpx[2] > 127;
                        if masked_transparent {
                            px[0] = 0;
                            px[1] = 0;
                            px[2] = 0;
                            px[3] = 0;
                        } else {
                            px[3] = 255;
                        }
                    }
                } else {
                    for px in bgra.chunks_exact_mut(4) {
                        px[3] = 255;
                    }
                }
            }
        }

        encode_png_rgba(w, h, &bgra)
    }

    fn extract_via_shell_item_image_factory(
        parsing_name: &str,
        size: u32,
    ) -> Result<Vec<u8>, String> {
        let _com = ComStaGuard::enter();
        unsafe {
            let wide = to_wide_null(parsing_name);
            let item: IShellItem = SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None)
                .map_err(|e| format!("SHCreateItemFromParsingName failed: {e}"))?;
            let factory: IShellItemImageFactory = item
                .cast()
                .map_err(|e| format!("IShellItemImageFactory unavailable: {e}"))?;
            let hbmp = OwnedHbitmap(
                factory
                    .GetImage(
                        SIZE {
                            cx: size as i32,
                            cy: size as i32,
                        },
                        SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK,
                    )
                    .map_err(|e| format!("GetImage failed: {e}"))?,
            );
            let (w, h, rgba) = hbitmap_to_rgba(hbmp.0)
                .ok_or_else(|| "Shell returned empty icon bitmap".to_string())?;
            encode_png_rgba(w, h, &rgba)
        }
    }

    fn extract_via_apps_folder(aumid: &str, size: u32) -> Result<Vec<u8>, String> {
        if !is_safe_aumid(aumid) {
            return Err("Invalid AUMID format".to_string());
        }
        let _com = ComStaGuard::enter();
        unsafe {
            let wide_aumid = to_wide_null(aumid);
            let item: IShellItem = SHCreateItemInKnownFolder(
                &FOLDERID_AppsFolder,
                KF_FLAG_DEFAULT,
                PCWSTR(wide_aumid.as_ptr()),
            )
            .map_err(|e| format!("SHCreateItemInKnownFolder failed for '{aumid}': {e}"))?;
            let factory: IShellItemImageFactory = item
                .cast()
                .map_err(|e| format!("IShellItemImageFactory unavailable for '{aumid}': {e}"))?;
            let hbmp = OwnedHbitmap(
                factory
                    .GetImage(
                        SIZE {
                            cx: size as i32,
                            cy: size as i32,
                        },
                        SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK,
                    )
                    .map_err(|e| format!("AppsFolder GetImage failed: {e}"))?,
            );
            let (w, h, rgba) = hbitmap_to_rgba(hbmp.0)
                .ok_or_else(|| "AppsFolder returned empty bitmap".to_string())?;
            encode_png_rgba(w, h, &rgba)
        }
    }

    fn extract_from_icon_location(
        path: &str,
        icon_index: i32,
        size: u32,
    ) -> Result<Vec<u8>, String> {
        let expanded = expand_windows_env_vars(path.trim().trim_matches('"'));
        let p = Path::new(&expanded);
        if !p.exists() {
            return Err(format!("Icon location missing: {expanded}"));
        }
        let lower = expanded.to_ascii_lowercase();
        if lower.ends_with(".ico") && icon_index == 0 {
            if let Ok(bytes) = extract_via_shell_item_image_factory(&expanded, size) {
                return Ok(bytes);
            }
        }
        unsafe {
            let wide = to_wide_null(&expanded);
            let mut fname_buf = [0u16; 260];
            let copy_len = wide.len().min(259);
            fname_buf[..copy_len].copy_from_slice(&wide[..copy_len]);
            let mut icons = [HICON::default()];
            let mut icon_id = 0u32;
            let extracted = PrivateExtractIconsW(
                &fname_buf,
                icon_index,
                size as i32,
                size as i32,
                Some(&mut icons),
                Some(&mut icon_id),
                0,
            );
            if extracted > 0 && !icons[0].0.is_null() {
                let _guard = OwnedHicon(icons[0]);
                return hicon_to_png(icons[0]);
            }

            let mut large_icon = HICON::default();
            let count = ExtractIconExW(
                PCWSTR(wide.as_ptr()),
                icon_index,
                Some(&mut large_icon),
                None,
                1,
            );
            if count > 0 && !large_icon.0.is_null() {
                let _guard = OwnedHicon(large_icon);
                return hicon_to_png(large_icon);
            }
        }
        Err(format!(
            "No icon extracted from '{expanded}' at index {icon_index}"
        ))
    }

    fn extract_shell_file_icon_fallback(path: &str) -> Result<Vec<u8>, String> {
        let wide = to_wide_null(path);
        let mut shfi = SHFILEINFOW::default();
        let flags = if Path::new(path).exists() {
            SHGFI_ICON | SHGFI_LARGEICON
        } else {
            SHGFI_ICON | SHGFI_LARGEICON | SHGFI_USEFILEATTRIBUTES
        };
        let res = unsafe {
            SHGetFileInfoW(
                PCWSTR(wide.as_ptr()),
                Default::default(),
                Some(&mut shfi),
                std::mem::size_of::<SHFILEINFOW>() as u32,
                flags,
            )
        };
        if res == 0 || shfi.hIcon.0.is_null() {
            return Err(format!("SHGetFileInfoW failed for '{path}'"));
        }
        let _guard = OwnedHicon(shfi.hIcon);
        unsafe { hicon_to_png(shfi.hIcon) }
    }

    fn extract_from_executable(path: &str, icon_index: i32, size: u32) -> Result<Vec<u8>, String> {
        let expanded = expand_windows_env_vars(path.trim().trim_matches('"'));
        let p = Path::new(&expanded);
        if !p.is_file() {
            return Err(format!("Executable does not exist: {expanded}"));
        }
        if icon_index != 0 {
            if let Ok(bytes) = extract_from_icon_location(&expanded, icon_index, size) {
                return Ok(bytes);
            }
        }
        extract_via_shell_item_image_factory(&expanded, size)
            .or_else(|_| extract_from_icon_location(&expanded, icon_index, size))
            .or_else(|_| extract_shell_file_icon_fallback(&expanded))
    }

    /// Fallback visual asset lookup from `AppxManifest.xml` when `AppsFolder` fails.
    fn extract_from_package_manifest(package_root: &str) -> Result<Vec<u8>, String> {
        let manifest_path = Path::new(package_root).join("AppxManifest.xml");
        let content = std::fs::read_to_string(&manifest_path)
            .map_err(|e| format!("Failed reading AppxManifest.xml: {e}"))?;

        let logo_candidates = ["Square44x44Logo=\"", "Square150x150Logo=\"", "<Logo>"];
        for marker in logo_candidates {
            if let Some(pos) = content.find(marker) {
                let rest = &content[pos + marker.len()..];
                let end_char = if marker.ends_with('>') { '<' } else { '"' };
                if let Some(end) = rest.find(end_char) {
                    let rel = rest[..end].trim();
                    if let Some(asset_path) =
                        resolve_appx_scaled_asset(Path::new(package_root), rel)
                    {
                        if let Ok(bytes) = std::fs::read(&asset_path) {
                            if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
                                return Ok(bytes);
                            }
                        }
                    }
                }
            }
        }
        Err(format!("No readable PNG logo asset in {package_root}"))
    }

    fn resolve_appx_scaled_asset(root: &Path, relative_logo: &str) -> Option<PathBuf> {
        let clean_rel = relative_logo.replace('/', r"\");
        let full = root.join(&clean_rel);
        if full.is_file() {
            return Some(full);
        }
        let parent = full.parent()?;
        let stem = full.file_stem()?.to_str()?;
        let ext = full.extension().and_then(|e| e.to_str()).unwrap_or("png");
        let entries = std::fs::read_dir(parent).ok()?;
        let mut best: Option<(i32, PathBuf)> = None;
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(fname) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let lower = fname.to_ascii_lowercase();
            if !lower.starts_with(&stem.to_ascii_lowercase())
                || !lower.ends_with(&format!(".{ext}"))
            {
                continue;
            }
            // Prefer unplated dark-neutral high-res assets first, avoiding contrast-white.
            if lower.contains("contrast-white") || lower.contains("contrast-black") {
                continue;
            }
            let mut score = 0i32;
            if lower.contains("altform-unplated") {
                score += 50;
            }
            if lower.contains("targetsize-96") || lower.contains("scale-200") {
                score += 40;
            } else if lower.contains("targetsize-64")
                || lower.contains("targetsize-48")
                || lower.contains("scale-150")
            {
                score += 30;
            } else if lower.contains("scale-100") {
                score += 15;
            }
            if best.as_ref().map(|(s, _)| score > *s).unwrap_or(true) {
                best = Some((score, path));
            }
        }
        best.map(|(_, p)| p)
    }

    pub fn extract_icon_png(source: &IconSourceDescriptor, size: u32) -> Result<Vec<u8>, String> {
        let clamped_size = size.clamp(16, 256);
        match source {
            IconSourceDescriptor::Shortcut {
                shortcut_path,
                icon_location,
                icon_index,
                target_path,
                app_user_model_id,
            } => {
                // 1. Respect custom shortcut icon location when present
                if let Some(loc) = icon_location.as_deref().filter(|s| !s.trim().is_empty()) {
                    if let Ok(bytes) = extract_from_icon_location(loc, *icon_index, clamped_size) {
                        return Ok(bytes);
                    }
                }
                // 2. Fall back to target executable icon
                if let Some(target) = target_path.as_deref().filter(|s| !s.trim().is_empty()) {
                    if let Ok(bytes) = extract_from_executable(target, 0, clamped_size) {
                        return Ok(bytes);
                    }
                }
                // 3. Fall back to AUMID AppsFolder icon
                if let Some(aumid) = app_user_model_id
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                {
                    if let Ok(bytes) = extract_via_apps_folder(aumid, clamped_size) {
                        return Ok(bytes);
                    }
                }
                // 4. Fall back to Windows Shell icon of the .lnk itself
                extract_via_shell_item_image_factory(shortcut_path, clamped_size)
                    .or_else(|_| extract_shell_file_icon_fallback(shortcut_path))
            }
            IconSourceDescriptor::Executable { path, icon_index } => {
                extract_from_executable(path, *icon_index, clamped_size)
            }
            IconSourceDescriptor::PackagedApp {
                app_user_model_id,
                package_root,
                ..
            } => extract_via_apps_folder(app_user_model_id, clamped_size).or_else(|err| {
                if let Some(root) = package_root.as_deref() {
                    extract_from_package_manifest(root).map_err(|_| err)
                } else {
                    Err(err)
                }
            }),
            IconSourceDescriptor::ShellTarget { target } => {
                let (exe_opt, aumid_opt) = resolve_builtin_target(target);
                if let Some(exe) = exe_opt {
                    if let Ok(bytes) = extract_from_executable(&exe, 0, clamped_size) {
                        return Ok(bytes);
                    }
                }
                if let Some(aumid) = aumid_opt {
                    if let Ok(bytes) = extract_via_apps_folder(&aumid, clamped_size) {
                        return Ok(bytes);
                    }
                }
                extract_shell_file_icon_fallback(target)
            }
        }
    }
}
