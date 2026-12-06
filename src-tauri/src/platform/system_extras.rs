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

/// Lower-case executable names (deduplicated, sorted) of running processes.
#[cfg(target_os = "windows")]
pub fn running_processes() -> Vec<String> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };

    let mut names = std::collections::BTreeSet::new();
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return Vec::new();
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snapshot, &mut entry).is_ok() {
            loop {
                let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..len]).to_lowercase();
                if !name.is_empty() {
                    names.insert(name);
                }
                if Process32NextW(snapshot, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snapshot);
    }
    names.into_iter().collect()
}

#[cfg(not(target_os = "windows"))]
pub fn running_processes() -> Vec<String> {
    Vec::new()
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
    fn reads_devices_and_processes() {
        let devices = super::audio_devices();
        let procs = super::running_processes();
        println!("devices: {devices:?}; {} processes, explorer: {}", procs.len(), procs.contains(&"explorer.exe".to_string()));
        assert!(!procs.is_empty());
    }
}
