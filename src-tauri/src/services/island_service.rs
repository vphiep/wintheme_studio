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
use crate::platform::media_session::{set_browser_media_context, set_selected_session_id, MediaSessionPlatform};
use crate::models::liquid_glass::BrowserMediaContext;
use crate::platform::telemetry::TelemetryPlatform;
use crate::storage::database::Database;
use crate::windows::island_window::IslandWindowManager;

pub struct IslandService {
    state: Mutex<DynamicIslandState>,
}

fn apply_push_notification(guard: &mut DynamicIslandState, notification: IslandNotification) {
    if let Some(prev) = guard.active_notification.take() {
        if guard.notification_queue.len() >= 4 {
            guard.notification_queue.remove(0);
        }
        guard.notification_queue.push(prev);
    }
    guard.active_notification = Some(notification);
    guard.mode = DynamicIslandMode::Notification;
}

fn apply_dismiss_notification(guard: &mut DynamicIslandState, notification_id: Option<String>) {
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
        guard.mode = if guard.media.has_session
            && guard.media.is_playing
            && guard.config.auto_activity_switching
        {
            DynamicIslandMode::Media
        } else {
            DynamicIslandMode::Compact
        };
    }
}

impl IslandService {
    pub fn new(initial_config: DynamicIslandConfig) -> Self {
        let mut initial = DynamicIslandState::default();
        initial.config = initial_config;
        initial.telemetry = TelemetryPlatform::sample_telemetry();
        Self {
            state: Mutex::new(initial),
        }
    }

    fn lock_state(&self) -> AppResult<std::sync::MutexGuard<'_, DynamicIslandState>> {
        self.state
            .lock()
            .map_err(|e| AppError::Internal(format!("Island state mutex poisoned: {e}")))
    }

    /// Fast in-memory snapshot of `(config, mode)` without polling WinRT media or telemetry.
    pub fn cached_config_and_mode(&self) -> AppResult<(DynamicIslandConfig, DynamicIslandMode)> {
        let guard = self.lock_state()?;
        Ok((guard.config.clone(), guard.mode))
    }

    pub fn snapshot(&self) -> AppResult<DynamicIslandState> {
        let mut guard = self.lock_state()?;
        guard.telemetry = TelemetryPlatform::sample_telemetry();
        let gsmtc = MediaSessionPlatform::read_active_session();
        if gsmtc.has_session {
            guard.media = gsmtc;
        }
        Ok(guard.clone())
    }

    pub fn sync_gsmtc_if_changed(&self, app: &AppHandle) -> AppResult<()> {
        let gsmtc = MediaSessionPlatform::read_active_session();
        let changed = {
            let mut guard = self.lock_state()?;
            if gsmtc.has_session {
                let metadata_changed = !guard.media.has_session
                    || guard.media.track_id != gsmtc.track_id
                    || guard.media.is_playing != gsmtc.is_playing
                    || guard.media.playback_type_hint != gsmtc.playback_type_hint
                    || guard.media.shuffle_active != gsmtc.shuffle_active
                    || guard.media.repeat_mode != gsmtc.repeat_mode
                    || guard.media.can_shuffle != gsmtc.can_shuffle
                    || guard.media.can_repeat != gsmtc.can_repeat
                    || guard.media.sessions != gsmtc.sessions
                    || guard.media.browser_context != gsmtc.browser_context
                    || (guard.media.playback_rate - gsmtc.playback_rate).abs() > 0.01
                    || (guard.media.duration_precise_seconds - gsmtc.duration_precise_seconds).abs() > 0.5;

                // Estimate where the frontend timeline expects playback to be right now.
                let elapsed_s = ((gsmtc.timestamp_ms - guard.media.timestamp_ms).max(0.0)) / 1000.0;
                let predicted_pos = if guard.media.is_playing {
                    guard.media.position_seconds + elapsed_s * guard.media.playback_rate
                } else {
                    guard.media.position_seconds
                };
                let timeline_drifted = (predicted_pos - gsmtc.position_seconds).abs() >= 0.45;

                if metadata_changed || timeline_drifted {
                    guard.media = gsmtc;
                    if guard.media.is_playing
                        && guard.config.auto_activity_switching
                        && guard.mode == DynamicIslandMode::Compact
                    {
                        guard.mode = DynamicIslandMode::Media;
                    }
                    Some(guard.clone())
                } else {
                    None
                }
            } else if guard.media.has_session {
                guard.media = MediaSessionInfo::default();
                if guard.mode == DynamicIslandMode::Media {
                    guard.mode = DynamicIslandMode::Compact;
                }
                Some(guard.clone())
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
        let next = {
            let mut guard = self.lock_state()?;
            guard.media.position_seconds = confirmed_pos_s;
            guard.media.progress_seconds = confirmed_pos_s.round().max(0.0) as u32;
            guard.media.timestamp_ms = crate::platform::media_session::monotonic_now_ms();
            guard.clone()
        };
        emit_island_state(app, &next);
        Ok(next)
    }

    pub fn set_mode(&self, app: &AppHandle, mode: DynamicIslandMode) -> AppResult<DynamicIslandState> {
        let next = {
            let mut guard = self.lock_state()?;
            guard.mode = mode;
            guard.telemetry = TelemetryPlatform::sample_telemetry();
            guard.clone()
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
        config: DynamicIslandConfig,
    ) -> AppResult<DynamicIslandState> {
        let next = {
            let mut guard = self.lock_state()?;
            guard.config = config.clone();
            guard.clone()
        };

        // Drive the overlay window immediately so tray/button toggles have zero SQLite latency.
        if config.overlay_window_open && config.enabled {
            if !config.respect_fullscreen {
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
            // Plays the exit (the entrance backwards) before the window really closes.
            IslandWindowManager::close_animated(app)?;
        }

        emit_island_state(app, &next);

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

        if !active || !config.respect_fullscreen {
            return IslandWindowManager::set_fullscreen_suppressed(app, false);
        }

        let effective_index = IslandWindowManager::effective_monitor_index(&config);
        let Some(mon_rect) =
            crate::platform::displays::DisplayPlatform::monitor_full_rect(effective_index)
        else {
            return Ok(());
        };
        let fullscreen =
            crate::platform::win32::Win32Platform::is_foreground_fullscreen_on_monitor(mon_rect);
        IslandWindowManager::set_fullscreen_suppressed(app, fullscreen)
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
        };
        let next = {
            let mut guard = self.lock_state()?;
            apply_push_notification(&mut guard, notification);
            guard.clone()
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
        let next = {
            let mut guard = self.lock_state()?;
            apply_dismiss_notification(&mut guard, notification_id);
            guard.clone()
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
        media: MediaSessionInfo,
    ) -> AppResult<DynamicIslandState> {
        let next = {
            let mut guard = self.lock_state()?;
            guard.media = media;
            if guard.media.is_playing && guard.mode == DynamicIslandMode::Compact {
                guard.mode = DynamicIslandMode::Media;
            }
            guard.clone()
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
            guard.clone()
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
            guard.clone()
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
        }
    }

    #[test]
    fn notification_queue_pushes_promotes_and_restores_mode() {
        let mut state = DynamicIslandState::default();
        state.media.has_session = true;
        state.media.is_playing = true;
        state.config.auto_activity_switching = true;

        apply_push_notification(&mut state, sample_notif("n1"));
        apply_push_notification(&mut state, sample_notif("n2"));
        assert_eq!(state.mode, DynamicIslandMode::Notification);
        assert_eq!(state.active_notification.as_ref().unwrap().id, "n2");
        assert_eq!(state.notification_queue.len(), 1);
        assert_eq!(state.notification_queue[0].id, "n1");

        apply_dismiss_notification(&mut state, Some("n2".to_string()));
        assert_eq!(state.active_notification.as_ref().unwrap().id, "n1");
        assert!(state.notification_queue.is_empty());

        apply_dismiss_notification(&mut state, Some("n1".to_string()));
        assert!(state.active_notification.is_none());
        assert_eq!(state.mode, DynamicIslandMode::Media);
    }
}
