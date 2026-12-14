use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

use chrono::Utc;
use tauri::{AppHandle, Manager};
use uuid::Uuid;

use crate::errors::{AppError, AppResult};
use crate::events::{
    emit_notification_center, emit_notification_created, emit_notification_listener_status,
    emit_notification_removed, emit_notification_updated,
};
use crate::models::liquid_glass::{DynamicIslandState, IslandNotification};
use crate::models::notification::{
    NotificationAction, NotificationApplication, NotificationCenterSnapshot, NotificationLifecycle,
    NotificationListenerSnapshot, NotificationListenerState, NotificationPreferences,
    NotificationReadState, NotificationSeverity, NotificationSource, UnifiedNotification,
};
use crate::platform::notification_listener::{
    begin_request_listener_access_on_current_thread, fetch_active_toast_notifications,
    probe_listener_access, remove_windows_toast, subscribe_notification_changes,
    ListenerSubscriptionGuard, RawWindowsNotification,
};
use crate::platform::win32::Win32Platform;
use crate::services::app_identity_service::ApplicationIdentityService;
use crate::storage::database::Database;
use crate::AppState;

const RECONCILE_INTERVAL: Duration = Duration::from_secs(15);

/// Authoritative notification record store, normalizer, and Windows Notification Listener
/// coordinator. Owns notification history, read/lifecycle states, and privacy retention,
/// while leaving Dynamic Island presentation state strictly to `IslandService`/`IslandController`.
pub struct NotificationManager {
    db: Database,
    app_identity: Arc<ApplicationIdentityService>,
    records: RwLock<Vec<UnifiedNotification>>,
    preferences: RwLock<NotificationPreferences>,
    listener_state: RwLock<NotificationListenerSnapshot>,
    received_count: Mutex<u64>,
    subscription: Mutex<Option<ListenerSubscriptionGuard>>,
    reconcile_lock: Mutex<()>,
    reconcile_pending: AtomicBool,
    reconcile_active: AtomicBool,
    initial_sync_done: AtomicBool,
    worker_running: AtomicBool,
    stop_flag: AtomicBool,
}

impl NotificationManager {
    pub fn new(db: Database, app_identity: Arc<ApplicationIdentityService>) -> Arc<Self> {
        let prefs = db.get_notification_preferences().unwrap_or_default();
        let _ =
            db.prune_notification_history(prefs.retention_max_records, prefs.retention_max_days);
        let records = db
            .load_notification_history(prefs.retention_max_records.max(50))
            .unwrap_or_default();

        let (pfn, probed_state, last_error) = probe_listener_access();
        let permission_granted = probed_state == NotificationListenerState::Listening;
        let initial_state = if permission_granted {
            NotificationListenerState::Stopped
        } else {
            probed_state
        };

        let snapshot = NotificationListenerSnapshot {
            state: initial_state,
            has_package_identity: pfn.is_some(),
            package_family_name: pfn,
            permission_granted,
            last_error,
            received_count: 0,
            active_windows_count: 0,
            preferences: prefs.clone(),
        };

        Arc::new(Self {
            db,
            app_identity,
            records: RwLock::new(records),
            preferences: RwLock::new(prefs),
            listener_state: RwLock::new(snapshot),
            received_count: Mutex::new(0),
            subscription: Mutex::new(None),
            reconcile_lock: Mutex::new(()),
            reconcile_pending: AtomicBool::new(false),
            reconcile_active: AtomicBool::new(false),
            initial_sync_done: AtomicBool::new(false),
            worker_running: AtomicBool::new(false),
            stop_flag: AtomicBool::new(false),
        })
    }

    pub fn shutdown(&self) {
        self.stop_flag.store(true, Ordering::SeqCst);
        if let Ok(mut guard) = self.subscription.lock() {
            *guard = None;
        }
        self.worker_running.store(false, Ordering::SeqCst);
    }

    pub fn listener_snapshot(&self) -> NotificationListenerSnapshot {
        self.listener_state
            .read()
            .map(|g| g.clone())
            .unwrap_or_else(|e| e.into_inner().clone())
    }

    pub fn center_snapshot(&self) -> NotificationCenterSnapshot {
        let prefs = self.preferences();
        let raw = self
            .records
            .read()
            .map(|g| g.clone())
            .unwrap_or_else(|e| e.into_inner().clone());
        let notifications: Vec<UnifiedNotification> = raw
            .into_iter()
            .map(|mut n| {
                if prefs.privacy_hide_previews {
                    n.body = None;
                }
                n
            })
            .collect();
        let unread_count = notifications
            .iter()
            .filter(|n| {
                n.read_state == NotificationReadState::Unread
                    && !matches!(
                        n.lifecycle,
                        NotificationLifecycle::Dismissed | NotificationLifecycle::Removed
                    )
            })
            .count();
        NotificationCenterSnapshot {
            notifications,
            unread_count,
            listener: self.listener_snapshot(),
        }
    }

    pub fn preferences(&self) -> NotificationPreferences {
        self.preferences
            .read()
            .map(|g| g.clone())
            .unwrap_or_else(|e| e.into_inner().clone())
    }

    pub fn update_preferences(
        &self,
        app: Option<&AppHandle>,
        prefs: NotificationPreferences,
    ) -> AppResult<NotificationPreferences> {
        let clamped = NotificationPreferences {
            privacy_hide_previews: prefs.privacy_hide_previews,
            retention_max_records: prefs.retention_max_records.clamp(10, 1000),
            retention_max_days: prefs.retention_max_days.clamp(1, 90),
            excluded_app_ids: prefs
                .excluded_app_ids
                .into_iter()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect(),
        };
        self.db.save_notification_preferences(&clamped)?;
        self.db.prune_notification_history(
            clamped.retention_max_records,
            clamped.retention_max_days,
        )?;
        if let Ok(mut p) = self.preferences.write() {
            *p = clamped.clone();
        }
        if let Ok(mut ls) = self.listener_state.write() {
            ls.preferences = clamped.clone();
        }
        if let Ok(mut recs) = self.records.write() {
            *recs = self
                .db
                .load_notification_history(clamped.retention_max_records)
                .unwrap_or_default();
        }
        if let Some(handle) = app {
            emit_notification_listener_status(handle, &self.listener_snapshot());
            emit_notification_center(handle, &self.center_snapshot());
        }
        Ok(clamped)
    }

    /// Probes permissions and starts listening to Windows notifications if permitted.
    pub fn start_listener(
        self: &Arc<Self>,
        app: Option<&AppHandle>,
    ) -> NotificationListenerSnapshot {
        let (pfn, probed, msg) = probe_listener_access();
        if probed != NotificationListenerState::Listening {
            self.set_listener_status(app, pfn, probed, false, msg);
            return self.listener_snapshot();
        }

        if let Some(handle) = app {
            self.start_listener_session(handle.clone(), pfn);
        } else {
            self.set_listener_status(None, pfn, NotificationListenerState::Listening, true, None);
        }
        self.listener_snapshot()
    }

    pub fn stop_listener(&self, app: Option<&AppHandle>) -> NotificationListenerSnapshot {
        self.stop_flag.store(true, Ordering::SeqCst);
        if let Ok(mut sub) = self.subscription.lock() {
            *sub = None;
        }
        self.worker_running.store(false, Ordering::SeqCst);
        let cur = self.listener_snapshot();
        let next_state = if cur.has_package_identity {
            NotificationListenerState::Stopped
        } else {
            NotificationListenerState::PackageIdentityRequired
        };
        self.set_listener_status(
            app,
            cur.package_family_name,
            next_state,
            cur.permission_granted,
            None,
        );
        self.listener_snapshot()
    }

    /// Requests access permission from Windows on the Main UI (STA) thread so the OS
    /// consent dialog renders properly; starts the listener automatically if allowed.
    pub async fn request_access_and_start_on_ui(
        self: &Arc<Self>,
        app: AppHandle,
    ) -> NotificationListenerSnapshot {
        let (pfn, _, _) = probe_listener_access();
        if pfn.is_none() {
            self.set_listener_status(
                Some(&app),
                None,
                NotificationListenerState::PackageIdentityRequired,
                false,
                Some("WinTheme Studio requires MSIX or Sparse Package identity with userNotificationListener capability.".into()),
            );
            return self.listener_snapshot();
        }
        self.set_listener_status(
            Some(&app),
            pfn.clone(),
            NotificationListenerState::CheckingPermission,
            false,
            None,
        );

        let (tx, rx) = tokio::sync::oneshot::channel();
        if let Err(err) = app.run_on_main_thread(move || {
            begin_request_listener_access_on_current_thread(tx);
        }) {
            self.set_listener_status(
                Some(&app),
                pfn,
                NotificationListenerState::Error,
                false,
                Some(format!(
                    "Unable to dispatch permission prompt on UI thread: {err}"
                )),
            );
            return self.listener_snapshot();
        }

        let outcome = match tokio::time::timeout(Duration::from_secs(25), rx).await {
            Ok(Ok(res)) => res,
            Ok(Err(_)) => Err("Permission prompt channel closed unexpectedly".to_string()),
            Err(_) => {
                Err("Timed out waiting for Windows notification permission prompt".to_string())
            }
        };

        match outcome {
            Ok(NotificationListenerState::Listening) => {
                self.start_listener_session(app.clone(), pfn);
            }
            Ok(other) => {
                let err_msg = match other {
                    NotificationListenerState::PermissionDenied => Some(
                        "Notification access was denied. Enable it under Windows Settings > Privacy & security > Notifications."
                            .into(),
                    ),
                    NotificationListenerState::PermissionRequired => Some(
                        "Notification permission was dismissed without granting access. Allow access when prompted or enable it in Windows Privacy Settings."
                            .into(),
                    ),
                    _ => None,
                };
                self.set_listener_status(Some(&app), pfn, other, false, err_msg);
            }
            Err(err) => {
                self.set_listener_status(
                    Some(&app),
                    pfn,
                    NotificationListenerState::Error,
                    false,
                    Some(err),
                );
            }
        }
        self.listener_snapshot()
    }

    fn start_listener_session(self: &Arc<Self>, app: AppHandle, pfn: Option<String>) {
        self.stop_flag.store(false, Ordering::SeqCst);
        self.set_listener_status(
            Some(&app),
            pfn.clone(),
            NotificationListenerState::Initializing,
            true,
            None,
        );

        // Reset any previous subscription before attaching a single active listener
        if let Ok(mut sub) = self.subscription.lock() {
            *sub = None;
        }

        // Initial snapshot of currently active Windows notifications (populates Notification Center
        // without flooding Dynamic Island with stale Action Center history).
        self.initial_sync_done.store(false, Ordering::SeqCst);
        self.reconcile_windows_notifications(Some(&app));
        self.initial_sync_done.store(true, Ordering::SeqCst);

        let mgr_cb = Arc::clone(self);
        let app_cb = app.clone();
        match subscribe_notification_changes(move |external_id, is_removed| {
            let mgr = Arc::clone(&mgr_cb);
            let handle = app_cb.clone();
            if is_removed {
                std::thread::spawn(move || {
                    mgr.mark_windows_removed_by_id(Some(&handle), external_id);
                });
            } else {
                mgr.schedule_reconcile(handle);
            }
        }) {
            Ok(guard) => {
                if let Ok(mut sub) = self.subscription.lock() {
                    *sub = Some(guard);
                }
                self.set_listener_status(
                    Some(&app),
                    pfn,
                    NotificationListenerState::Listening,
                    true,
                    None,
                );
                self.spawn_reconcile_worker(app);
            }
            Err(err) => {
                self.set_listener_status(
                    Some(&app),
                    pfn,
                    NotificationListenerState::Error,
                    false,
                    Some(err),
                );
            }
        }
    }

    fn spawn_reconcile_worker(self: &Arc<Self>, app: AppHandle) {
        if self
            .worker_running
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return;
        }
        let mgr = Arc::clone(self);
        let _ = std::thread::Builder::new()
            .name("win-notif-reconcile".into())
            .spawn(move || {
                while !mgr.stop_flag.load(Ordering::Relaxed) {
                    std::thread::sleep(RECONCILE_INTERVAL);
                    if mgr.stop_flag.load(Ordering::Relaxed) {
                        break;
                    }
                    let (pfn, status, err) = probe_listener_access();
                    if status != NotificationListenerState::Listening {
                        if let Ok(mut sub) = mgr.subscription.lock() {
                            *sub = None;
                        }
                        mgr.set_listener_status(Some(&app), pfn, status, false, err);
                        break;
                    }
                    mgr.reconcile_windows_notifications(Some(&app));
                }
                mgr.worker_running.store(false, Ordering::SeqCst);
            });
    }

    fn set_listener_status(
        &self,
        app: Option<&AppHandle>,
        pfn: Option<String>,
        state: NotificationListenerState,
        permission_granted: bool,
        last_error: Option<String>,
    ) {
        let received_count = self.received_count.lock().map(|g| *g).unwrap_or(0);
        let active_windows_count = self
            .records
            .read()
            .map(|r| {
                r.iter()
                    .filter(|n| {
                        n.source == NotificationSource::Windows
                            && matches!(
                                n.lifecycle,
                                NotificationLifecycle::Active | NotificationLifecycle::Updated
                            )
                    })
                    .count()
            })
            .unwrap_or(0);

        let snap = NotificationListenerSnapshot {
            state,
            has_package_identity: pfn.is_some(),
            package_family_name: pfn,
            permission_granted,
            last_error,
            received_count,
            active_windows_count,
            preferences: self.preferences(),
        };
        if let Ok(mut g) = self.listener_state.write() {
            *g = snap.clone();
        }
        if let Some(handle) = app {
            emit_notification_listener_status(handle, &snap);
        }
    }

    /// Coalesces burst `NotificationChanged` events onto one serialized worker turn.
    pub fn schedule_reconcile(self: &Arc<Self>, app: AppHandle) {
        self.reconcile_pending.store(true, Ordering::SeqCst);
        if self
            .reconcile_active
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return;
        }
        let mgr = Arc::clone(self);
        let _ = std::thread::Builder::new()
            .name("win-notif-burst-sync".into())
            .spawn(move || {
                loop {
                    if mgr.stop_flag.load(Ordering::Relaxed) {
                        mgr.reconcile_pending.store(false, Ordering::Relaxed);
                        break;
                    }
                    mgr.reconcile_pending.store(false, Ordering::SeqCst);
                    mgr.reconcile_windows_notifications(Some(&app));
                    if !mgr.reconcile_pending.load(Ordering::SeqCst) {
                        break;
                    }
                }
                mgr.reconcile_active.store(false, Ordering::SeqCst);
                if mgr.reconcile_pending.load(Ordering::SeqCst)
                    && !mgr.stop_flag.load(Ordering::Relaxed)
                {
                    mgr.schedule_reconcile(app);
                }
            });
    }

    /// Fast-path handler when Windows signals `UserNotificationChangedKind::Removed`.
    pub fn mark_windows_removed_by_id(&self, app: Option<&AppHandle>, external_id: u32) {
        let _guard = self
            .reconcile_lock
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let target_id = format!("win:{external_id}");
        let removed_item = {
            let mut recs = self.records.write().unwrap_or_else(|e| e.into_inner());
            if let Some(item) = recs.iter_mut().find(|n| n.id == target_id) {
                if matches!(
                    item.lifecycle,
                    NotificationLifecycle::Active | NotificationLifecycle::Updated
                ) {
                    item.lifecycle = NotificationLifecycle::Removed;
                    item.updated_at = Utc::now().to_rfc3339();
                    let _ = self.db.upsert_notification_record(item);
                    Some(item.clone())
                } else {
                    None
                }
            } else {
                None
            }
        };
        if let (Some(handle), Some(rem)) = (app, removed_item) {
            if let Some(st) = handle.try_state::<AppState>() {
                let _ = st.island.dismiss_notification(handle, Some(rem.id.clone()));
            }
            emit_notification_removed(handle, &rem);
            emit_notification_center(handle, &self.center_snapshot());
        }
    }

    /// Synchronizes current accessible Windows toasts against stored records cleanly.
    pub fn reconcile_windows_notifications(&self, app: Option<&AppHandle>) {
        let _guard = self
            .reconcile_lock
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        match fetch_active_toast_notifications() {
            Ok(batch) => {
                self.ingest_windows_batch(app, batch);
            }
            Err(err) => {
                tracing::debug!(error = %err, "Skipping Windows notification reconciliation");
            }
        }
    }

    /// Normalizes a batch of active `UserNotification` items, deduplicates updates,
    /// detects externally removed notifications, and forwards new alerts to `IslandService`.
    pub fn ingest_windows_batch(
        &self,
        app: Option<&AppHandle>,
        raw_items: Vec<RawWindowsNotification>,
    ) {
        let prefs = self.preferences();
        let active_external_ids: HashSet<u32> = raw_items.iter().map(|r| r.external_id).collect();
        let mut to_island: Vec<UnifiedNotification> = Vec::new();
        let mut center_dirty = false;

        // 1. Mark Windows notifications no longer present in Windows Action Center as Removed.
        let mut removed_events = Vec::new();
        {
            let mut recs = self.records.write().unwrap_or_else(|e| e.into_inner());
            for item in recs.iter_mut() {
                if item.source == NotificationSource::Windows
                    && matches!(
                        item.lifecycle,
                        NotificationLifecycle::Active | NotificationLifecycle::Updated
                    )
                {
                    if let Some(ext_id) = item.external_id {
                        if !active_external_ids.contains(&ext_id) {
                            item.lifecycle = NotificationLifecycle::Removed;
                            item.updated_at = Utc::now().to_rfc3339();
                            let _ = self.db.upsert_notification_record(item);
                            removed_events.push(item.clone());
                            center_dirty = true;
                        }
                    }
                }
            }
        }
        if let Some(handle) = app {
            for rem in removed_events {
                emit_notification_removed(handle, &rem);
            }
        }

        // 2. Normalize and insert/update active items without duplicating existing records.
        let mut created_or_updated: Vec<(bool, UnifiedNotification)> = Vec::new();
        for raw in raw_items {
            let app_meta = self.app_identity.resolve_notification_application(
                raw.aumid.as_deref(),
                raw.package_family_name.as_deref(),
                raw.app_display_name.as_deref(),
            );
            if prefs
                .excluded_app_ids
                .iter()
                .any(|id| id.eq_ignore_ascii_case(&app_meta.id))
            {
                continue;
            }
            if let Some((is_new, record)) = self.upsert_windows_raw(raw, app_meta) {
                if is_new || record.lifecycle == NotificationLifecycle::Updated {
                    to_island.push(record.clone());
                }
                created_or_updated.push((is_new, record));
                center_dirty = true;
            }
        }

        if center_dirty {
            let _ = self
                .db
                .prune_notification_history(prefs.retention_max_records, prefs.retention_max_days);
        }

        if let Some(handle) = app {
            let allow_island_banner = self.initial_sync_done.load(Ordering::Acquire);
            for (is_new, mut record) in created_or_updated {
                if prefs.privacy_hide_previews {
                    record.body = None;
                }
                if is_new {
                    emit_notification_created(handle, &record);
                } else {
                    emit_notification_updated(handle, &record);
                }
            }
            if center_dirty {
                emit_notification_center(handle, &self.center_snapshot());
                if allow_island_banner {
                    if let Some(state) = handle.try_state::<AppState>() {
                        for notif in to_island {
                            let island_notif =
                                to_island_notification(&notif, prefs.privacy_hide_previews);
                            let _ = state.island.push_notification_record(handle, island_notif);
                        }
                    }
                }
            }
        }
    }

    fn upsert_windows_raw(
        &self,
        raw: RawWindowsNotification,
        app_meta: NotificationApplication,
    ) -> Option<(bool, UnifiedNotification)> {
        let now = Utc::now().to_rfc3339();
        let stable_id = format!("win:{}", raw.external_id);
        let group_key = app_meta.id.clone();

        let mut actions = vec![
            NotificationAction {
                id: "dismiss".to_string(),
                label: "Dismiss".to_string(),
                kind: "dismiss".to_string(),
            },
            NotificationAction {
                id: "mark_read".to_string(),
                label: "Mark read".to_string(),
                kind: "mark_read".to_string(),
            },
        ];
        if app_meta.target.is_some() {
            actions.push(NotificationAction {
                id: "open_app".to_string(),
                label: "Open App".to_string(),
                kind: "open_app".to_string(),
            });
        }

        let mut recs = self.records.write().unwrap_or_else(|e| e.into_inner());
        if let Some(existing) = recs.iter_mut().find(|n| n.id == stable_id) {
            let content_changed = existing.title != raw.title
                || existing.body != raw.body
                || existing.application.id != app_meta.id;
            // Never re-emit an unchanged record that is already Active, Updated, or locally Dismissed.
            if !content_changed
                && matches!(
                    existing.lifecycle,
                    NotificationLifecycle::Active
                        | NotificationLifecycle::Updated
                        | NotificationLifecycle::Dismissed
                )
            {
                return None;
            }
            existing.title = raw.title;
            existing.body = raw.body;
            existing.application = app_meta;
            existing.group_key = group_key;
            existing.lifecycle = NotificationLifecycle::Updated;
            existing.updated_at = now;
            let updated = existing.clone();
            let _ = self.db.upsert_notification_record(&updated);
            return Some((false, updated));
        }

        let record = UnifiedNotification {
            id: stable_id,
            external_id: Some(raw.external_id),
            source: NotificationSource::Windows,
            application: app_meta,
            title: raw.title,
            body: raw.body,
            timestamp: raw.creation_timestamp_rfc3339.or_else(|| Some(now.clone())),
            severity: NotificationSeverity::Info,
            actions,
            lifecycle: NotificationLifecycle::Active,
            read_state: NotificationReadState::Unread,
            received_at: now.clone(),
            updated_at: now,
            group_key,
            can_dismiss_native: true,
        };
        recs.insert(0, record.clone());
        let max_rec = self.preferences().retention_max_records.max(10);
        if recs.len() > max_rec {
            recs.truncate(max_rec);
        }
        drop(recs);

        if let Ok(mut cnt) = self.received_count.lock() {
            *cnt += 1;
        }
        let _ = self.db.upsert_notification_record(&record);
        Some((true, record))
    }

    /// Unified sink for internal WinTheme Studio notifications (`push_island_notification`, timers, alerts).
    pub fn push_internal(
        &self,
        app: &AppHandle,
        title: String,
        body: String,
        app_name: String,
        severity: String,
    ) -> AppResult<DynamicIslandState> {
        let now = Utc::now().to_rfc3339();
        let prefs = self.preferences();
        let clean_name = app_name.trim();
        let resolved_app = self.app_identity.resolve_notification_application(
            None,
            None,
            if clean_name.is_empty() {
                Some("WinTheme Studio")
            } else {
                Some(clean_name)
            },
        );
        let sev = NotificationSeverity::from_str_lossy(&severity);
        let id = format!("int:{}", Uuid::new_v4());

        let record = UnifiedNotification {
            id: id.clone(),
            external_id: None,
            source: NotificationSource::Internal,
            group_key: resolved_app.id.clone(),
            application: resolved_app,
            title: Some(title.clone()),
            body: Some(body.clone()),
            timestamp: Some(now.clone()),
            severity: sev,
            actions: vec![
                NotificationAction {
                    id: "dismiss".to_string(),
                    label: "Dismiss".to_string(),
                    kind: "dismiss".to_string(),
                },
                NotificationAction {
                    id: "mark_read".to_string(),
                    label: "Mark read".to_string(),
                    kind: "mark_read".to_string(),
                },
            ],
            lifecycle: NotificationLifecycle::Active,
            read_state: NotificationReadState::Unread,
            received_at: now.clone(),
            updated_at: now,
            can_dismiss_native: false,
        };

        {
            let mut recs = self.records.write().unwrap_or_else(|e| e.into_inner());
            recs.insert(0, record.clone());
            let cap = prefs.retention_max_records.max(10);
            if recs.len() > cap {
                recs.truncate(cap);
            }
        }
        let _ = self.db.upsert_notification_record(&record);
        let _ = self
            .db
            .prune_notification_history(prefs.retention_max_records, prefs.retention_max_days);

        let mut emitted = record.clone();
        if prefs.privacy_hide_previews {
            emitted.body = None;
        }
        emit_notification_created(app, &emitted);
        emit_notification_center(app, &self.center_snapshot());

        let island_notif = to_island_notification(&record, prefs.privacy_hide_previews);
        let state = app.state::<AppState>();
        state.island.push_notification_record(app, island_notif)
    }

    pub fn mark_read(&self, app: Option<&AppHandle>, id: &str, read: bool) -> AppResult<()> {
        let target_read = if read {
            NotificationReadState::Read
        } else {
            NotificationReadState::Unread
        };
        let updated_item = {
            let mut recs = self.records.write().unwrap_or_else(|e| e.into_inner());
            let Some(item) = recs.iter_mut().find(|n| n.id == id) else {
                return Err(AppError::NotFound(format!("Notification not found: {id}")));
            };
            item.read_state = target_read;
            item.updated_at = Utc::now().to_rfc3339();
            let cloned = item.clone();
            self.db.upsert_notification_record(&cloned)?;
            cloned
        };
        if let Some(handle) = app {
            emit_notification_updated(handle, &updated_item);
            emit_notification_center(handle, &self.center_snapshot());
        }
        Ok(())
    }

    pub fn mark_all_read(&self, app: Option<&AppHandle>) -> AppResult<()> {
        let now = Utc::now().to_rfc3339();
        {
            let mut recs = self.records.write().unwrap_or_else(|e| e.into_inner());
            for item in recs.iter_mut() {
                if item.read_state == NotificationReadState::Unread {
                    item.read_state = NotificationReadState::Read;
                    item.updated_at = now.clone();
                    let _ = self.db.upsert_notification_record(item);
                }
            }
        }
        if let Some(handle) = app {
            emit_notification_center(handle, &self.center_snapshot());
        }
        Ok(())
    }

    pub fn dismiss_notification(
        &self,
        app: Option<&AppHandle>,
        id: &str,
        remove_from_windows: bool,
    ) -> AppResult<()> {
        let removed_item = {
            let mut recs = self.records.write().unwrap_or_else(|e| e.into_inner());
            let Some(item) = recs.iter_mut().find(|n| n.id == id) else {
                return Ok(());
            };
            item.lifecycle = NotificationLifecycle::Dismissed;
            item.read_state = NotificationReadState::Read;
            item.updated_at = Utc::now().to_rfc3339();
            let cloned = item.clone();
            let _ = self.db.upsert_notification_record(&cloned);
            cloned
        };

        if remove_from_windows && removed_item.source == NotificationSource::Windows {
            if let Some(ext_id) = removed_item.external_id {
                let _ = remove_windows_toast(ext_id);
            }
        }

        if let Some(handle) = app {
            if let Some(st) = handle.try_state::<AppState>() {
                let _ = st.island.dismiss_notification(handle, Some(id.to_string()));
            }
            emit_notification_removed(handle, &removed_item);
            emit_notification_center(handle, &self.center_snapshot());
        }
        Ok(())
    }

    /// Marks the banner overlay as dismissed without double-invoking `IslandService`.
    pub fn sync_banner_dismissed(&self, app: &AppHandle, id: &str) {
        let updated = {
            let mut recs = self.records.write().unwrap_or_else(|e| e.into_inner());
            if let Some(item) = recs.iter_mut().find(|n| n.id == id) {
                if matches!(
                    item.lifecycle,
                    NotificationLifecycle::Active | NotificationLifecycle::Updated
                ) {
                    item.lifecycle = NotificationLifecycle::Dismissed;
                    item.updated_at = Utc::now().to_rfc3339();
                    let _ = self.db.upsert_notification_record(item);
                    Some(item.clone())
                } else {
                    None
                }
            } else {
                None
            }
        };
        if let Some(item) = updated {
            emit_notification_updated(app, &item);
            emit_notification_center(app, &self.center_snapshot());
        }
    }

    pub fn clear_group(&self, app: Option<&AppHandle>, group_key: &str) -> AppResult<()> {
        let mut dismissed_ids = Vec::new();
        {
            let mut recs = self.records.write().unwrap_or_else(|e| e.into_inner());
            for item in recs.iter() {
                if item.group_key == group_key {
                    dismissed_ids.push(item.id.clone());
                    if item.source == NotificationSource::Windows {
                        if let Some(ext_id) = item.external_id {
                            let _ = remove_windows_toast(ext_id);
                        }
                    }
                }
            }
            recs.retain(|n| n.group_key != group_key);
        }
        self.db.delete_notification_group(group_key)?;
        if let Some(handle) = app {
            if let Some(st) = handle.try_state::<AppState>() {
                for id in dismissed_ids {
                    let _ = st.island.dismiss_notification(handle, Some(id));
                }
            }
            emit_notification_center(handle, &self.center_snapshot());
        }
        Ok(())
    }

    pub fn clear_all(&self, app: Option<&AppHandle>) -> AppResult<()> {
        {
            let mut recs = self.records.write().unwrap_or_else(|e| e.into_inner());
            recs.clear();
        }
        self.db.clear_notification_history()?;
        if let Some(handle) = app {
            if let Some(st) = handle.try_state::<AppState>() {
                let _ = st.island.dismiss_notification(handle, None);
            }
            emit_notification_center(handle, &self.center_snapshot());
        }
        Ok(())
    }

    pub fn open_notification_app(&self, id: &str) -> AppResult<()> {
        let target_opt = self.records.read().ok().and_then(|recs| {
            recs.iter()
                .find(|n| n.id == id)
                .and_then(|n| n.application.target.clone())
        });
        let Some(target) = target_opt else {
            return Err(AppError::NotFound(
                "No launchable target is associated with this notification".into(),
            ));
        };
        Win32Platform::launch_shell_target(&target)
    }

    /// Groups records in-memory by canonical `group_key` (`application.id`).
    pub fn grouped_counts(&self) -> HashMap<String, usize> {
        let mut counts = HashMap::new();
        if let Ok(recs) = self.records.read() {
            for r in recs.iter() {
                *counts.entry(r.group_key.clone()).or_insert(0) += 1;
            }
        }
        counts
    }
}

pub fn to_island_notification(
    unified: &UnifiedNotification,
    hide_previews: bool,
) -> IslandNotification {
    let body = if hide_previews {
        "Notification preview hidden".to_string()
    } else {
        unified.body.clone().unwrap_or_default()
    };
    IslandNotification {
        id: unified.id.clone(),
        title: unified
            .title
            .clone()
            .unwrap_or_else(|| unified.application.name.clone()),
        body,
        app_name: unified.application.name.clone(),
        severity: unified.severity.as_str().to_string(),
        timestamp: unified
            .timestamp
            .clone()
            .unwrap_or_else(|| unified.received_at.clone()),
        application_id: Some(unified.application.id.clone()),
        icon_uri: unified.application.icon.as_ref().map(|ic| ic.uri.clone()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::app_icon_service::ApplicationIconService;
    use std::path::PathBuf;
    use std::sync::atomic::AtomicUsize;

    struct TempDirGuard(PathBuf);
    impl TempDirGuard {
        fn new(label: &str) -> Self {
            static SEQ: AtomicUsize = AtomicUsize::new(0);
            let n = SEQ.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "wintheme_notif_test_{label}_{}_{}",
                std::process::id(),
                n
            ));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }
    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn windows_notification_normalization_deduplicates_updates_tracks_removals_and_restarts_cleanly(
    ) {
        let dir = TempDirGuard::new("lifecycle");
        let db_path = dir.0.join("test.db");
        let db = Database::open(&db_path).unwrap();
        let icon_svc = Arc::new(ApplicationIconService::new(&dir.0));
        let id_svc = Arc::new(ApplicationIdentityService::new(icon_svc));
        let mgr = NotificationManager::new(db, id_svc.clone());

        mgr.ingest_windows_batch(
            None,
            vec![RawWindowsNotification {
                external_id: 42,
                aumid: Some("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App".into()),
                package_family_name: Some("Microsoft.WindowsCalculator_8wekyb3d8bbwe".into()),
                app_display_name: Some("Calculator".into()),
                title: Some("First Title".into()),
                body: Some("First Body".into()),
                creation_timestamp_rfc3339: Some("2026-12-13T10:00:00Z".into()),
            }],
        );
        let snap1 = mgr.center_snapshot();
        assert_eq!(snap1.notifications.len(), 1);
        assert_eq!(snap1.unread_count, 1);
        assert_eq!(
            snap1.notifications[0].lifecycle,
            NotificationLifecycle::Active
        );
        assert_eq!(
            snap1.notifications[0].read_state,
            NotificationReadState::Unread
        );

        // Same external_id with updated text updates the existing record instead of duplicating
        mgr.ingest_windows_batch(
            None,
            vec![RawWindowsNotification {
                external_id: 42,
                aumid: Some("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App".into()),
                package_family_name: Some("Microsoft.WindowsCalculator_8wekyb3d8bbwe".into()),
                app_display_name: Some("Calculator".into()),
                title: Some("Updated Title".into()),
                body: Some("Updated Body".into()),
                creation_timestamp_rfc3339: Some("2026-12-13T10:01:00Z".into()),
            }],
        );
        let snap2 = mgr.center_snapshot();
        assert_eq!(snap2.notifications.len(), 1);
        assert_eq!(
            snap2.notifications[0].title.as_deref(),
            Some("Updated Title")
        );
        assert_eq!(
            snap2.notifications[0].lifecycle,
            NotificationLifecycle::Updated
        );

        // Mark read preserves lifecycle while changing read_state separately
        mgr.mark_read(None, "win:42", true).unwrap();
        let snap3 = mgr.center_snapshot();
        assert_eq!(snap3.unread_count, 0);
        assert_eq!(
            snap3.notifications[0].read_state,
            NotificationReadState::Read
        );
        assert_eq!(
            snap3.notifications[0].lifecycle,
            NotificationLifecycle::Updated
        );

        // External Windows Action Center removal transitions lifecycle to Removed
        mgr.ingest_windows_batch(None, vec![]);
        let snap4 = mgr.center_snapshot();
        assert_eq!(
            snap4.notifications[0].lifecycle,
            NotificationLifecycle::Removed
        );

        // Persistence across restart: re-open DB and NotificationManager
        drop(mgr);
        let db2 = Database::open(&db_path).unwrap();
        let mgr2 = NotificationManager::new(db2, id_svc);
        let restored = mgr2.center_snapshot();
        assert_eq!(restored.notifications.len(), 1);
        assert_eq!(restored.notifications[0].id, "win:42");
        assert_eq!(
            restored.notifications[0].title.as_deref(),
            Some("Updated Title")
        );
    }

    #[test]
    fn privacy_redacts_previews_and_retains_unknown_app_fallback() {
        let dir = TempDirGuard::new("privacy");
        let db = Database::open_in_memory().unwrap();
        let icon_svc = Arc::new(ApplicationIconService::new(&dir.0));
        let id_svc = Arc::new(ApplicationIdentityService::new(icon_svc));
        let mgr = NotificationManager::new(db, id_svc);

        mgr.ingest_windows_batch(
            None,
            vec![RawWindowsNotification {
                external_id: 77,
                aumid: None,
                package_family_name: None,
                app_display_name: None,
                title: Some("Private Message".into()),
                body: Some("Secret OTP 123456".into()),
                creation_timestamp_rfc3339: None,
            }],
        );

        let before = mgr.center_snapshot();
        assert_eq!(before.notifications[0].application.name, "Unknown App");
        assert_eq!(
            before.notifications[0].body.as_deref(),
            Some("Secret OTP 123456")
        );

        let mut prefs = mgr.preferences();
        prefs.privacy_hide_previews = true;
        mgr.update_preferences(None, prefs).unwrap();

        let after = mgr.center_snapshot();
        assert_eq!(after.notifications[0].body, None);
        let island_ver = to_island_notification(&before.notifications[0], true);
        assert_eq!(island_ver.body, "Notification preview hidden");
    }

    #[test]
    fn retention_prunes_oldest_records_cleanly() {
        let dir = TempDirGuard::new("retention");
        let db = Database::open_in_memory().unwrap();
        let icon_svc = Arc::new(ApplicationIconService::new(&dir.0));
        let id_svc = Arc::new(ApplicationIdentityService::new(icon_svc));
        let mgr = NotificationManager::new(db, id_svc);

        let mut prefs = mgr.preferences();
        prefs.retention_max_records = 10;
        mgr.update_preferences(None, prefs).unwrap();

        let batch: Vec<RawWindowsNotification> = (1..=15)
            .map(|i| RawWindowsNotification {
                external_id: i,
                aumid: Some("Test.App".into()),
                package_family_name: None,
                app_display_name: Some("Test App".into()),
                title: Some(format!("Notice {i}")),
                body: Some("Details".into()),
                creation_timestamp_rfc3339: None,
            })
            .collect();
        mgr.ingest_windows_batch(None, batch);

        let snap = mgr.center_snapshot();
        assert_eq!(snap.notifications.len(), 10);
    }

    #[test]
    fn locally_dismissed_windows_notification_is_never_resurrected_with_identical_content() {
        let dir = TempDirGuard::new("dismissed_guard");
        let db = Database::open_in_memory().unwrap();
        let icon_svc = Arc::new(ApplicationIconService::new(&dir.0));
        let id_svc = Arc::new(ApplicationIdentityService::new(icon_svc));
        let mgr = NotificationManager::new(db, id_svc);

        let toast = RawWindowsNotification {
            external_id: 901,
            aumid: Some("Discord.Discord".into()),
            package_family_name: None,
            app_display_name: Some("Discord".into()),
            title: Some("Alex".into()),
            body: Some("Ping".into()),
            creation_timestamp_rfc3339: None,
        };
        mgr.ingest_windows_batch(None, vec![toast.clone()]);
        mgr.dismiss_notification(None, "win:901", false).unwrap();

        // Reconciling identical toast while still in Action Center must NOT resurrect it
        mgr.ingest_windows_batch(None, vec![toast]);
        let after_reingest = mgr.center_snapshot();
        assert_eq!(
            after_reingest.notifications[0].lifecycle,
            NotificationLifecycle::Dismissed
        );
        assert_eq!(after_reingest.unread_count, 0);

        // Fast-path Removal on another active toast marks it Removed immediately
        mgr.ingest_windows_batch(
            None,
            vec![RawWindowsNotification {
                external_id: 902,
                aumid: Some("Slack".into()),
                package_family_name: None,
                app_display_name: Some("Slack".into()),
                title: Some("Standup".into()),
                body: Some("Starting now".into()),
                creation_timestamp_rfc3339: None,
            }],
        );
        mgr.mark_windows_removed_by_id(None, 902);
        let after_remove = mgr.center_snapshot();
        let rec902 = after_remove
            .notifications
            .iter()
            .find(|n| n.id == "win:902")
            .unwrap();
        assert_eq!(rec902.lifecycle, NotificationLifecycle::Removed);
    }
}
