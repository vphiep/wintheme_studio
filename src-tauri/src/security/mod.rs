use crate::errors::{AppError, AppResult};

/// Static allowlist of HKCU registry values the app may write: the island's light/dark toggle
/// and the "start with Windows" entry. Every registry write goes through this check.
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
        r"Software\Microsoft\Windows\CurrentVersion\Run",
        "WinTheme Studio",
    ),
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

#[cfg(test)]
mod tests {
    use super::*;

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
}
