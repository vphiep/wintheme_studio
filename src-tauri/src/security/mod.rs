use std::path::{Component, Path, PathBuf};

use crate::errors::{AppError, AppResult};

/// Static allowlist of HKCU registry subkeys & value names permitted for customization.
pub const ALLOWED_HKCU_WRITES: &[(&str, &str)] = &[
    (
        r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
        "AppsUseLightTheme",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
        "SystemUsesLightTheme",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
        "EnableTransparency",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
        "ColorPrevalence",
    ),
    (r"Software\Microsoft\Windows\DWM", "AccentColor"),
    (r"Software\Microsoft\Windows\DWM", "ColorizationColor"),
    (r"Software\Microsoft\Windows\DWM", "ColorPrevalence"),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\Accent",
        "AccentColorMenu",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\Accent",
        "StartColorMenu",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced",
        "TaskbarAl",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced",
        "TaskbarDa",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced",
        "ShowTaskViewButton",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced",
        "MMTaskbarEnabled",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced",
        "MMTaskbarMode",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced",
        "Start_Layout",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced",
        "Start_TrackDocs",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Search",
        "SearchboxTaskbarMode",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\HideDesktopIcons\NewStartPanel",
        "{20D04FE0-3AEA-1069-A2D8-08002B30309D}",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\HideDesktopIcons\NewStartPanel",
        "{645FF040-5081-101B-9F08-00AA002F954E}",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\HideDesktopIcons\NewStartPanel",
        "{59031a47-3f72-44a7-89c5-5595fe6b30ee}",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\HideDesktopIcons\NewStartPanel",
        "{F02C1A0D-BE21-4350-88B0-7367FC96EF3C}",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\HideDesktopIcons\NewStartPanel",
        "{5399E694-6CE5-4D6C-8FCE-1D8870FDCCA0}",
    ),
    (
        r"Software\Microsoft\Windows\CurrentVersion\Run",
        "WinTheme Studio",
    ),
];

const FORBIDDEN_EXTENSIONS: &[&str] = &[
    "exe", "dll", "bat", "cmd", "ps1", "vbs", "js", "msi", "scr", "lnk", "reg", "sys", "com",
];

pub fn ensure_hkcu_allowlisted(subkey: &str, value_name: &str) -> AppResult<()> {
    let allowed = ALLOWED_HKCU_WRITES
        .iter()
        .any(|(k, v)| k.eq_ignore_ascii_case(subkey) && v.eq_ignore_ascii_case(value_name));
    if !allowed {
        return Err(AppError::SecurityViolation(format!(
            "Registry write outside allowlist rejected: HKCU\\{}\\{}",
            subkey, value_name
        )));
    }
    Ok(())
}

pub fn scan_for_forbidden_files(dir: &Path) -> AppResult<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.is_dir() {
            scan_for_forbidden_files(&path)?;
        } else if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
            let lower = ext.to_ascii_lowercase();
            if FORBIDDEN_EXTENSIONS.contains(&lower.as_str()) {
                return Err(AppError::SecurityViolation(format!(
                    "Forbidden executable/script file detected in theme package: {}",
                    path.display()
                )));
            }
        }
    }
    Ok(())
}

pub fn resolve_contained_asset(package_dir: &Path, relative: &str) -> AppResult<PathBuf> {
    let rel = Path::new(relative);
    if rel.is_absolute() {
        return Err(AppError::SecurityViolation(format!(
            "Absolute asset path rejected: {relative}"
        )));
    }
    for comp in rel.components() {
        match comp {
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(AppError::SecurityViolation(format!(
                    "Path traversal component rejected: {relative}"
                )));
            }
            Component::CurDir | Component::Normal(_) => {}
        }
    }
    let root_canon = std::fs::canonicalize(package_dir)?;
    let candidate = root_canon.join(rel);
    if candidate.exists() {
        let target_canon = std::fs::canonicalize(&candidate)?;
        if !target_canon.starts_with(&root_canon) {
            return Err(AppError::SecurityViolation(format!(
                "Asset escapes theme package root: {relative}"
            )));
        }
        return Ok(target_canon);
    }
    Ok(candidate)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn blocks_non_allowlisted_registry_writes() {
        ensure_hkcu_allowlisted(
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            "WinTheme Studio",
        )
        .unwrap();
        let err = ensure_hkcu_allowlisted(
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            "AutorunPayload",
        )
        .unwrap_err();
        assert!(matches!(err, AppError::SecurityViolation(_)));
    }

    #[test]
    fn rejects_forbidden_executables_in_package() {
        let tmp = tempdir().unwrap();
        std::fs::write(tmp.path().join("install.bat"), "@echo off").unwrap();
        let err = scan_for_forbidden_files(tmp.path()).unwrap_err();
        assert!(matches!(err, AppError::SecurityViolation(_)));
    }

    #[test]
    fn rejects_parent_traversal_assets() {
        let tmp = tempdir().unwrap();
        let err = resolve_contained_asset(tmp.path(), "../outside.jpg").unwrap_err();
        assert!(matches!(err, AppError::SecurityViolation(_)));
    }
}
