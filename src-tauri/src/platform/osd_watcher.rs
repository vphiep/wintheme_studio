//! Watches system volume / brightness and raises an `island:hud` event so the Dynamic Island can
//! show a NotchNook / MediaMate style HUD instead of the Windows OSD.
//!
//! - Volume: a cached `IAudioEndpointVolume` is polled (an in-process read, ~µs) every 80 ms and
//!   re-created every few seconds so default-device switches are followed.
//! - Brightness: event-driven through the WMI `WmiMonitorBrightnessEvent` notification query —
//!   no polling (only fires on displays that support WMI brightness, e.g. laptop panels).
//! - Optional best-effort suppression of the legacy Windows volume OSD (`NativeHWNDHost`).
//!   Newer Windows 11 flyouts live inside the shell and expose no public API to hide them.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::AppHandle;

pub struct OsdWatcher {
    hud_enabled: Arc<AtomicBool>,
    hide_osd: Arc<AtomicBool>,
}

impl OsdWatcher {
    pub fn start(app: AppHandle, hud_enabled: bool, hide_osd: bool) -> Self {
        let hud = Arc::new(AtomicBool::new(hud_enabled));
        let hide = Arc::new(AtomicBool::new(hide_osd));

        #[cfg(target_os = "windows")]
        {
            let (app_v, hud_v, hide_v) = (app.clone(), Arc::clone(&hud), Arc::clone(&hide));
            std::thread::Builder::new()
                .name("osd-volume-watcher".into())
                .spawn(move || windows_impl::volume_loop(app_v, hud_v, hide_v))
                .ok();

            let (app_b, hud_b) = (app, Arc::clone(&hud));
            std::thread::Builder::new()
                .name("osd-brightness-watcher".into())
                .spawn(move || windows_impl::brightness_loop(app_b, hud_b))
                .ok();
        }
        #[cfg(not(target_os = "windows"))]
        let _ = app;

        Self {
            hud_enabled: hud,
            hide_osd: hide,
        }
    }

    pub fn configure(&self, hud_enabled: bool, hide_osd: bool) {
        self.hud_enabled.store(hud_enabled, Ordering::Relaxed);
        self.hide_osd.store(hide_osd, Ordering::Relaxed);
    }
}

#[cfg(target_os = "windows")]
mod windows_impl {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    use tauri::AppHandle;
    use windows::core::{w, BSTR, PCWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoSetProxyBlanket, CLSCTX_ALL, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED, EOAC_NONE, RPC_C_AUTHN_LEVEL_CALL, RPC_C_IMP_LEVEL_IMPERSONATE,
    };
    use windows::Win32::System::Rpc::{RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE};
    use windows::Win32::System::Wmi::{
        IWbemClassObject, IWbemLocator, IWbemServices, WbemLocator, WBEM_FLAG_FORWARD_ONLY,
        WBEM_FLAG_RETURN_IMMEDIATELY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{FindWindowExW, ShowWindow, SW_MINIMIZE, SW_RESTORE};

    use crate::events::emit_island_hud;
    use crate::models::liquid_glass::IslandHudEvent;

    const POLL: Duration = Duration::from_millis(80);
    const REFRESH_ENDPOINT: Duration = Duration::from_secs(4);

    fn open_endpoint() -> Option<IAudioEndpointVolume> {
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
            let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole).ok()?;
            device.Activate(CLSCTX_ALL, None).ok()
        }
    }

    fn read(vol: &IAudioEndpointVolume) -> Option<(u8, bool)> {
        unsafe {
            let scalar = vol.GetMasterVolumeLevelScalar().ok()?;
            let muted = vol.GetMute().ok()?.as_bool();
            Some(((scalar.clamp(0.0, 1.0) * 100.0).round() as u8, muted))
        }
    }

    /// Legacy (Windows 10 / early Windows 11) volume OSD host window.
    fn find_legacy_osd() -> Option<HWND> {
        unsafe {
            let mut after: Option<HWND> = None;
            for _ in 0..32 {
                let host = FindWindowExW(None, after, w!("NativeHWNDHost"), PCWSTR::null()).ok()?;
                if FindWindowExW(Some(host), None, w!("DirectUIHWND"), PCWSTR::null()).is_ok() {
                    return Some(host);
                }
                after = Some(host);
            }
            None
        }
    }

    pub fn volume_loop(app: AppHandle, hud: Arc<AtomicBool>, hide_osd: Arc<AtomicBool>) {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        let mut endpoint: Option<IAudioEndpointVolume> = None;
        let mut opened_at = Instant::now() - REFRESH_ENDPOINT;
        let mut last: Option<(u8, bool)> = None;
        let mut osd_hidden = false;
        let mut last_osd_check = Instant::now() - Duration::from_secs(10);

        loop {
            std::thread::sleep(POLL);

            if endpoint.is_none() || opened_at.elapsed() >= REFRESH_ENDPOINT {
                endpoint = open_endpoint();
                opened_at = Instant::now();
                // Re-baseline after (re)opening so a device switch doesn't flash a HUD.
                last = endpoint.as_ref().and_then(read);
                continue;
            }

            let Some(current) = endpoint.as_ref().and_then(read) else {
                endpoint = None;
                continue;
            };

            if last != Some(current) {
                if last.is_some() && hud.load(Ordering::Relaxed) {
                    emit_island_hud(
                        &app,
                        &IslandHudEvent {
                            kind: "volume".into(),
                            value: current.0,
                            muted: current.1,
                            ..Default::default()
                        },
                    );
                }
                last = Some(current);
            }

            // The legacy OSD window only exists after the first media-key press, so look for it
            // periodically while suppression is enabled.
            let want_hidden = hide_osd.load(Ordering::Relaxed) && hud.load(Ordering::Relaxed);
            if want_hidden != osd_hidden || (want_hidden && last_osd_check.elapsed() > Duration::from_secs(5)) {
                last_osd_check = Instant::now();
                if let Some(hwnd) = find_legacy_osd() {
                    unsafe {
                        let _ = ShowWindow(hwnd, if want_hidden { SW_MINIMIZE } else { SW_RESTORE });
                    }
                    osd_hidden = want_hidden;
                } else if !want_hidden {
                    osd_hidden = false;
                }
            }
        }
    }

    fn read_brightness(obj: &IWbemClassObject) -> Option<u8> {
        use windows::Win32::System::Variant::{
            VariantClear, VARIANT, VT_I2, VT_I4, VT_UI1, VT_UI2, VT_UI4,
        };
        unsafe {
            let mut value = VARIANT::default();
            obj.Get(w!("Brightness"), 0, &mut value, None, None).ok()?;
            let inner = &value.Anonymous.Anonymous;
            let parsed = match inner.vt {
                VT_UI1 => Some(inner.Anonymous.bVal as i64),
                VT_I2 => Some(inner.Anonymous.iVal as i64),
                VT_UI2 => Some(inner.Anonymous.uiVal as i64),
                VT_I4 => Some(inner.Anonymous.lVal as i64),
                VT_UI4 => Some(inner.Anonymous.ulVal as i64),
                _ => None,
            };
            let _ = VariantClear(&mut value);
            parsed.map(|n| n.clamp(0, 100) as u8)
        }
    }

    pub fn brightness_loop(app: AppHandle, hud: Arc<AtomicBool>) {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        loop {
            if let Err(err) = watch_brightness_events(&app, &hud) {
                tracing::debug!("Brightness watcher unavailable: {err}");
            }
            // No WMI brightness provider (desktop monitor) or the query dropped: back off.
            std::thread::sleep(Duration::from_secs(30));
        }
    }

    fn watch_brightness_events(app: &AppHandle, hud: &AtomicBool) -> windows::core::Result<()> {
        unsafe {
            let locator: IWbemLocator = CoCreateInstance(&WbemLocator, None, CLSCTX_INPROC_SERVER)?;
            let services: IWbemServices = locator.ConnectServer(
                &BSTR::from("ROOT\\WMI"),
                &BSTR::new(),
                &BSTR::new(),
                &BSTR::new(),
                0,
                &BSTR::new(),
                None,
            )?;
            CoSetProxyBlanket(
                &services,
                RPC_C_AUTHN_WINNT,
                RPC_C_AUTHZ_NONE,
                PCWSTR::null(),
                RPC_C_AUTHN_LEVEL_CALL,
                RPC_C_IMP_LEVEL_IMPERSONATE,
                None,
                EOAC_NONE,
            )?;
            let events = services.ExecNotificationQuery(
                &BSTR::from("WQL"),
                &BSTR::from("SELECT * FROM WmiMonitorBrightnessEvent"),
                WBEM_FLAG_RETURN_IMMEDIATELY | WBEM_FLAG_FORWARD_ONLY,
                None,
            )?;

            loop {
                let mut objs: [Option<IWbemClassObject>; 1] = [None];
                let mut returned = 0u32;
                // Blocks up to 2s waiting for the next brightness change.
                let hr = events.Next(2000, &mut objs, &mut returned);
                if hr.is_err() {
                    return hr.ok();
                }
                if returned == 0 {
                    continue;
                }
                if let Some(obj) = objs[0].take() {
                    if let Some(value) = read_brightness(&obj) {
                        crate::platform::audio::AudioPlatform::note_brightness(value);
                        if hud.load(Ordering::Relaxed) {
                            emit_island_hud(
                                app,
                                &IslandHudEvent {
                                    kind: "brightness".into(),
                                    value,
                                    muted: false,
                                    ..Default::default()
                                },
                            );
                        }
                    }
                }
            }
        }
    }
}
