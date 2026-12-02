use std::sync::Mutex;

use chrono::Utc;
use tauri::AppHandle;
use uuid::Uuid;

use crate::errors::{AppError, AppResult};
use crate::events::emit_island_state;
use crate::models::liquid_glass::{
    DynamicIslandConfig, DynamicIslandMode, DynamicIslandState, IslandNotification,
    LiquidGlassWorkspace, MediaSessionInfo,
};
use crate::platform::media_session::MediaSessionPlatform;
use crate::platform::telemetry::TelemetryPlatform;
use crate::storage::database::Database;
use crate::windows::island_window::IslandWindowManager;

pub struct IslandService {
    state: Mutex<DynamicIslandState>,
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
            if gsmtc.has_session && guard.media != gsmtc {
                guard.media = gsmtc;
                if guard.media.is_playing && guard.mode == DynamicIslandMode::Compact {
                    guard.mode = DynamicIslandMode::Media;
                }
                Some(guard.clone())
            } else if !gsmtc.has_session && guard.media.has_session {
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
            emit_island_state(app, &next);
        }
        Ok(())
    }

    pub fn set_mode(&self, app: &AppHandle, mode: DynamicIslandMode) -> AppResult<DynamicIslandState> {
        let next = {
            let mut guard = self.lock_state()?;
            guard.mode = mode;
            guard.telemetry = TelemetryPlatform::sample_telemetry();
            guard.clone()
        };
        if next.config.overlay_window_open {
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
            guard.telemetry = TelemetryPlatform::sample_telemetry();
            guard.clone()
        };

        let mut ws: LiquidGlassWorkspace = db.get_liquid_glass_workspace()?;
        ws.island = config.clone();
        db.save_liquid_glass_workspace(&ws)?;

        if config.overlay_window_open && config.enabled {
            IslandWindowManager::open_or_update(app, &config, next.mode)?;
        } else {
            IslandWindowManager::close_if_open(app)?;
        }

        emit_island_state(app, &next);
        Ok(next)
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
            guard.active_notification = Some(notification);
            guard.mode = DynamicIslandMode::Notification;
            guard.clone()
        };
        if next.config.overlay_window_open {
            IslandWindowManager::open_or_update(app, &next.config, next.mode)?;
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
        emit_island_state(app, &next);
        Ok(next)
    }
}
