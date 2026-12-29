use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use chrono::Utc;
use tauri::{AppHandle, Manager};
use uuid::Uuid;

use crate::errors::{AppError, AppResult};
use crate::events::{emit_island_state, emit_workspace_updated};
use crate::models::liquid_glass::{
    DynamicIslandConfig, DynamicIslandMode, DynamicIslandState, IslandNotification,
    MediaSessionInfo,
};
use crate::platform::media_session::{
    get_pinned_target, monotonic_now_ms, set_browser_media_context, set_pinned_target,
    set_selected_session_id, MediaSessionPlatform,
};
use crate::models::liquid_glass::BrowserMediaContext;
use crate::platform::telemetry::TelemetryPlatform;
use crate::storage::database::Database;
use crate::windows::island_window::IslandWindowManager;

const SEEK_GRACE_WINDOW_MS: f64 = 1500.0;

#[derive(Debug, Clone)]
struct PendingSeekGuard {
    session_id: String,
    track_id: String,
    target_pos_s: f64,
    confirmed_at_ms: f64,
}

pub struct IslandService {
    state: Mutex<DynamicIslandState>,
    last_seek: Mutex<Option<PendingSeekGuard>>,
    suspended_mode: Mutex<Option<DynamicIslandMode>>,
    collapsed_media_track: Mutex<Option<(String, String)>>,
    snapshot_seq: AtomicU64,
}

/// Projects an authoritative media anchor forward to `now_ms` using its playback rate
/// when playing and its timeline is available. Prevents frozen timestamps (e.g. cached
/// `position_seconds` from 33s ago) from ever leaking across mode switches or remounts.
pub fn project_media_to_now(media: &MediaSessionInfo, now_ms: f64) -> MediaSessionInfo {
    let mut out = media.clone();
    if !out.has_session {
        return out;
    }
    let has_tl = out.timeline_available
        || out.duration_precise_seconds > 0.0
        || out.duration_seconds > 0
        || out.can_seek
        || out.position_seconds > 0.0;
    if !has_tl {
        out.timeline_available = false;
        out.position_seconds = 0.0;
        out.progress_seconds = 0;
        out.timestamp_ms = now_ms;
        return out;
    }
    out.timeline_available = true;
    if out.is_playing && out.timestamp_ms > 0.0 {
        let rate = if out.playback_rate.is_finite()
            && out.playback_rate > 0.05
            && out.playback_rate <= 4.0
        {
            out.playback_rate
        } else {
            1.0
        };
        let elapsed_s = ((now_ms - out.timestamp_ms).max(0.0)) / 1000.0;
        let mut pos = out.position_seconds + elapsed_s * rate;
        let dur = if out.duration_precise_seconds > 0.0 {
            out.duration_precise_seconds
        } else {
            out.duration_seconds as f64
        };
        if dur > 0.0 {
            pos = pos.clamp(0.0, dur);
        }
        out.position_seconds = pos;
        out.progress_seconds = pos.round().max(0.0) as u32;
    }
    out.timestamp_ms = now_ms;
    out
}

fn is_critical_severity(severity: &str) -> bool {
    matches!(
        severity.trim().to_ascii_lowercase().as_str(),
        "critical" | "urgent"
    )
}

fn apply_push_notification(
    guard: &mut DynamicIslandState,
    suspended_mode: &mut Option<DynamicIslandMode>,
    notification: IslandNotification,
) {
    let critical = is_critical_severity(&notification.severity);
    let user_interacting_panel = matches!(
        guard.mode,
        DynamicIslandMode::Expanded | DynamicIslandMode::Interactive
    );

    if user_interacting_panel && !critical {
        // Non-critical notifications must not interrupt active user-expanded panels;
        // queue them cleanly so the user can see/handle them once finished.
        if guard.active_notification.is_none() {
            guard.active_notification = Some(notification);
        } else {
            if guard.notification_queue.len() >= 4 {
                guard.notification_queue.remove(0);
            }
            guard.notification_queue.push(notification);
        }
        return;
    }

    if guard.mode != DynamicIslandMode::Notification && suspended_mode.is_none() {
        *suspended_mode = Some(guard.mode);
    }

    if let Some(prev) = guard.active_notification.take() {
        if guard.notification_queue.len() >= 4 {
            guard.notification_queue.remove(0);
        }
        guard.notification_queue.push(prev);
    }
    guard.active_notification = Some(notification);
    guard.mode = DynamicIslandMode::Notification;
}

fn apply_dismiss_notification(
    guard: &mut DynamicIslandState,
    suspended_mode: &mut Option<DynamicIslandMode>,
    notification_id: Option<String>,
) {
    match notification_id {
        Some(id) => {
            if guard
                .active_notification
                .as_ref()
                .map(|n| n.id == id)
                .unwrap_or(false)
            {
                guard.active_notification = guard.notification_queue.pop();
            } else {
                guard.notification_queue.retain(|n| n.id != id);
            }
        }
        None => {
            guard.active_notification = guard.notification_queue.pop();
        }
    }
    if guard.active_notification.is_none() && guard.mode == DynamicIslandMode::Notification {
        let restored = suspended_mode.take();
        guard.mode = match restored {
            Some(DynamicIslandMode::Expanded) => DynamicIslandMode::Expanded,
            Some(DynamicIslandMode::Interactive) => DynamicIslandMode::Interactive,
            _ => {
                if guard.media.has_session
                    && guard.media.is_playing
                    && guard.config.auto_activity_switching
                    && guard.media.pinned_session_available != Some(false)
                {
                    DynamicIslandMode::Media
                } else {
                    DynamicIslandMode::Compact
                }
            }
        };
    }
}

/// Mirrors the persisted pin into the media-session selector. Returns true when it changed.
fn apply_media_pin(config: &DynamicIslandConfig) -> bool {
    let next = if config.pinned_media.pin_activity_enabled {
        config
            .pinned_media
            .pin
            .as_ref()
            .map(|p| (p.session_id.clone(), p.source_app_id.clone()))
    } else {
        None
    };
    if get_pinned_target() == next {
        return false;
    }
    set_pinned_target(next);
    true
}

impl IslandService {
    pub fn new(mut initial_config: DynamicIslandConfig) -> Self {
        crate::services::smart_island::profiles::normalize_profiles(
            &mut initial_config.smart_positioning.app_profiles,
        );
        let mut initial = DynamicIslandState::default();
        apply_media_pin(&initial_config);
        initial.config = initial_config;
        initial.telemetry = TelemetryPlatform::sample_telemetry();
        Self {
            state: Mutex::new(initial),
            last_seek: Mutex::new(None),
            suspended_mode: Mutex::new(None),
            collapsed_media_track: Mutex::new(None),
            snapshot_seq: AtomicU64::new(0),
        }
    }

    fn lock_state(&self) -> AppResult<std::sync::MutexGuard<'_, DynamicIslandState>> {
        self.state
            .lock()
            .map_err(|e| AppError::Internal(format!("Island state mutex poisoned: {e}")))
    }

    fn project_state(&self, state: &DynamicIslandState) -> DynamicIslandState {
        let mut next = state.clone();
        next.media = project_media_to_now(&state.media, monotonic_now_ms());
        next.media.snapshot_seq = self.snapshot_seq.fetch_add(1, Ordering::Relaxed) + 1;
        next
    }

    /// Fast in-memory snapshot of `(config, mode)` without polling WinRT media or telemetry.
    pub fn cached_config_and_mode(&self) -> AppResult<(DynamicIslandConfig, DynamicIslandMode)> {
        let guard = self.lock_state()?;
        Ok((guard.config.clone(), guard.mode))
    }

    /// Active `(active_session_id, is_playing)` hint for adaptive GSMTC watcher waits.
    pub fn active_media_watch_hint(&self) -> (String, bool) {
        self.lock_state()
            .map(|g| (g.media.active_session_id.clone(), g.media.is_playing))
            .unwrap_or_default()
    }

    /// The playing track, when sharp cover lookups are allowed and it is still `track_id`.
    pub fn media_for_hires_artwork(&self, track_id: &str) -> Option<MediaSessionInfo> {
        let guard = self.lock_state().ok()?;
        (guard.config.hires_artwork_enabled && guard.media.has_session && guard.media.track_id == track_id)
            .then(|| guard.media.clone())
    }

    pub fn snapshot(&self) -> AppResult<DynamicIslandState> {
        let mut guard = self.lock_state()?;
        guard.telemetry = TelemetryPlatform::sample_telemetry();
        if !guard.media.has_session {
            let gsmtc = MediaSessionPlatform::read_active_session();
            if gsmtc.has_session {
                guard.media = gsmtc;
            }
        }
        Ok(self.project_state(&guard))
    }

    pub fn sync_gsmtc_if_changed(&self, app: &AppHandle) -> AppResult<()> {
        let gsmtc = MediaSessionPlatform::read_active_session();
        self.sync_effective_media(app, gsmtc)
    }

    /// Combines external Windows GSMTC observation with WinTheme's internal Queue Player so
    /// switching between local playback and external apps (Spotify, browsers, etc.) stays unified.
    pub fn sync_gsmtc_with_queue(
        &self,
        app: &AppHandle,
        queue: &crate::services::queue_service::QueueService,
    ) -> AppResult<()> {
        let mut gsmtc = MediaSessionPlatform::read_active_session();
        let selected = crate::platform::media_session::get_selected_session_id();
        let effective = if let Some(mut internal) = queue.as_island_media_overlay(selected.as_deref()) {
            let mut sessions = gsmtc.sessions;
            if let Some(summary) = queue.session_summary() {
                if !sessions.iter().any(|s| s.session_id == summary.session_id) {
                    sessions.insert(0, summary);
                }
            }
            internal.sessions = sessions;
            if !internal.is_playing {
                queue.observe_gsmtc(app, &MediaSessionInfo::default());
            }
            internal
        } else {
            queue.observe_gsmtc(app, &gsmtc);
            if let Some(summary) = queue.session_summary() {
                if !gsmtc.sessions.iter().any(|s| s.session_id == summary.session_id) {
                    gsmtc.sessions.push(summary);
                }
            }
            gsmtc
        };
        self.sync_effective_media(app, effective)
    }

    fn sync_effective_media(&self, app: &AppHandle, mut gsmtc: MediaSessionInfo) -> AppResult<()> {
        // Respect recently confirmed seek targets briefly so slow Chromium GSMTC flushes do not
        // snap the timeline backward before the player updates LastUpdatedTime/Position.
        if gsmtc.has_session {
            if let Ok(mut seek_guard) = self.last_seek.lock() {
                if let Some(pending) = seek_guard.as_ref() {
                    let same_track = pending.session_id == gsmtc.active_session_id
                        && pending.track_id == gsmtc.track_id;
                    let age_ms = (gsmtc.timestamp_ms - pending.confirmed_at_ms).max(0.0);
                    if !same_track || age_ms > SEEK_GRACE_WINDOW_MS {
                        *seek_guard = None;
                    } else {
                        let expected = if gsmtc.is_playing {
                            pending.target_pos_s + (age_ms / 1000.0) * gsmtc.playback_rate
                        } else {
                            pending.target_pos_s
                        };
                        if (gsmtc.position_seconds - expected).abs() <= 1.5 {
                            *seek_guard = None;
                        } else {
                            let dur = gsmtc.duration_precise_seconds;
                            let clamped = if dur > 0.0 {
                                expected.clamp(0.0, dur)
                            } else {
                                expected.max(0.0)
                            };
                            gsmtc.position_seconds = clamped;
                            gsmtc.progress_seconds = clamped.round().max(0.0) as u32;
                            gsmtc.position_updated_ms = gsmtc.timestamp_ms;
                        }
                    }
                }
            }
        }

        let changed = {
            let mut guard = self.lock_state()?;
            if gsmtc.has_session {
                let metadata_changed = !guard.media.has_session
                    || guard.media.active_session_id != gsmtc.active_session_id
                    || guard.media.track_id != gsmtc.track_id
                    || guard.media.is_playing != gsmtc.is_playing
                    || guard.media.playback_type_hint != gsmtc.playback_type_hint
                    || guard.media.timeline_available != gsmtc.timeline_available
                    || guard.media.shuffle_active != gsmtc.shuffle_active
                    || guard.media.repeat_mode != gsmtc.repeat_mode
                    || guard.media.can_shuffle != gsmtc.can_shuffle
                    || guard.media.can_repeat != gsmtc.can_repeat
                    || guard.media.sessions != gsmtc.sessions
                    || guard.media.browser_context != gsmtc.browser_context
                    || guard.media.site_id != gsmtc.site_id
                    || guard.media.site_icon_data_url != gsmtc.site_icon_data_url
                    || guard.media.artwork_is_browser_fallback != gsmtc.artwork_is_browser_fallback
                    || guard.media.artwork_data_url != gsmtc.artwork_data_url
                    || guard.media.pinned_session_available != gsmtc.pinned_session_available
                    || (guard.media.playback_rate - gsmtc.playback_rate).abs() > 0.01
                    || (guard.media.duration_precise_seconds - gsmtc.duration_precise_seconds).abs() > 0.5;

                // Estimate where the frontend timeline expects playback to be right now.
                let predicted = project_media_to_now(&guard.media, gsmtc.timestamp_ms);
                let timeline_drifted =
                    (predicted.position_seconds - gsmtc.position_seconds).abs() >= 0.35;

                if metadata_changed || timeline_drifted {
                    let next_key = (
                        gsmtc.active_session_id.clone(),
                        gsmtc.track_id.clone(),
                    );
                    let suppressed_by_collapse = self
                        .collapsed_media_track
                        .lock()
                        .ok()
                        .and_then(|mut c| {
                            if let Some(prev_key) = c.as_ref() {
                                if *prev_key == next_key {
                                    return Some(true);
                                }
                                *c = None;
                            }
                            None
                        })
                        .unwrap_or(false);

                    guard.media = gsmtc;
                    // A pinned session that disappeared is never replaced by auto-expanding another
                    // app's player; the island shows the pinned-unavailable state instead.
                    if !suppressed_by_collapse
                        && guard.media.is_playing
                        && guard.config.auto_activity_switching
                        && guard.mode == DynamicIslandMode::Compact
                        && guard.media.pinned_session_available != Some(false)
                    {
                        guard.mode = DynamicIslandMode::Media;
                    }
                    Some(self.project_state(&guard))
                } else {
                    None
                }
            } else if guard.media.has_session {
                if let Ok(mut c) = self.collapsed_media_track.lock() {
                    *c = None;
                }
                guard.media = MediaSessionInfo::default();
                if guard.mode == DynamicIslandMode::Media {
                    guard.mode = DynamicIslandMode::Compact;
                }
                Some(self.project_state(&guard))
            } else {
                None
            }
        };
        if let Some(next) = changed {
            if next.config.enabled && next.config.overlay_window_open {
                let _ = IslandWindowManager::open_or_update(app, &next.config, next.mode);
            }
            emit_island_state(app, &next);
        }
        Ok(())
    }

    pub fn confirm_seek(&self, app: &AppHandle, confirmed_pos_s: f64) -> AppResult<DynamicIslandState> {
        let now_ms = monotonic_now_ms();
        let next = {
            let mut guard = self.lock_state()?;
            let dur = guard.media.duration_precise_seconds;
            let clamped = if dur > 0.0 {
                confirmed_pos_s.clamp(0.0, dur)
            } else {
                confirmed_pos_s.max(0.0)
            };
            guard.media.position_seconds = clamped;
            guard.media.progress_seconds = clamped.round().max(0.0) as u32;
            guard.media.position_updated_ms = now_ms;
            guard.media.timestamp_ms = now_ms;
            if let Ok(mut seek_guard) = self.last_seek.lock() {
                *seek_guard = Some(PendingSeekGuard {
                    session_id: guard.media.active_session_id.clone(),
                    track_id: guard.media.track_id.clone(),
                    target_pos_s: clamped,
                    confirmed_at_ms: now_ms,
                });
            }
            self.project_state(&guard)
        };
        emit_island_state(app, &next);
        Ok(next)
    }

    pub fn set_mode(&self, app: &AppHandle, mode: DynamicIslandMode) -> AppResult<DynamicIslandState> {
        let next = {
            let mut guard = self.lock_state()?;
            if let Ok(mut sup) = self.suspended_mode.lock() {
                if mode != DynamicIslandMode::Notification {
                    *sup = None;
                }
            }
            if let Ok(mut col) = self.collapsed_media_track.lock() {
                if mode == DynamicIslandMode::Compact && guard.media.has_session {
                    *col = Some((
                        guard.media.active_session_id.clone(),
                        guard.media.track_id.clone(),
                    ));
                } else if mode == DynamicIslandMode::Media || mode == DynamicIslandMode::Expanded {
                    *col = None;
                }
            }
            guard.mode = mode;
            guard.telemetry = TelemetryPlatform::sample_telemetry();
            self.project_state(&guard)
        };
        if next.config.enabled && next.config.overlay_window_open {
            IslandWindowManager::open_or_update(app, &next.config, next.mode)?;
        }
        emit_island_state(app, &next);
        Ok(next)
    }

    pub fn update_config(
        &self,
        app: &AppHandle,
        db: &Database,
        mut config: DynamicIslandConfig,
    ) -> AppResult<DynamicIslandState> {
        crate::services::smart_island::profiles::normalize_profiles(&mut config.smart_positioning.app_profiles);
        let smart_active = crate::services::smart_island::is_active(&config);
        let pin_changed = apply_media_pin(&config);
        let (next, was_active) = {
            let mut guard = self.lock_state()?;
            let prev_active = guard.config.enabled && guard.config.overlay_window_open;
            guard.config = config.clone();
            if pin_changed {
                // Re-select immediately so the pinned session (or its absence) shows at once.
                let gsmtc = MediaSessionPlatform::read_active_session();
                if gsmtc.has_session || gsmtc.pinned_session_available.is_some() {
                    guard.media = gsmtc;
                } else {
                    guard.media.pinned_session_available = None;
                }
            }
            (self.project_state(&guard), prev_active)
        };

        // Drive the overlay window immediately so tray/button toggles have zero SQLite latency.
        if config.overlay_window_open && config.enabled {
            IslandWindowManager::cancel_temporary();
            if !was_active || (!config.respect_fullscreen && !smart_active) {
                let _ = IslandWindowManager::set_fullscreen_suppressed(app, false);
            }
            if !config.follow_active_monitor {
                let _ = IslandWindowManager::set_active_monitor_override(
                    app,
                    &config,
                    next.mode,
                    None,
                );
            }
            IslandWindowManager::open_or_update(app, &config, next.mode)?;
        } else {
            // Plays the exit (the entrance backwards) before the window parks cleanly.
            IslandWindowManager::close_animated(app)?;
        }

        emit_island_state(app, &next);
        crate::services::smart_island::notify(true);

        // Persist only the island section (read-modify-write under one lock, so a concurrent
        // lighting patch is never overwritten), then tell every window.
        let saved = db.update_liquid_glass_workspace(|ws| {
            ws.island = config;
            Ok(())
        })?;
        emit_workspace_updated(app, &saved);
        Ok(next)
    }

    /// Synchronizes active-monitor tracking (moving the island to whichever display currently has
    /// focus when `follow_active_monitor` is enabled) and hides/restores the overlay when a
    /// fullscreen window covers that monitor and `respect_fullscreen` is enabled.
    pub fn sync_fullscreen_suppression(&self, app: &AppHandle) -> AppResult<()> {
        let (config, mode) = {
            let guard = self.lock_state()?;
            (guard.config.clone(), guard.mode)
        };
        let active = config.enabled && config.overlay_window_open;

        if !active || !config.follow_active_monitor {
            let _ = IslandWindowManager::set_active_monitor_override(app, &config, mode, None);
        } else {
            let overlay_hwnd = app
                .get_webview_window(crate::windows::island_window::DYNAMIC_ISLAND_LABEL)
                .and_then(|w| w.hwnd().ok())
                .map(|h| h.0 as isize)
                .unwrap_or(0);
            let rects = crate::platform::displays::DisplayPlatform::enumerate_monitor_full_rects();
            if let Some(idx) =
                crate::platform::win32::Win32Platform::active_foreground_monitor_index(
                    &rects,
                    overlay_hwnd,
                )
            {
                let _ = IslandWindowManager::set_active_monitor_override(
                    app,
                    &config,
                    mode,
                    Some(idx),
                );
            }
        }

        // Smart Island owns placement and fullscreen auto-hide while it is on.
        if crate::services::smart_island::is_active(&config) {
            return Ok(());
        }

        // Our own fullscreen player is in front: keep the island out of its way (the foreground
        // check below ignores our own windows, so say it explicitly). Once the user switches to
        // another app the player is behind it and the island comes back.
        if crate::windows::media_fullscreen::is_in_front(app) {
            return IslandWindowManager::set_fullscreen_suppressed(app, true);
        }
        if !active || !config.respect_fullscreen {
            IslandWindowManager::set_fullscreen_suppressed(app, false)?;
            if active {
                IslandWindowManager::ensure_visible_topmost(app);
            }
            return Ok(());
        }

        let effective_index = IslandWindowManager::effective_monitor_index(&config);
        let Some(mon_rect) =
            crate::platform::displays::DisplayPlatform::monitor_full_rect(effective_index)
        else {
            return Ok(());
        };
        let fullscreen =
            crate::platform::win32::Win32Platform::is_foreground_fullscreen_on_monitor(mon_rect);
        IslandWindowManager::set_fullscreen_suppressed_animated(app, fullscreen)?;
        if !fullscreen {
            IslandWindowManager::ensure_visible_topmost(app);
        }
        Ok(())
    }

    pub fn push_notification(
        &self,
        app: &AppHandle,
        title: String,
        body: String,
        app_name: String,
        severity: String,
    ) -> AppResult<DynamicIslandState> {
        let notification = IslandNotification {
            id: Uuid::new_v4().to_string(),
            title,
            body,
            app_name,
            severity,
            timestamp: Utc::now().to_rfc3339(),
            application_id: None,
            icon_uri: None,
        };
        self.push_notification_record(app, notification)
    }

    pub fn push_notification_record(
        &self,
        app: &AppHandle,
        notification: IslandNotification,
    ) -> AppResult<DynamicIslandState> {
        let next = {
            let mut guard = self.lock_state()?;
            let mut sup = self
                .suspended_mode
                .lock()
                .map_err(|e| AppError::Internal(format!("Suspended mode mutex poisoned: {e}")))?;
            apply_push_notification(&mut guard, &mut sup, notification);
            self.project_state(&guard)
        };
        if next.config.enabled && next.config.overlay_window_open {
            IslandWindowManager::open_or_update(app, &next.config, next.mode)?;
        }
        emit_island_state(app, &next);
        Ok(next)
    }

    pub fn dismiss_notification(
        &self,
        app: &AppHandle,
        notification_id: Option<String>,
    ) -> AppResult<DynamicIslandState> {
        self.dismiss_notification_with_options(app, notification_id, false)
    }

    pub fn dismiss_notification_with_options(
        &self,
        app: &AppHandle,
        notification_id: Option<String>,
        collapse_to_compact: bool,
    ) -> AppResult<DynamicIslandState> {
        let next = {
            let mut guard = self.lock_state()?;
            let mut sup = self
                .suspended_mode
                .lock()
                .map_err(|e| AppError::Internal(format!("Suspended mode mutex poisoned: {e}")))?;
            apply_dismiss_notification(&mut guard, &mut sup, notification_id);
            if collapse_to_compact && guard.active_notification.is_none() {
                *sup = None;
                guard.mode = DynamicIslandMode::Compact;
                if let Ok(mut col) = self.collapsed_media_track.lock() {
                    if guard.media.has_session {
                        *col = Some((
                            guard.media.active_session_id.clone(),
                            guard.media.track_id.clone(),
                        ));
                    }
                }
            }
            self.project_state(&guard)
        };
        if next.config.enabled && next.config.overlay_window_open {
            let _ = IslandWindowManager::open_or_update(app, &next.config, next.mode);
        }
        emit_island_state(app, &next);
        Ok(next)
    }

    pub fn update_media(
        &self,
        app: &AppHandle,
        mut media: MediaSessionInfo,
    ) -> AppResult<DynamicIslandState> {
        let now_ms = monotonic_now_ms();
        if media.timestamp_ms <= 0.0 {
            media.timestamp_ms = now_ms;
        }
        if media.position_updated_ms <= 0.0 {
            media.position_updated_ms = now_ms;
        }
        let next = {
            let mut guard = self.lock_state()?;
            guard.media = media;
            if guard.media.is_playing && guard.mode == DynamicIslandMode::Compact {
                guard.mode = DynamicIslandMode::Media;
            }
            self.project_state(&guard)
        };
        if next.config.enabled && next.config.overlay_window_open {
            let _ = IslandWindowManager::open_or_update(app, &next.config, next.mode);
        }
        emit_island_state(app, &next);
        Ok(next)
    }

    pub fn select_session(
        &self,
        app: &AppHandle,
        session_id: Option<String>,
    ) -> AppResult<DynamicIslandState> {
        set_selected_session_id(session_id);
        let gsmtc = MediaSessionPlatform::read_active_session();
        let next = {
            let mut guard = self.lock_state()?;
            guard.telemetry = TelemetryPlatform::sample_telemetry();
            if gsmtc.has_session {
                guard.media = gsmtc;
            }
            self.project_state(&guard)
        };
        emit_island_state(app, &next);
        Ok(next)
    }

    pub fn update_browser_context(
        &self,
        app: &AppHandle,
        ctx: Option<BrowserMediaContext>,
    ) -> AppResult<DynamicIslandState> {
        set_browser_media_context(ctx);
        let gsmtc = MediaSessionPlatform::read_active_session();
        let next = {
            let mut guard = self.lock_state()?;
            if gsmtc.has_session {
                guard.media = gsmtc;
            } else {
                guard.media.browser_context = None;
            }
            self.project_state(&guard)
        };
        emit_island_state(app, &next);
        Ok(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_notif(id: &str) -> IslandNotification {
        IslandNotification {
            id: id.to_string(),
            title: format!("Title {id}"),
            body: "Body".to_string(),
            app_name: "WinTheme".to_string(),
            severity: "info".to_string(),
            timestamp: "2026-12-06T12:00:00Z".to_string(),
            application_id: None,
            icon_uri: None,
        }
    }

    #[test]
    fn notification_queue_pushes_promotes_and_restores_mode() {
        let mut state = DynamicIslandState::default();
        let mut suspended = None;
        state.media.has_session = true;
        state.media.is_playing = true;
        state.config.auto_activity_switching = true;

        apply_push_notification(&mut state, &mut suspended, sample_notif("n1"));
        apply_push_notification(&mut state, &mut suspended, sample_notif("n2"));
        assert_eq!(state.mode, DynamicIslandMode::Notification);
        assert_eq!(state.active_notification.as_ref().unwrap().id, "n2");
        assert_eq!(state.notification_queue.len(), 1);
        assert_eq!(state.notification_queue[0].id, "n1");

        apply_dismiss_notification(&mut state, &mut suspended, Some("n2".to_string()));
        assert_eq!(state.active_notification.as_ref().unwrap().id, "n1");
        assert!(state.notification_queue.is_empty());

        apply_dismiss_notification(&mut state, &mut suspended, Some("n1".to_string()));
        assert!(state.active_notification.is_none());
        assert_eq!(state.mode, DynamicIslandMode::Media);
    }

    #[test]
    fn non_critical_notification_does_not_interrupt_expanded_while_critical_restores_it() {
        let mut state = DynamicIslandState::default();
        let mut suspended = None;
        state.mode = DynamicIslandMode::Expanded;

        apply_push_notification(&mut state, &mut suspended, sample_notif("info-1"));
        assert_eq!(state.mode, DynamicIslandMode::Expanded);
        assert_eq!(state.active_notification.as_ref().unwrap().id, "info-1");
        assert_eq!(suspended, None);

        let mut crit = sample_notif("crit-1");
        crit.severity = "critical".to_string();
        apply_push_notification(&mut state, &mut suspended, crit);
        assert_eq!(state.mode, DynamicIslandMode::Notification);
        assert_eq!(state.active_notification.as_ref().unwrap().id, "crit-1");
        assert_eq!(suspended, Some(DynamicIslandMode::Expanded));

        apply_dismiss_notification(&mut state, &mut suspended, Some("crit-1".to_string()));
        // info-1 was queued under active_notification before crit-1 pushed it to queue
        assert_eq!(state.active_notification.as_ref().unwrap().id, "info-1");
        apply_dismiss_notification(&mut state, &mut suspended, Some("info-1".to_string()));
        assert!(state.active_notification.is_none());
        assert_eq!(state.mode, DynamicIslandMode::Expanded);
    }

    #[test]
    fn project_media_to_now_advances_stale_anchor_and_respects_pause_and_bounds() {
        let media = MediaSessionInfo {
            has_session: true,
            is_playing: true,
            timeline_available: true,
            position_seconds: 16.0,
            progress_seconds: 16,
            duration_precise_seconds: 301.0,
            duration_seconds: 301,
            playback_rate: 1.0,
            timestamp_ms: 10_000.0,
            ..MediaSessionInfo::default()
        };

        // Reproduces 33s gap cleanly: 16s at t=10s -> 49s at t=43s
        let projected = project_media_to_now(&media, 43_000.0);
        assert!((projected.position_seconds - 49.0).abs() < 1e-6);
        assert_eq!(projected.progress_seconds, 49);
        assert!((projected.timestamp_ms - 43_000.0).abs() < 1e-6);

        // Paused track stays frozen even if 33s passed
        let paused_media = MediaSessionInfo {
            is_playing: false,
            is_paused: true,
            ..media.clone()
        };
        let paused_proj = project_media_to_now(&paused_media, 43_000.0);
        assert!((paused_proj.position_seconds - 16.0).abs() < 1e-6);

        // Exceeding duration clamps at track end
        let clamped = project_media_to_now(&media, 999_000.0);
        assert!((clamped.position_seconds - 301.0).abs() < 1e-6);
    }
}
