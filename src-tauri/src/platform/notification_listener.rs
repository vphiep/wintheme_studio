use crate::models::notification::NotificationListenerState;

#[derive(Debug, Clone)]
pub struct RawWindowsNotification {
    pub external_id: u32,
    pub aumid: Option<String>,
    pub package_family_name: Option<String>,
    pub app_display_name: Option<String>,
    pub title: Option<String>,
    pub body: Option<String>,
    pub creation_timestamp_rfc3339: Option<String>,
}

/// Callback guard retaining WinRT `NotificationChanged` event token until dropped.
#[cfg(target_os = "windows")]
pub struct ListenerSubscriptionGuard {
    _inner: imp::SubscriptionHandle,
}

#[cfg(not(target_os = "windows"))]
pub struct ListenerSubscriptionGuard;

/// Checks whether the running process has a Windows Package Identity (MSIX or Sparse Package).
#[cfg(target_os = "windows")]
pub fn current_package_family_name() -> Option<String> {
    imp::current_package_family_name()
}

#[cfg(not(target_os = "windows"))]
pub fn current_package_family_name() -> Option<String> {
    None
}

/// Probes current Windows Notification Listener packaging + permission state without prompting.
#[cfg(target_os = "windows")]
pub fn probe_listener_access() -> (Option<String>, NotificationListenerState, Option<String>) {
    imp::probe_listener_access()
}

#[cfg(not(target_os = "windows"))]
pub fn probe_listener_access() -> (Option<String>, NotificationListenerState, Option<String>) {
    (
        None,
        NotificationListenerState::PackageIdentityRequired,
        Some("Windows Notification Listener is only supported on Windows".to_string()),
    )
}

/// Requests runtime access to `UserNotificationListener` directly on the caller's UI/STA thread
/// using an `IAsyncOperation` completion callback (never blocking the message pump).
#[cfg(target_os = "windows")]
pub fn begin_request_listener_access_on_current_thread(
    tx: tokio::sync::oneshot::Sender<Result<NotificationListenerState, String>>,
) {
    imp::begin_request_listener_access_on_current_thread(tx);
}

#[cfg(not(target_os = "windows"))]
pub fn begin_request_listener_access_on_current_thread(
    tx: tokio::sync::oneshot::Sender<Result<NotificationListenerState, String>>,
) {
    let _ = tx.send(Err(
        "Windows Notification Listener is only supported on Windows".to_string(),
    ));
}

/// Requests runtime access to `UserNotificationListener` synchronously (fallback for non-UI callers).
#[cfg(target_os = "windows")]
pub fn request_listener_access() -> Result<NotificationListenerState, String> {
    imp::request_listener_access()
}

#[cfg(not(target_os = "windows"))]
pub fn request_listener_access() -> Result<NotificationListenerState, String> {
    Err("Windows Notification Listener is only supported on Windows".to_string())
}

/// Fetches currently accessible Toast notifications from Windows Action Center.
#[cfg(target_os = "windows")]
pub fn fetch_active_toast_notifications() -> Result<Vec<RawWindowsNotification>, String> {
    imp::fetch_active_toast_notifications()
}

#[cfg(not(target_os = "windows"))]
pub fn fetch_active_toast_notifications() -> Result<Vec<RawWindowsNotification>, String> {
    Ok(Vec::new())
}

/// Subscribes to native `UserNotificationListener::NotificationChanged` events.
#[cfg(target_os = "windows")]
pub fn subscribe_notification_changes<F>(on_change: F) -> Result<ListenerSubscriptionGuard, String>
where
    F: Fn(u32, bool) + Send + Sync + 'static,
{
    imp::subscribe_notification_changes(on_change)
        .map(|_inner| ListenerSubscriptionGuard { _inner })
}

#[cfg(not(target_os = "windows"))]
pub fn subscribe_notification_changes<F>(_on_change: F) -> Result<ListenerSubscriptionGuard, String>
where
    F: Fn(u32, bool) + Send + Sync + 'static,
{
    Err("Windows Notification Listener is only supported on Windows".to_string())
}

/// Dismisses a notification from Windows Action Center when supported and permitted.
#[cfg(target_os = "windows")]
pub fn remove_windows_toast(external_id: u32) -> Result<(), String> {
    imp::remove_windows_toast(external_id)
}

#[cfg(not(target_os = "windows"))]
pub fn remove_windows_toast(_external_id: u32) -> Result<(), String> {
    Ok(())
}

#[cfg(target_os = "windows")]
mod imp {
    use std::time::Duration;

    use chrono::{DateTime, Utc};
    use windows::core::{Ref, PWSTR};
    use windows::Foundation::TypedEventHandler;
    use windows::Win32::Foundation::{APPMODEL_ERROR_NO_PACKAGE, ERROR_INSUFFICIENT_BUFFER};
    use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFamilyName;
    use windows::UI::Notifications::Management::{
        UserNotificationListener, UserNotificationListenerAccessStatus,
    };
    use windows::UI::Notifications::{
        KnownNotificationBindings, NotificationKinds, UserNotification,
        UserNotificationChangedEventArgs, UserNotificationChangedKind,
    };
    use windows_future::{AsyncOperationCompletedHandler, AsyncStatus};

    use super::RawWindowsNotification;
    use crate::models::notification::NotificationListenerState;

    pub struct SubscriptionHandle {
        listener: UserNotificationListener,
        token: i64,
    }

    impl Drop for SubscriptionHandle {
        fn drop(&mut self) {
            let _ = self.listener.RemoveNotificationChanged(self.token);
        }
    }

    pub fn current_package_family_name() -> Option<String> {
        let mut len: u32 = 0;
        let first = unsafe { GetCurrentPackageFamilyName(&mut len, None) };
        if first == APPMODEL_ERROR_NO_PACKAGE || first != ERROR_INSUFFICIENT_BUFFER || len == 0 {
            return None;
        }
        let mut buf = vec![0u16; len as usize];
        let res = unsafe { GetCurrentPackageFamilyName(&mut len, Some(PWSTR(buf.as_mut_ptr()))) };
        if res.0 != 0 {
            return None;
        }
        let nul = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        let pfn = String::from_utf16_lossy(&buf[..nul]).trim().to_string();
        if pfn.is_empty() {
            None
        } else {
            Some(pfn)
        }
    }

    fn map_access_status(
        status: UserNotificationListenerAccessStatus,
    ) -> NotificationListenerState {
        match status {
            UserNotificationListenerAccessStatus::Allowed => NotificationListenerState::Listening,
            UserNotificationListenerAccessStatus::Denied => {
                NotificationListenerState::PermissionDenied
            }
            UserNotificationListenerAccessStatus::Unspecified => {
                NotificationListenerState::PermissionRequired
            }
            _ => NotificationListenerState::Error,
        }
    }

    pub fn probe_listener_access() -> (Option<String>, NotificationListenerState, Option<String>) {
        let pfn = current_package_family_name();
        if pfn.is_none() {
            return (
                None,
                NotificationListenerState::PackageIdentityRequired,
                Some("Windows Package Identity (MSIX or Sparse Package) with userNotificationListener capability is required to read other apps' notifications.".to_string()),
            );
        }
        let Ok(listener) = UserNotificationListener::Current() else {
            return (
                pfn,
                NotificationListenerState::Error,
                Some("UserNotificationListener service unavailable on this Windows session".into()),
            );
        };
        match listener.GetAccessStatus() {
            Ok(status) => {
                let mapped = map_access_status(status);
                let msg = if mapped == NotificationListenerState::PermissionDenied {
                    Some("Notification access is denied in Windows Privacy Settings.".into())
                } else {
                    None
                };
                (pfn, mapped, msg)
            }
            Err(err) => (
                pfn,
                NotificationListenerState::Error,
                Some(format!("GetAccessStatus failed: {err}")),
            ),
        }
    }

    fn wait_async<T>(
        op: &windows_future::IAsyncOperation<T>,
        timeout: Duration,
    ) -> Result<T, String>
    where
        T: windows::core::RuntimeType,
    {
        let start = std::time::Instant::now();
        loop {
            match op
                .Status()
                .map_err(|e| format!("Async Status error: {e}"))?
            {
                AsyncStatus::Completed => {
                    return op
                        .GetResults()
                        .map_err(|e| format!("Async GetResults error: {e}"));
                }
                AsyncStatus::Error => {
                    let code = op.ErrorCode().map(|h| h.0).unwrap_or(0);
                    return Err(format!("WinRT async failed (0x{code:08x})"));
                }
                AsyncStatus::Canceled => return Err("WinRT async operation canceled".into()),
                _ => {
                    if start.elapsed() >= timeout {
                        let _ = op.Cancel();
                        return Err("WinRT async operation timed out".into());
                    }
                    std::thread::sleep(Duration::from_millis(15));
                }
            }
        }
    }

    pub fn begin_request_listener_access_on_current_thread(
        tx: tokio::sync::oneshot::Sender<Result<NotificationListenerState, String>>,
    ) {
        if current_package_family_name().is_none() {
            let _ = tx.send(Ok(NotificationListenerState::PackageIdentityRequired));
            return;
        }
        let listener = match UserNotificationListener::Current() {
            Ok(l) => l,
            Err(e) => {
                let _ = tx.send(Err(format!("Listener error: {e}")));
                return;
            }
        };

        if let Ok(existing) = listener.GetAccessStatus() {
            if existing == UserNotificationListenerAccessStatus::Allowed
                || existing == UserNotificationListenerAccessStatus::Denied
            {
                let _ = tx.send(Ok(map_access_status(existing)));
                return;
            }
        }

        let op = match listener.RequestAccessAsync() {
            Ok(op) => op,
            Err(e) => {
                let _ = tx.send(Err(format!("RequestAccessAsync failed: {e}")));
                return;
            }
        };

        let tx_cell = std::sync::Mutex::new(Some(tx));
        let handler = AsyncOperationCompletedHandler::new(
            move |async_info: windows::core::Ref<
                '_,
                windows_future::IAsyncOperation<UserNotificationListenerAccessStatus>,
            >,
                  status| {
                let result = if status == AsyncStatus::Completed {
                    async_info
                        .as_ref()
                        .ok_or_else(|| "Missing RequestAccessAsync result handle".to_string())
                        .and_then(|o| {
                            o.GetResults()
                                .map(map_access_status)
                                .map_err(|e| format!("RequestAccessAsync GetResults failed: {e}"))
                        })
                } else if status == AsyncStatus::Canceled {
                    Err("Notification permission prompt was canceled".into())
                } else {
                    Err("Notification permission prompt failed".into())
                };
                if let Ok(mut guard) = tx_cell.lock() {
                    if let Some(sender) = guard.take() {
                        let _ = sender.send(result);
                    }
                }
                Ok(())
            },
        );

        if let Err(e) = op.SetCompleted(&handler) {
            tracing::warn!(error = %e, "Failed to attach RequestAccessAsync completion handler");
        }
    }

    pub fn request_listener_access() -> Result<NotificationListenerState, String> {
        if current_package_family_name().is_none() {
            return Ok(NotificationListenerState::PackageIdentityRequired);
        }
        let listener =
            UserNotificationListener::Current().map_err(|e| format!("Listener error: {e}"))?;
        let op = listener
            .RequestAccessAsync()
            .map_err(|e| format!("RequestAccessAsync failed: {e}"))?;
        let status = wait_async(&op, Duration::from_secs(12))?;
        Ok(map_access_status(status))
    }

    fn extract_raw(n: &UserNotification) -> Option<RawWindowsNotification> {
        let external_id = n.Id().ok()?;
        let app_info = n.AppInfo().ok();
        let aumid = app_info
            .as_ref()
            .and_then(|a| a.AppUserModelId().ok())
            .map(|h| h.to_string())
            .filter(|s| !s.trim().is_empty());
        let package_family_name = app_info
            .as_ref()
            .and_then(|a| a.PackageFamilyName().ok())
            .map(|h| h.to_string())
            .filter(|s| !s.trim().is_empty());
        let app_display_name = app_info
            .as_ref()
            .and_then(|a| a.DisplayInfo().ok())
            .and_then(|d| d.DisplayName().ok())
            .map(|h| h.to_string())
            .filter(|s| !s.trim().is_empty());

        let mut lines: Vec<String> = Vec::new();
        if let Ok(notif) = n.Notification() {
            if let Ok(visual) = notif.Visual() {
                let binding_opt = KnownNotificationBindings::ToastGeneric()
                    .ok()
                    .and_then(|name| visual.GetBinding(&name).ok())
                    .or_else(|| visual.Bindings().ok().and_then(|v| v.GetAt(0).ok()));
                if let Some(binding) = binding_opt {
                    if let Ok(elements) = binding.GetTextElements() {
                        if let Ok(count) = elements.Size() {
                            for i in 0..count {
                                if let Ok(el) = elements.GetAt(i) {
                                    if let Ok(txt) = el.Text() {
                                        let trimmed = txt.to_string().trim().to_string();
                                        if !trimmed.is_empty() {
                                            lines.push(trimmed);
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        let title = lines.first().cloned();
        let body = if lines.len() > 1 {
            Some(lines[1..].join("\n"))
        } else {
            None
        };

        // WinRT DateTime.UniversalTime counts 100ns ticks since 1601-01-01 UTC
        let creation_timestamp_rfc3339 = n.CreationTime().ok().and_then(|dt| {
            const WIN_TO_UNIX_TICKS: i64 = 116_444_736_000_000_000;
            let unix_nanos = (dt.UniversalTime - WIN_TO_UNIX_TICKS).saturating_mul(100);
            let secs = unix_nanos.div_euclid(1_000_000_000);
            let nsecs = unix_nanos.rem_euclid(1_000_000_000) as u32;
            DateTime::<Utc>::from_timestamp(secs, nsecs).map(|d| d.to_rfc3339())
        });

        Some(RawWindowsNotification {
            external_id,
            aumid,
            package_family_name,
            app_display_name,
            title,
            body,
            creation_timestamp_rfc3339,
        })
    }

    pub fn fetch_active_toast_notifications() -> Result<Vec<RawWindowsNotification>, String> {
        if current_package_family_name().is_none() {
            return Err("Package identity required".into());
        }
        let listener =
            UserNotificationListener::Current().map_err(|e| format!("Listener error: {e}"))?;
        if listener.GetAccessStatus().ok() != Some(UserNotificationListenerAccessStatus::Allowed) {
            return Err("Notification access not allowed".into());
        }
        let op = listener
            .GetNotificationsAsync(NotificationKinds::Toast)
            .map_err(|e| format!("GetNotificationsAsync failed: {e}"))?;
        let list = wait_async(&op, Duration::from_secs(6))?;
        let count = list.Size().unwrap_or(0);
        let mut out = Vec::with_capacity(count as usize);
        for i in 0..count {
            if let Ok(item) = list.GetAt(i) {
                if let Some(raw) = extract_raw(&item) {
                    out.push(raw);
                }
            }
        }
        Ok(out)
    }

    pub fn subscribe_notification_changes<F>(on_change: F) -> Result<SubscriptionHandle, String>
    where
        F: Fn(u32, bool) + Send + Sync + 'static,
    {
        if current_package_family_name().is_none() {
            return Err("Package identity required".into());
        }
        let listener =
            UserNotificationListener::Current().map_err(|e| format!("Listener error: {e}"))?;
        let handler: TypedEventHandler<UserNotificationListener, UserNotificationChangedEventArgs> =
            TypedEventHandler::new(move |_, args: Ref<'_, UserNotificationChangedEventArgs>| {
                if let Some(arg) = args.as_ref() {
                    let kind = arg
                        .ChangeKind()
                        .unwrap_or(UserNotificationChangedKind::Added);
                    if let Ok(id) = arg.UserNotificationId() {
                        let is_removed = kind == UserNotificationChangedKind::Removed;
                        on_change(id, is_removed);
                    }
                }
                Ok(())
            });
        let token = listener
            .NotificationChanged(&handler)
            .map_err(|e| format!("NotificationChanged subscription failed: {e}"))?;
        Ok(SubscriptionHandle { listener, token })
    }

    pub fn remove_windows_toast(external_id: u32) -> Result<(), String> {
        if current_package_family_name().is_none() {
            return Ok(());
        }
        let listener =
            UserNotificationListener::Current().map_err(|e| format!("Listener error: {e}"))?;
        if listener.GetAccessStatus().ok() == Some(UserNotificationListenerAccessStatus::Allowed) {
            listener
                .RemoveNotification(external_id)
                .map_err(|e| format!("RemoveNotification failed: {e}"))?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "windows")]
    #[test]
    fn probe_listener_reports_honest_package_identity_or_permission_state() {
        let pfn = current_package_family_name();
        let (probed_pfn, state, _msg) = probe_listener_access();
        assert_eq!(pfn, probed_pfn);
        if pfn.is_none() {
            assert_eq!(state, NotificationListenerState::PackageIdentityRequired);
            // Must never falsely claim Listening when running unpackaged
            assert!(subscribe_notification_changes(|_, _| {}).is_err());
        } else {
            assert!(matches!(
                state,
                NotificationListenerState::Listening
                    | NotificationListenerState::PermissionRequired
                    | NotificationListenerState::PermissionDenied
                    | NotificationListenerState::Error
            ));
        }
    }
}
