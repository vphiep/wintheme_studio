use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::errors::{AppError, AppResult};
use crate::platform::displays::DisplayPlatform;

pub const DESKTOP_SHELL_LABEL: &str = "desktop-shell";

pub struct DesktopShellManager;

impl DesktopShellManager {
    pub fn is_open(app: &AppHandle) -> bool {
        app.get_webview_window(DESKTOP_SHELL_LABEL).is_some()
    }

    pub fn open(app: &AppHandle, monitor_index: usize) -> AppResult<()> {
        if let Some(existing) = app.get_webview_window(DESKTOP_SHELL_LABEL) {
            let _ = existing.show();
            let _ = existing.set_focus();
            return Ok(());
        }

        let displays = DisplayPlatform::enumerate_display_bounds();
        let target = displays
            .get(monitor_index)
            .or_else(|| displays.first());
        let (x, y, width, height) = match target {
            Some(d) => (d.x as f64, d.y as f64, d.width as f64, d.height as f64),
            None => (0.0, 0.0, 1920.0, 1040.0),
        };

        WebviewWindowBuilder::new(
            app,
            DESKTOP_SHELL_LABEL,
            WebviewUrl::App("index.html?window=desktop-shell".into()),
        )
        .title("WinTheme Studio — Liquid Glass Desktop")
        .decorations(false)
        .transparent(false)
        .always_on_top(false)
        .skip_taskbar(false)
        .resizable(false)
        .shadow(false)
        .inner_size(width, height)
        .position(x, y)
        .build()
        .map_err(|e| AppError::WindowsApi(format!("Failed to launch Desktop Shell: {e}")))?;

        Ok(())
    }

    pub fn close(app: &AppHandle) -> AppResult<()> {
        if let Some(existing) = app.get_webview_window(DESKTOP_SHELL_LABEL) {
            existing
                .close()
                .map_err(|e| AppError::WindowsApi(format!("Failed to close Desktop Shell: {e}")))?;
        }
        Ok(())
    }
}
