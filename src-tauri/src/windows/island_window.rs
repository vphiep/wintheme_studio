use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::errors::{AppError, AppResult};
use crate::models::liquid_glass::{DynamicIslandConfig, DynamicIslandMode, IslandHorizontalAnchor};
use crate::platform::displays::DisplayPlatform;
use crate::platform::win32::Win32Platform;

pub const DYNAMIC_ISLAND_LABEL: &str = "dynamic-island";

pub struct IslandWindowManager;

impl IslandWindowManager {
    pub fn dimensions_for_mode(mode: DynamicIslandMode) -> (f64, f64) {
        match mode {
            DynamicIslandMode::Compact => (230.0, 44.0),
            DynamicIslandMode::SystemStatus => (360.0, 62.0),
            DynamicIslandMode::Notification => (390.0, 92.0),
            DynamicIslandMode::Media => (400.0, 154.0),
            DynamicIslandMode::Interactive => (420.0, 176.0),
            DynamicIslandMode::Expanded => (440.0, 224.0),
        }
    }

    pub fn compute_position(config: &DynamicIslandConfig, width: f64) -> (f64, f64) {
        let displays = DisplayPlatform::enumerate_display_bounds();
        let target = displays
            .get(config.monitor_index)
            .or_else(|| displays.first());

        let (mx, my, mw) = match target {
            Some(d) => (d.x as f64, d.y as f64, d.width as f64),
            None => (0.0, 0.0, 1920.0),
        };

        let x = match config.anchor {
            IslandHorizontalAnchor::Left => mx + 24.0,
            IslandHorizontalAnchor::Center => mx + (mw - width) / 2.0,
            IslandHorizontalAnchor::Right => mx + mw - width - 24.0,
        };
        let y = my + config.top_offset_px.max(4) as f64;
        (x, y)
    }

    pub fn open_or_update(
        app: &AppHandle,
        config: &DynamicIslandConfig,
        mode: DynamicIslandMode,
    ) -> AppResult<()> {
        let (width, height) = Self::dimensions_for_mode(mode);
        // Reserve generous transparent canvas so spring expansions don't clip mid-frame
        let canvas_w = width.max(460.0);
        let canvas_h = height.max(250.0);
        let (x, y) = Self::compute_position(config, canvas_w);

        if let Some(existing) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) {
            Self::reposition_window(&existing, x, y, canvas_w, canvas_h)?;
            let _ = existing.show();
            return Ok(());
        }

        let window = WebviewWindowBuilder::new(
            app,
            DYNAMIC_ISLAND_LABEL,
            WebviewUrl::App("index.html?window=dynamic-island".into()),
        )
        .title("WinTheme Dynamic Island")
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .focused(false)
        .inner_size(canvas_w, canvas_h)
        .position(x, y)
        .build()
        .map_err(|e| AppError::WindowsApi(format!("Failed to spawn Dynamic Island window: {e}")))?;

        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = window.hwnd() {
            Win32Platform::configure_overlay_hwnd(hwnd.0 as isize);
        }

        Ok(())
    }

    pub fn close_if_open(app: &AppHandle) -> AppResult<()> {
        if let Some(existing) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) {
            existing
                .close()
                .map_err(|e| AppError::WindowsApi(format!("Failed to close Dynamic Island: {e}")))?;
        }
        Ok(())
    }

    fn reposition_window(
        win: &WebviewWindow,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    ) -> AppResult<()> {
        win.set_size(LogicalSize::new(width, height))
            .map_err(|e| AppError::WindowsApi(e.to_string()))?;
        win.set_position(LogicalPosition::new(x, y))
            .map_err(|e| AppError::WindowsApi(e.to_string()))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn island_dimensions_expand_monotonically() {
        let (cw, ch) = IslandWindowManager::dimensions_for_mode(DynamicIslandMode::Compact);
        let (ew, eh) = IslandWindowManager::dimensions_for_mode(DynamicIslandMode::Expanded);
        assert!(ew > cw && eh > ch);
    }
}
