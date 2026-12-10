//! Small real-system helpers used by the notch / desktop shell:
//! - default playback / recording device names (WinRT `MediaDevice` + `DeviceInformation`)
//! - running process executable names (Toolhelp32 snapshot)
//! - a fullscreen "screen light" window (the notch flashlight)

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub const SCREEN_LIGHT_LABEL: &str = "screen-light";
pub const EVENT_SCREEN_LIGHT_CHANGED: &str = "screen-light:changed";

#[derive(Debug, Clone, serde::Serialize)]
pub struct AudioDevices {
    pub output: Option<String>,
    pub input: Option<String>,
}

#[cfg(target_os = "windows")]
pub fn audio_devices() -> AudioDevices {
    use windows::Devices::Enumeration::DeviceInformation;
    use windows::Media::Devices::{AudioDeviceRole, MediaDevice};

    let name_of = |id: windows::core::Result<windows::core::HSTRING>| -> Option<String> {
        let id = id.ok().filter(|id| !id.is_empty())?;
        let info = DeviceInformation::CreateFromIdAsync(&id).ok()?.join().ok()?;
        info.Name().ok().map(|n| n.to_string()).filter(|n| !n.is_empty())
    };
    AudioDevices {
        output: name_of(MediaDevice::GetDefaultAudioRenderId(AudioDeviceRole::Default)),
        input: name_of(MediaDevice::GetDefaultAudioCaptureId(AudioDeviceRole::Default)),
    }
}

#[cfg(not(target_os = "windows"))]
pub fn audio_devices() -> AudioDevices {
    AudioDevices { output: None, input: None }
}

/// Opens (or closes) a borderless, always-on-top warm-white window that covers the monitor the
/// island lives on — a real "flashlight" for video calls in the dark.
pub fn set_screen_light(app: &AppHandle, on: bool) -> Result<bool, String> {
    let existing = app.get_webview_window(SCREEN_LIGHT_LABEL);
    if !on {
        if let Some(window) = existing {
            let _ = window.destroy();
        }
        let _ = app.emit(EVENT_SCREEN_LIGHT_CHANGED, false);
        return Ok(false);
    }
    if let Some(window) = existing {
        let _ = window.set_focus();
        let _ = app.emit(EVENT_SCREEN_LIGHT_CHANGED, true);
        return Ok(true);
    }

    let monitor = app
        .get_webview_window("dynamic-island")
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());

    let mut builder = WebviewWindowBuilder::new(
        app,
        SCREEN_LIGHT_LABEL,
        WebviewUrl::App("index.html?window=screen-light".into()),
    )
    .title("Screen light")
    .additional_browser_args(crate::platform::webview_power::WEBVIEW_BROWSER_ARGS)
    .decorations(false)
    .resizable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .shadow(false)
    .focused(true);

    if let Some(monitor) = monitor {
        let scale = monitor.scale_factor();
        let pos = monitor.position().to_logical::<f64>(scale);
        let size = monitor.size().to_logical::<f64>(scale);
        builder = builder.position(pos.x, pos.y).inner_size(size.width, size.height);
    } else {
        builder = builder.maximized(true);
    }

    let window = builder.build().map_err(|e| e.to_string())?;
    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            let _ = handle.emit(EVENT_SCREEN_LIGHT_CHANGED, false);
        }
    });
    let _ = app.emit(EVENT_SCREEN_LIGHT_CHANGED, true);
    Ok(true)
}

#[cfg(test)]
mod tests {
    #[test]
    fn reads_audio_devices() {
        let devices = super::audio_devices();
        println!("devices: {devices:?}");
    }
}
