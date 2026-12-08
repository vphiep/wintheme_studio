use std::path::PathBuf;

use crate::errors::{AppError, AppResult};

pub struct AppPaths {
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
}

impl AppPaths {
    pub fn resolve() -> AppResult<Self> {
        let base = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
            .ok_or_else(|| AppError::Internal("Unable to resolve local app data directory".into()))?;

        let data_dir = base.join("WinThemeStudio");
        std::fs::create_dir_all(&data_dir)?;

        Ok(Self {
            db_path: data_dir.join("wintheme.db"),
            data_dir,
        })
    }
}
