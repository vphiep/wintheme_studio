use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

use crate::errors::{AppError, AppResult};
use crate::models::liquid_glass::{DynamicIslandConfig, DynamicIslandMode, IslandHorizontalAnchor};
use crate::platform::displays::DisplayPlatform;
use crate::platform::webview_power;
use crate::platform::win32::Win32Platform;

pub const DYNAMIC_ISLAND_LABEL: &str = "dynamic-island";
const OVERLAY_PAD_X: f64 = 40.0;
const OVERLAY_PAD_TOP: f64 = 16.0;
const OVERLAY_PAD_BOTTOM: f64 = 36.0;
const OVERLAY_POPOVER_EXTRA_H: f64 = 540.0;
const OVERLAY_POPOVER_MIN_W: f64 = 400.0;
/// Upper bound of the rendered Quick Lighting popover height (content ≈ 460px + headroom for
/// longer translations / DPI rounding).
const OVERLAY_POPOVER_MAX_H: f64 = 540.0;
/// On tall cards (>280px) the popover is anchored `top-11` (44px) inside the card.
const OVERLAY_POPOVER_TALL_TOP: f64 = 44.0;
const OVERLAY_POPOVER_GAP: f64 = 10.0;
const OVERLAY_POPOVER_BOTTOM_MARGIN: f64 = 16.0;

static QUICK_POPOVER_OPEN: AtomicBool = AtomicBool::new(false);
static FULLSCREEN_SUPPRESSED: AtomicBool = AtomicBool::new(false);
static ACTIVE_MONITOR_OVERRIDE: AtomicIsize = AtomicIsize::new(-1);
static LAYOUT_OVERRIDE_W: AtomicU32 = AtomicU32::new(0);
static LAYOUT_OVERRIDE_H: AtomicU32 = AtomicU32::new(0);
static LAST_WINDOW_RECT: Mutex<Option<(i32, i32, i32, i32)>> = Mutex::new(None);
/// Exit handshake: the overlay plays its exit animation, then calls `finish_island_exit` with this
/// generation. A newer request (or a re-open) bumps it, so a stale finish never closes the window.
static EXIT_GENERATION: AtomicU32 = AtomicU32::new(0);
static EXIT_PENDING: AtomicBool = AtomicBool::new(false);
/// Close anyway if the overlay never reports back (longest exit ≈ 2.1 s; frozen webview, etc.).
const EXIT_FALLBACK: Duration = Duration::from_millis(4000);
/// After the exit the window is parked (hidden + dormant WebView2) instead of destroyed: destroying
/// the last webview (Studio closed to the tray) shuts the whole WebView2 browser + GPU process down,
/// so the next show from the tray paid a cold start (~1-2 s). Parked longer than this, it is closed
/// for real to give the memory back.
const PARK_TTL: Duration = Duration::from_secs(10 * 60);
static PARKED: AtomicBool = AtomicBool::new(false);
static PARK_GENERATION: AtomicU32 = AtomicU32::new(0);
pub const ISLAND_UNPARK_EVENT: &str = "island:unpark";
pub const ISLAND_EXIT_EVENT: &str = "island:exit";
pub const ISLAND_EXIT_CANCEL_EVENT: &str = "island:exit-cancel";
/// Emitted to the overlay when a temporary dismiss ends (`{ "reason": "timeout" | "manual" }`).
pub const ISLAND_TEMP_RESTORE_EVENT: &str = "island:temp-restore";

/// Temporary dismiss ("hide for 15 s"). The window is hidden natively (not parked, not made
/// dormant) so the overlay's JS keeps running: timers, media tracking, notifications and audio
/// capture are unaffected. ONE authoritative restore deadline: every hide/restore bumps the
/// generation, so a stale timer thread can never restore twice.
static TEMP_HIDDEN: AtomicBool = AtomicBool::new(false);

/// Smart Island position override: island centre as a fraction of the work-area width
/// (`None` = the configured anchor). Written only by `services::smart_island`.
static SMART_CENTER_FRAC: Mutex<Option<f64>> = Mutex::new(None);
/// Logical-px x offset while gliding between placements (0 at rest).
static GLIDE_OFFSET_X: Mutex<f64> = Mutex::new(0.0);
static GLIDE_GENERATION: AtomicU32 = AtomicU32::new(0);
/// Serialises "offset + window move" between a glide frame and a new placement, so a superseded
/// glide can never write (and lay out) its offset after the new placement reset it.
static GLIDE_LOCK: Mutex<()> = Mutex::new(());
const GLIDE_DURATION: Duration = Duration::from_millis(320);
/// Last config/mode the window was laid out with (the glide re-lays out every frame with it).
static LAST_LAYOUT: Mutex<Option<(DynamicIslandConfig, DynamicIslandMode)>> = Mutex::new(None);
static TEMP_HIDE_GENERATION: AtomicU32 = AtomicU32::new(0);

#[derive(Clone, serde::Serialize)]
struct IslandExitPayload {
    generation: u32,
}

pub struct IslandWindowManager;

impl IslandWindowManager {
    pub fn is_open(app: &AppHandle) -> bool {
        app.get_webview_window(DYNAMIC_ISLAND_LABEL).is_some() && !PARKED.load(Ordering::SeqCst)
    }

    pub fn effective_monitor_index(config: &DynamicIslandConfig) -> usize {
        if config.follow_active_monitor {
            let override_idx = ACTIVE_MONITOR_OVERRIDE.load(Ordering::Relaxed);
            if override_idx >= 0 {
                return override_idx as usize;
            }
        }
        config.monitor_index
    }

    pub fn set_active_monitor_override(
        app: &AppHandle,
        config: &DynamicIslandConfig,
        mode: DynamicIslandMode,
        monitor_idx: Option<usize>,
    ) -> AppResult<()> {
        let next = monitor_idx.map(|i| i as isize).unwrap_or(-1);
        let prev = ACTIVE_MONITOR_OVERRIDE.swap(next, Ordering::Relaxed);
        if prev != next && config.enabled && config.overlay_window_open {
            Self::open_or_update(app, config, mode)?;
        }
        if prev != next {
            // The island is on another monitor now: Smart Island's decision was for the old one.
            crate::services::smart_island::notify(true);
        }
        Ok(())
    }

    pub fn is_fullscreen_suppressed() -> bool {
        FULLSCREEN_SUPPRESSED.load(Ordering::Relaxed)
    }

    /// Temporarily hides or restores the overlay window when a fullscreen app covers its
    /// monitor without modifying the persisted `overlay_window_open` preference.
    pub fn set_fullscreen_suppressed(app: &AppHandle, suppressed: bool) -> AppResult<()> {
        let prev = FULLSCREEN_SUPPRESSED.swap(suppressed, Ordering::Relaxed);
        if prev == suppressed {
            return Ok(());
        }
        let Some(existing) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) else {
            return Ok(());
        };
        if suppressed {
            let _ = existing.hide();
        } else if !PARKED.load(Ordering::SeqCst) && !TEMP_HIDDEN.load(Ordering::SeqCst) {
            let _ = existing.show();
        }
        Ok(())
    }

    /// Stores the suppression flag without showing the window (the caller shows it, e.g. after
    /// the overlay got the event that primes its restore entrance).
    pub fn mark_fullscreen_suppressed(app: &AppHandle, suppressed: bool) {
        FULLSCREEN_SUPPRESSED.store(suppressed, Ordering::Relaxed);
        if suppressed {
            if let Some(window) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) {
                let _ = window.hide();
            }
        }
    }

    pub fn smart_center_frac() -> Option<f64> {
        SMART_CENTER_FRAC.lock().ok().and_then(|g| *g)
    }

    /// Moves the island to a Smart Island placement. With `animate` the OS window glides there
    /// (eased, ~320 ms) re-laying out every frame, so a size change mid-glide stays consistent.
    pub fn set_smart_center(app: &AppHandle, frac: Option<f64>, animate: bool) -> AppResult<()> {
        let frac = frac.map(|f| f.clamp(0.05, 0.95));
        let _glide = GLIDE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let prev = match SMART_CENTER_FRAC.lock() {
            Ok(mut g) => std::mem::replace(&mut *g, frac),
            Err(_) => return Ok(()),
        };
        if prev == frac {
            return Ok(());
        }
        let Some(window) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) else {
            return Ok(());
        };
        let Some((config, mode)) = LAST_LAYOUT.lock().ok().and_then(|g| g.clone()) else {
            return Ok(());
        };
        let generation = GLIDE_GENERATION.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
        // Where the island is drawn now (old centre plus any glide in flight) vs. the target.
        if let Ok(mut g) = SMART_CENTER_FRAC.lock() {
            *g = prev;
        }
        let (from_x, ..) = Self::compute_window_rect(app, &config, mode);
        if let Ok(mut g) = SMART_CENTER_FRAC.lock() {
            *g = frac;
        }
        if let Ok(mut g) = GLIDE_OFFSET_X.lock() {
            *g = 0.0;
        }
        let (to_x, y, w, h) = Self::compute_window_rect(app, &config, mode);
        let start = from_x - to_x;
        let visible = window.is_visible().unwrap_or(false);
        if !animate || !visible || start.abs() < 1.0 {
            return Self::reposition_window(&window, to_x, y, w, h);
        }
        if let Ok(mut g) = GLIDE_OFFSET_X.lock() {
            *g = start;
        }
        let app = app.clone();
        std::thread::Builder::new()
            .name("island-glide".into())
            .spawn(move || {
                let began = std::time::Instant::now();
                loop {
                    let _frame = GLIDE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
                    if GLIDE_GENERATION.load(Ordering::SeqCst) != generation {
                        return;
                    }
                    let t = (began.elapsed().as_secs_f64() / GLIDE_DURATION.as_secs_f64()).min(1.0);
                    let eased = 1.0 - (1.0 - t).powi(3);
                    if let Ok(mut g) = GLIDE_OFFSET_X.lock() {
                        *g = start * (1.0 - eased);
                    }
                    let layout = LAST_LAYOUT.lock().ok().and_then(|g| g.clone());
                    if let (Some(win), Some((config, mode))) =
                        (app.get_webview_window(DYNAMIC_ISLAND_LABEL), layout)
                    {
                        let (x, y, w, h) = Self::compute_window_rect(&app, &config, mode);
                        let _ = Self::reposition_window(&win, x, y, w, h);
                    }
                    if t >= 1.0 {
                        return;
                    }
                    drop(_frame);
                    std::thread::sleep(Duration::from_millis(14));
                }
            })
            .map_err(|e| AppError::Internal(e.to_string()))?;
        Ok(())
    }

    pub fn dimensions_for_mode(mode: DynamicIslandMode) -> (f64, f64, f64) {
        match mode {
            DynamicIslandMode::Compact => (264.0, 42.0, 21.0),
            DynamicIslandMode::SystemStatus => (368.0, 56.0, 28.0),
            DynamicIslandMode::Notification => (404.0, 92.0, 30.0),
            DynamicIslandMode::Media => (444.0, 194.0, 32.0),
            DynamicIslandMode::Interactive => (424.0, 188.0, 32.0),
            DynamicIslandMode::Expanded => (476.0, 316.0, 32.0),
        }
    }

    fn resolved_content_size(mode: DynamicIslandMode) -> (f64, f64) {
        let (base_w, base_h, _) = Self::dimensions_for_mode(mode);
        // Compact also follows the frontend-reported bounds: with a music session it renders the
        // wider colour-pill (360x52) instead of the 264x42 status pill.
        let ow = LAYOUT_OVERRIDE_W.load(Ordering::Relaxed) as f64;
        let oh = LAYOUT_OVERRIDE_H.load(Ordering::Relaxed) as f64;
        (
            if ow > 100.0 { ow } else { base_w },
            if oh > 30.0 { oh } else { base_h },
        )
    }

    pub fn compute_position(config: &DynamicIslandConfig, width: f64) -> (f64, f64) {
        let displays = DisplayPlatform::enumerate_display_bounds();
        let idx = Self::effective_monitor_index(config);
        let target = displays
            .get(idx)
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

    pub fn compute_logical_monitor_rect(
        app: &AppHandle,
        config: &DynamicIslandConfig,
    ) -> (f64, f64, f64, f64) {
        let idx = Self::effective_monitor_index(config);
        let target_full_rect = DisplayPlatform::monitor_full_rect(idx);
        if let Ok(monitors) = app.available_monitors() {
            let matched = target_full_rect.and_then(|(rl, rt, _, _)| {
                monitors
                    .iter()
                    .find(|m| m.position().x == rl && m.position().y == rt)
            });
            if let Some(m) = matched
                .or_else(|| monitors.get(idx))
                .or_else(|| monitors.first())
            {
                let scale = m.scale_factor().max(0.5);
                let area = m.work_area();
                return (
                    area.position.x as f64 / scale,
                    area.position.y as f64 / scale,
                    area.size.width as f64 / scale,
                    area.size.height as f64 / scale,
                );
            }
        }
        let displays = DisplayPlatform::enumerate_display_bounds();
        match displays.get(idx).or_else(|| displays.first()) {
            Some(d) => (d.x as f64, d.y as f64, d.width as f64, d.height as f64),
            None => (0.0, 0.0, 1920.0, 1040.0),
        }
    }

    fn compute_window_rect(
        app: &AppHandle,
        config: &DynamicIslandConfig,
        mode: DynamicIslandMode,
    ) -> (f64, f64, f64, f64) {
        if let Ok(mut g) = LAST_LAYOUT.lock() {
            *g = Some((config.clone(), mode));
        }
        let (mx, my, mw, mh) = Self::compute_logical_monitor_rect(app, config);
        let (content_w, content_h) = Self::resolved_content_size(mode);
        let popover_open = QUICK_POPOVER_OPEN.load(Ordering::Relaxed);

        // When popover opens on tall vertical Hero / Hub cards (>280px), Quick Settings overlays cleanly within card height
        // instead of pushing past bottom of smaller screens.
        let extra_popover_h = if popover_open && content_h <= 280.0 {
            OVERLAY_POPOVER_EXTRA_H
        } else if popover_open {
            48.0
        } else {
            0.0
        };

        let effective_w = if popover_open {
            content_w.max(OVERLAY_POPOVER_MIN_W)
        } else {
            content_w
        };

        let win_w = (effective_w + OVERLAY_PAD_X * 2.0).min(mw);
        let mut desired_h = content_h + OVERLAY_PAD_TOP + OVERLAY_PAD_BOTTOM + extra_popover_h;
        if popover_open {
            // Make sure the whole popover fits, wherever it is anchored.
            let popover_top = if content_h <= 280.0 {
                OVERLAY_PAD_TOP + content_h + OVERLAY_POPOVER_GAP
            } else {
                OVERLAY_PAD_TOP + OVERLAY_POPOVER_TALL_TOP
            };
            desired_h = desired_h
                .max(popover_top + OVERLAY_POPOVER_MAX_H + OVERLAY_POPOVER_BOTTOM_MARGIN);
        }
        let win_h = desired_h.min((mh - 8.0).max(200.0));

        // Pin `win_y` cleanly at the top edge of the monitor work area (`my`) and reserve `top_offset_px`
        // inside the webview padding so transitioning seamlessly between flush MacBook Notch and
        // floating Dynamic Island moves strictly in GPU Framer Motion without OS window jumps.
        let top_reserve = (config.top_offset_px.max(4) as f64) + OVERLAY_PAD_TOP;
        let win_h = (win_h + top_reserve).min((mh - 4.0).max(200.0));

        let x = match Self::smart_center_frac() {
            // Smart Island placement: centre at a fraction of the work area.
            Some(frac) => mx + mw * frac - effective_w / 2.0,
            None => match config.anchor {
                IslandHorizontalAnchor::Left => mx + 24.0,
                IslandHorizontalAnchor::Center => mx + (mw - effective_w) / 2.0,
                IslandHorizontalAnchor::Right => mx + mw - effective_w - 24.0,
            },
        };
        let x = x + GLIDE_OFFSET_X.lock().map(|g| *g).unwrap_or(0.0);
        let win_x = (x - OVERLAY_PAD_X).max(mx).min(mx + mw - win_w);
        let win_y = my;
        (win_x, win_y, win_w, win_h)
    }

    pub fn open_or_update(
        app: &AppHandle,
        config: &DynamicIslandConfig,
        mode: DynamicIslandMode,
    ) -> AppResult<()> {
        let (win_x, win_y, win_w, win_h) = Self::compute_window_rect(app, config, mode);
        let suppressed = FULLSCREEN_SUPPRESSED.load(Ordering::Relaxed);

        if let Some(existing) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) {
            Self::reposition_window(&existing, win_x, win_y, win_w, win_h)?;
            if PARKED.swap(false, Ordering::SeqCst) {
                // Warm re-show: wake the webview; the overlay primes its entrance pose and calls
                // `reveal_island_window` (same handshake as a fresh window, minus the cold start).
                // `reveal` keeps it hidden while a fullscreen app suppresses the island.
                PARK_GENERATION.fetch_add(1, Ordering::SeqCst);
                webview_power::set_webview_dormant(&existing, false);
                let _ = app.emit_to(DYNAMIC_ISLAND_LABEL, ISLAND_UNPARK_EVENT, ());
                Self::spawn_reveal_fallback(app, Duration::from_millis(1200));
                return Ok(());
            }
            if !suppressed && !TEMP_HIDDEN.load(Ordering::SeqCst) {
                let _ = existing.show();
            }
            if EXIT_PENDING.swap(false, Ordering::SeqCst) {
                // Re-enabled while the exit was playing: keep the window, bring the island back.
                EXIT_GENERATION.fetch_add(1, Ordering::SeqCst);
                let _ = app.emit_to(DYNAMIC_ISLAND_LABEL, ISLAND_EXIT_CANCEL_EVENT, ());
            }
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
        // Created hidden; `reveal` shows it once the entrance pose is primed (unless suppressed).
        .visible(false)
        .inner_size(win_w, win_h)
        .position(win_x, win_y)
        .build()
        .map_err(|e| AppError::WindowsApi(format!("Failed to spawn Dynamic Island window: {e}")))?;

        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = window.hwnd() {
            Win32Platform::configure_overlay_hwnd(hwnd.0 as isize);
        }

        // Safety fallback so a slow/stalled webview never stays invisible indefinitely.
        Self::spawn_reveal_fallback(app, Duration::from_millis(2500));

        Ok(())
    }

    fn spawn_reveal_fallback(app: &AppHandle, after: Duration) {
        let handle = app.clone();
        std::thread::Builder::new()
            .name("island-reveal-fallback".into())
            .spawn(move || {
                std::thread::sleep(after);
                Self::reveal(&handle);
            })
            .ok();
    }

    pub fn reveal(app: &AppHandle) {
        if PARKED.load(Ordering::SeqCst) {
            return; // hidden on purpose (exit finished); never resurrect a parked window
        }
        if FULLSCREEN_SUPPRESSED.load(Ordering::Relaxed) {
            return; // a fullscreen app covers the monitor; un-suppressing shows it again
        }
        if TEMP_HIDDEN.load(Ordering::SeqCst) {
            return; // temporarily dismissed; the restore deadline shows it again
        }
        if let Some(window) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) {
            if !window.is_visible().unwrap_or(true) {
                let _ = window.show();
            }
        }
    }

    /// Hides the overlay with its exit animation (the entrance played backwards): the overlay is
    /// asked to animate out and calls [`Self::finish_exit`] when done; the window closes then (or
    /// after [`EXIT_FALLBACK`] if it never answers).
    pub fn close_animated(app: &AppHandle) -> AppResult<()> {
        Self::cancel_temporary();
        let Some(window) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) else {
            return Ok(());
        };
        if PARKED.load(Ordering::SeqCst) {
            return Ok(()); // already hidden and asleep
        }
        if !window.is_visible().unwrap_or(false) {
            return Self::close_if_open(app);
        }
        if EXIT_PENDING.swap(true, Ordering::SeqCst) {
            return Ok(()); // already animating out
        }
        let generation = EXIT_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
        if app
            .emit_to(DYNAMIC_ISLAND_LABEL, ISLAND_EXIT_EVENT, IslandExitPayload { generation })
            .is_err()
        {
            EXIT_PENDING.store(false, Ordering::SeqCst);
            return Self::close_if_open(app);
        }
        let handle = app.clone();
        std::thread::Builder::new()
            .name("island-exit-fallback".into())
            .spawn(move || {
                std::thread::sleep(EXIT_FALLBACK);
                let _ = Self::finish_exit(&handle, generation);
            })
            .ok();
        Ok(())
    }

    /// Parks the window if `generation` is still the pending exit (ignored once superseded).
    pub fn finish_exit(app: &AppHandle, generation: u32) -> AppResult<()> {
        if EXIT_GENERATION.load(Ordering::SeqCst) != generation
            || !EXIT_PENDING.swap(false, Ordering::SeqCst)
        {
            return Ok(());
        }
        Self::park(app)
    }

    /// Hides the window and puts its WebView2 to sleep (no painting, trimmed memory) so the next
    /// show is instant; closes it for real after [`PARK_TTL`].
    fn park(app: &AppHandle) -> AppResult<()> {
        let Some(window) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) else {
            return Ok(());
        };
        QUICK_POPOVER_OPEN.store(false, Ordering::Relaxed);
        PARKED.store(true, Ordering::SeqCst);
        window
            .hide()
            .map_err(|e| AppError::WindowsApi(format!("Failed to hide Dynamic Island: {e}")))?;
        webview_power::set_webview_dormant(&window, true);
        let generation = PARK_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
        let handle = app.clone();
        std::thread::Builder::new()
            .name("island-park-ttl".into())
            .spawn(move || {
                std::thread::sleep(PARK_TTL);
                if PARKED.load(Ordering::SeqCst)
                    && PARK_GENERATION.load(Ordering::SeqCst) == generation
                {
                    let _ = Self::close_if_open(&handle);
                }
            })
            .ok();
        Ok(())
    }

    pub fn close_if_open(app: &AppHandle) -> AppResult<()> {
        Self::cancel_temporary();
        EXIT_PENDING.store(false, Ordering::SeqCst);
        PARKED.store(false, Ordering::SeqCst);
        QUICK_POPOVER_OPEN.store(false, Ordering::Relaxed);
        FULLSCREEN_SUPPRESSED.store(false, Ordering::Relaxed);
        ACTIVE_MONITOR_OVERRIDE.store(-1, Ordering::Relaxed);
        LAYOUT_OVERRIDE_W.store(0, Ordering::Relaxed);
        LAYOUT_OVERRIDE_H.store(0, Ordering::Relaxed);
        if let Ok(mut last) = LAST_WINDOW_RECT.lock() {
            *last = None;
        }
        if let Some(existing) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) {
            existing
                .close()
                .map_err(|e| AppError::WindowsApi(format!("Failed to close Dynamic Island: {e}")))?;
        }
        Ok(())
    }

    pub fn set_quick_popover_open(
        app: &AppHandle,
        config: &DynamicIslandConfig,
        mode: DynamicIslandMode,
        open: bool,
    ) -> AppResult<()> {
        QUICK_POPOVER_OPEN.store(open, Ordering::Relaxed);
        if open {
            FULLSCREEN_SUPPRESSED.store(false, Ordering::Relaxed);
        }
        let Some(existing) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) else {
            return Ok(());
        };
        let (win_x, win_y, win_w, win_h) = Self::compute_window_rect(app, config, mode);
        Self::reposition_window(&existing, win_x, win_y, win_w, win_h)?;
        if open && !TEMP_HIDDEN.load(Ordering::SeqCst) {
            let _ = existing.show();
        }
        Ok(())
    }

    pub fn is_temporarily_hidden() -> bool {
        TEMP_HIDDEN.load(Ordering::SeqCst)
    }

    /// Hides the overlay for `duration_ms` (called by the overlay after its exit animation).
    /// Returns the hide generation. Re-hiding while hidden just moves the deadline.
    pub fn hide_temporarily(app: &AppHandle, duration_ms: u32) -> AppResult<u32> {
        let duration = Duration::from_millis(u64::from(duration_ms.clamp(1_000, 600_000)));
        let generation = TEMP_HIDE_GENERATION.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
        TEMP_HIDDEN.store(true, Ordering::SeqCst);
        if let Some(window) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) {
            let _ = window.hide();
        }
        let app = app.clone();
        std::thread::Builder::new()
            .name("island-temp-restore".into())
            .spawn(move || {
                std::thread::sleep(duration);
                if TEMP_HIDE_GENERATION.load(Ordering::SeqCst) == generation {
                    let _ = Self::restore_temporary(&app, "timeout");
                }
            })
            .map_err(|e| AppError::Internal(e.to_string()))?;
        Ok(generation)
    }

    /// Ends a temporary dismiss early (manual) or on its deadline. Cancels the pending deadline.
    /// Returns `false` when the island was not temporarily hidden (no duplicate restore).
    pub fn restore_temporary(app: &AppHandle, reason: &str) -> AppResult<bool> {
        if !TEMP_HIDDEN.swap(false, Ordering::SeqCst) {
            return Ok(false);
        }
        TEMP_HIDE_GENERATION.fetch_add(1, Ordering::SeqCst);
        // Re-evaluate the foreground window first: a fullscreen app that appeared during the
        // dismiss keeps the island hidden, and it comes back where Smart Island wants it.
        crate::services::smart_island::before_restore(app);
        // Tell the overlay first so it primes the restore entrance before the window shows.
        let _ = app.emit_to(
            DYNAMIC_ISLAND_LABEL,
            ISLAND_TEMP_RESTORE_EVENT,
            serde_json::json!({ "reason": reason }),
        );
        if !PARKED.load(Ordering::SeqCst) && !FULLSCREEN_SUPPRESSED.load(Ordering::Relaxed) {
            if let Some(window) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) {
                let _ = window.show();
            }
        }
        Ok(true)
    }

    /// Drops any temporary dismiss without showing (window closing / app exit).
    pub fn cancel_temporary() {
        if TEMP_HIDDEN.swap(false, Ordering::SeqCst) {
            TEMP_HIDE_GENERATION.fetch_add(1, Ordering::SeqCst);
        }
    }

    pub fn set_overlay_layout_bounds(
        app: &AppHandle,
        config: &DynamicIslandConfig,
        mode: DynamicIslandMode,
        width: f64,
        height: f64,
    ) -> AppResult<()> {
        LAYOUT_OVERRIDE_W.store(width.max(0.0).round() as u32, Ordering::Relaxed);
        LAYOUT_OVERRIDE_H.store(height.max(0.0).round() as u32, Ordering::Relaxed);
        let Some(existing) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) else {
            return Ok(());
        };
        let (win_x, win_y, win_w, win_h) = Self::compute_window_rect(app, config, mode);
        Self::reposition_window(&existing, win_x, win_y, win_w, win_h)
    }

    fn reposition_window(
        win: &WebviewWindow,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    ) -> AppResult<()> {
        let key = (
            x.round() as i32,
            y.round() as i32,
            width.round() as i32,
            height.round() as i32,
        );
        if let Ok(mut guard) = LAST_WINDOW_RECT.lock() {
            if *guard == Some(key) {
                return Ok(());
            }
            *guard = Some(key);
        }

        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = win.hwnd() {
            use windows::Win32::Foundation::HWND;
            use windows::Win32::UI::WindowsAndMessaging::{
                SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER,
            };
            let scale = win.scale_factor().unwrap_or(1.0).max(0.5);
            let px = (x * scale).round() as i32;
            let py = (y * scale).round() as i32;
            let pw = (width * scale).round().max(1.0) as i32;
            let ph = (height * scale).round().max(1.0) as i32;
            let ok = unsafe {
                SetWindowPos(
                    HWND(hwnd.0 as *mut std::ffi::c_void),
                    None,
                    px,
                    py,
                    pw,
                    ph,
                    SWP_NOZORDER | SWP_NOACTIVATE,
                )
                .is_ok()
            };
            if ok {
                return Ok(());
            }
        }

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
    fn island_dimensions_and_popover_headroom_are_sufficient() {
        let (cw, ch, _) = IslandWindowManager::dimensions_for_mode(DynamicIslandMode::Compact);
        let (ew, eh, _) = IslandWindowManager::dimensions_for_mode(DynamicIslandMode::Expanded);
        assert!(ew > cw && eh > ch);
        assert!(OVERLAY_POPOVER_EXTRA_H >= 420.0);
        assert!(OVERLAY_POPOVER_MIN_W >= 400.0);
    }
}
