//! Smart Island runtime: the single worker that turns window events into island placements.
//!
//! Pipeline per evaluation: foreground snapshot (Win32) -> classification -> protected regions
//! (UI Automation, else app-profile template, plus manual regions) -> candidate scoring ->
//! decision -> stabiliser (hysteresis / dwell / restore delay) -> apply through
//! `IslandWindowManager` (position glide, auto-hide) + `island:smart-placement` for the overlay.
//!
//! Event-driven: WinEvent signals are debounced; a 2 s safety re-check covers missed events.
//! Never writes island activity, mode, pin, timer or lighting state.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, SyncSender};
use std::sync::{Mutex, OnceLock};
use std::thread::ThreadId;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::models::liquid_glass::{
    DynamicIslandConfig, DynamicIslandMode, IslandAppearanceMode, IslandHorizontalAnchor,
    IslandSmartPositioning, SmartAppKind, SmartFullscreenBehavior,
};
use crate::platform::displays::DisplayPlatform;
use crate::platform::ui_automation::{ProbeBudget, UiaProbe};
use crate::platform::window_observer::{self, ForegroundSnapshot, WindowSignal};
use crate::windows::island_window::{IslandWindowManager, DYNAMIC_ISLAND_LABEL};
use crate::AppState;

use super::classify::{classify, WindowClass, WindowFacts};
use super::collision::ProtectedRegion;
use super::geometry::Rect;
use super::policy::{
    build_candidates, decide_fullscreen, decide_own_window, decide_windowed, edge_reveal_allowed,
    score_candidates, thresholds, AutoVisibility, CandidateGeometry, CandidateOptions, Decision,
    DecisionReason, FullscreenInput, IslandPosition, Placement, ScoredCandidate, Stabilizer, Step,
    Thresholds, Timing,
};
use super::profiles::{manual_regions, match_profile, template_regions, uia_region};

pub const SMART_PLACEMENT_EVENT: &str = "island:smart-placement";
pub const SMART_DIAGNOSTICS_EVENT: &str = "smart-island:diagnostics";

/// Compact (minimal) island size in DIPs; the overlay renders the same size.
pub const COMPACT_SIZE_DIP: (f32, f32) = (196.0, 32.0);

const FOREGROUND_DEBOUNCE: Duration = Duration::from_millis(90);
const SAFETY_TICK: Duration = Duration::from_secs(2);
const MIN_DWELL: Duration = Duration::from_millis(600);
const UIA_TTL: Duration = Duration::from_secs(5);
const REVEAL_POLL: Duration = Duration::from_millis(100);
const REVEAL_ARM: Duration = Duration::from_millis(300);
const REVEAL_LINGER: Duration = Duration::from_millis(1200);
/// An "interacting" report with the cursor nowhere near the island for this long is stale
/// (a pointer-leave lost while the window glided away): it must not freeze placement forever.
const STALE_INTERACTION: Duration = Duration::from_millis(2500);
/// Cursor margin around the island window that still counts as "on the island" (physical px).
const INTERACTION_MARGIN: i32 = 48;

enum Msg {
    Trigger { urgent: bool },
    EvaluateNow(SyncSender<()>),
    Recenter,
    Shutdown,
}

static TX: Mutex<Option<Sender<Msg>>> = Mutex::new(None);
static TRIGGER_PENDING: AtomicBool = AtomicBool::new(false);
static URGENT_PENDING: AtomicBool = AtomicBool::new(false);
static INTERACTING: AtomicBool = AtomicBool::new(false);
static FOOTPRINT: Mutex<Footprint> = Mutex::new(Footprint::UNKNOWN);
/// The event-loop thread (`start` runs in Tauri's setup). The worker needs it to answer monitor
/// and window queries, so it must never block waiting for the worker.
static MAIN_THREAD: OnceLock<ThreadId> = OnceLock::new();
static STATUS: Mutex<Option<SmartIslandStatus>> = Mutex::new(None);

#[derive(Debug, Clone, Copy, PartialEq)]
struct Footprint {
    width: f64,
    height: f64,
    /// Width of the compact presentation including what sits beside it (activity capsules).
    compact_width: f64,
    notch: bool,
}

impl Footprint {
    const UNKNOWN: Footprint = Footprint {
        width: 0.0,
        height: 0.0,
        compact_width: 0.0,
        notch: false,
    };

    fn differs(&self, other: &Footprint) -> bool {
        (self.width - other.width).abs() >= 4.0
            || (self.height - other.height).abs() >= 4.0
            || (self.compact_width - other.compact_width).abs() >= 4.0
            || self.notch != other.notch
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct SmartPlacementEvent {
    pub position: IslandPosition,
    pub visibility: AutoVisibility,
    pub reason: DecisionReason,
    pub animate: bool,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct UiaDiagnostics {
    pub cached: bool,
    pub nodes: u32,
    pub expansions: u32,
    pub elapsed_ms: u32,
    pub truncated: bool,
    pub elements: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct SmartIslandDiagnostics {
    pub evaluated_at: String,
    pub eval_ms: f32,
    pub foreground_app: String,
    pub window_title: String,
    pub window_class_name: String,
    pub window_state: Option<WindowClass>,
    pub profile: Option<String>,
    pub app_kind: Option<SmartAppKind>,
    pub frame: Option<Rect>,
    pub island_monitor: Option<Rect>,
    pub work_area: Option<Rect>,
    pub foreground_dpi: u32,
    pub island_scale: f32,
    pub band: Option<Rect>,
    pub region_source: &'static str,
    pub regions: Vec<ProtectedRegion>,
    pub uia: Option<UiaDiagnostics>,
    pub candidates: Vec<ScoredCandidate>,
    pub thresholds: Option<Thresholds>,
    pub raw: Option<Decision>,
    pub applied: Decision,
    /// Why the raw decision was not applied (manual hide, interaction, restore delay...).
    pub held: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SmartIslandStatus {
    pub position: IslandPosition,
    pub visibility: AutoVisibility,
    pub reason: DecisionReason,
    pub diagnostics: Option<SmartIslandDiagnostics>,
}

pub fn is_active(config: &DynamicIslandConfig) -> bool {
    config.enabled && config.overlay_window_open && config.smart_positioning.enabled
}

fn send(msg: Msg) -> bool {
    TX.lock()
        .ok()
        .and_then(|g| g.as_ref().map(|tx| tx.send(msg).is_ok()))
        .unwrap_or(false)
}

/// Re-evaluate soon (debounced). `urgent` uses the short foreground debounce.
/// Coalesces bursts of triggers (e.g. 200-1000Hz window move signals) so the worker channel
/// never builds an unbounded backlog.
pub fn notify(urgent: bool) {
    if urgent {
        URGENT_PENDING.store(true, Ordering::SeqCst);
    }
    if TRIGGER_PENDING.swap(true, Ordering::SeqCst) {
        if urgent {
            let _ = send(Msg::Trigger { urgent: true });
        }
        return;
    }
    if !send(Msg::Trigger { urgent }) {
        TRIGGER_PENDING.store(false, Ordering::SeqCst);
    }
}

pub fn start(app: AppHandle) {
    let _ = MAIN_THREAD.set(std::thread::current().id());
    let (tx, rx) = mpsc::channel::<Msg>();
    if let Ok(mut g) = TX.lock() {
        if g.is_some() {
            return;
        }
        *g = Some(tx.clone());
    }
    window_observer::start_hook(Box::new(move |signal| {
        let urgent = matches!(signal, WindowSignal::Foreground | WindowSignal::Minimize);
        notify(urgent);
    }));
    let _ = std::thread::Builder::new()
        .name("smart-island".into())
        .spawn(move || Worker::new(app).run(rx));
}

pub fn shutdown() {
    window_observer::stop_hook();
    let _ = send(Msg::Shutdown);
    if let Ok(mut g) = TX.lock() {
        *g = None;
    }
}

/// Resting island footprint (DIPs) and interaction state, reported by the overlay.
/// `compact_width` <= 0 means "not reported" (the compact size alone is used).
pub fn report_footprint(
    width: f64,
    height: f64,
    compact_width: f64,
    notch: bool,
    interacting: bool,
) {
    let sane = |v: f64| {
        if v.is_finite() {
            v.clamp(0.0, 4000.0)
        } else {
            0.0
        }
    };
    let next = Footprint {
        width: sane(width),
        height: sane(height),
        compact_width: sane(compact_width),
        notch,
    };
    let changed = FOOTPRINT
        .lock()
        .map(|mut g| {
            let moved = g.differs(&next);
            if moved {
                *g = next;
            }
            moved
        })
        .unwrap_or(false);
    let was = INTERACTING.swap(interacting, Ordering::SeqCst);
    if changed || (was && !interacting) {
        notify(false);
    }
}

/// Called right before a manual (temporary) hide ends: evaluates synchronously so the island
/// reappears in the right place, or stays hidden behind a fullscreen app.
///
/// On the event-loop thread (tray menu, some hotkeys) it does not wait: the evaluation itself
/// needs that thread (monitor / window queries), so waiting would only stall both until the
/// timeout. When the caller did not wait, the worker shows the island itself once decided.
pub fn before_restore(_app: &AppHandle) {
    let (reply_tx, reply_rx) = mpsc::sync_channel(1);
    if !send(Msg::EvaluateNow(reply_tx)) {
        return;
    }
    if on_main_thread() {
        return; // dropping `reply_rx` tells the worker nobody is waiting
    }
    let _ = reply_rx.recv_timeout(Duration::from_millis(250));
}

fn on_main_thread() -> bool {
    MAIN_THREAD.get() == Some(&std::thread::current().id())
}

/// "Recenter": glides the island back to its default spot now and keeps it there for the app
/// currently on the island's monitor (Smart positioning resumes when another app comes forward;
/// fullscreen rules still apply). Returns false when Smart Island is not running.
pub fn recenter() -> bool {
    send(Msg::Recenter)
}

pub fn status() -> Option<SmartIslandStatus> {
    STATUS.lock().ok().and_then(|g| g.clone())
}

struct UiaCache {
    hwnd: isize,
    frame: Rect,
    band: Rect,
    at: Instant,
    regions: Vec<ProtectedRegion>,
    diag: UiaDiagnostics,
}

#[derive(Default)]
struct Reveal {
    /// Monitor, island centre x and half reach for the current fullscreen session.
    ctx: Option<(Rect, i32, i32, i32)>,
    touching_since: Option<Instant>,
    active: bool,
    linger_until: Option<Instant>,
}

struct Dirty {
    first: Instant,
    last: Instant,
    urgent: bool,
}

struct Worker {
    app: AppHandle,
    epoch: Instant,
    stabilizer: Stabilizer,
    uia: Option<UiaProbe>,
    uia_unavailable: bool,
    uia_cache: Option<UiaCache>,
    dirty: Option<Dirty>,
    wait_until: Option<Instant>,
    last_eval: Instant,
    reveal: Reveal,
    /// Smart Island currently owns the island (enabled + overlay open).
    engaged: bool,
    /// Process kept centred by "Recenter" (until another app comes to the front).
    center_hold: Option<u32>,
    /// Latch `center_hold` on the next evaluation (needs the island's monitor).
    recenter_pending: bool,
    /// Since when an "interacting" report has had the cursor away from the island.
    interaction_away_since: Option<Instant>,
}

struct Context {
    config: DynamicIslandConfig,
    mode: DynamicIslandMode,
}

impl Worker {
    fn new(app: AppHandle) -> Self {
        let now = Instant::now();
        Self {
            app,
            epoch: now,
            stabilizer: Stabilizer::default(),
            uia: None,
            uia_unavailable: false,
            uia_cache: None,
            dirty: Some(Dirty {
                first: now,
                last: now,
                urgent: true,
            }),
            wait_until: None,
            last_eval: now,
            reveal: Reveal::default(),
            engaged: false,
            center_hold: None,
            recenter_pending: false,
            interaction_away_since: None,
        }
    }

    fn now_ms(&self) -> u64 {
        self.epoch.elapsed().as_millis() as u64
    }

    fn context(&self) -> Option<Context> {
        let st = self.app.try_state::<AppState>()?;
        let (config, mode) = st.island.cached_config_and_mode().ok()?;
        Some(Context { config, mode })
    }

    fn run(mut self, rx: Receiver<Msg>) {
        loop {
            let debounce = self
                .context()
                .map(|c| {
                    Duration::from_millis(u64::from(
                        c.config.smart_positioning.debounce_ms.clamp(50, 2000),
                    ))
                })
                .unwrap_or(Duration::from_millis(280));
            let now = Instant::now();
            let mut due = self.last_eval + SAFETY_TICK;
            if let Some(d) = &self.dirty {
                let delay = if d.urgent {
                    FOREGROUND_DEBOUNCE
                } else {
                    debounce
                };
                due = due.min((d.last + delay).min(d.first + delay * 3));
            }
            if let Some(w) = self.wait_until {
                due = due.min(w);
            }
            if self.reveal.ctx.is_some() {
                due = due.min(now + REVEAL_POLL);
            }
            match rx.recv_timeout(due.saturating_duration_since(now)) {
                Ok(Msg::Trigger { urgent }) => {
                    TRIGGER_PENDING.store(false, Ordering::SeqCst);
                    let merged_urgent = urgent || URGENT_PENDING.swap(false, Ordering::SeqCst);
                    let now = Instant::now();
                    match &mut self.dirty {
                        Some(d) => {
                            d.last = now;
                            d.urgent |= merged_urgent;
                        }
                        None => {
                            self.dirty = Some(Dirty {
                                first: now,
                                last: now,
                                urgent: merged_urgent,
                            })
                        }
                    }
                    continue;
                }
                Ok(Msg::EvaluateNow(reply)) => {
                    self.evaluate_guarded(true);
                    if reply.send(()).is_err() {
                        // The restore stopped waiting (timeout, or it runs on the event loop):
                        // it may have kept the window hidden on the old suppression state.
                        self.show_if_placed_visible();
                    }
                    continue;
                }
                Ok(Msg::Recenter) => {
                    self.recenter();
                    continue;
                }
                Ok(Msg::Shutdown) | Err(RecvTimeoutError::Disconnected) => break,
                Err(RecvTimeoutError::Timeout) => {}
            }
            let now = Instant::now();
            let dirty_due = self.dirty.as_ref().map(|d| {
                let delay = if d.urgent {
                    FOREGROUND_DEBOUNCE
                } else {
                    debounce
                };
                now >= d.last + delay || now >= d.first + delay * 3
            });
            let wait_due = self.wait_until.map(|w| now >= w).unwrap_or(false);
            let reveal_changed = self.poll_reveal();
            if dirty_due == Some(true)
                || wait_due
                || reveal_changed
                || now >= self.last_eval + SAFETY_TICK
            {
                self.evaluate_guarded(false);
            }
        }
    }

    /// Updates the top-edge reveal from the cursor. Returns true when it toggled.
    fn poll_reveal(&mut self) -> bool {
        let Some((monitor, cx, half, zone_h)) = self.reveal.ctx else {
            return false;
        };
        let Some((x, y)) = window_observer::cursor_pos() else {
            return false;
        };
        let now = Instant::now();
        let near_x = (x - cx).abs() <= half;
        let was = self.reveal.active;
        if !self.reveal.active {
            if near_x && y <= monitor.top + 1 && x >= monitor.left && x < monitor.right {
                let since = *self.reveal.touching_since.get_or_insert(now);
                if now.duration_since(since) >= REVEAL_ARM {
                    self.reveal.active = true;
                    self.reveal.linger_until = None;
                }
            } else {
                self.reveal.touching_since = None;
            }
        } else if (near_x && y <= monitor.top + zone_h) || INTERACTING.load(Ordering::SeqCst) {
            self.reveal.linger_until = None;
        } else {
            let until = *self.reveal.linger_until.get_or_insert(now + REVEAL_LINGER);
            if now >= until {
                self.reveal.active = false;
                self.reveal.touching_since = None;
            }
        }
        was != self.reveal.active
    }

    fn recenter(&mut self) {
        INTERACTING.store(false, Ordering::SeqCst);
        self.interaction_away_since = None;
        self.uia_cache = None;
        self.reveal = Reveal::default();
        self.recenter_pending = true;
        self.center_hold = None;
        let Some(ctx) = self.context() else { return };
        if !is_active(&ctx.config) {
            return;
        }
        let centred = Decision::new(Placement::DEFAULT, DecisionReason::ManualCenter);
        let was = self.stabilizer.current();
        self.stabilizer = Stabilizer::default();
        let _ = self.stabilizer.force(centred, self.now_ms());
        if IslandWindowManager::is_temporarily_hidden() {
            let _ = IslandWindowManager::set_smart_center(&self.app, None, false);
        } else {
            let animate = was.placement.is_visible();
            self.apply(&ctx, centred, animate, false);
        }
        // Latch the hold on the app in front and publish the new status (a fullscreen app in
        // front still hides the island again: recentering never uncovers a video or game).
        self.evaluate_guarded(false);
    }

    /// True while the overlay reports an interaction that is still real. A report whose cursor
    /// has been away from the island window for a while is dropped (lost pointer-leave).
    fn interaction_active(&mut self) -> bool {
        if !INTERACTING.load(Ordering::SeqCst) {
            self.interaction_away_since = None;
            return false;
        }
        let near = self
            .app
            .get_webview_window(DYNAMIC_ISLAND_LABEL)
            .and_then(|w| w.hwnd().ok())
            .and_then(|h| window_observer::window_rect(h.0 as isize))
            .zip(window_observer::cursor_pos())
            .map(|(r, (x, y))| {
                x >= r.left - INTERACTION_MARGIN
                    && x <= r.right + INTERACTION_MARGIN
                    && y >= r.top - INTERACTION_MARGIN
                    && y <= r.bottom + INTERACTION_MARGIN
            })
            .unwrap_or(true);
        if near {
            self.interaction_away_since = None;
            return true;
        }
        let since = *self.interaction_away_since.get_or_insert_with(Instant::now);
        if since.elapsed() >= STALE_INTERACTION {
            tracing::debug!("smart-island: dropping a stale interaction report");
            INTERACTING.store(false, Ordering::SeqCst);
            self.interaction_away_since = None;
            return false;
        }
        // Check again once the grace period is over.
        let retry = since + STALE_INTERACTION + Duration::from_millis(50);
        self.wait_until = Some(self.wait_until.map_or(retry, |w| w.min(retry)));
        true
    }

    /// A panic must not leave the island stuck hidden with no engine to bring it back: log it,
    /// hand the island back to its default placement and keep serving later events.
    fn evaluate_guarded(&mut self, forced: bool) {
        let result =
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.evaluate(forced)));
        if result.is_err() {
            tracing::error!("smart-island: evaluation panicked; restoring the default placement");
            self.stabilizer = Stabilizer::default();
            self.uia_cache = None;
            self.reveal = Reveal::default();
            let _ = IslandWindowManager::set_smart_center(&self.app, None, false);
            if !IslandWindowManager::is_temporarily_hidden() {
                let _ = IslandWindowManager::set_fullscreen_suppressed(&self.app, false);
            }
        }
    }

    /// Shows the window when the stable decision puts the island on screen (no-op when parked,
    /// suppressed, temporarily hidden or already visible).
    fn show_if_placed_visible(&self) {
        if self.engaged && self.stabilizer.current().placement.is_visible() {
            IslandWindowManager::reveal(&self.app);
        }
    }

    fn evaluate(&mut self, forced: bool) {
        let started = Instant::now();
        self.last_eval = started;
        self.dirty = None;
        self.wait_until = None;
        let Some(ctx) = self.context() else { return };
        if !is_active(&ctx.config) {
            self.disengage(&ctx);
            return;
        }
        self.engaged = true;
        if ctx.config.follow_active_monitor {
            let overlay_hwnd = self
                .app
                .get_webview_window(DYNAMIC_ISLAND_LABEL)
                .and_then(|w| w.hwnd().ok())
                .map(|h| h.0 as isize)
                .unwrap_or(0);
            let rects = DisplayPlatform::enumerate_monitor_full_rects();
            if let Some(idx) =
                crate::platform::win32::Win32Platform::active_foreground_monitor_index(
                    &rects,
                    overlay_hwnd,
                )
            {
                if IslandWindowManager::sync_active_monitor_from_smart(
                    &self.app,
                    &ctx.config,
                    ctx.mode,
                    Some(idx),
                )
                .unwrap_or(false)
                {
                    // Switched to another monitor: reset the old monitor's stabilizer/cache so the
                    // island evaluates the new display cleanly without a double-jump.
                    self.stabilizer = Stabilizer::default();
                    self.reveal = Reveal::default();
                    self.uia_cache = None;
                }
            }
        }
        let smart = ctx.config.smart_positioning.clone();
        // Fast short-circuit BEFORE `raw_decision()` / cross-process UI Automation probing:
        // when the user is interacting with the expanded Island, has temporarily hidden it, or is
        // actively dragging a background window (`MOVESIZESTART`..`MOVESIZEEND`), placement is
        // held anyway. Skipping `raw_decision()` here prevents up to 140 ms cross-process UIA COM
        // calls from stalling the dragged window's message loop while the Island is expanded!
        if !forced
            && !smart.debug_diagnostics
            && !crate::windows::media_fullscreen::is_in_front(&self.app)
            && (IslandWindowManager::is_temporarily_hidden()
                || self.interaction_active()
                || window_observer::is_foreground_moving_or_resizing())
        {
            return;
        }
        let (raw, mut diag) = self.raw_decision(&ctx, &smart, forced);
        let now = self.now_ms();
        let timing = Timing {
            restore_delay_ms: u64::from(smart.restore_delay_ms.min(10_000)),
            min_dwell_ms: MIN_DWELL.as_millis() as u64,
        };

        // Manual hide has priority: no reveal, no reposition until it ends.
        let held = if !forced && IslandWindowManager::is_temporarily_hidden() {
            Some("manual_hide".to_string())
        } else if !forced && raw.reason != DecisionReason::OwnPlayer && self.interaction_active() {
            Some("interacting".to_string())
        } else {
            None
        };
        if let Some(reason) = held {
            diag.held = Some(reason);
        } else {
            let step = if forced {
                self.stabilizer.force(raw, now)
            } else {
                self.stabilizer.step(raw, now, &timing)
            };
            match step {
                Step::Apply { decision, animate } => self.apply(&ctx, decision, animate, forced),
                Step::Wait { until_ms } => {
                    let wait = until_ms.saturating_sub(now);
                    self.wait_until = Some(Instant::now() + Duration::from_millis(wait));
                    diag.held = Some(format!("waiting_{wait}ms"));
                }
                Step::Hold => self.reassert(),
            }
        }
        diag.applied = self.stabilizer.current();
        diag.eval_ms = started.elapsed().as_secs_f32() * 1000.0;
        self.publish(&smart, diag);
    }

    /// Hands the island back to its configured placement and the legacy fullscreen rule.
    fn disengage(&mut self, ctx: &Context) {
        self.reveal = Reveal::default();
        if !self.engaged {
            return;
        }
        self.engaged = false;
        self.center_hold = None;
        self.recenter_pending = false;
        // The overlay may have closed mid-hover: a stale flag would freeze the next session.
        INTERACTING.store(false, Ordering::SeqCst);
        self.stabilizer = Stabilizer::default();
        let _ = IslandWindowManager::set_smart_center(&self.app, None, false);
        let _ = self.app.emit_to(
            DYNAMIC_ISLAND_LABEL,
            SMART_PLACEMENT_EVENT,
            SmartPlacementEvent {
                position: IslandPosition::Default,
                visibility: AutoVisibility::Visible,
                reason: DecisionReason::Disabled,
                animate: false,
            },
        );
        if ctx.config.enabled && ctx.config.overlay_window_open {
            let _ = IslandWindowManager::set_fullscreen_suppressed(&self.app, false);
            if let Some(st) = self.app.try_state::<AppState>() {
                let _ = st.island.sync_fullscreen_suppression(&self.app);
            }
        }
        if let Ok(mut g) = STATUS.lock() {
            *g = None;
        }
    }

    /// Keeps the window in line with the stable decision (e.g. a hotkey showed it in fullscreen
    /// and the interaction is over).
    fn reassert(&mut self) {
        let hidden = !self.stabilizer.current().placement.is_visible();
        if hidden != IslandWindowManager::is_fullscreen_suppressed()
            && !IslandWindowManager::is_fullscreen_hide_pending()
            && !INTERACTING.load(Ordering::SeqCst)
        {
            let _ = IslandWindowManager::set_fullscreen_suppressed_animated(&self.app, hidden);
        }
    }

    fn apply(&mut self, _ctx: &Context, d: Decision, animate: bool, forced: bool) {
        let p = d.placement;
        let emit = |animate: bool| {
            let _ = self.app.emit_to(
                DYNAMIC_ISLAND_LABEL,
                SMART_PLACEMENT_EVENT,
                SmartPlacementEvent {
                    position: p.position,
                    visibility: p.visibility,
                    reason: d.reason,
                    animate,
                },
            );
        };
        let frac = p.center_frac.map(f64::from);
        if p.is_visible() {
            // Position first (no glide while hidden), then the event that primes the overlay,
            // then show.
            let was_hidden = IslandWindowManager::is_fullscreen_suppressed()
                || IslandWindowManager::is_fullscreen_hide_pending();
            let _ = IslandWindowManager::set_smart_center(&self.app, frac, animate && !was_hidden);
            emit(animate && !was_hidden);
            if forced {
                // `restore_temporary` shows the window after the overlay got its event.
                IslandWindowManager::mark_fullscreen_suppressed(&self.app, false);
            } else if was_hidden {
                let _ = IslandWindowManager::set_fullscreen_suppressed_animated(&self.app, false);
            } else {
                IslandWindowManager::ensure_visible_topmost(&self.app);
            }
        } else {
            let _ = IslandWindowManager::set_fullscreen_suppressed_animated(&self.app, true);
            // A hidden window gets no pointer-leave: an interaction reported before the hide
            // (e.g. the click that opened our fullscreen player) is over.
            INTERACTING.store(false, Ordering::SeqCst);
            emit(false);
            let _ = IslandWindowManager::set_smart_center(&self.app, frac, false);
        }
    }

    fn island_scale(&self, monitor: &Rect) -> f32 {
        self.app
            .available_monitors()
            .ok()
            .and_then(|ms| {
                ms.into_iter()
                    .find(|m| m.position().x == monitor.left && m.position().y == monitor.top)
                    .map(|m| m.scale_factor() as f32)
            })
            .unwrap_or(1.0)
            .max(0.5)
    }

    fn raw_decision(
        &mut self,
        ctx: &Context,
        smart: &IslandSmartPositioning,
        forced: bool,
    ) -> (Decision, SmartIslandDiagnostics) {
        let mut diag = SmartIslandDiagnostics {
            evaluated_at: chrono::Local::now().format("%H:%M:%S%.3f").to_string(),
            eval_ms: 0.0,
            foreground_app: String::new(),
            window_title: String::new(),
            window_class_name: String::new(),
            window_state: None,
            profile: None,
            app_kind: None,
            frame: None,
            island_monitor: None,
            work_area: None,
            foreground_dpi: 0,
            island_scale: 1.0,
            band: None,
            region_source: "none",
            regions: Vec::new(),
            uia: None,
            candidates: Vec::new(),
            thresholds: None,
            raw: None,
            applied: self.stabilizer.current(),
            held: None,
        };
        let decision = self.decide(ctx, smart, forced, &mut diag);
        diag.raw = Some(decision);
        (decision, diag)
    }

    fn decide(
        &mut self,
        ctx: &Context,
        smart: &IslandSmartPositioning,
        forced: bool,
        diag: &mut SmartIslandDiagnostics,
    ) -> Decision {
        let config = &ctx.config;
        let index = DisplayPlatform::resolve_monitor_index(
            IslandWindowManager::effective_monitor_index(config),
        );
        let monitors = DisplayPlatform::enumerate_monitor_full_rects();
        let works = DisplayPlatform::enumerate_display_bounds();
        let Some(monitor) = monitors
            .get(index)
            .or_else(|| monitors.first())
            .map(|r| Rect::from_tuple(*r))
        else {
            self.reveal.ctx = None;
            return Decision::new(Placement::DEFAULT, DecisionReason::Desktop);
        };
        let work = works
            .get(index)
            .or_else(|| works.first())
            .map(|d| Rect::from_xywh(d.x, d.y, d.width, d.height))
            .filter(|w| monitor.covers(w, 0))
            .unwrap_or(monitor);
        let scale = self.island_scale(&monitor);
        diag.island_monitor = Some(monitor);
        diag.work_area = Some(work);
        diag.island_scale = scale;

        // Island geometry in physical px.
        let fp = FOOTPRINT.lock().map(|g| *g).unwrap_or(Footprint::UNKNOWN);
        let (base_w, base_h, _) =
            IslandWindowManager::dimensions_for_mode(DynamicIslandMode::Compact);
        let (fw, fh) = if fp.width > 60.0 {
            (fp.width, fp.height.max(24.0))
        } else {
            (base_w, base_h)
        };
        let notch =
            fp.notch || (fp.width <= 60.0 && config.appearance_mode == IslandAppearanceMode::Notch);
        let px = |v: f64| (v * f64::from(scale)).round() as i32;
        let size = (px(fw), px(fh.min(120.0)));
        let compact_size = (
            px(fp.compact_width.max(f64::from(COMPACT_SIZE_DIP.0))),
            px(f64::from(COMPACT_SIZE_DIP.1)),
        );
        let top = work.top
            + if notch {
                0
            } else {
                px(f64::from(config.top_offset_px.max(8)))
            };
        let default_center_x = match config.anchor {
            IslandHorizontalAnchor::Center => work.left + work.width() / 2,
            IslandHorizontalAnchor::Left => work.left + px(24.0) + size.0 / 2,
            IslandHorizontalAnchor::Right => work.right - px(24.0) - size.0 / 2,
        };
        let geo = CandidateGeometry {
            work_area: work,
            top,
            size,
            compact_size,
            default_center_x,
        };

        // Our own fullscreen player in front: step aside (the island returns when it is behind).
        if crate::windows::media_fullscreen::is_in_front(&self.app) {
            self.reveal.ctx = None;
            return Decision::new(Placement::HIDDEN, DecisionReason::OwnPlayer);
        }

        let mut snap = match window_observer::capture_foreground() {
            Some(s) => s,
            None => match window_observer::capture_top_on_monitor(monitor) {
                Some(s) => s,
                None => {
                    self.reveal.ctx = None;
                    return Decision::new(Placement::DEFAULT, DecisionReason::Desktop);
                }
            },
        };
        if snap.own_process && !snap.minimized {
            // Studio window or the island itself: keep a visible placement, but do not stay
            // hidden for an app (or our player) that is no longer in front.
            diag.foreground_app = "wintheme-studio".into();
            diag.window_title = snap.title.chars().take(96).collect();
            diag.window_class_name = snap.class_name.clone();
            diag.frame = Some(snap.frame);
            diag.foreground_dpi = snap.dpi;
            self.reveal.ctx = None;
            if std::mem::take(&mut self.recenter_pending) {
                // Recentered from Studio, the tray or the island: hold for the app behind us.
                self.center_hold = window_observer::capture_top_on_monitor(monitor)
                    .map(|s| s.pid)
                    .filter(|pid| *pid != 0);
            }
            return decide_own_window(self.stabilizer.current());
        }
        if snap.shell || !snap.visible || snap.cloaked || snap.minimized || snap.monitor != monitor {
            if snap.shell {
                // Show Desktop (Win+D) or desktop click focuses Progman/WorkerW: make sure
                // Explorer's desktop transition cannot bury or minimize our topmost overlay.
                IslandWindowManager::ensure_visible_topmost(&self.app);
            }
            // If the user focused another monitor (or shell/desktop), inspect the topmost window
            // still visible on the island's monitor so fullscreen videos/games stay covered and
            // open toolbars stay unoccluded instead of bouncing on every cross-screen click.
            let fallback_reason = if snap.monitor != monitor && !snap.shell && snap.visible && !snap.cloaked {
                DecisionReason::OtherMonitor
            } else {
                DecisionReason::Desktop
            };
            match window_observer::capture_top_on_monitor(monitor) {
                Some(mon_snap) => snap = mon_snap,
                None => {
                    diag.foreground_app = snap.process_name.clone();
                    diag.window_title = snap.title.chars().take(96).collect();
                    diag.window_class_name = snap.class_name.clone();
                    diag.frame = Some(snap.frame);
                    diag.foreground_dpi = snap.dpi;
                    self.reveal.ctx = None;
                    return Decision::new(Placement::DEFAULT, fallback_reason);
                }
            }
        }
        diag.foreground_app = snap.process_name.clone();
        diag.window_title = snap.title.chars().take(96).collect();
        diag.window_class_name = snap.class_name.clone();
        diag.frame = Some(snap.frame);
        diag.foreground_dpi = snap.dpi;
        if std::mem::take(&mut self.recenter_pending) {
            self.center_hold = Some(snap.pid).filter(|pid| *pid != 0);
        }

        let class = classify(&WindowFacts {
            frame: snap.frame,
            window_rect: snap.window_rect,
            monitor: snap.monitor,
            work_area: snap.work_area,
            minimized: snap.minimized,
            zoomed: snap.zoomed,
            has_caption: snap.has_caption,
            d3d_fullscreen: snap.d3d_fullscreen,
            presentation_mode: snap.presentation_mode,
        });
        diag.window_state = Some(class);
        let profile = match_profile(&smart.app_profiles, &snap.process_name);
        let kind = profile.map(|p| p.kind).unwrap_or(SmartAppKind::Generic);
        diag.profile = profile.map(|p| p.name.clone());
        diag.app_kind = Some(kind);

        if class == WindowClass::Minimized {
            self.reveal.ctx = None;
            return Decision::new(Placement::DEFAULT, DecisionReason::Desktop);
        }

        if class.is_fullscreen() {
            let behavior = profile
                .and_then(|p| p.fullscreen_behavior)
                .unwrap_or(smart.fullscreen_behavior);
            let reveal_ok = behavior == SmartFullscreenBehavior::AutoHide
                && edge_reveal_allowed(smart.reveal_on_top_edge, kind, class);
            if reveal_ok {
                let half = compact_size.0 / 2 + px(140.0);
                let zone = compact_size.1 + top - monitor.top + px(90.0);
                let ctx_now = (monitor, default_center_x, half, zone);
                if self.reveal.ctx != Some(ctx_now) {
                    self.reveal = Reveal {
                        ctx: Some(ctx_now),
                        ..Reveal::default()
                    };
                }
            } else {
                self.reveal = Reveal::default();
            }
            return decide_fullscreen(&FullscreenInput {
                kind,
                class,
                behavior,
                edge_reveal: self.reveal.active,
                pinned_always_visible: config.pinned_media.pin_activity_enabled
                    && config.pinned_media.always_visible
                    && config.pinned_media.pin.is_some(),
            });
        }
        self.reveal = Reveal::default();

        // "Recenter" pins the default spot for the app in front until another app takes over.
        match self.center_hold {
            Some(pid) if pid == snap.pid => {
                return Decision::new(Placement::DEFAULT, DecisionReason::ManualCenter);
            }
            Some(_) => self.center_hold = None,
            None => {}
        }

        if !smart.occlusion_awareness {
            return Decision::new(Placement::DEFAULT, DecisionReason::OcclusionOff);
        }

        let fallback = profile
            .and_then(|p| p.collision_fallback)
            .unwrap_or(smart.collision_fallback);
        let candidates = build_candidates(
            &geo,
            &CandidateOptions {
                fallback,
                allow_left: smart.allow_left,
                allow_right: smart.allow_right,
            },
        );
        let spacing = px(f64::from(smart.safe_spacing_dip.min(48)));
        let band = candidates
            .iter()
            .fold(Rect::default(), |acc, c| acc.union(&c.rect))
            .inflate(spacing);
        diag.band = Some(band);
        let th = thresholds(smart.sensitivity);
        diag.thresholds = Some(th);
        let current = self.stabilizer.current().placement;

        if !snap.frame.intersects(&band) {
            // The window is nowhere near the island: no UIA, no templates.
            diag.region_source = "none";
            let scored = score_candidates(&candidates, &[], spacing);
            let d = decide_windowed(&scored, &current, &th, fallback, smart.prefer_center);
            diag.candidates = scored;
            return d;
        }

        let fg_scale = snap.scale();
        let mut regions = Vec::new();
        let mut source = "profile";
        if smart.use_ui_automation {
            if let Some((uia_regions, uia_diag)) = self.uia_regions(&snap, band, forced) {
                diag.uia = Some(uia_diag);
                if !uia_regions.is_empty() {
                    regions = uia_regions;
                    source = "ui_automation";
                }
            }
        }
        if regions.is_empty() {
            regions = template_regions(kind, snap.frame, fg_scale);
            if kind == SmartAppKind::Generic {
                source = "generic";
            }
        }
        regions.extend(manual_regions(
            &smart.protected_regions,
            &snap.process_name,
            snap.frame,
            fg_scale,
        ));
        // Only what can touch a candidate matters.
        regions.retain(|r| r.rect.intersects(&band));
        let scored = score_candidates(&candidates, &regions, spacing);
        let d = decide_windowed(&scored, &current, &th, fallback, smart.prefer_center);
        diag.region_source = source;
        diag.regions = regions;
        diag.candidates = scored;
        d
    }

    /// UIA regions for the foreground window, cached per window/frame/band.
    fn uia_regions(
        &mut self,
        snap: &ForegroundSnapshot,
        band: Rect,
        forced: bool,
    ) -> Option<(Vec<ProtectedRegion>, UiaDiagnostics)> {
        if let Some(c) = &self.uia_cache {
            let fresh = c.at.elapsed() < UIA_TTL || forced;
            if c.hwnd == snap.hwnd && c.frame == snap.frame && c.band == band && fresh {
                let mut d = c.diag.clone();
                d.cached = true;
                return Some((c.regions.clone(), d));
            }
        }
        if forced
            || self.uia_unavailable
            || window_observer::is_foreground_moving_or_resizing()
            || crate::platform::win32::Win32Platform::is_left_mouse_button_down()
        {
            return None;
        }
        if self.uia.is_none() {
            self.uia = UiaProbe::new();
            if self.uia.is_none() {
                self.uia_unavailable = true;
                tracing::warn!(
                    "smart-island: UI Automation unavailable; using app-profile templates"
                );
                return None;
            }
        }
        let probe = self.uia.as_ref()?;
        let result = probe.probe(snap.hwnd, band, ProbeBudget::default());
        if !result.ok {
            return None;
        }
        let scale = snap.scale();
        let regions: Vec<ProtectedRegion> = result
            .elements
            .iter()
            .filter_map(|(control, rect)| uia_region(*control, *rect, snap.frame, scale))
            .collect();
        let diag = UiaDiagnostics {
            cached: false,
            nodes: result.nodes,
            expansions: result.expansions,
            elapsed_ms: result.elapsed_ms,
            truncated: result.truncated,
            elements: regions.len() as u32,
        };
        self.uia_cache = Some(UiaCache {
            hwnd: snap.hwnd,
            frame: snap.frame,
            band,
            at: Instant::now(),
            regions: regions.clone(),
            diag: diag.clone(),
        });
        Some((regions, diag))
    }

    fn publish(&mut self, smart: &IslandSmartPositioning, diag: SmartIslandDiagnostics) {
        let applied = diag.applied;
        let prev = STATUS
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|s| (s.position, s.visibility, s.reason)));
        let changed = prev
            != Some((
                applied.placement.position,
                applied.placement.visibility,
                applied.reason,
            ));
        if smart.debug_diagnostics && changed {
            tracing::info!(
                "smart-island: app={} state={:?} profile={} source={} decision={:?}/{:?} reason={:?} held={:?} eval={:.1}ms",
                diag.foreground_app,
                diag.window_state,
                diag.profile.as_deref().unwrap_or("generic"),
                diag.region_source,
                applied.placement.position,
                applied.placement.visibility,
                applied.reason,
                diag.held,
                diag.eval_ms,
            );
        }
        let diagnostics = smart.debug_diagnostics.then_some(diag);
        if let Some(d) = &diagnostics {
            let _ = self.app.emit(SMART_DIAGNOSTICS_EVENT, d);
        }
        if let Ok(mut g) = STATUS.lock() {
            *g = Some(SmartIslandStatus {
                position: applied.placement.position,
                visibility: applied.placement.visibility,
                reason: applied.reason,
                diagnostics,
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::liquid_glass::SmartCollisionFallback;

    #[test]
    fn compact_size_is_smaller_than_resting_island() {
        let (w, h, _) = IslandWindowManager::dimensions_for_mode(DynamicIslandMode::Compact);
        assert!(f64::from(COMPACT_SIZE_DIP.0) < w && f64::from(COMPACT_SIZE_DIP.1) < h);
    }

    #[test]
    fn active_requires_island_open_and_feature_enabled() {
        let mut c = DynamicIslandConfig::default();
        c.overlay_window_open = true;
        assert!(is_active(&c));
        c.smart_positioning.enabled = false;
        assert!(!is_active(&c));
        c.smart_positioning.enabled = true;
        c.overlay_window_open = false;
        assert!(!is_active(&c));
    }

    #[test]
    fn old_configs_without_smart_section_get_defaults() {
        let mut v = serde_json::to_value(DynamicIslandConfig::default()).unwrap();
        v.as_object_mut().unwrap().remove("smart_positioning");
        let c: DynamicIslandConfig = serde_json::from_value(v).unwrap();
        assert!(c.smart_positioning.enabled);
        assert_eq!(
            c.smart_positioning.collision_fallback,
            SmartCollisionFallback::Reposition
        );
        assert!(
            !c.smart_positioning.debug_diagnostics,
            "diagnostics are off by default"
        );
    }

    #[test]
    fn partial_smart_section_keeps_defaults_for_missing_fields() {
        let mut v = serde_json::to_value(DynamicIslandConfig::default()).unwrap();
        v["smart_positioning"] = serde_json::json!({
            "enabled": false,
            "app_profiles": [{ "id": "custom", "process_names": ["Foo.EXE"] }],
            "protected_regions": [{ "id": "r" }],
        });
        let c: DynamicIslandConfig = serde_json::from_value(v).unwrap();
        let s = &c.smart_positioning;
        assert!(!s.enabled);
        assert!(s.use_ui_automation && s.occlusion_awareness);
        assert_eq!((s.debounce_ms, s.restore_delay_ms), (280, 650));
        let mut profiles = s.app_profiles.clone();
        super::super::profiles::normalize_profiles(&mut profiles);
        let custom = profiles.iter().find(|p| p.id == "custom").unwrap();
        assert!(!custom.builtin && custom.fullscreen_behavior.is_none());
        assert!(profiles.iter().any(|p| p.builtin), "built-ins are seeded");
        assert!(super::super::profiles::match_profile(&profiles, "foo.exe").is_some());
    }

    #[test]
    fn footprint_reports_are_sanitised() {
        // Non-finite or absurd sizes from the overlay must not reach the geometry maths.
        report_footprint(f64::NAN, 1e12, f64::INFINITY, false, false);
        let fp = *FOOTPRINT.lock().unwrap();
        assert_eq!((fp.width, fp.height, fp.compact_width), (0.0, 4000.0, 0.0));
        assert!(!fp.differs(&fp));
        assert!(fp.differs(&Footprint {
            compact_width: 300.0,
            ..fp
        }));
    }
}
