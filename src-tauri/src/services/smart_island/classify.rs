//! Foreground window classification from facts the native layer collects (Win32 rects, styles,
//! placement and the shell's notification state). Pure, so every rule is unit-tested without a
//! real window.

use serde::Serialize;

use super::geometry::Rect;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WindowClass {
    Normal,
    Maximized,
    BorderlessFullscreen,
    ExclusiveFullscreen,
    Minimized,
}

impl WindowClass {
    pub fn is_fullscreen(self) -> bool {
        matches!(self, Self::BorderlessFullscreen | Self::ExclusiveFullscreen)
    }
}

/// Everything classification needs, in physical pixels.
#[derive(Debug, Clone, Copy, Default)]
pub struct WindowFacts {
    /// Visible frame (DWM extended frame bounds; falls back to the window rect).
    pub frame: Rect,
    /// `GetWindowRect`, which includes the invisible resize borders.
    pub window_rect: Rect,
    pub monitor: Rect,
    pub work_area: Rect,
    pub minimized: bool,
    /// `IsZoomed` / `SW_SHOWMAXIMIZED`.
    pub zoomed: bool,
    /// `WS_CAPTION` present (a real title bar, even if the app draws its own).
    pub has_caption: bool,
    /// `SHQueryUserNotificationState` == `QUNS_RUNNING_D3D_FULL_SCREEN`.
    pub d3d_fullscreen: bool,
    /// `QUNS_PRESENTATION_MODE` (PowerPoint slideshow, presentation settings).
    pub presentation_mode: bool,
}

const EDGE_TOL: i32 = 2;

pub fn classify(f: &WindowFacts) -> WindowClass {
    if f.minimized {
        return WindowClass::Minimized;
    }
    let covers_monitor =
        f.frame.covers(&f.monitor, EDGE_TOL) || f.window_rect.covers(&f.monitor, EDGE_TOL);
    // Exclusive-mode games can report a rect that no longer matches the desktop monitor rect (mode
    // switch), so the shell's D3D flag plus "mostly on this monitor" is enough.
    let mostly_on_monitor = f.monitor.coverage_by(&f.frame) >= 0.9;
    if f.d3d_fullscreen && (covers_monitor || mostly_on_monitor) {
        return WindowClass::ExclusiveFullscreen;
    }
    // The taskbar hides when the monitor and work area are the same (auto-hide taskbar), so a
    // maximized window then covers the monitor too: a maximized window with a caption is never
    // fullscreen. One without a caption counts only if it also covers a visible taskbar.
    let taskbar_visible = !f.work_area.is_empty() && !f.work_area.approx_eq(&f.monitor, EDGE_TOL);
    if covers_monitor {
        if !f.zoomed {
            return WindowClass::BorderlessFullscreen;
        }
        if !f.has_caption && taskbar_visible {
            return WindowClass::BorderlessFullscreen;
        }
        return WindowClass::Maximized;
    }
    if f.zoomed {
        return WindowClass::Maximized;
    }
    // Apps that "maximize" by sizing themselves to the work area without WS_MAXIMIZE.
    if !f.work_area.is_empty() && f.frame.approx_eq(&f.work_area, 4) {
        return WindowClass::Maximized;
    }
    if f.presentation_mode && mostly_on_monitor {
        return WindowClass::BorderlessFullscreen;
    }
    WindowClass::Normal
}

#[cfg(test)]
mod tests {
    use super::*;

    const MON: Rect = Rect::new(0, 0, 1920, 1080);
    const WORK: Rect = Rect::new(0, 0, 1920, 1032);

    fn facts() -> WindowFacts {
        WindowFacts {
            monitor: MON,
            work_area: WORK,
            has_caption: true,
            ..Default::default()
        }
    }

    #[test]
    fn maximized_window_is_not_fullscreen() {
        let f = WindowFacts {
            frame: WORK,
            window_rect: Rect::new(-8, -8, 1928, 1040),
            zoomed: true,
            ..facts()
        };
        assert_eq!(classify(&f), WindowClass::Maximized);
    }

    #[test]
    fn maximized_with_auto_hide_taskbar_stays_maximized() {
        let f = WindowFacts {
            frame: MON,
            window_rect: Rect::new(-8, -8, 1928, 1088),
            work_area: MON,
            zoomed: true,
            ..facts()
        };
        assert_eq!(classify(&f), WindowClass::Maximized);
        // Even a caption-less maximized window: the taskbar is auto-hidden, nothing proves fullscreen.
        assert_eq!(
            classify(&WindowFacts {
                has_caption: false,
                ..f
            }),
            WindowClass::Maximized
        );
    }

    #[test]
    fn borderless_fullscreen_covers_monitor() {
        let f = WindowFacts {
            frame: MON,
            window_rect: MON,
            has_caption: false,
            ..facts()
        };
        assert_eq!(classify(&f), WindowClass::BorderlessFullscreen);
        // Maximize-style fullscreen that hides its caption and covers the visible taskbar.
        let g = WindowFacts { zoomed: true, ..f };
        assert_eq!(classify(&g), WindowClass::BorderlessFullscreen);
    }

    #[test]
    fn exclusive_fullscreen_uses_shell_state() {
        let f = WindowFacts {
            frame: Rect::new(0, 0, 1280, 720), // mode switched: smaller than the desktop rect
            window_rect: Rect::new(0, 0, 1280, 720),
            d3d_fullscreen: true,
            has_caption: false,
            monitor: Rect::new(0, 0, 1280, 720),
            work_area: Rect::new(0, 0, 1280, 680),
            ..Default::default()
        };
        assert_eq!(classify(&f), WindowClass::ExclusiveFullscreen);
        // D3D state from another monitor does not make a normal window here fullscreen.
        let n = WindowFacts {
            frame: Rect::new(100, 100, 900, 700),
            d3d_fullscreen: true,
            ..facts()
        };
        assert_eq!(classify(&n), WindowClass::Normal);
    }

    #[test]
    fn minimized_normal_and_work_area_sized() {
        assert_eq!(
            classify(&WindowFacts {
                minimized: true,
                frame: MON,
                ..facts()
            }),
            WindowClass::Minimized
        );
        let normal = WindowFacts {
            frame: Rect::new(200, 120, 1400, 900),
            ..facts()
        };
        assert_eq!(classify(&normal), WindowClass::Normal);
        let snapped = WindowFacts {
            frame: WORK,
            ..facts()
        };
        assert_eq!(classify(&snapped), WindowClass::Maximized);
    }
}
