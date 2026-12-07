use std::path::Path;

use crate::errors::{AppError, AppResult};
use crate::models::settings::AppPreferences;
use crate::platform::registry::RegistryPlatform;

pub const RUN_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
pub const STARTUP_VALUE_NAME: &str = "WinTheme Studio";
pub const ARG_MINIMIZED: &str = "--minimized";
pub const ARG_STARTUP: &str = "--startup";

/// Manages per-user Windows login startup registration in `HKCU\...\Run` without admin rights.
pub struct StartupManager;

impl StartupManager {
    pub fn build_startup_command(exe_path: &Path, start_minimized: bool) -> String {
        let exe = exe_path.display();
        if start_minimized {
            format!("\"{exe}\" {ARG_STARTUP} {ARG_MINIMIZED}")
        } else {
            format!("\"{exe}\" {ARG_STARTUP}")
        }
    }

    pub fn should_start_minimized_from_args(args: &[String], prefs: &AppPreferences) -> bool {
        let has_min = args.iter().any(|a| a.eq_ignore_ascii_case(ARG_MINIMIZED));
        let has_startup = args.iter().any(|a| a.eq_ignore_ascii_case(ARG_STARTUP));
        has_min || (has_startup && prefs.start_minimized)
    }

    pub fn launched_hidden(prefs: &AppPreferences) -> bool {
        let args: Vec<String> = std::env::args().collect();
        Self::should_start_minimized_from_args(&args, prefs)
    }

    pub fn is_registered() -> AppResult<bool> {
        let val = RegistryPlatform::read_hkcu_string(RUN_SUBKEY, STARTUP_VALUE_NAME)?;
        Ok(val.map(|s| !s.trim().is_empty()).unwrap_or(false))
    }

    pub fn sync_from_preferences(prefs: &AppPreferences) -> AppResult<()> {
        if prefs.start_with_windows {
            let exe = std::env::current_exe()
                .map_err(|e| AppError::WindowsApi(format!("Unable to resolve executable path: {e}")))?;
            let cmd = Self::build_startup_command(&exe, prefs.start_minimized);
            RegistryPlatform::write_hkcu_string(RUN_SUBKEY, STARTUP_VALUE_NAME, &cmd)
        } else {
            RegistryPlatform::delete_hkcu_value(RUN_SUBKEY, STARTUP_VALUE_NAME)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn builds_per_user_startup_commands_with_and_without_minimized_flag() {
        let exe = PathBuf::from(r"C:\Program Files\WinTheme Studio\wintheme-studio.exe");
        assert_eq!(
            StartupManager::build_startup_command(&exe, false),
            "\"C:\\Program Files\\WinTheme Studio\\wintheme-studio.exe\" --startup"
        );
        assert_eq!(
            StartupManager::build_startup_command(&exe, true),
            "\"C:\\Program Files\\WinTheme Studio\\wintheme-studio.exe\" --startup --minimized"
        );
    }

    #[test]
    fn resolves_hidden_startup_from_cli_flags_and_preferences() {
        let mut prefs = AppPreferences::default();
        assert!(!StartupManager::should_start_minimized_from_args(
            &["wintheme-studio.exe".into()],
            &prefs
        ));
        assert!(StartupManager::should_start_minimized_from_args(
            &["wintheme-studio.exe".into(), "--minimized".into()],
            &prefs
        ));
        prefs.start_minimized = true;
        assert!(StartupManager::should_start_minimized_from_args(
            &["wintheme-studio.exe".into(), "--startup".into()],
            &prefs
        ));
    }
}
