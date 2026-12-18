use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering};
use std::sync::{Condvar, Mutex, Once};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
#[cfg(not(target_os = "windows"))]
use tauri::{LogicalPosition, LogicalSize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::errors::{AppError, AppResult};
use crate::models::liquid_glass::{DynamicIslandConfig, DynamicIslandMode, IslandHorizontalAnchor};
use crate::platform::displays::DisplayPlatform;
use crate::platform::webview_power;
use crate::platform::win32::{
    OverlayDragDropEvent, OverlayExStyleInfo, OverlayNativeEvent, OverlayRegionInfo, Win32Platform,
};

pub const DYNAMIC_ISLAND_LABEL: &str = "dynamic-island";

/// Tight horizontal shadow & hover-scale padding around the Island content (DIPs).
/// Reduced from 40 DIP to 24 DIP while keeping `outerShadow` (blur <= 24px) completely unclipped.
pub const OVERLAY_PAD_X: f64 = 24.0;
/// Bottom padding (DIPs) preserving Liquid Glass outer depth shadow (`dy <= 18px`) and spring overshoot.
pub const OVERLAY_PAD_BOTTOM: f64 = 26.0;
/// Top shadow buffer when floating (DIPs).
pub const OVERLAY_TOP_FLOATING_MIN: f64 = 8.0;
/// Halo (DIPs) added around each interactive shape when building the Win32 `SetWindowRgn` hull so
/// soft Liquid Glass outer shadows render unclipped while distant wing dead-zones are carved out.
pub const SHADOW_REGION_HALO_DIP: f64 = 22.0;
pub const SHADOW_REGION_BOTTOM_HALO_DIP: f64 = 26.0;

const OVERLAY_POPOVER_DEFAULT_H: f64 = 480.0;
const OVERLAY_POPOVER_MIN_W: f64 = 380.0;
const OVERLAY_POPOVER_TALL_TOP: f64 = 44.0;
const OVERLAY_POPOVER_GAP: f64 = 10.0;
const OVERLAY_POPOVER_BOTTOM_MARGIN: f64 = 16.0;

const HIT_TOLERANCE_DIP: f64 = 1.5;
const PROXIMITY_HALO_PX: i32 = 64;
const FULLSCREEN_HIDE_FALLBACK: Duration = Duration::from_millis(2400);
const EXIT_FALLBACK: Duration = Duration::from_millis(4000);
const PARK_TTL: Duration = Duration::from_secs(10 * 60);
const GLIDE_DURATION: Duration = Duration::from_millis(320);
const TRANSITION_LOG_CAP: usize = 24;

pub const ISLAND_UNPARK_EVENT: &str = "island:unpark";
pub const ISLAND_EXIT_EVENT: &str = "island:exit";
pub const ISLAND_EXIT_CANCEL_EVENT: &str = "island:exit-cancel";
pub const ISLAND_FULLSCREEN_HIDE_EVENT: &str = "island:fullscreen-hide";
pub const ISLAND_FULLSCREEN_SHOW_EVENT: &str = "island:fullscreen-show";
pub const ISLAND_TEMP_RESTORE_EVENT: &str = "island:temp-restore";

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IslandWindowState {
    Hidden,
    Idle,
    Hover,
    Expanded,
    Closing,
}

impl Default for IslandWindowState {
    fn default() -> Self {
        Self::Hidden
    }
}

/// Interactive pill / rounded-rect shape in CSS DIP coordinates relative to the overlay viewport.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoundedHitRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub radius: f64,
}

impl RoundedHitRect {
    /// Exact rounded-rectangle containment test in DIP space. Outside the corner arcs (`dx > 0 &&
    /// dy > 0` past the inner corner centers), tests Euclidean distance <= effective radius so the
    /// transparent triangular outer corners pass mouse events cleanly through.
    pub fn contains(&self, lx: f64, ly: f64, tolerance: f64) -> bool {
        if self.width <= 0.0 || self.height <= 0.0 {
            return false;
        }
        let x0 = self.x - tolerance;
        let y0 = self.y - tolerance;
        let x1 = self.x + self.width + tolerance;
        let y1 = self.y + self.height + tolerance;
        if lx < x0 || lx > x1 || ly < y0 || ly > y1 {
            return false;
        }
        let w = (x1 - x0).max(0.0);
        let h = (y1 - y0).max(0.0);
        let r = (self.radius.max(0.0) + tolerance).min(w / 2.0).min(h / 2.0);
        if r <= 0.5 {
            return true;
        }
        let inner_left = x0 + r;
        let inner_right = x1 - r;
        let inner_top = y0 + r;
        let inner_bottom = y1 - r;

        let cx = if lx < inner_left {
            inner_left
        } else if lx > inner_right {
            inner_right
        } else {
            return true;
        };
        let cy = if ly < inner_top {
            inner_top
        } else if ly > inner_bottom {
            inner_bottom
        } else {
            return true;
        };
        let dx = lx - cx;
        let dy = ly - cy;
        dx * dx + dy * dy <= r * r
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum HitTestDecision {
    Hidden,
    Closing,
    Interactive,
    PassThrough,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeometryTransitionEntry {
    pub timestamp_ms: u64,
    pub state: IslandWindowState,
    pub reason: String,
    pub rect_physical: Option<(i32, i32, i32, i32)>,
    pub scale: f64,
    pub pass_through: bool,
    pub set_window_pos_us: u32,
    pub rgn_sync_us: u32,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DynamicWindowDiagnostics {
    pub state: IslandWindowState,
    pub native_visible: bool,
    pub notch_mode: bool,
    pub hwnd_bounds_physical: Option<(i32, i32, i32, i32)>,
    pub hwnd_size_logical: Option<(f64, f64, f64)>,
    pub window_region: OverlayRegionInfo,
    pub ex_style_flags: OverlayExStyleInfo,
    pub hit_test_result: HitTestDecision,
    pub pass_through: bool,
    pub cursor_physical: Option<(i32, i32)>,
    pub cursor_logical: Option<(f64, f64)>,
    pub interactive_rects: Vec<RoundedHitRect>,
    pub animating_geometry: bool,
    pub monitor_index: usize,
    pub recent_transitions: Vec<GeometryTransitionEntry>,
}

#[derive(Debug, Clone, Copy)]
pub struct PhysicalWindowRect {
    pub px: i32,
    pub py: i32,
    pub pw: i32,
    pub ph: i32,
    pub scale: f64,
    pub logical_w: f64,
    pub logical_h: f64,
    pub top_reserve_dip: f64,
}

#[derive(Debug, Clone)]
struct HitState {
    regions: Vec<RoundedHitRect>,
    state_hint: String,
    notch_mode: bool,
    animating_geometry: bool,
    last_decision: Option<HitTestDecision>,
    last_pass_through: bool,
    last_region_boxes: Vec<(i32, i32, i32, i32, i32)>,
    capture_locked_inside: bool,
    external_drag_active: bool,
    external_drag_thread_id: u32,
    ole_drop_target_synced: bool,
    mouse_was_down: bool,
}

impl Default for HitState {
    fn default() -> Self {
        Self {
            regions: Vec::new(),
            state_hint: String::new(),
            notch_mode: false,
            animating_geometry: false,
            last_decision: None,
            // Matches `OVERLAY_CLICK_THROUGH = true` on initial HWND creation so
            // diagnostics stay truthful before the first cursor hit-test tick.
            last_pass_through: true,
            last_region_boxes: Vec::new(),
            capture_locked_inside: false,
            external_drag_active: false,
            external_drag_thread_id: 0,
            ole_drop_target_synced: false,
            mouse_was_down: false,
        }
    }
}

static QUICK_POPOVER_OPEN: AtomicBool = AtomicBool::new(false);
static POPOVER_MEASURED_H: AtomicU32 = AtomicU32::new(0);
static INPUT_ACTIVE: AtomicBool = AtomicBool::new(false);
static FULLSCREEN_SUPPRESSED: AtomicBool = AtomicBool::new(false);
static FULLSCREEN_HIDE_GENERATION: AtomicU32 = AtomicU32::new(0);
static FULLSCREEN_HIDE_PENDING: AtomicBool = AtomicBool::new(false);
static ANIMATED_HIDDEN: AtomicBool = AtomicBool::new(false);
static AWAITING_REVEAL: AtomicBool = AtomicBool::new(false);
static REVEAL_FALLBACK_GENERATION: AtomicU32 = AtomicU32::new(0);
static NATIVE_RECONCILE_GENERATION: AtomicU32 = AtomicU32::new(0);
static ACTIVE_MONITOR_OVERRIDE: AtomicIsize = AtomicIsize::new(-1);
static LAYOUT_OVERRIDE_W: AtomicU32 = AtomicU32::new(0);
static LAYOUT_OVERRIDE_H: AtomicU32 = AtomicU32::new(0);
static NOTCH_MODE: AtomicBool = AtomicBool::new(false);
static LAST_WINDOW_RECT: Mutex<Option<(i32, i32, i32, i32, f64)>> = Mutex::new(None);
static EXIT_GENERATION: AtomicU32 = AtomicU32::new(0);
static EXIT_PENDING: AtomicBool = AtomicBool::new(false);
static PARKED: AtomicBool = AtomicBool::new(false);
static PARK_GENERATION: AtomicU32 = AtomicU32::new(0);
static TEMP_HIDDEN: AtomicBool = AtomicBool::new(false);
static TEMP_HIDE_GENERATION: AtomicU32 = AtomicU32::new(0);

static CURRENT_HWND: AtomicIsize = AtomicIsize::new(0);
static APP_HANDLE_SLOT: Mutex<Option<AppHandle>> = Mutex::new(None);
static HIT_STATE: Mutex<Option<HitState>> = Mutex::new(None);
static TRANSITION_LOG: Mutex<VecDeque<GeometryTransitionEntry>> = Mutex::new(VecDeque::new());

static SMART_CENTER_FRAC: Mutex<Option<f64>> = Mutex::new(None);
static GLIDE_OFFSET_X: Mutex<f64> = Mutex::new(0.0);
static GLIDE_GENERATION: AtomicU32 = AtomicU32::new(0);
static GLIDE_LOCK: Mutex<()> = Mutex::new(());
static LAST_LAYOUT: Mutex<Option<(DynamicIslandConfig, DynamicIslandMode)>> = Mutex::new(None);

static HIT_MONITOR_ONCE: Once = Once::new();
static HIT_MONITOR_WAKE: (Mutex<u64>, Condvar) = (Mutex::new(0), Condvar::new());

#[derive(Clone, serde::Serialize)]
struct IslandExitPayload {
    generation: u32,
}

fn epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn with_hit_state<F, R>(f: F) -> R
where
    F: FnOnce(&mut HitState) -> R,
{
    let mut guard = HIT_STATE.lock().unwrap_or_else(|e| e.into_inner());
    let state = guard.get_or_insert_with(HitState::default);
    f(state)
}

fn wake_hit_monitor() {
    HIT_MONITOR_ONCE.call_once(|| {
        std::thread::Builder::new()
            .name("island-hit-test-monitor".into())
            .spawn(hit_test_monitor_loop)
            .ok();
    });
    let (lock, cvar) = &HIT_MONITOR_WAKE;
    if let Ok(mut seq) = lock.lock() {
        *seq = seq.wrapping_add(1);
        cvar.notify_one();
    }
}

fn hit_test_monitor_loop() {
    loop {
        let state = DynamicWindowManager::current_state();
        if matches!(state, IslandWindowState::Hidden | IslandWindowState::Closing) {
            DynamicWindowManager::force_pass_through(
                if state == IslandWindowState::Hidden {
                    HitTestDecision::Hidden
                } else {
                    HitTestDecision::Closing
                },
            );
            let (lock, cvar) = &HIT_MONITOR_WAKE;
            if let Ok(guard) = lock.lock() {
                drop(cvar.wait(guard));
            }
            continue;
        }

        let near_window = DynamicWindowManager::evaluate_cursor_hit_test();
        let sleep_ms = if near_window { 12 } else { 45 };
        let (lock, cvar) = &HIT_MONITOR_WAKE;
        if let Ok(guard) = lock.lock() {
            drop(cvar.wait_timeout(guard, Duration::from_millis(sleep_ms)));
        }
    }
}

/// Pure function computing fallback pill shape in overlay DIPs when JS has not sent exact shapes yet.
pub fn compute_fallback_hit_rect(
    rect: PhysicalWindowRect,
    mode: DynamicIslandMode,
    notch: bool,
) -> RoundedHitRect {
    let (base_w, base_h, base_r) = DynamicWindowManager::dimensions_for_mode(mode);
    let top_y = if notch { 0.0 } else { rect.top_reserve_dip };
    let x = ((rect.logical_w - base_w) / 2.0).max(0.0);
    RoundedHitRect {
        x,
        y: top_y,
        width: base_w.min(rect.logical_w),
        height: base_h.min((rect.logical_h - top_y).max(16.0)),
        radius: if notch { base_r.min(18.0) } else { base_r },
    }
}

/// Re-projects cached window-local logical hit-regions when the overlay HWND resizes
/// (expand grow, collapse shrink, or DPI change). Because the overlay DOM is horizontally
/// centered (`justify-center`) and top-aligned (`items-start`) inside the WebView viewport,
/// any logical viewport width change shifts every window-local X coordinate by half the delta
/// while keeping Y unchanged, preventing transient `WS_EX_TRANSPARENT` flicker on expand and
/// stale off-center dead zones after delayed collapse shrink.
pub fn reproject_hit_regions_for_window_resize(
    regions: &mut [RoundedHitRect],
    old_logical_w: f64,
    new_logical_w: f64,
) {
    if regions.is_empty() || old_logical_w <= 0.0 || new_logical_w <= 0.0 {
        return;
    }
    let dx = (new_logical_w - old_logical_w) * 0.5;
    if dx.abs() < 0.05 {
        return;
    }
    for r in regions.iter_mut() {
        let shifted_x = r.x + dx;
        let clamped_left = shifted_x.clamp(0.0, new_logical_w);
        let clamped_right = (shifted_x + r.width).clamp(0.0, new_logical_w);
        r.x = (clamped_left * 10.0).round() / 10.0;
        r.width = ((clamped_right - clamped_left).max(0.0) * 10.0).round() / 10.0;
        r.radius = r.radius.min(r.width * 0.5).min(r.height * 0.5);
    }
}

/// Pure function converting frontend interactive shapes into window-local physical region boxes
/// padded with `SHADOW_REGION_HALO_DIP` so soft Liquid Glass outer shadows never clip while empty
/// off-pill wings (e.g. beside the top pill when a wider popover opens below) are carved out.
pub fn compute_region_boxes_physical(
    shapes: &[RoundedHitRect],
    scale: f64,
    pw: i32,
    ph: i32,
) -> Vec<(i32, i32, i32, i32, i32)> {
    if pw <= 0 || ph <= 0 || shapes.is_empty() {
        return Vec::new();
    }
    let scale = scale.max(0.5);
    let mut boxes = Vec::with_capacity(shapes.len());
    for s in shapes {
        if s.width <= 0.0 || s.height <= 0.0 {
            continue;
        }
        let l = ((s.x - SHADOW_REGION_HALO_DIP) * scale)
            .floor()
            .clamp(0.0, pw as f64) as i32;
        let t = ((s.y - SHADOW_REGION_HALO_DIP) * scale)
            .floor()
            .clamp(0.0, ph as f64) as i32;
        let r = ((s.x + s.width + SHADOW_REGION_HALO_DIP) * scale)
            .ceil()
            .clamp(0.0, pw as f64) as i32;
        let b = ((s.y + s.height + SHADOW_REGION_BOTTOM_HALO_DIP) * scale)
            .ceil()
            .clamp(0.0, ph as f64) as i32;
        let radius_px = ((s.radius + SHADOW_REGION_HALO_DIP * 0.5) * scale).round().max(0.0) as i32;
        if r > l && b > t {
            boxes.push((l, t, r, b, radius_px));
        }
    }
    boxes
}

/// Pure hit-test state machine tracking internal drags (volume/brightness/scrub sliders that
/// began inside the Island), external desktop drags (e.g. dragging another application window
/// behind the expanded Island), and external OLE drag-and-drop sessions (e.g. dragging files
/// from Windows Explorer onto the Island Shelf).
///
/// While a non-OLE external drag is active (`lbutton_down` went down OUTSIDE the Island and no
/// OLE `DoDragDrop` session is active), the overlay stays unconditionally `PassThrough`
/// (`WS_EX_LAYERED | WS_EX_TRANSPARENT`) so crossing over the Island never triggers
/// `SetWindowLongPtrW` + `SWP_FRAMECHANGED` DWM recomposition churn or steals pointer interaction
/// from the dragged window. During an active external OLE drag-and-drop, the visible Island hit
/// region (`inside == true`) becomes interactive so Windows Explorer can deliver native
/// `IDropTarget` events, while transparent wings (`inside == false`) stay `PassThrough`.
pub fn resolve_hit_test_pass_through(
    inside: bool,
    lbutton_down: bool,
    external_ole_drag_active: bool,
    mouse_was_down: &mut bool,
    capture_locked_inside: &mut bool,
    external_drag_active: &mut bool,
) -> bool {
    if !lbutton_down {
        *capture_locked_inside = false;
        *external_drag_active = false;
    } else if !*mouse_was_down {
        if inside {
            *capture_locked_inside = true;
            *external_drag_active = false;
        } else {
            *capture_locked_inside = false;
            *external_drag_active = true;
        }
    }
    *mouse_was_down = lbutton_down;

    if *external_drag_active && lbutton_down && !external_ole_drag_active {
        return true;
    }
    let interactive = inside || (lbutton_down && *capture_locked_inside);
    !interactive
}

/// Pure function evaluating hit test against a set of interactive shapes in CSS DIP coordinates.
pub fn hit_test_shapes_dip(
    lx: f64,
    ly: f64,
    shapes: &[RoundedHitRect],
    fallback: Option<RoundedHitRect>,
    tolerance: f64,
) -> bool {
    if shapes.is_empty() {
        return fallback.map(|f| f.contains(lx, ly, tolerance)).unwrap_or(false);
    }
    shapes.iter().any(|shape| shape.contains(lx, ly, tolerance))
}

/// Pure state resolver matching the 5 explicit lifecycle states.
pub fn derive_window_state(
    hidden: bool,
    closing: bool,
    popover_open: bool,
    input_active: bool,
    mode: Option<DynamicIslandMode>,
    frontend_hint: &str,
) -> IslandWindowState {
    if hidden {
        return IslandWindowState::Hidden;
    }
    if closing || frontend_hint == "closing" {
        return IslandWindowState::Closing;
    }
    if popover_open
        || input_active
        || matches!(
            mode,
            Some(
                DynamicIslandMode::Expanded
                    | DynamicIslandMode::Media
                    | DynamicIslandMode::Interactive
                    | DynamicIslandMode::Notification
                    | DynamicIslandMode::SystemStatus
            )
        )
        || frontend_hint == "expanded"
    {
        return IslandWindowState::Expanded;
    }
    if frontend_hint == "hover" {
        return IslandWindowState::Hover;
    }
    IslandWindowState::Idle
}

/// Pure guard used by `open_or_update` and `ensure_visible_topmost`: while the frontend is
/// synchronously priming an entrance pose (cold boot, unpark, fullscreen resume, temp restore),
/// background state pushes must not prematurely call `ShowWindow` / `ensure_overlay_topmost`.
fn should_defer_show_for_reveal(awaiting_reveal: bool, window_visible: bool) -> bool {
    awaiting_reveal && !window_visible
}

/// Pure guard for non-animated `set_fullscreen_suppressed(false)`: if the window was hidden via
/// `finish_fullscreen_hide` (which leaves frontend `presenceMv = 0`), resuming MUST replay the
/// animated reveal handshake rather than exposing an invisible ghost HWND.
fn needs_animated_fullscreen_resume(was_animated_hidden: bool) -> bool {
    was_animated_hidden
}

#[derive(Debug, Clone, serde::Serialize)]
struct NativeDragPositionPayload {
    x: f64,
    y: f64,
}

#[derive(Debug, Clone, serde::Serialize)]
struct NativeDragDropPayload {
    #[serde(skip_serializing_if = "Option::is_none")]
    paths: Option<Vec<String>>,
    position: NativeDragPositionPayload,
}

/// Forwards native OLE drag-drop events captured on the Dynamic Island WebView2's
/// `Chrome_RenderWidgetHostHWND` directly into Tauri's standard `tauri://drag-*` webview events
/// so the existing frontend `getCurrentWebview().onDragDropEvent(...)` listener receives them
/// without duplicate subscriptions.
pub fn on_native_drag_drop_event(event: OverlayDragDropEvent) {
    let Some(app) = APP_HANDLE_SLOT.lock().ok().and_then(|g| g.clone()) else {
        return;
    };
    match event {
        OverlayDragDropEvent::Enter { paths, x, y } => {
            let payload = NativeDragDropPayload {
                paths: Some(paths),
                position: NativeDragPositionPayload { x, y },
            };
            let _ = app.emit_to(DYNAMIC_ISLAND_LABEL, "tauri://drag-enter", payload);
        }
        OverlayDragDropEvent::Over { x, y } => {
            let payload = NativeDragDropPayload {
                paths: None,
                position: NativeDragPositionPayload { x, y },
            };
            let _ = app.emit_to(DYNAMIC_ISLAND_LABEL, "tauri://drag-over", payload);
        }
        OverlayDragDropEvent::Drop { paths, x, y } => {
            let payload = NativeDragDropPayload {
                paths: Some(paths),
                position: NativeDragPositionPayload { x, y },
            };
            let _ = app.emit_to(DYNAMIC_ISLAND_LABEL, "tauri://drag-drop", payload);
        }
        OverlayDragDropEvent::Leave => {
            let _ = app.emit_to(DYNAMIC_ISLAND_LABEL, "tauri://drag-leave", ());
        }
    }
}

/// Handles Win32 native display, DPI, and power resume notifications routed from `overlay_wnd_proc`.
/// Always dispatches asynchronously via a coalescing worker so `WM_DPICHANGED` triggered inside
/// `SetWindowPos` can never re-enter `GLIDE_LOCK` on the UI message thread.
pub fn on_native_window_event(event: OverlayNativeEvent) {
    let label = match event {
        OverlayNativeEvent::DpiChanged { hwnd } => {
            CURRENT_HWND.store(hwnd, Ordering::SeqCst);
            "wm_dpichanged"
        }
        OverlayNativeEvent::DisplayChanged { hwnd } => {
            CURRENT_HWND.store(hwnd, Ordering::SeqCst);
            "wm_displaychange"
        }
        OverlayNativeEvent::PowerResume { hwnd } => {
            CURRENT_HWND.store(hwnd, Ordering::SeqCst);
            "wm_powerresume"
        }
    };
    let app = APP_HANDLE_SLOT.lock().ok().and_then(|g| g.clone());
    if let Some(app) = app {
        let gen = NATIVE_RECONCILE_GENERATION
            .fetch_add(1, Ordering::SeqCst)
            .wrapping_add(1);
        std::thread::Builder::new()
            .name("island-native-reconcile".into())
            .spawn(move || {
                // Yield briefly so tao finishes processing WM_DPICHANGED / WM_DISPLAYCHANGE
                // and rapid multi-monitor bursts coalesce into a single native geometry sync.
                std::thread::sleep(Duration::from_millis(16));
                if NATIVE_RECONCILE_GENERATION.load(Ordering::SeqCst) != gen {
                    return;
                }
                DynamicWindowManager::reconcile_native_display_change(&app, label);
            })
            .ok();
    }
}

pub struct DynamicWindowManager;

impl DynamicWindowManager {
    fn register_app(app: &AppHandle) {
        if let Ok(mut g) = APP_HANDLE_SLOT.lock() {
            *g = Some(app.clone());
        }
        if let Some(win) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) {
            if let Ok(hwnd) = win.hwnd() {
                CURRENT_HWND.store(hwnd.0 as isize, Ordering::SeqCst);
            }
        }
    }

    pub fn current_state() -> IslandWindowState {
        let hidden = PARKED.load(Ordering::SeqCst)
            || FULLSCREEN_SUPPRESSED.load(Ordering::SeqCst)
            || TEMP_HIDDEN.load(Ordering::SeqCst)
            || CURRENT_HWND.load(Ordering::SeqCst) == 0;
        let closing = EXIT_PENDING.load(Ordering::SeqCst)
            || FULLSCREEN_HIDE_PENDING.load(Ordering::SeqCst);
        let popover = QUICK_POPOVER_OPEN.load(Ordering::Relaxed);
        let input = INPUT_ACTIVE.load(Ordering::Relaxed);
        let mode = LAST_LAYOUT.lock().ok().and_then(|g| g.as_ref().map(|(_, m)| *m));
        let hint = with_hit_state(|h| h.state_hint.clone());
        derive_window_state(hidden, closing, popover, input, mode, &hint)
    }

    fn record_transition(
        reason: &str,
        rect: Option<(i32, i32, i32, i32)>,
        scale: f64,
        pass_through: bool,
    ) {
        Self::record_transition_timed(reason, rect, scale, pass_through, 0, 0);
    }

    fn record_transition_timed(
        reason: &str,
        rect: Option<(i32, i32, i32, i32)>,
        scale: f64,
        pass_through: bool,
        set_window_pos_us: u32,
        rgn_sync_us: u32,
    ) {
        let state = Self::current_state();
        let entry = GeometryTransitionEntry {
            timestamp_ms: epoch_ms(),
            state,
            reason: reason.to_string(),
            rect_physical: rect,
            scale,
            pass_through,
            set_window_pos_us,
            rgn_sync_us,
        };
        tracing::debug!(
            target: "dynamic_window_manager",
            state = ?entry.state,
            reason = %entry.reason,
            rect = ?entry.rect_physical,
            scale = entry.scale,
            pass_through = entry.pass_through,
            "island window transition"
        );
        if let Ok(mut log) = TRANSITION_LOG.lock() {
            if log.len() >= TRANSITION_LOG_CAP {
                log.pop_front();
            }
            log.push_back(entry);
        }
    }

    fn force_pass_through(decision: HitTestDecision) {
        let hwnd = CURRENT_HWND.load(Ordering::SeqCst);
        let changed = with_hit_state(|h| {
            let was = h.last_pass_through;
            h.last_pass_through = true;
            h.last_decision = Some(decision);
            h.capture_locked_inside = false;
            h.external_drag_active = false;
            h.external_drag_thread_id = 0;
            h.ole_drop_target_synced = false;
            h.mouse_was_down = false;
            !was
        });
        if hwnd != 0 {
            Win32Platform::post_overlay_click_through(hwnd, true);
        }
        if changed {
            tracing::debug!(
                target: "dynamic_window_manager",
                decision = ?decision,
                "hit-test forced pass-through"
            );
        }
    }

    fn sync_region_for_current_window(hwnd_raw: isize, scale: f64, pw: i32, ph: i32) {
        if hwnd_raw == 0 || pw <= 0 || ph <= 0 {
            return;
        }
        let boxes = with_hit_state(|h| {
            let state = derive_window_state(
                PARKED.load(Ordering::SeqCst)
                    || FULLSCREEN_SUPPRESSED.load(Ordering::SeqCst)
                    || TEMP_HIDDEN.load(Ordering::SeqCst),
                EXIT_PENDING.load(Ordering::SeqCst)
                    || FULLSCREEN_HIDE_PENDING.load(Ordering::SeqCst),
                QUICK_POPOVER_OPEN.load(Ordering::Relaxed),
                INPUT_ACTIVE.load(Ordering::Relaxed),
                LAST_LAYOUT.lock().ok().and_then(|g| g.as_ref().map(|(_, m)| *m)),
                &h.state_hint,
            );
            // Never clip visually while hidden/closing or during entrance/spring transitions.
            if matches!(state, IslandWindowState::Hidden | IslandWindowState::Closing)
                || h.animating_geometry
                || h.regions.is_empty()
            {
                Vec::new()
            } else {
                compute_region_boxes_physical(&h.regions, scale, pw, ph)
            }
        });
        let changed = with_hit_state(|h| {
            if h.last_region_boxes == boxes {
                false
            } else {
                h.last_region_boxes = boxes.clone();
                true
            }
        });
        if changed {
            let _ = Win32Platform::apply_overlay_region_boxes(hwnd_raw, &boxes);
        }
    }

    /// Evaluates current cursor position against the interactive rounded shapes. Returns `true`
    /// when the cursor is near/inside the overlay HWND (requests high-rate 12ms responsiveness).
    fn evaluate_cursor_hit_test() -> bool {
        let hwnd = CURRENT_HWND.load(Ordering::SeqCst);
        if hwnd == 0 || !Win32Platform::is_hwnd_visible(hwnd) {
            return false;
        }
        let state = Self::current_state();
        if matches!(state, IslandWindowState::Hidden | IslandWindowState::Closing) {
            Self::force_pass_through(if state == IslandWindowState::Hidden {
                HitTestDecision::Hidden
            } else {
                HitTestDecision::Closing
            });
            return false;
        }
        if INPUT_ACTIVE.load(Ordering::Relaxed) {
            let changed = with_hit_state(|h| {
                let was = h.last_pass_through;
                h.last_pass_through = false;
                h.last_decision = Some(HitTestDecision::Interactive);
                was
            });
            if changed {
                Win32Platform::post_overlay_click_through(hwnd, false);
            }
            return true;
        }

        let Some((px, py, pw, ph, scale)) =
            LAST_WINDOW_RECT.lock().ok().and_then(|g| *g).or_else(|| {
                Win32Platform::get_window_physical_rect(hwnd)
                    .map(|(l, t, r, b)| (l, t, (r - l).max(1), (b - t).max(1), 1.0))
            })
        else {
            return false;
        };
        let Some((cx, cy)) = Win32Platform::get_cursor_physical_pos() else {
            return false;
        };
        let lbutton_down = Win32Platform::is_left_mouse_button_down();
        let near = cx >= px - PROXIMITY_HALO_PX
            && cx <= px + pw + PROXIMITY_HALO_PX
            && cy >= py - PROXIMITY_HALO_PX
            && cy <= py + ph + PROXIMITY_HALO_PX;

        let (was_mouse_down, prev_drag_tid) =
            with_hit_state(|h| (h.mouse_was_down, h.external_drag_thread_id));
        let drag_tid = if !lbutton_down {
            0
        } else if !was_mouse_down {
            Win32Platform::window_thread_id_at_point(cx, cy)
        } else {
            prev_drag_tid
        };

        if !near && (!lbutton_down || with_hit_state(|h| !h.capture_locked_inside)) {
            let changed = with_hit_state(|h| {
                let was = h.last_pass_through;
                let _ = resolve_hit_test_pass_through(
                    false,
                    lbutton_down,
                    false,
                    &mut h.mouse_was_down,
                    &mut h.capture_locked_inside,
                    &mut h.external_drag_active,
                );
                h.external_drag_thread_id = if h.external_drag_active { drag_tid } else { 0 };
                if !lbutton_down {
                    h.ole_drop_target_synced = false;
                }
                h.last_pass_through = true;
                h.last_decision = Some(HitTestDecision::PassThrough);
                !was
            });
            if changed {
                Win32Platform::post_overlay_click_through(hwnd, true);
                tracing::debug!(
                    target: "dynamic_window_manager",
                    cx,
                    cy,
                    state = ?state,
                    "cursor left proximity halo -> WS_EX_TRANSPARENT enabled"
                );
            }
            return false;
        }

        let lx = (cx - px) as f64 / scale.max(0.5);
        let ly = (cy - py) as f64 / scale.max(0.5);

        let fallback = LAST_LAYOUT.lock().ok().and_then(|g| g.clone()).map(|(cfg, mode)| {
            let notch = NOTCH_MODE.load(Ordering::Relaxed);
            let dummy_rect = PhysicalWindowRect {
                px,
                py,
                pw,
                ph,
                scale,
                logical_w: pw as f64 / scale.max(0.5),
                logical_h: ph as f64 / scale.max(0.5),
                top_reserve_dip: if notch {
                    0.0
                } else {
                    (cfg.top_offset_px as f64).max(OVERLAY_TOP_FLOATING_MIN)
                },
            };
            compute_fallback_hit_rect(dummy_rect, mode, notch)
        });

        let external_ole_drag_active =
            lbutton_down && Win32Platform::is_external_ole_drag_active(drag_tid);

        let (pass_through, changed, ensure_ole_target, decision) = with_hit_state(|h| {
            let inside =
                hit_test_shapes_dip(lx, ly, &h.regions, fallback, HIT_TOLERANCE_DIP);
            let next_pt = resolve_hit_test_pass_through(
                inside,
                lbutton_down,
                external_ole_drag_active,
                &mut h.mouse_was_down,
                &mut h.capture_locked_inside,
                &mut h.external_drag_active,
            );
            h.external_drag_thread_id = if h.external_drag_active { drag_tid } else { 0 };
            if !external_ole_drag_active {
                h.ole_drop_target_synced = false;
            }
            let ensure_ole_target =
                external_ole_drag_active && !next_pt && !h.ole_drop_target_synced;
            if ensure_ole_target {
                h.ole_drop_target_synced = true;
            }
            let decision = if !next_pt {
                HitTestDecision::Interactive
            } else {
                HitTestDecision::PassThrough
            };
            let changed = h.last_pass_through != next_pt || h.last_decision != Some(decision);
            h.last_pass_through = next_pt;
            h.last_decision = Some(decision);
            (next_pt, changed, ensure_ole_target, decision)
        });

        if changed || ensure_ole_target {
            Win32Platform::post_overlay_click_through_ex(hwnd, pass_through, ensure_ole_target);
            if changed {
                tracing::debug!(
                    target: "dynamic_window_manager",
                    lx = format!("{lx:.1}"),
                    ly = format!("{ly:.1}"),
                    decision = ?decision,
                    state = ?state,
                    "hit-test state changed"
                );
            }
        }
        true
    }

    pub fn is_open(app: &AppHandle) -> bool {
        app.get_webview_window(DYNAMIC_ISLAND_LABEL).is_some() && !PARKED.load(Ordering::SeqCst)
    }

    /// Cached physical `(x, y, width, height, scale)` of the overlay HWND for zero-Win32-call
    /// reads on the live backdrop capture hot path.
    pub fn cached_window_rect() -> Option<(i32, i32, i32, i32, f64)> {
        LAST_WINDOW_RECT.lock().ok().and_then(|g| *g)
    }

    /// True while the Dynamic Island overlay exists and is actively shown on screen (not parked,
    /// not fullscreen-suppressed, not temporarily hidden).
    pub fn is_overlay_actively_visible() -> bool {
        CURRENT_HWND.load(Ordering::Relaxed) != 0
            && !PARKED.load(Ordering::Relaxed)
            && !FULLSCREEN_SUPPRESSED.load(Ordering::Relaxed)
            && !TEMP_HIDDEN.load(Ordering::Relaxed)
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

    pub fn active_monitor_override_index() -> Option<usize> {
        let idx = ACTIVE_MONITOR_OVERRIDE.load(Ordering::Relaxed);
        (idx >= 0).then_some(idx as usize)
    }

    pub fn set_active_monitor_override(
        app: &AppHandle,
        config: &DynamicIslandConfig,
        mode: DynamicIslandMode,
        monitor_idx: Option<usize>,
    ) -> AppResult<()> {
        Self::register_app(app);
        if Self::sync_active_monitor_internal(app, config, mode, monitor_idx)? {
            crate::services::smart_island::notify(true);
        }
        Ok(())
    }

    pub fn sync_active_monitor_from_smart(
        app: &AppHandle,
        config: &DynamicIslandConfig,
        mode: DynamicIslandMode,
        monitor_idx: Option<usize>,
    ) -> AppResult<bool> {
        Self::register_app(app);
        Self::sync_active_monitor_internal(app, config, mode, monitor_idx)
    }

    fn sync_active_monitor_internal(
        app: &AppHandle,
        config: &DynamicIslandConfig,
        mode: DynamicIslandMode,
        monitor_idx: Option<usize>,
    ) -> AppResult<bool> {
        let next = monitor_idx.map(|i| i as isize).unwrap_or(-1);
        let prev = ACTIVE_MONITOR_OVERRIDE.swap(next, Ordering::Relaxed);
        if prev == next {
            return Ok(false);
        }
        {
            let _glide = GLIDE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            GLIDE_GENERATION.fetch_add(1, Ordering::SeqCst);
            if let Ok(mut g) = SMART_CENTER_FRAC.lock() {
                *g = None;
            }
            if let Ok(mut g) = GLIDE_OFFSET_X.lock() {
                *g = 0.0;
            }
            if let Ok(mut g) = LAST_WINDOW_RECT.lock() {
                *g = None;
            }
        }
        if config.enabled && config.overlay_window_open {
            Self::open_or_update(app, config, mode)?;
        }
        Ok(true)
    }

    pub fn is_fullscreen_suppressed() -> bool {
        FULLSCREEN_SUPPRESSED.load(Ordering::SeqCst)
    }

    pub fn is_fullscreen_hide_pending() -> bool {
        FULLSCREEN_HIDE_PENDING.load(Ordering::SeqCst)
    }

    fn show_and_configure_overlay(app: &AppHandle) {
        Self::register_app(app);
        AWAITING_REVEAL.store(false, Ordering::SeqCst);
        ANIMATED_HIDDEN.store(false, Ordering::SeqCst);
        REVEAL_FALLBACK_GENERATION.fetch_add(1, Ordering::SeqCst);
        Win32Platform::set_overlay_hidden_state(false);
        crate::platform::backdrop_capture::set_overlay_visible(true);
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(window) = handle.get_webview_window(DYNAMIC_ISLAND_LABEL) {
                #[cfg(target_os = "windows")]
                if let Ok(hwnd) = window.hwnd() {
                    let hwnd_raw = hwnd.0 as isize;
                    CURRENT_HWND.store(hwnd_raw, Ordering::SeqCst);
                    Win32Platform::configure_overlay_hwnd(hwnd_raw);
                    // Drop any stale HRGN before showing so entrance animations / wider layouts
                    // cannot clip on the reveal frame.
                    with_hit_state(|h| h.last_region_boxes.clear());
                    let _ = Win32Platform::apply_overlay_region_boxes(hwnd_raw, &[]);
                }
                let _ = window.unminimize();
                let _ = window.show();
                #[cfg(target_os = "windows")]
                if let Ok(hwnd) = window.hwnd() {
                    let hwnd_raw = hwnd.0 as isize;
                    Win32Platform::ensure_overlay_topmost(hwnd_raw);
                    Win32Platform::ensure_overlay_ole_drop_target(hwnd_raw);
                }
                wake_hit_monitor();
                Self::evaluate_cursor_hit_test();
            }
        });
    }

    fn hide_overlay_window(window: &WebviewWindow) {
        AWAITING_REVEAL.store(false, Ordering::SeqCst);
        REVEAL_FALLBACK_GENERATION.fetch_add(1, Ordering::SeqCst);
        Self::force_pass_through(HitTestDecision::Hidden);
        Win32Platform::set_overlay_hidden_state(true);
        crate::platform::backdrop_capture::set_overlay_visible(false);
        if let Ok(hwnd) = window.hwnd() {
            let _ = Win32Platform::apply_overlay_region_boxes(hwnd.0 as isize, &[]);
        }
        let _ = window.hide();
        wake_hit_monitor();
    }

    pub fn ensure_visible_topmost(app: &AppHandle) {
        Self::register_app(app);
        if PARKED.load(Ordering::SeqCst)
            || FULLSCREEN_SUPPRESSED.load(Ordering::Relaxed)
            || TEMP_HIDDEN.load(Ordering::SeqCst)
            || EXIT_PENDING.load(Ordering::SeqCst)
            || AWAITING_REVEAL.load(Ordering::SeqCst)
        {
            return;
        }
        if app.get_webview_window(DYNAMIC_ISLAND_LABEL).is_none() {
            return;
        }
        Win32Platform::set_overlay_hidden_state(false);
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(window) = handle.get_webview_window(DYNAMIC_ISLAND_LABEL) {
                #[cfg(target_os = "windows")]
                if let Ok(hwnd) = window.hwnd() {
                    Win32Platform::ensure_overlay_topmost(hwnd.0 as isize);
                }
            }
        });
    }

    /// Centralized replacement for direct `Win32Platform::set_overlay_input_focus` calls.
    pub fn set_input_focus(app: &AppHandle, active: bool) -> AppResult<()> {
        Self::register_app(app);
        INPUT_ACTIVE.store(active, Ordering::SeqCst);
        let Some(win) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) else {
            return Ok(());
        };
        let Ok(hwnd) = win.hwnd() else {
            return Ok(());
        };
        let hwnd_raw = hwnd.0 as isize;
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            Win32Platform::set_overlay_input_focus(hwnd_raw, active);
            if active {
                if let Some(win) = handle.get_webview_window(DYNAMIC_ISLAND_LABEL) {
                    let _ = win.set_focus();
                }
            } else {
                Self::evaluate_cursor_hit_test();
            }
        });
        Self::record_transition(
            if active { "input_focus_on" } else { "input_focus_off" },
            LAST_WINDOW_RECT.lock().ok().and_then(|g| g.map(|r| (r.0, r.1, r.2, r.3))),
            LAST_WINDOW_RECT.lock().ok().and_then(|g| g.map(|r| r.4)).unwrap_or(1.0),
            !active,
        );
        Ok(())
    }

    pub fn set_fullscreen_suppressed(app: &AppHandle, suppressed: bool) -> AppResult<()> {
        Self::register_app(app);
        if FULLSCREEN_HIDE_PENDING.swap(false, Ordering::SeqCst) {
            FULLSCREEN_HIDE_GENERATION.fetch_add(1, Ordering::SeqCst);
        }
        let prev = FULLSCREEN_SUPPRESSED.swap(suppressed, Ordering::SeqCst);
        if prev == suppressed {
            return Ok(());
        }
        let Some(existing) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) else {
            return Ok(());
        };
        if suppressed {
            Self::hide_overlay_window(&existing);
        } else if !PARKED.load(Ordering::SeqCst) && !TEMP_HIDDEN.load(Ordering::SeqCst) {
            if needs_animated_fullscreen_resume(ANIMATED_HIDDEN.load(Ordering::SeqCst)) {
                AWAITING_REVEAL.store(true, Ordering::SeqCst);
                if app
                    .emit_to(DYNAMIC_ISLAND_LABEL, ISLAND_FULLSCREEN_SHOW_EVENT, ())
                    .is_err()
                {
                    Self::show_and_configure_overlay(app);
                } else {
                    Self::spawn_reveal_fallback(app, Duration::from_millis(900));
                }
            } else {
                Self::show_and_configure_overlay(app);
            }
        }
        wake_hit_monitor();
        Ok(())
    }

    pub fn set_fullscreen_suppressed_animated(app: &AppHandle, suppressed: bool) -> AppResult<()> {
        Self::register_app(app);
        if suppressed {
            let prev = FULLSCREEN_SUPPRESSED.swap(true, Ordering::SeqCst);
            let Some(existing) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) else {
                FULLSCREEN_HIDE_PENDING.store(false, Ordering::SeqCst);
                return Ok(());
            };
            if prev && !FULLSCREEN_HIDE_PENDING.load(Ordering::SeqCst) {
                return Ok(());
            }
            if PARKED.load(Ordering::SeqCst)
                || TEMP_HIDDEN.load(Ordering::SeqCst)
                || !existing.is_visible().unwrap_or(false)
            {
                FULLSCREEN_HIDE_PENDING.store(false, Ordering::SeqCst);
                Self::hide_overlay_window(&existing);
                return Ok(());
            }
            if FULLSCREEN_HIDE_PENDING.swap(true, Ordering::SeqCst) {
                return Ok(());
            }
            // Entering Closing state: release mouse interception immediately.
            Self::force_pass_through(HitTestDecision::Closing);
            let generation = FULLSCREEN_HIDE_GENERATION
                .fetch_add(1, Ordering::SeqCst)
                .wrapping_add(1);
            if app
                .emit_to(
                    DYNAMIC_ISLAND_LABEL,
                    ISLAND_FULLSCREEN_HIDE_EVENT,
                    IslandExitPayload { generation },
                )
                .is_err()
            {
                FULLSCREEN_HIDE_PENDING.store(false, Ordering::SeqCst);
                Self::hide_overlay_window(&existing);
                return Ok(());
            }
            let handle = app.clone();
            std::thread::Builder::new()
                .name("island-fullscreen-hide-fallback".into())
                .spawn(move || {
                    std::thread::sleep(FULLSCREEN_HIDE_FALLBACK);
                    let _ = Self::finish_fullscreen_hide(&handle, generation);
                })
                .ok();
            return Ok(());
        }

        let had_pending = FULLSCREEN_HIDE_PENDING.swap(false, Ordering::SeqCst);
        if had_pending {
            FULLSCREEN_HIDE_GENERATION.fetch_add(1, Ordering::SeqCst);
        }
        let prev = FULLSCREEN_SUPPRESSED.swap(false, Ordering::SeqCst);
        if !prev && !had_pending {
            return Ok(());
        }
        if PARKED.load(Ordering::SeqCst) || TEMP_HIDDEN.load(Ordering::SeqCst) {
            return Ok(());
        }
        if app.get_webview_window(DYNAMIC_ISLAND_LABEL).is_some() {
            AWAITING_REVEAL.store(true, Ordering::SeqCst);
            if app
                .emit_to(DYNAMIC_ISLAND_LABEL, ISLAND_FULLSCREEN_SHOW_EVENT, ())
                .is_err()
            {
                Self::show_and_configure_overlay(app);
                return Ok(());
            }
            Self::spawn_reveal_fallback(app, Duration::from_millis(900));
        }
        wake_hit_monitor();
        Ok(())
    }

    pub fn finish_fullscreen_hide(app: &AppHandle, generation: u32) -> AppResult<()> {
        if FULLSCREEN_HIDE_GENERATION.load(Ordering::SeqCst) != generation
            || !FULLSCREEN_HIDE_PENDING.swap(false, Ordering::SeqCst)
        {
            return Ok(());
        }
        if FULLSCREEN_SUPPRESSED.load(Ordering::SeqCst) {
            if let Some(window) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) {
                // Keep `LAYOUT_OVERRIDE_W/H` intact across temporary fullscreen suppression:
                // shrinking to Compact (264px) while the WebView keeps a wider active layout
                // (e.g. Video Compact Pill) causes horizontal clipping when exiting fullscreen
                // before React re-syncs bounds.
                ANIMATED_HIDDEN.store(true, Ordering::SeqCst);
                Self::hide_overlay_window(&window);
            }
        }
        Ok(())
    }

    pub fn mark_fullscreen_suppressed(app: &AppHandle, suppressed: bool) {
        if !suppressed && FULLSCREEN_HIDE_PENDING.swap(false, Ordering::SeqCst) {
            FULLSCREEN_HIDE_GENERATION.fetch_add(1, Ordering::SeqCst);
        }
        FULLSCREEN_SUPPRESSED.store(suppressed, Ordering::SeqCst);
        if suppressed {
            FULLSCREEN_HIDE_PENDING.store(false, Ordering::SeqCst);
            if let Some(window) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) {
                Self::hide_overlay_window(&window);
            }
        }
    }

    pub fn smart_center_frac() -> Option<f64> {
        SMART_CENTER_FRAC.lock().ok().and_then(|g| *g)
    }

    pub fn set_smart_center(app: &AppHandle, frac: Option<f64>, animate: bool) -> AppResult<()> {
        Self::register_app(app);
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
        if let Ok(mut g) = SMART_CENTER_FRAC.lock() {
            *g = prev;
        }
        let from_rect = Self::compute_window_rect_physical(app, &config, mode);
        if let Ok(mut g) = SMART_CENTER_FRAC.lock() {
            *g = frac;
        }
        if let Ok(mut g) = GLIDE_OFFSET_X.lock() {
            *g = 0.0;
        }
        let to_rect = Self::compute_window_rect_physical(app, &config, mode);
        let start = (from_rect.px - to_rect.px) as f64 / to_rect.scale;
        let visible = window.is_visible().unwrap_or(false);
        if !animate || !visible || start.abs() < 1.0 {
            return Self::reposition_window_physical(&window, to_rect, "smart_snap");
        }
        if let Ok(mut g) = GLIDE_OFFSET_X.lock() {
            *g = start;
        }
        let app = app.clone();
        std::thread::Builder::new()
            .name("island-glide".into())
            .spawn(move || {
                let began = Instant::now();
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
                        let rect = Self::compute_window_rect_physical(&app, &config, mode);
                        let _ = Self::reposition_window_physical(&win, rect, "smart_glide");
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
            DynamicIslandMode::Notification => (444.0, 92.0, 30.0),
            DynamicIslandMode::Media => (444.0, 194.0, 32.0),
            DynamicIslandMode::Interactive => (424.0, 188.0, 32.0),
            DynamicIslandMode::Expanded => (476.0, 316.0, 32.0),
        }
    }

    fn resolved_content_size(mode: DynamicIslandMode) -> (f64, f64) {
        let (base_w, base_h, _) = Self::dimensions_for_mode(mode);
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
        let target = displays.get(idx).or_else(|| displays.first());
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

    fn compute_target_monitor_geometry(
        app: &AppHandle,
        config: &DynamicIslandConfig,
    ) -> (i32, i32, i32, i32, f64) {
        let idx = DisplayPlatform::resolve_monitor_index(Self::effective_monitor_index(config));
        let target_full_rect = DisplayPlatform::monitor_full_rect(idx);
        if let Ok(monitors) = app.available_monitors() {
            let matched = target_full_rect.and_then(|(rl, rt, _, _)| {
                monitors
                    .iter()
                    .find(|m| m.position().x == rl && m.position().y == rt)
            });
            let primary = app.primary_monitor().ok().flatten();
            if let Some(m) = matched
                .or_else(|| monitors.get(idx))
                .or(primary.as_ref())
                .or_else(|| monitors.first())
            {
                let scale = m.scale_factor().max(0.5);
                let area = m.work_area();
                return (
                    area.position.x,
                    area.position.y,
                    area.size.width as i32,
                    area.size.height as i32,
                    scale,
                );
            }
        }
        let displays = DisplayPlatform::enumerate_display_bounds();
        match displays
            .get(idx)
            .or_else(|| displays.iter().find(|d| d.is_primary))
            .or_else(|| displays.first())
        {
            Some(d) => (d.x, d.y, d.width, d.height, 1.0),
            None => (0, 0, 1920, 1040, 1.0),
        }
    }

    pub fn compute_logical_monitor_rect(
        app: &AppHandle,
        config: &DynamicIslandConfig,
    ) -> (f64, f64, f64, f64) {
        let (px, py, pw, ph, scale) = Self::compute_target_monitor_geometry(app, config);
        (
            px as f64 / scale,
            py as f64 / scale,
            pw as f64 / scale,
            ph as f64 / scale,
        )
    }

    fn compute_window_rect_physical(
        app: &AppHandle,
        config: &DynamicIslandConfig,
        mode: DynamicIslandMode,
    ) -> PhysicalWindowRect {
        if let Ok(mut g) = LAST_LAYOUT.lock() {
            *g = Some((config.clone(), mode));
        }
        let target = Self::compute_target_monitor_geometry(app, config);
        let (content_w, content_h) = Self::resolved_content_size(mode);
        let popover_open = QUICK_POPOVER_OPEN.load(Ordering::Relaxed);
        let popover_h = POPOVER_MEASURED_H.load(Ordering::Relaxed) as f64;
        let notch = NOTCH_MODE.load(Ordering::Relaxed);
        let smart_frac = Self::smart_center_frac();
        let glide_offset_x = GLIDE_OFFSET_X.lock().map(|g| *g).unwrap_or(0.0);
        Self::compute_physical_rect_for_monitor(
            target,
            config,
            content_w,
            content_h,
            notch,
            popover_open,
            popover_h,
            smart_frac,
            glide_offset_x,
        )
    }

    pub(crate) fn compute_physical_rect_for_monitor(
        (phys_mx, phys_my, phys_mw, phys_mh, scale): (i32, i32, i32, i32, f64),
        config: &DynamicIslandConfig,
        content_w: f64,
        content_h: f64,
        notch: bool,
        popover_open: bool,
        popover_measured_h: f64,
        smart_frac: Option<f64>,
        glide_offset_x: f64,
    ) -> PhysicalWindowRect {
        let mw = (phys_mw as f64 / scale).max(200.0);
        let mh = (phys_mh as f64 / scale).max(200.0);

        let popover_h = if popover_open {
            if popover_measured_h > 140.0 {
                popover_measured_h.min(OVERLAY_POPOVER_DEFAULT_H + 80.0)
            } else {
                OVERLAY_POPOVER_DEFAULT_H
            }
        } else {
            0.0
        };

        let effective_w = if popover_open {
            content_w.max(OVERLAY_POPOVER_MIN_W)
        } else {
            content_w
        };

        // Top reserve matches frontend `paddingTop` verbatim (0 in Notch mode, top_offset_px in
        // Floating Pill mode so Gravity Pull can descend from screen edge y = 0 smoothly).
        let top_reserve = if notch {
            0.0
        } else {
            (config.top_offset_px as f64).max(OVERLAY_TOP_FLOATING_MIN)
        };

        let win_w = (effective_w + OVERLAY_PAD_X * 2.0).min(mw);
        let mut desired_h = top_reserve + content_h + OVERLAY_PAD_BOTTOM;
        if popover_open {
            let popover_top = if content_h <= 280.0 {
                top_reserve + content_h + OVERLAY_POPOVER_GAP
            } else {
                top_reserve + OVERLAY_POPOVER_TALL_TOP
            };
            desired_h = desired_h.max(popover_top + popover_h + OVERLAY_POPOVER_BOTTOM_MARGIN);
        }
        let win_h = desired_h.min((mh - 4.0).max(120.0));

        let center_on_mon = match smart_frac {
            Some(frac) => mw * frac,
            None => match config.anchor {
                IslandHorizontalAnchor::Left => 24.0 + content_w / 2.0,
                IslandHorizontalAnchor::Center => mw / 2.0,
                IslandHorizontalAnchor::Right => mw - 24.0 - content_w / 2.0,
            },
        };
        let center_on_mon = center_on_mon + glide_offset_x;
        let win_x_offset = (center_on_mon - win_w / 2.0).max(0.0).min((mw - win_w).max(0.0));

        PhysicalWindowRect {
            px: phys_mx + (win_x_offset * scale).round() as i32,
            py: phys_my,
            pw: (win_w * scale).round().max(1.0) as i32,
            ph: (win_h * scale).round().max(1.0) as i32,
            scale,
            logical_w: win_w,
            logical_h: win_h,
            top_reserve_dip: top_reserve,
        }
    }

    pub fn open_or_update(
        app: &AppHandle,
        config: &DynamicIslandConfig,
        mode: DynamicIslandMode,
    ) -> AppResult<()> {
        Self::register_app(app);
        let _glide = GLIDE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let rect = Self::compute_window_rect_physical(app, config, mode);
        let suppressed = FULLSCREEN_SUPPRESSED.load(Ordering::Relaxed);

        if let Some(existing) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) {
            Self::reposition_window_physical(&existing, rect, "open_or_update")?;
            if EXIT_PENDING.swap(false, Ordering::SeqCst) {
                EXIT_GENERATION.fetch_add(1, Ordering::SeqCst);
                let _ = app.emit_to(DYNAMIC_ISLAND_LABEL, ISLAND_EXIT_CANCEL_EVENT, ());
            }
            if PARKED.swap(false, Ordering::SeqCst) {
                PARK_GENERATION.fetch_add(1, Ordering::SeqCst);
                AWAITING_REVEAL.store(true, Ordering::SeqCst);
                Win32Platform::set_overlay_hidden_state(false);
                webview_power::set_webview_dormant(&existing, false);
                let _ = app.emit_to(DYNAMIC_ISLAND_LABEL, ISLAND_UNPARK_EVENT, ());
                Self::spawn_reveal_fallback(app, Duration::from_millis(900));
                wake_hit_monitor();
                return Ok(());
            }
            if !suppressed && !TEMP_HIDDEN.load(Ordering::SeqCst) {
                let is_visible = existing.is_visible().unwrap_or(false);
                if should_defer_show_for_reveal(AWAITING_REVEAL.load(Ordering::SeqCst), is_visible) {
                    // Frontend is priming its entrance pose and will call `reveal_island_window()`.
                } else if is_visible {
                    Self::ensure_visible_topmost(app);
                } else {
                    Self::show_and_configure_overlay(app);
                }
            }
            wake_hit_monitor();
            return Ok(());
        }

        let window = WebviewWindowBuilder::new(
            app,
            DYNAMIC_ISLAND_LABEL,
            WebviewUrl::App("index.html?window=dynamic-island".into()),
        )
        .title("WinTheme Dynamic Island")
        .additional_browser_args(webview_power::WEBVIEW_BROWSER_ARGS)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .focused(false)
        .visible(false)
        .inner_size(rect.logical_w, rect.logical_h)
        .position(rect.px as f64 / rect.scale, rect.py as f64 / rect.scale)
        .build()
        .map_err(|e| AppError::WindowsApi(format!("Failed to create Dynamic Island window: {e}")))?;

        #[cfg(target_os = "windows")]
        {
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                if let Some(w) = handle.get_webview_window(DYNAMIC_ISLAND_LABEL) {
                    if let Ok(hwnd) = w.hwnd() {
                        let hwnd_raw = hwnd.0 as isize;
                        CURRENT_HWND.store(hwnd_raw, Ordering::SeqCst);
                        Win32Platform::configure_overlay_hwnd(hwnd_raw);
                    }
                }
            });
        }

        AWAITING_REVEAL.store(true, Ordering::SeqCst);
        Self::reposition_window_physical(&window, rect, "create")?;
        Self::spawn_reveal_fallback(app, Duration::from_millis(2500));
        wake_hit_monitor();
        Ok(())
    }

    fn spawn_reveal_fallback(app: &AppHandle, after: Duration) {
        let gen = REVEAL_FALLBACK_GENERATION
            .fetch_add(1, Ordering::SeqCst)
            .wrapping_add(1);
        let handle = app.clone();
        std::thread::Builder::new()
            .name("island-reveal-fallback".into())
            .spawn(move || {
                std::thread::sleep(after);
                if REVEAL_FALLBACK_GENERATION.load(Ordering::SeqCst) == gen
                    && AWAITING_REVEAL.load(Ordering::SeqCst)
                {
                    Self::reveal(&handle);
                }
            })
            .ok();
    }

    pub fn reveal(app: &AppHandle) {
        Self::register_app(app);
        AWAITING_REVEAL.store(false, Ordering::SeqCst);
        REVEAL_FALLBACK_GENERATION.fetch_add(1, Ordering::SeqCst);
        if PARKED.load(Ordering::SeqCst)
            || FULLSCREEN_SUPPRESSED.load(Ordering::SeqCst)
            || TEMP_HIDDEN.load(Ordering::SeqCst)
        {
            return;
        }
        if app.get_webview_window(DYNAMIC_ISLAND_LABEL).is_some() {
            Self::show_and_configure_overlay(app);
        }
    }

    pub fn close_animated(app: &AppHandle) -> AppResult<()> {
        Self::register_app(app);
        Self::cancel_temporary();
        let Some(window) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) else {
            return Ok(());
        };
        if PARKED.load(Ordering::SeqCst) {
            return Ok(());
        }
        if !window.is_visible().unwrap_or(false) {
            return Self::park(app);
        }
        if EXIT_PENDING.swap(true, Ordering::SeqCst) {
            return Ok(());
        }
        // Enter Closing state: release mouse interception immediately while exit animation runs.
        Self::force_pass_through(HitTestDecision::Closing);
        Self::record_transition(
            "close_animated_start",
            LAST_WINDOW_RECT.lock().ok().and_then(|g| g.map(|r| (r.0, r.1, r.2, r.3))),
            LAST_WINDOW_RECT.lock().ok().and_then(|g| g.map(|r| r.4)).unwrap_or(1.0),
            true,
        );
        let generation = EXIT_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
        if app
            .emit_to(
                DYNAMIC_ISLAND_LABEL,
                ISLAND_EXIT_EVENT,
                IslandExitPayload { generation },
            )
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

    pub fn finish_exit(app: &AppHandle, generation: u32) -> AppResult<()> {
        if EXIT_GENERATION.load(Ordering::SeqCst) != generation
            || !EXIT_PENDING.swap(false, Ordering::SeqCst)
        {
            return Ok(());
        }
        Self::park(app)
    }

    fn shrink_window_to_minimal_idle(app: &AppHandle) {
        QUICK_POPOVER_OPEN.store(false, Ordering::Relaxed);
        POPOVER_MEASURED_H.store(0, Ordering::Relaxed);
        INPUT_ACTIVE.store(false, Ordering::SeqCst);
        // Preserve the stable horizontal strip width (capped to the 640 DIP baseline) across
        // hidden park/unpark cycles while resetting height to compact, avoiding a redundant
        // 688 -> 312 -> 688 DIP WebView2 swapchain resize storm and 188 DIP DOM jump on unpark.
        let prev_w = LAYOUT_OVERRIDE_W.load(Ordering::Relaxed);
        let parked_w = if prev_w >= 640 { 640 } else { prev_w };
        LAYOUT_OVERRIDE_W.store(parked_w, Ordering::Relaxed);
        LAYOUT_OVERRIDE_H.store(0, Ordering::Relaxed);
        with_hit_state(|h| {
            h.regions.clear();
            h.state_hint.clear();
            h.animating_geometry = false;
            h.last_region_boxes.clear();
            h.capture_locked_inside = false;
        });
        let layout = LAST_LAYOUT.lock().ok().and_then(|g| g.clone());
        if let (Some(win), Some((config, _))) =
            (app.get_webview_window(DYNAMIC_ISLAND_LABEL), layout)
        {
            let rect = Self::compute_window_rect_physical(
                app,
                &config,
                DynamicIslandMode::Compact,
            );
            let _ = Self::reposition_window_physical(&win, rect, "shrink_to_minimal_idle");
        }
    }

    fn park(app: &AppHandle) -> AppResult<()> {
        let Some(window) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) else {
            return Ok(());
        };
        PARKED.store(true, Ordering::SeqCst);
        ANIMATED_HIDDEN.store(false, Ordering::SeqCst);
        Self::hide_overlay_window(&window);
        Self::shrink_window_to_minimal_idle(app);
        webview_power::set_webview_dormant(&window, true);
        Self::record_transition("parked_hidden", None, 1.0, true);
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
        Self::force_pass_through(HitTestDecision::Hidden);
        crate::platform::backdrop_capture::set_overlay_visible(false);
        Win32Platform::set_overlay_hidden_state(false);
        INPUT_ACTIVE.store(false, Ordering::SeqCst);
        EXIT_PENDING.store(false, Ordering::SeqCst);
        PARKED.store(false, Ordering::SeqCst);
        QUICK_POPOVER_OPEN.store(false, Ordering::Relaxed);
        POPOVER_MEASURED_H.store(0, Ordering::Relaxed);
        if FULLSCREEN_HIDE_PENDING.swap(false, Ordering::SeqCst) {
            FULLSCREEN_HIDE_GENERATION.fetch_add(1, Ordering::SeqCst);
        }
        FULLSCREEN_SUPPRESSED.store(false, Ordering::SeqCst);
        ANIMATED_HIDDEN.store(false, Ordering::SeqCst);
        AWAITING_REVEAL.store(false, Ordering::SeqCst);
        REVEAL_FALLBACK_GENERATION.fetch_add(1, Ordering::SeqCst);
        ACTIVE_MONITOR_OVERRIDE.store(-1, Ordering::Relaxed);
        LAYOUT_OVERRIDE_W.store(0, Ordering::Relaxed);
        LAYOUT_OVERRIDE_H.store(0, Ordering::Relaxed);
        CURRENT_HWND.store(0, Ordering::SeqCst);
        with_hit_state(|h| *h = HitState::default());
        {
            let _glide = GLIDE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            GLIDE_GENERATION.fetch_add(1, Ordering::SeqCst);
            if let Ok(mut g) = SMART_CENTER_FRAC.lock() {
                *g = None;
            }
            if let Ok(mut g) = GLIDE_OFFSET_X.lock() {
                *g = 0.0;
            }
            if let Ok(mut last) = LAST_WINDOW_RECT.lock() {
                *last = None;
            }
        }
        if let Some(existing) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) {
            existing
                .close()
                .map_err(|e| AppError::WindowsApi(format!("Failed to close Dynamic Island: {e}")))?;
        }
        wake_hit_monitor();
        Ok(())
    }

    pub fn set_quick_popover_open(
        app: &AppHandle,
        config: &DynamicIslandConfig,
        mode: DynamicIslandMode,
        open: bool,
    ) -> AppResult<()> {
        Self::register_app(app);
        QUICK_POPOVER_OPEN.store(open, Ordering::Relaxed);
        if !open {
            POPOVER_MEASURED_H.store(0, Ordering::Relaxed);
        } else {
            if FULLSCREEN_HIDE_PENDING.swap(false, Ordering::SeqCst) {
                FULLSCREEN_HIDE_GENERATION.fetch_add(1, Ordering::SeqCst);
            }
            FULLSCREEN_SUPPRESSED.store(false, Ordering::SeqCst);
        }
        let Some(existing) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) else {
            return Ok(());
        };
        let _glide = GLIDE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let rect = Self::compute_window_rect_physical(app, config, mode);
        Self::reposition_window_physical(
            &existing,
            rect,
            if open { "popover_open" } else { "popover_close" },
        )?;
        if open && !TEMP_HIDDEN.load(Ordering::SeqCst) {
            Self::show_and_configure_overlay(app);
        }
        Self::evaluate_cursor_hit_test();
        Ok(())
    }

    pub fn is_temporarily_hidden() -> bool {
        TEMP_HIDDEN.load(Ordering::SeqCst)
    }

    pub fn hide_temporarily(app: &AppHandle, duration_ms: u32) -> AppResult<u32> {
        Self::register_app(app);
        let duration = Duration::from_millis(u64::from(duration_ms.clamp(1_000, 600_000)));
        let generation = TEMP_HIDE_GENERATION.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
        TEMP_HIDDEN.store(true, Ordering::SeqCst);
        if let Some(window) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) {
            Self::hide_overlay_window(&window);
        }
        Self::record_transition("hide_temporarily", None, 1.0, true);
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

    pub fn restore_temporary(app: &AppHandle, reason: &str) -> AppResult<bool> {
        Self::register_app(app);
        if !TEMP_HIDDEN.swap(false, Ordering::SeqCst) {
            return Ok(false);
        }
        TEMP_HIDE_GENERATION.fetch_add(1, Ordering::SeqCst);
        crate::services::smart_island::before_restore(app);
        if !PARKED.load(Ordering::SeqCst) && !FULLSCREEN_SUPPRESSED.load(Ordering::Relaxed) {
            AWAITING_REVEAL.store(true, Ordering::SeqCst);
            if app
                .emit_to(
                    DYNAMIC_ISLAND_LABEL,
                    ISLAND_TEMP_RESTORE_EVENT,
                    serde_json::json!({ "reason": reason }),
                )
                .is_err()
            {
                Self::show_and_configure_overlay(app);
            } else {
                Self::spawn_reveal_fallback(app, Duration::from_millis(900));
            }
        } else {
            let _ = app.emit_to(
                DYNAMIC_ISLAND_LABEL,
                ISLAND_TEMP_RESTORE_EVENT,
                serde_json::json!({ "reason": reason }),
            );
        }
        wake_hit_monitor();
        Ok(true)
    }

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
        Self::register_app(app);
        let _glide = GLIDE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        LAYOUT_OVERRIDE_W.store(width.max(0.0).round() as u32, Ordering::Relaxed);
        LAYOUT_OVERRIDE_H.store(height.max(0.0).round() as u32, Ordering::Relaxed);
        let Some(existing) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) else {
            return Ok(());
        };
        let rect = Self::compute_window_rect_physical(app, config, mode);
        Self::reposition_window_physical(&existing, rect, "layout_bounds")?;
        Self::evaluate_cursor_hit_test();
        Ok(())
    }

    /// Updates synchronized interactive hit shapes and animation/silhouette metadata from the
    /// overlay frontend. Recomputes the native `SetWindowRgn` (or suspends clipping while
    /// animations are active) and immediately re-evaluates cursor hit-testing.
    pub fn update_hit_regions(
        app: &AppHandle,
        config: &DynamicIslandConfig,
        mode: DynamicIslandMode,
        state_hint: &str,
        notch: bool,
        animating: bool,
        popover_height: Option<f64>,
        regions: Vec<RoundedHitRect>,
    ) -> AppResult<()> {
        Self::register_app(app);
        let prev_notch = NOTCH_MODE.swap(notch, Ordering::Relaxed);
        let mut need_resize = prev_notch != notch;

        if let Some(ph) = popover_height {
            let next_ph = ph.max(0.0).round() as u32;
            let prev_ph = POPOVER_MEASURED_H.swap(next_ph, Ordering::Relaxed);
            if QUICK_POPOVER_OPEN.load(Ordering::Relaxed)
                && prev_ph.abs_diff(next_ph) > 6
            {
                need_resize = true;
            }
        }

        with_hit_state(|h| {
            h.state_hint = state_hint.to_string();
            h.notch_mode = notch;
            h.animating_geometry = animating;
            h.regions = regions;
        });

        if need_resize {
            let _glide = GLIDE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(existing) = app.get_webview_window(DYNAMIC_ISLAND_LABEL) {
                let rect = Self::compute_window_rect_physical(app, config, mode);
                let _ = Self::reposition_window_physical(&existing, rect, "hit_region_sync");
            }
        } else if let Some((_px, _py, pw, ph, scale)) = LAST_WINDOW_RECT.lock().ok().and_then(|g| *g)
        {
            let hwnd = CURRENT_HWND.load(Ordering::SeqCst);
            Self::sync_region_for_current_window(hwnd, scale, pw, ph);
        }

        Self::evaluate_cursor_hit_test();
        wake_hit_monitor();
        Ok(())
    }

    fn reconcile_native_display_change(app: &AppHandle, reason: &str) {
        let layout = LAST_LAYOUT.lock().ok().and_then(|g| g.clone());
        if let (Some(win), Some((config, mode))) =
            (app.get_webview_window(DYNAMIC_ISLAND_LABEL), layout)
        {
            let _glide = GLIDE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            if let Ok(mut g) = LAST_WINDOW_RECT.lock() {
                *g = None;
            }
            with_hit_state(|h| h.last_region_boxes.clear());
            let rect = Self::compute_window_rect_physical(app, &config, mode);
            let _ = Self::reposition_window_physical(&win, rect, reason);
            if !PARKED.load(Ordering::SeqCst)
                && !FULLSCREEN_SUPPRESSED.load(Ordering::SeqCst)
                && !TEMP_HIDDEN.load(Ordering::SeqCst)
                && !AWAITING_REVEAL.load(Ordering::SeqCst)
            {
                if let Ok(hwnd) = win.hwnd() {
                    Win32Platform::ensure_overlay_topmost(hwnd.0 as isize);
                }
            }
            Self::evaluate_cursor_hit_test();
        }
    }

    fn reposition_window_physical(
        window: &WebviewWindow,
        rect: PhysicalWindowRect,
        reason: &str,
    ) -> AppResult<()> {
        let target = (rect.px, rect.py, rect.pw, rect.ph, rect.scale);
        let prev_rect = LAST_WINDOW_RECT.lock().ok().and_then(|g| *g);
        let (unchanged, growing, origin_unchanged, size_unchanged) = match prev_rect {
            Some((ox, oy, ow, oh, os)) => {
                let same = ox == rect.px
                    && oy == rect.py
                    && ow == rect.pw
                    && oh == rect.ph
                    && (os - rect.scale).abs() < 0.001;
                let grow = rect.pw > ow || rect.ph > oh;
                (same, grow, ox == rect.px && oy == rect.py, ow == rect.pw && oh == rect.ph)
            }
            None => (false, true, false, false),
        };
        if unchanged {
            return Ok(());
        }

        let old_logical_w = prev_rect.map(|(_, _, ow, _, os)| ow as f64 / os.max(0.5));
        let new_logical_w = rect.pw as f64 / rect.scale.max(0.5);

        let mut set_window_pos_us: u32 = 0;
        #[cfg(target_os = "windows")]
        let hwnd_for_region: Option<isize> = if let Ok(hwnd) = window.hwnd() {
            use windows::Win32::Foundation::HWND;
            use windows::Win32::UI::WindowsAndMessaging::{
                SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
            };

            let hwnd_raw = hwnd.0 as isize;
            CURRENT_HWND.store(hwnd_raw, Ordering::SeqCst);
            let hwnd_win = HWND(hwnd_raw as *mut std::ffi::c_void);

            // Clear any smaller custom region BEFORE expanding HWND bounds so newly exposed pixels
            // cannot clip for even one DWM frame during expansion or DPI changes.
            if growing {
                with_hit_state(|h| h.last_region_boxes.clear());
                let _ = Win32Platform::apply_overlay_region_boxes(hwnd_raw, &[]);
            }

            let t_swp = Instant::now();
            unsafe {
                let suppressed_or_hidden = EXIT_PENDING.load(Ordering::SeqCst)
                    || FULLSCREEN_SUPPRESSED.load(Ordering::Relaxed)
                    || PARKED.load(Ordering::SeqCst)
                    || TEMP_HIDDEN.load(Ordering::SeqCst)
                    || AWAITING_REVEAL.load(Ordering::SeqCst);
                let mut first_flags = if suppressed_or_hidden {
                    SWP_NOACTIVATE | SWP_NOZORDER
                } else {
                    SWP_NOACTIVATE
                };
                // Explicitly preserve HWND origin during height-only resizes (and preserve size
                // during Smart Island horizontal glides) so DWM never repaints or shifts axes
                // that did not change.
                if origin_unchanged {
                    first_flags |= SWP_NOMOVE;
                }
                if size_unchanged {
                    first_flags |= SWP_NOSIZE;
                }
                SetWindowPos(
                    hwnd_win,
                    Some(HWND_TOPMOST),
                    rect.px,
                    rect.py,
                    rect.pw,
                    rect.ph,
                    first_flags,
                )
                .map_err(|e| AppError::WindowsApi(format!("SetWindowPos overlay failed: {e}")))?;
                let mut verify_rect = windows::Win32::Foundation::RECT::default();
                let actual = windows::Win32::UI::WindowsAndMessaging::GetWindowRect(
                    hwnd_win,
                    &mut verify_rect,
                );
                if actual.is_ok()
                    && (verify_rect.left != rect.px
                        || verify_rect.top != rect.py
                        || (verify_rect.right - verify_rect.left) != rect.pw
                        || (verify_rect.bottom - verify_rect.top) != rect.ph)
                {
                    let retry_flags = if suppressed_or_hidden {
                        SWP_NOACTIVATE | SWP_NOZORDER
                    } else {
                        SWP_NOACTIVATE
                    };
                    let _ = SetWindowPos(
                        hwnd_win,
                        Some(HWND_TOPMOST),
                        rect.px,
                        rect.py,
                        rect.pw,
                        rect.ph,
                        retry_flags,
                    );
                }
            }
            set_window_pos_us = t_swp.elapsed().as_micros().min(u32::MAX as u128) as u32;
            Some(hwnd_raw)
        } else {
            None
        };

        #[cfg(not(target_os = "windows"))]
        {
            window
                .set_position(LogicalPosition::new(
                    rect.px as f64 / rect.scale,
                    rect.py as f64 / rect.scale,
                ))
                .map_err(|e| AppError::WindowsApi(format!("Failed to position overlay: {e}")))?;
            window
                .set_size(LogicalSize::new(rect.logical_w, rect.logical_h))
                .map_err(|e| AppError::WindowsApi(format!("Failed to resize overlay: {e}")))?;
        }

        // Re-project cached hit-regions for the new viewport width atomically while holding
        // LAST_WINDOW_RECT so neither the 12ms hit-test monitor nor SetWindowRgn can ever observe
        // a mismatched (window_rect, regions) pair across grow/shrink transitions.
        if let Ok(mut g) = LAST_WINDOW_RECT.lock() {
            if let Some(prev_lw) = old_logical_w {
                if (new_logical_w - prev_lw).abs() >= 0.05 {
                    with_hit_state(|h| {
                        reproject_hit_regions_for_window_resize(
                            &mut h.regions,
                            prev_lw,
                            new_logical_w,
                        );
                        h.last_region_boxes.clear();
                    });
                }
            }
            *g = Some(target);
        }
        let mut rgn_sync_us: u32 = 0;
        #[cfg(target_os = "windows")]
        if let Some(hwnd_raw) = hwnd_for_region {
            let t_rgn = Instant::now();
            Self::sync_region_for_current_window(hwnd_raw, rect.scale, rect.pw, rect.ph);
            rgn_sync_us = t_rgn.elapsed().as_micros().min(u32::MAX as u128) as u32;
        }
        let pass_through = with_hit_state(|h| h.last_pass_through);
        Self::record_transition_timed(
            reason,
            Some((rect.px, rect.py, rect.pw, rect.ph)),
            rect.scale,
            pass_through,
            set_window_pos_us,
            rgn_sync_us,
        );
        Ok(())
    }

    /// Returns a live diagnostic snapshot combining OS HWND bounds, `GetWindowRgn`, extended styles,
    /// current state, cursor/hit-test state, and recent geometry transition timestamps.
    pub fn diagnostics(app: &AppHandle, config: &DynamicIslandConfig) -> DynamicWindowDiagnostics {
        let hwnd = CURRENT_HWND.load(Ordering::SeqCst);
        let native_visible = Win32Platform::is_hwnd_visible(hwnd);
        let hwnd_bounds_physical = Win32Platform::get_window_physical_rect(hwnd)
            .map(|(l, t, r, b)| (l, t, (r - l).max(0), (b - t).max(0)));
        let scale = LAST_WINDOW_RECT
            .lock()
            .ok()
            .and_then(|g| g.map(|r| r.4))
            .unwrap_or_else(|| {
                app.get_webview_window(DYNAMIC_ISLAND_LABEL)
                    .and_then(|w| w.scale_factor().ok())
                    .unwrap_or(1.0)
                    .max(0.5)
            });
        let hwnd_size_logical = hwnd_bounds_physical
            .map(|(_, _, w, h)| (w as f64 / scale, h as f64 / scale, scale));
        let window_region = Win32Platform::read_overlay_region_info(hwnd);
        let ex_style_flags = Win32Platform::read_overlay_ex_styles(hwnd);
        let cursor_physical = Win32Platform::get_cursor_physical_pos();
        let cursor_logical = cursor_physical.zip(hwnd_bounds_physical).map(|((cx, cy), (px, py, _, _))| {
            ((cx - px) as f64 / scale, (cy - py) as f64 / scale)
        });
        let (notch_mode, animating_geometry, pass_through, last_decision, interactive_rects) =
            with_hit_state(|h| {
                (
                    h.notch_mode,
                    h.animating_geometry,
                    h.last_pass_through,
                    h.last_decision.unwrap_or(HitTestDecision::PassThrough),
                    h.regions.clone(),
                )
            });
        let recent_transitions = TRANSITION_LOG
            .lock()
            .map(|g| g.iter().cloned().collect())
            .unwrap_or_default();

        DynamicWindowDiagnostics {
            state: Self::current_state(),
            native_visible,
            notch_mode,
            hwnd_bounds_physical,
            hwnd_size_logical,
            window_region,
            ex_style_flags,
            hit_test_result: last_decision,
            pass_through,
            cursor_physical,
            cursor_logical,
            interactive_rects,
            animating_geometry,
            monitor_index: Self::effective_monitor_index(config),
            recent_transitions,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mode_dimensions_expand_with_richer_modes() {
        let (cw, ch, _) = DynamicWindowManager::dimensions_for_mode(DynamicIslandMode::Compact);
        let (ew, eh, _) = DynamicWindowManager::dimensions_for_mode(DynamicIslandMode::Expanded);
        assert!(ew > cw);
        assert!(eh > ch);
    }

    #[test]
    fn notch_idle_eliminates_floating_top_reserve_and_trims_footprint() {
        let mut cfg = DynamicIslandConfig::default();
        cfg.top_offset_px = 16;
        let notch_rect = DynamicWindowManager::compute_physical_rect_for_monitor(
            (0, 0, 1920, 1080, 1.0),
            &cfg,
            264.0,
            42.0,
            true,
            false,
            0.0,
            None,
            0.0,
        );
        let pill_rect = DynamicWindowManager::compute_physical_rect_for_monitor(
            (0, 0, 1920, 1080, 1.0),
            &cfg,
            264.0,
            42.0,
            false,
            false,
            0.0,
            None,
            0.0,
        );
        // Notch: 264 + 2*24 = 312w, 0 + 42 + 26 = 68h (vs 344x126 before)
        assert_eq!(notch_rect.pw, 312);
        assert_eq!(notch_rect.ph, 68);
        assert_eq!(notch_rect.top_reserve_dip, 0.0);
        // Floating pill adds exactly `top_offset_px` = 16 -> 84h (vs 126h before)
        assert_eq!(pill_rect.pw, 312);
        assert_eq!(pill_rect.ph, 84);
        assert_eq!(pill_rect.top_reserve_dip, 16.0);
    }

    #[test]
    fn physical_window_rect_handles_mixed_dpi_and_portrait_clamping() {
        let cfg = DynamicIslandConfig::default();
        let hidpi = DynamicWindowManager::compute_physical_rect_for_monitor(
            (0, 0, 3840, 2160, 1.5),
            &cfg,
            264.0,
            42.0,
            false,
            false,
            0.0,
            None,
            0.0,
        );
        // 3840 physical px at 1.5x scale = 2560 logical DIP width.
        assert_eq!(hidpi.pw, (312.0 * 1.5) as i32);
        assert_eq!(hidpi.px, ((2560.0 - 312.0) / 2.0 * 1.5_f64).round() as i32);

        let portrait = DynamicWindowManager::compute_physical_rect_for_monitor(
            (3840, 0, 1080, 1920, 1.0),
            &cfg,
            476.0,
            316.0,
            false,
            true,
            320.0,
            Some(0.95),
            0.0,
        );
        assert!(portrait.px >= 3840);
        assert!(portrait.px + portrait.pw <= 3840 + 1080);
    }

    #[test]
    fn measured_popover_height_replaces_oversized_540px_allocation() {
        let cfg = DynamicIslandConfig::default();
        let compact_pop = DynamicWindowManager::compute_physical_rect_for_monitor(
            (0, 0, 1920, 1080, 1.0),
            &cfg,
            264.0,
            42.0,
            false,
            true,
            290.0,
            None,
            0.0,
        );
        // default top_offset(12) + h(42) + gap(10) + measured(290) + margin(16) = 370px (vs 610px before)
        assert_eq!(compact_pop.ph, 370);
    }

    #[test]
    fn rounded_hit_rect_rejects_outer_corner_triangles_and_accepts_core() {
        let pill = RoundedHitRect {
            x: 24.0,
            y: 16.0,
            width: 264.0,
            height: 42.0,
            radius: 21.0,
        };
        // Center and edges inside pill
        assert!(pill.contains(156.0, 37.0, 0.0));
        assert!(pill.contains(25.0, 37.0, 0.0));
        // Top-left bounding-box corner (24.5, 16.5) is OUTSIDE radius-21 circle arc
        assert!(!pill.contains(24.5, 16.5, 0.0));
        // Top-right corner outside arc
        assert!(!pill.contains(287.5, 16.5, 0.0));
        // Above pill in top_offset_px gap passes through
        assert!(!pill.contains(156.0, 5.0, 1.5));
        // In side shadow margin passes through
        assert!(!pill.contains(8.0, 37.0, 1.5));
    }

    #[test]
    fn region_boxes_preserve_shadow_halo_without_merging_top_wings() {
        // Inverted-T shape: top 264px pill + bottom 356px popover
        let shapes = vec![
            RoundedHitRect {
                x: 70.0,
                y: 16.0,
                width: 264.0,
                height: 42.0,
                radius: 21.0,
            },
            RoundedHitRect {
                x: 24.0,
                y: 68.0,
                width: 356.0,
                height: 300.0,
                radius: 20.0,
            },
        ];
        let boxes = compute_region_boxes_physical(&shapes, 1.0, 428, 410);
        assert_eq!(boxes.len(), 2);
        // Top pill region keeps left/right wing clear (48..356 instead of 0..428)
        assert_eq!(boxes[0].0, 48);
        assert_eq!(boxes[0].2, 356);
        // Bottom popover region spans padded popover (2..402)
        assert_eq!(boxes[1].0, 2);
        assert_eq!(boxes[1].2, 402);
    }

    #[test]
    fn state_machine_maps_all_five_lifecycle_states() {
        assert_eq!(
            derive_window_state(true, false, false, false, None, "idle"),
            IslandWindowState::Hidden
        );
        assert_eq!(
            derive_window_state(false, true, false, false, None, "hover"),
            IslandWindowState::Closing
        );
        assert_eq!(
            derive_window_state(false, false, false, false, Some(DynamicIslandMode::Compact), "closing"),
            IslandWindowState::Closing
        );
        assert_eq!(
            derive_window_state(
                false,
                false,
                false,
                false,
                Some(DynamicIslandMode::Compact),
                "idle"
            ),
            IslandWindowState::Idle
        );
        assert_eq!(
            derive_window_state(
                false,
                false,
                false,
                false,
                Some(DynamicIslandMode::Compact),
                "hover"
            ),
            IslandWindowState::Hover
        );
        assert_eq!(
            derive_window_state(
                false,
                false,
                true,
                false,
                Some(DynamicIslandMode::Compact),
                "idle"
            ),
            IslandWindowState::Expanded
        );
        assert_eq!(
            derive_window_state(
                false,
                false,
                false,
                false,
                Some(DynamicIslandMode::Media),
                "idle"
            ),
            IslandWindowState::Expanded
        );
    }

    #[test]
    fn reproject_hit_regions_keeps_cursor_interactive_across_expand_and_collapse_shrink() {
        // Idle 264x42 pill centered in 312 DIP HWND: x = 24..288, center = 156.
        let mut regions = vec![RoundedHitRect {
            x: 24.0,
            y: 16.0,
            width: 264.0,
            height: 42.0,
            radius: 21.0,
        }];

        // 1) Hover expand grows HWND from 312 DIP -> 584 DIP (+136 left shift).
        // Before JS sends post-resize hit regions, screen-center cursor is at lx = 292.
        reproject_hit_regions_for_window_resize(&mut regions, 312.0, 584.0);
        assert_eq!(regions[0].x, 160.0);
        assert_eq!(regions[0].width, 264.0);
        assert!(
            hit_test_shapes_dip(292.0, 37.0, &regions, None, 1.5),
            "cursor at screen center must stay interactive immediately on HWND expand"
        );
        // Left half of pill (screen center - 100 = 192) must also stay interactive
        assert!(hit_test_shapes_dip(192.0, 37.0, &regions, None, 1.5));

        // 2) Collapse shrinks HWND from 584 DIP -> 312 DIP (-136 right shift).
        // Previously without re-projection, regions stayed stuck at [160..424], leaving
        // x = 24..159 (entire left half of the idle pill) permanently unhoverable!
        reproject_hit_regions_for_window_resize(&mut regions, 584.0, 312.0);
        assert_eq!(regions[0].x, 24.0);
        assert_eq!(regions[0].width, 264.0);
        assert!(
            hit_test_shapes_dip(40.0, 37.0, &regions, None, 1.5),
            "left edge of idle pill must be hoverable immediately after collapse shrink"
        );
        assert!(
            hit_test_shapes_dip(156.0, 37.0, &regions, None, 1.5),
            "center of idle pill must be hoverable immediately after collapse shrink"
        );
        assert!(
            hit_test_shapes_dip(272.0, 37.0, &regions, None, 1.5),
            "right edge of idle pill must be hoverable immediately after collapse shrink"
        );
        // Side shadow padding outside pill still passes through
        assert!(!hit_test_shapes_dip(8.0, 37.0, &regions, None, 1.5));
        assert!(!hit_test_shapes_dip(304.0, 37.0, &regions, None, 1.5));

        // 3) Smart Island horizontal glide (same logical width) leaves regions untouched
        reproject_hit_regions_for_window_resize(&mut regions, 312.0, 312.0);
        assert_eq!(regions[0].x, 24.0);
        assert_eq!(regions[0].width, 264.0);
    }

    #[test]
    fn reproject_hit_regions_clamps_gracefully_if_expanded_shape_outlives_shrink() {
        let mut regions = vec![RoundedHitRect {
            x: 24.0,
            y: 16.0,
            width: 536.0,
            height: 264.0,
            radius: 36.0,
        }];
        reproject_hit_regions_for_window_resize(&mut regions, 584.0, 312.0);
        assert_eq!(regions[0].x, 0.0);
        assert_eq!(regions[0].width, 312.0);
        assert!(regions[0].radius <= 156.0);
    }

    #[test]
    fn external_window_drag_stays_pass_through_when_crossing_expanded_island() {
        let mut mouse_was_down = false;
        let mut capture_locked_inside = false;
        let mut external_drag_active = false;

        // 1. User grabs an external window title bar outside the Island (non-OLE drag).
        assert!(resolve_hit_test_pass_through(
            false,
            true,
            false,
            &mut mouse_was_down,
            &mut capture_locked_inside,
            &mut external_drag_active,
        ));
        assert!(external_drag_active);
        assert!(!capture_locked_inside);

        // 2. Dragging across the expanded Island MUST remain pass-through (zero WS_EX_LAYERED / SWP_FRAMECHANGED churn).
        assert!(resolve_hit_test_pass_through(
            true,
            true,
            false,
            &mut mouse_was_down,
            &mut capture_locked_inside,
            &mut external_drag_active,
        ));
        assert!(external_drag_active);

        // 3. Releasing mouse button ends external drag; hovering inside becomes interactive again.
        assert!(!resolve_hit_test_pass_through(
            true,
            false,
            false,
            &mut mouse_was_down,
            &mut capture_locked_inside,
            &mut external_drag_active,
        ));
        assert!(!external_drag_active);
    }

    #[test]
    fn external_ole_file_drag_exposes_island_drop_target_only_inside_hit_region() {
        let mut mouse_was_down = false;
        let mut capture_locked_inside = false;
        let mut external_drag_active = false;

        // 1. User starts dragging a file in Windows Explorer (outside the Island).
        assert!(resolve_hit_test_pass_through(
            false,
            true,
            true,
            &mut mouse_was_down,
            &mut capture_locked_inside,
            &mut external_drag_active,
        ));
        assert!(external_drag_active);
        assert!(!capture_locked_inside);

        // 2. Crossing the transparent side wing (`inside = false`) MUST stay pass-through so
        //    invisible overlay margins never act as an unintended drop target.
        assert!(resolve_hit_test_pass_through(
            false,
            true,
            true,
            &mut mouse_was_down,
            &mut capture_locked_inside,
            &mut external_drag_active,
        ));

        // 3. Entering the visible Island pill (`inside = true`) during OLE drag MUST become
        //    interactive (`pass_through = false`) so Windows Explorer delivers IDropTarget events.
        assert!(!resolve_hit_test_pass_through(
            true,
            true,
            true,
            &mut mouse_was_down,
            &mut capture_locked_inside,
            &mut external_drag_active,
        ));
        assert!(external_drag_active);

        // 4. Leaving the Island pill without dropping returns immediately to pass-through so
        //    OLE fires DragLeave and underlying windows remain reachable.
        assert!(resolve_hit_test_pass_through(
            false,
            true,
            true,
            &mut mouse_was_down,
            &mut capture_locked_inside,
            &mut external_drag_active,
        ));

        // 5. Re-entering and releasing the mouse button (`lbutton_down = false`) keeps the pill
        //    interactive for IDropTarget::Drop and clears external_drag_active cleanly.
        assert!(!resolve_hit_test_pass_through(
            true,
            true,
            true,
            &mut mouse_was_down,
            &mut capture_locked_inside,
            &mut external_drag_active,
        ));
        assert!(!resolve_hit_test_pass_through(
            true,
            false,
            false,
            &mut mouse_was_down,
            &mut capture_locked_inside,
            &mut external_drag_active,
        ));
        assert!(!external_drag_active);
        assert!(!capture_locked_inside);
    }

    #[test]
    fn internal_island_slider_drag_stays_interactive_when_cursor_drifts_outside() {
        let mut mouse_was_down = false;
        let mut capture_locked_inside = false;
        let mut external_drag_active = false;

        // 1. Pointer presses down INSIDE the Island (e.g. volume/seek slider).
        assert!(!resolve_hit_test_pass_through(
            true,
            true,
            false,
            &mut mouse_was_down,
            &mut capture_locked_inside,
            &mut external_drag_active,
        ));
        assert!(capture_locked_inside);
        assert!(!external_drag_active);

        // 2. Cursor drifts slightly outside the pill while dragging: stays interactive!
        assert!(!resolve_hit_test_pass_through(
            false,
            true,
            false,
            &mut mouse_was_down,
            &mut capture_locked_inside,
            &mut external_drag_active,
        ));

        // 3. Mouse up outside returns to pass-through.
        assert!(resolve_hit_test_pass_through(
            false,
            false,
            false,
            &mut mouse_was_down,
            &mut capture_locked_inside,
            &mut external_drag_active,
        ));
        assert!(!capture_locked_inside);
    }

    #[test]
    fn notification_mode_matches_frontend_444px_width_without_clipping() {
        let (nw, nh, _) = DynamicWindowManager::dimensions_for_mode(DynamicIslandMode::Notification);
        assert!(
            nw >= 444.0,
            "Notification HWND base width ({nw}) must match frontend 444px pill width"
        );
        assert!(nh >= 92.0);
    }

    #[test]
    fn reveal_and_fullscreen_resume_guards_prevent_unprimed_flash_and_ghost_island() {
        // Hidden window awaiting primed frontend reveal MUST defer background ShowWindow calls.
        assert!(should_defer_show_for_reveal(true, false));
        // Already visible window or completed reveal proceeds normally.
        assert!(!should_defer_show_for_reveal(true, true));
        assert!(!should_defer_show_for_reveal(false, false));

        // After finish_fullscreen_hide left frontend presenceMv = 0, resuming requires animated
        // reveal event rather than direct ShowWindow of an invisible ghost HWND.
        assert!(needs_animated_fullscreen_resume(true));
        assert!(!needs_animated_fullscreen_resume(false));
    }

    #[test]
    fn stable_horizontal_band_keeps_hwnd_origin_and_width_invariant_across_all_transitions_and_dpi() {
        let stable_content_w = 640.0;
        let heights = [42.0, 92.0, 186.0, 372.0, 42.0];
        let anchors = [
            IslandHorizontalAnchor::Center,
            IslandHorizontalAnchor::Left,
            IslandHorizontalAnchor::Right,
        ];
        let monitors = [
            (0, 0, 1920, 1080, 1.0),
            (0, 0, 1920, 1080, 1.25),
            (0, 0, 2560, 1440, 1.5),
            (0, 0, 3840, 2160, 2.0),
        ];

        for anchor in anchors {
            let mut cfg = DynamicIslandConfig::default();
            cfg.anchor = anchor;
            for monitor in monitors {
                let first = DynamicWindowManager::compute_physical_rect_for_monitor(
                    monitor,
                    &cfg,
                    stable_content_w,
                    heights[0],
                    false,
                    false,
                    0.0,
                    None,
                    0.0,
                );
                for &h in &heights[1..] {
                    let next = DynamicWindowManager::compute_physical_rect_for_monitor(
                        monitor,
                        &cfg,
                        stable_content_w,
                        h,
                        false,
                        false,
                        0.0,
                        None,
                        0.0,
                    );
                    assert_eq!(
                        next.px, first.px,
                        "HWND.left must remain strictly invariant across height transitions"
                    );
                    assert_eq!(
                        next.py, first.py,
                        "HWND.top must remain strictly invariant across height transitions"
                    );
                    assert_eq!(
                        next.pw, first.pw,
                        "HWND.width must remain strictly invariant across height transitions"
                    );
                }
            }
        }

        // Transparent side wings of the 688 DIP stable band MUST remain click-through at idle:
        // Compact 264x42 pill centered in 688 DIP viewport sits at x = 212..476.
        let idle_pill = vec![RoundedHitRect {
            x: 212.0,
            y: 16.0,
            width: 264.0,
            height: 42.0,
            radius: 21.0,
        }];
        assert!(hit_test_shapes_dip(344.0, 37.0, &idle_pill, None, 1.5), "pill center interactive");
        assert!(!hit_test_shapes_dip(40.0, 37.0, &idle_pill, None, 1.5), "left wing pass-through");
        assert!(!hit_test_shapes_dip(640.0, 37.0, &idle_pill, None, 1.5), "right wing pass-through");
    }

    #[test]
    fn native_drag_drop_payload_matches_tauri_webview_schema() {
        let enter_json = serde_json::to_value(NativeDragDropPayload {
            paths: Some(vec![r"C:\Users\Alice\doc.pdf".into()]),
            position: NativeDragPositionPayload { x: 344.0, y: 24.0 },
        })
        .expect("serialize enter payload");
        assert_eq!(enter_json["paths"][0], r"C:\Users\Alice\doc.pdf");
        assert_eq!(enter_json["position"]["x"], 344.0);
        assert_eq!(enter_json["position"]["y"], 24.0);

        let over_json = serde_json::to_value(NativeDragDropPayload {
            paths: None,
            position: NativeDragPositionPayload { x: 350.0, y: 26.0 },
        })
        .expect("serialize over payload");
        assert!(over_json.get("paths").is_none());
        assert_eq!(over_json["position"]["x"], 350.0);
    }
}
