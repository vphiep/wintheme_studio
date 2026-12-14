//! Runtime Windows Package Identity, OS support, and unvirtualized storage diagnostics.

use std::path::Path;

use serde::Serialize;

use crate::models::notification::NotificationListenerState;
use crate::platform::notification_listener::{current_package_family_name, probe_listener_access};
use crate::platform::win32::Win32Platform;

pub const MIN_SPARSE_MSIX_BUILD: u32 = 19041;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageIdentityDiagnostics {
    pub windows_build: u32,
    pub supports_sparse_msix: bool,
    pub has_package_identity: bool,
    pub package_family_name: Option<String>,
    pub package_full_name: Option<String>,
    pub executable_path: Option<String>,
    pub local_data_dir: String,
    pub database_path: String,
    pub database_exists: bool,
    pub database_bytes: u64,
    pub is_virtualized_appdata: bool,
    pub notification_listener_supported: bool,
    pub listener_state: NotificationListenerState,
    pub actionable_hint: Option<String>,
}

pub fn supports_sparse_msix_build(build_number: u32) -> bool {
    build_number >= MIN_SPARSE_MSIX_BUILD
}

pub fn is_virtualized_local_appdata(path: &Path) -> bool {
    let lower = path.to_string_lossy().to_ascii_lowercase();
    lower.contains("\\packages\\") && lower.contains("\\localcache\\local")
}

#[cfg(target_os = "windows")]
pub fn current_package_full_name() -> Option<String> {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::{APPMODEL_ERROR_NO_PACKAGE, ERROR_INSUFFICIENT_BUFFER};
    use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName;

    let mut len: u32 = 0;
    let first = unsafe { GetCurrentPackageFullName(&mut len, None) };
    if first == APPMODEL_ERROR_NO_PACKAGE || first != ERROR_INSUFFICIENT_BUFFER || len == 0 {
        return None;
    }
    let mut buf = vec![0u16; len as usize];
    let res = unsafe { GetCurrentPackageFullName(&mut len, Some(PWSTR(buf.as_mut_ptr()))) };
    if res.0 != 0 {
        return None;
    }
    let nul = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    let full = String::from_utf16_lossy(&buf[..nul]).trim().to_string();
    if full.is_empty() {
        None
    } else {
        Some(full)
    }
}

#[cfg(not(target_os = "windows"))]
pub fn current_package_full_name() -> Option<String> {
    None
}

pub fn probe_package_identity_diagnostics(
    data_dir: &Path,
    db_path: &Path,
) -> PackageIdentityDiagnostics {
    let win_ver = Win32Platform::probe_windows_version();
    let windows_build = win_ver.build_number;
    let supports_sparse_msix = supports_sparse_msix_build(windows_build);
    let (probed_pfn, listener_state, _) = probe_listener_access();
    let package_family_name = probed_pfn.or_else(current_package_family_name);
    let package_full_name = current_package_full_name();
    let has_package_identity = package_family_name.is_some();
    let executable_path = std::env::current_exe()
        .ok()
        .map(|p| p.to_string_lossy().to_string());
    let database_exists = db_path.exists();
    let database_bytes = std::fs::metadata(db_path).map(|m| m.len()).unwrap_or(0);
    let is_virtualized_appdata = is_virtualized_local_appdata(data_dir);

    let actionable_hint = if !supports_sparse_msix {
        Some(format!(
            "Windows build {windows_build} is older than {MIN_SPARSE_MSIX_BUILD}. Sparse Package Identity is skipped safely; all other features remain active."
        ))
    } else if !has_package_identity {
        Some(
            "Running unpackaged (no Windows Package Identity). All Dynamic Island, theme, search, and quick control features work normally; register the signed Sparse MSIX package to enable Windows Notification Listener."
                .to_string(),
        )
    } else if is_virtualized_appdata {
        Some(
            "Warning: LocalAppData appears virtualized under a Packages LocalCache path. Verify unvirtualizedResources and FileSystemWriteVirtualization=disabled in AppxManifest.xml."
                .to_string(),
        )
    } else {
        None
    };

    PackageIdentityDiagnostics {
        windows_build,
        supports_sparse_msix,
        has_package_identity,
        package_family_name,
        package_full_name,
        executable_path,
        local_data_dir: data_dir.to_string_lossy().to_string(),
        database_path: db_path.to_string_lossy().to_string(),
        database_exists,
        database_bytes,
        is_virtualized_appdata,
        notification_listener_supported: supports_sparse_msix && has_package_identity,
        listener_state,
        actionable_hint,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::filesystem::AppPaths;

    #[test]
    fn sparse_msix_requires_build_19041_or_later() {
        assert!(!supports_sparse_msix_build(18363));
        assert!(!supports_sparse_msix_build(19040));
        assert!(supports_sparse_msix_build(19041));
        assert!(supports_sparse_msix_build(22631));
        assert!(supports_sparse_msix_build(26200));
    }

    #[test]
    fn detects_virtualized_appdata_paths_accurately() {
        assert!(!is_virtualized_local_appdata(Path::new(
            r"C:\Users\Admin\AppData\Local\WinThemeStudio"
        )));
        assert!(is_virtualized_local_appdata(Path::new(
            r"C:\Users\Admin\AppData\Local\Packages\studio.wintheme.app_abc\LocalCache\Local\WinThemeStudio"
        )));
    }

    #[test]
    fn app_paths_resolves_physical_non_virtualized_directory() {
        let paths = AppPaths::resolve().expect("AppPaths should resolve");
        assert!(paths.data_dir.ends_with("WinThemeStudio"));
        assert!(paths.db_path.ends_with("wintheme.db"));
        assert!(!is_virtualized_local_appdata(&paths.data_dir));
    }
}
