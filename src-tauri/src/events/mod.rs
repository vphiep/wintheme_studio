use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

use tauri::{AppHandle, Emitter, Manager};

use crate::models::liquid_glass::{
    AudioSpectrumFrame, DynamicIslandState, IslandHudEvent, LiquidGlassWorkspace, SystemTelemetry,
};
use crate::models::notification::{
    NotificationCenterSnapshot, NotificationListenerSnapshot, UnifiedNotification,
};
use crate::models::settings::CurrentAppearanceSnapshot;

pub const EVENT_ISLAND_STATE: &str = "island:state-changed";
pub const EVENT_TELEMETRY_UPDATE: &str = "system:telemetry";
pub const EVENT_AUDIO_SPECTRUM: &str = "audio:spectrum";
pub const EVENT_WORKSPACE_UPDATED: &str = "workspace:changed";
pub const EVENT_APPEARANCE_UPDATED: &str = "appearance:changed";
pub const EVENT_ISLAND_HUD: &str = "island:hud";
pub const EVENT_NOTIFICATION_CREATED: &str = "notifications:created";
pub const EVENT_NOTIFICATION_UPDATED: &str = "notifications:updated";
pub const EVENT_NOTIFICATION_REMOVED: &str = "notifications:removed";
pub const EVENT_NOTIFICATION_CENTER: &str = "notifications:center-updated";
pub const EVENT_NOTIFICATION_LISTENER_STATUS: &str = "notifications:listener-status";
pub const EVENT_MUSIC_IMPORT_PROGRESS: &str = "music-import:progress";
pub const EVENT_MUSIC_LIBRARY_CHANGED: &str = "music-library:changed";

pub fn emit_island_state(app: &AppHandle, state: &DynamicIslandState) {
    if let Err(err) = app.emit(EVENT_ISLAND_STATE, state) {
        tracing::warn!("Failed to emit {}: {}", EVENT_ISLAND_STATE, err);
    }
}

pub fn emit_telemetry(app: &AppHandle, telemetry: &SystemTelemetry) {
    if let Err(err) = app.emit(EVENT_TELEMETRY_UPDATE, telemetry) {
        tracing::warn!("Failed to emit {}: {}", EVENT_TELEMETRY_UPDATE, err);
    }
}

/// Rounds to 1e-4. Every band / sample is in [-1, 1] and drawn at pixel scale, so the extra
/// f32 digits (`7.370185e-7`, `0.0045418036`) were pure IPC weight: a frame shrinks from
/// ~970 to ~420 bytes of JSON, and it is sent at the visualiser FPS (30-60/s).
fn quantize(v: f32) -> f32 {
    if !v.is_finite() {
        return 0.0;
    }
    let q = (v * 10_000.0).round() / 10_000.0;
    if q == 0.0 {
        0.0 // drop "-0"
    } else {
        q
    }
}

fn quantized_spectrum(frame: &AudioSpectrumFrame) -> AudioSpectrumFrame {
    AudioSpectrumFrame {
        playing: frame.playing,
        amplitude: quantize(frame.amplitude),
        peak: quantize(frame.peak),
        sub_bass: quantize(frame.sub_bass),
        bass: quantize(frame.bass),
        mid: quantize(frame.mid),
        high_mid: quantize(frame.high_mid),
        treble: quantize(frame.treble),
        beat: quantize(frame.beat),
        transient: quantize(frame.transient),
        energy: quantize(frame.energy),
        spectrum: frame.spectrum.iter().copied().map(quantize).collect(),
        waveform: frame.waveform.iter().copied().map(quantize).collect(),
        levels: frame.levels.iter().copied().map(quantize).collect(),
        melody: quantize(frame.melody),
        melody_clarity: quantize(frame.melody_clarity),
    }
}

static AUDIO_SUBSCRIBER_TRACKING_ACTIVE: AtomicBool = AtomicBool::new(false);
static AUDIO_SUBSCRIBED_WINDOWS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

fn audio_subscribed_windows() -> &'static Mutex<HashSet<String>> {
    AUDIO_SUBSCRIBED_WINDOWS.get_or_init(|| Mutex::new(HashSet::new()))
}

/// Records whether a specific webview window currently has active `spectrumBus` consumers.
/// Once any window reports subscription state, idle windows (e.g. resting compact Dynamic Island
/// with no media playing) no longer force continuous WASAPI FFT computation.
pub fn set_audio_spectrum_subscribed(window_label: &str, subscribed: bool) {
    AUDIO_SUBSCRIBER_TRACKING_ACTIVE.store(true, Ordering::Release);
    if let Ok(mut set) = audio_subscribed_windows().lock() {
        if subscribed {
            set.insert(window_label.to_string());
        } else {
            set.remove(window_label);
        }
    }
}

fn is_window_audio_subscribed(window_label: &str) -> bool {
    if !AUDIO_SUBSCRIBER_TRACKING_ACTIVE.load(Ordering::Acquire) {
        return true;
    }
    audio_subscribed_windows()
        .lock()
        .map(|s| s.contains(window_label))
        .unwrap_or(true)
}

/// A window that is on screen, asked of Windows directly. `WebviewWindow::is_visible` waits for
/// the main thread to answer, and the capture loop asks several times per frame.
#[cfg(target_os = "windows")]
pub fn visible_hwnd(app: &AppHandle, label: &'static str) -> Option<isize> {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{IsWindow, IsWindowVisible};

    static HANDLES: Mutex<Vec<(&'static str, isize)>> = Mutex::new(Vec::new());
    let mut handles = HANDLES.lock().unwrap_or_else(|e| e.into_inner());
    // A lookup in Tauri's own list: no message to the main thread.
    let Some(window) = app.get_webview_window(label) else {
        handles.retain(|(l, _)| *l != label);
        return None;
    };
    let as_hwnd = |raw: isize| HWND(raw as *mut std::ffi::c_void);
    let known = handles.iter().find(|(l, _)| *l == label).map(|(_, h)| *h);
    // SAFETY: both calls accept any handle value.
    let hwnd = match known.filter(|h| unsafe { IsWindow(Some(as_hwnd(*h))).as_bool() }) {
        Some(h) => h,
        None => {
            handles.retain(|(l, _)| *l != label);
            // The main thread may be waiting for this list: do not hold it while asking.
            drop(handles);
            let h = window.hwnd().ok()?.0 as isize;
            HANDLES.lock().unwrap_or_else(|e| e.into_inner()).push((label, h));
            h
        }
    };
    unsafe { IsWindowVisible(as_hwnd(hwnd)).as_bool() }.then_some(hwnd)
}

#[cfg(not(target_os = "windows"))]
pub fn visible_hwnd(app: &AppHandle, label: &'static str) -> Option<isize> {
    app.get_webview_window(label)
        .is_some_and(|w| w.is_visible().unwrap_or(false))
        .then_some(0)
}

fn window_visible(app: &AppHandle, label: &'static str) -> bool {
    visible_hwnd(app, label).is_some()
}

pub fn fullscreen_player_visible(app: &AppHandle) -> bool {
    window_visible(app, "media-fullscreen")
}

/// Returns true when at least one non-dormant, visible window actually wants audio-reactive visuals.
pub fn has_active_audio_consumers(app: &AppHandle) -> bool {
    if crate::windows::island_window::IslandWindowManager::is_overlay_actively_visible()
        && is_window_audio_subscribed(crate::windows::island_window::DYNAMIC_ISLAND_LABEL)
    {
        return true;
    }
    if !crate::platform::webview_power::is_main_dormant()
        && is_window_audio_subscribed("main")
        && window_visible(app, "main")
    {
        return true;
    }
    is_window_audio_subscribed("media-fullscreen") && fullscreen_player_visible(app)
}

/// Hands a frame to one page: through its shared memory, or as an event when it has none.
/// Only the fullscreen player reads the raw levels.
fn send_audio_spectrum(app: &AppHandle, label: &str, frame: &AudioSpectrumFrame) {
    let levels = label == "media-fullscreen";
    if crate::platform::spectrum_buffer::write(label, frame, levels) {
        return;
    }
    let mut payload = quantized_spectrum(frame);
    if !levels {
        payload.levels.clear();
    }
    let _ = app.emit_to(label, EVENT_AUDIO_SPECTRUM, &payload);
}

pub fn emit_audio_spectrum(app: &AppHandle, frame: &AudioSpectrumFrame) {
    if crate::windows::island_window::IslandWindowManager::is_overlay_actively_visible()
        && is_window_audio_subscribed(crate::windows::island_window::DYNAMIC_ISLAND_LABEL)
    {
        send_audio_spectrum(app, crate::windows::island_window::DYNAMIC_ISLAND_LABEL, frame);
    }
    if !crate::platform::webview_power::is_main_dormant()
        && is_window_audio_subscribed("main")
        && window_visible(app, "main")
        // Nobody sees the previews behind the player, but they would redraw for every frame.
        && !crate::windows::media_fullscreen::covers_studio(app)
    {
        send_audio_spectrum(app, "main", frame);
    }
    if fullscreen_player_visible(app) {
        send_audio_spectrum(app, "media-fullscreen", frame);
    }
}

pub fn emit_workspace_updated(app: &AppHandle, workspace: &LiquidGlassWorkspace) {
    if let Err(err) = app.emit(EVENT_WORKSPACE_UPDATED, workspace) {
        tracing::warn!("Failed to emit {}: {}", EVENT_WORKSPACE_UPDATED, err);
    }
}

pub fn emit_appearance_updated(app: &AppHandle, snapshot: &CurrentAppearanceSnapshot) {
    if let Err(err) = app.emit(EVENT_APPEARANCE_UPDATED, snapshot) {
        tracing::warn!("Failed to emit {}: {}", EVENT_APPEARANCE_UPDATED, err);
    }
}

pub fn emit_island_hud(app: &AppHandle, hud: &IslandHudEvent) {
    if let Err(err) = app.emit(EVENT_ISLAND_HUD, hud) {
        tracing::warn!("Failed to emit {}: {}", EVENT_ISLAND_HUD, err);
    }
}

pub fn emit_notification_created(app: &AppHandle, notification: &UnifiedNotification) {
    if let Err(err) = app.emit(EVENT_NOTIFICATION_CREATED, notification) {
        tracing::warn!("Failed to emit {}: {}", EVENT_NOTIFICATION_CREATED, err);
    }
}

pub fn emit_notification_updated(app: &AppHandle, notification: &UnifiedNotification) {
    if let Err(err) = app.emit(EVENT_NOTIFICATION_UPDATED, notification) {
        tracing::warn!("Failed to emit {}: {}", EVENT_NOTIFICATION_UPDATED, err);
    }
}

pub fn emit_notification_removed(app: &AppHandle, notification: &UnifiedNotification) {
    if let Err(err) = app.emit(EVENT_NOTIFICATION_REMOVED, notification) {
        tracing::warn!("Failed to emit {}: {}", EVENT_NOTIFICATION_REMOVED, err);
    }
}

pub fn emit_notification_center(app: &AppHandle, snapshot: &NotificationCenterSnapshot) {
    if let Err(err) = app.emit(EVENT_NOTIFICATION_CENTER, snapshot) {
        tracing::warn!("Failed to emit {}: {}", EVENT_NOTIFICATION_CENTER, err);
    }
}

pub fn emit_notification_listener_status(
    app: &AppHandle,
    snapshot: &NotificationListenerSnapshot,
) {
    if let Err(err) = app.emit(EVENT_NOTIFICATION_LISTENER_STATUS, snapshot) {
        tracing::warn!(
            "Failed to emit {}: {}",
            EVENT_NOTIFICATION_LISTENER_STATUS,
            err
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spectrum_frames_are_quantized_for_ipc() {
        let frame = AudioSpectrumFrame {
            playing: true,
            amplitude: 0.04643602,
            mid: 0.004161962,
            sub_bass: 0.0000019180786,
            spectrum: vec![7.370185e-7, 0.0045418036, 0.99999],
            waveform: vec![-0.0012406677, -0.00001, f32::NAN],
            ..AudioSpectrumFrame::default()
        };
        let q = quantized_spectrum(&frame);
        assert_eq!(q.amplitude, 0.0464);
        assert_eq!(q.mid, 0.0042);
        assert_eq!(q.sub_bass, 0.0);
        assert_eq!(q.spectrum, vec![0.0, 0.0045, 1.0]);
        assert_eq!(q.waveform, vec![-0.0012, 0.0, 0.0]);
        let json = serde_json::to_string(&q).unwrap();
        assert!(!json.contains("e-") && !json.contains("-0,"), "{json}");
        let full = serde_json::to_string(&frame).unwrap_or_default();
        assert!(json.len() < full.len());
    }
}
