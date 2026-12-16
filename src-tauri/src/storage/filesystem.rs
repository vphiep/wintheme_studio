use std::path::PathBuf;

use crate::errors::{AppError, AppResult};
use crate::platform::win32::Win32Platform;

pub struct AppPaths {
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
}

impl AppPaths {
    pub fn data_dir_name(debug_instance_id: Option<&str>) -> String {
        match debug_instance_id {
            Some(id) => format!("WinThemeStudio-debug-{id}"),
            None => "WinThemeStudio".to_string(),
        }
    }

    pub fn resolve() -> AppResult<Self> {
        let base = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
            .ok_or_else(|| AppError::Internal("Unable to resolve local app data directory".into()))?;

        let debug_id = Win32Platform::debug_instance_id();
        let data_dir = base.join(Self::data_dir_name(debug_id.as_deref()));
        std::fs::create_dir_all(&data_dir)?;

        Ok(Self {
            db_path: data_dir.join("wintheme.db"),
            data_dir,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn data_dir_name_isolates_debug_instance_without_changing_production() {
        assert_eq!(AppPaths::data_dir_name(None), "WinThemeStudio");
        assert_eq!(
            AppPaths::data_dir_name(Some("native_verify")),
            "WinThemeStudio-debug-native_verify"
        );
    }

    #[test]
    fn single_instance_names_keep_production_names_and_isolate_debug_ids() {
        let (prod_m, prod_e) = Win32Platform::single_instance_names(None);
        assert_eq!(prod_m, "Local\\WinThemeStudio_SingleInstance_Mutex_v1");
        assert_eq!(prod_e, "Local\\WinThemeStudio_ShowMain_Event_v1");

        let clean = Win32Platform::sanitize_debug_instance_id("native-verify/../bad!");
        assert_eq!(clean.as_deref(), Some("native-verifybad"));

        let (dbg_m, dbg_e) = Win32Platform::single_instance_names(Some("native_verify"));
        assert_ne!(dbg_m, prod_m);
        assert_ne!(dbg_e, prod_e);
        assert!(dbg_m.ends_with("_debug_native_verify"));
        assert!(dbg_e.ends_with("_debug_native_verify"));
    }
}
