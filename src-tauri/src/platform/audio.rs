use std::sync::{Mutex, OnceLock};

use crate::errors::{AppError, AppResult};

static CACHED_BRIGHTNESS: Mutex<Option<(u8, bool)>> = Mutex::new(None);
static BRIGHTNESS_PROBE_STARTED: OnceLock<()> = OnceLock::new();

pub struct AudioPlatform;

impl AudioPlatform {
    #[cfg(target_os = "windows")]
    fn get_endpoint_audio(
        flow: windows::Win32::Media::Audio::EDataFlow,
    ) -> AppResult<(u8, bool)> {
        use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
        use windows::Win32::Media::Audio::{eConsole, IMMDeviceEnumerator, MMDeviceEnumerator};
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
        };

        unsafe {
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            let should_uninit = hr.is_ok();
            let result = (|| -> AppResult<(u8, bool)> {
                let enumerator: IMMDeviceEnumerator =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                        .map_err(|e| AppError::WindowsApi(format!("Audio enumerator failed: {e}")))?;
                let device = enumerator
                    .GetDefaultAudioEndpoint(flow, eConsole)
                    .map_err(|e| AppError::WindowsApi(format!("Default audio endpoint failed: {e}")))?;
                let vol: IAudioEndpointVolume = device
                    .Activate(CLSCTX_ALL, None)
                    .map_err(|e| AppError::WindowsApi(format!("IAudioEndpointVolume failed: {e}")))?;
                let scalar = vol
                    .GetMasterVolumeLevelScalar()
                    .map_err(|e| AppError::WindowsApi(format!("GetMasterVolumeLevelScalar failed: {e}")))?;
                let muted = vol
                    .GetMute()
                    .map_err(|e| AppError::WindowsApi(format!("GetMute failed: {e}")))?
                    .as_bool();
                Ok(((scalar.clamp(0.0, 1.0) * 100.0).round() as u8, muted))
            })();
            if should_uninit {
                CoUninitialize();
            }
            result
        }
    }

    #[cfg(target_os = "windows")]
    fn set_endpoint_volume(
        flow: windows::Win32::Media::Audio::EDataFlow,
        percent: u8,
    ) -> AppResult<u8> {
        use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
        use windows::Win32::Media::Audio::{eConsole, IMMDeviceEnumerator, MMDeviceEnumerator};
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
        };

        let clamped = percent.min(100);
        let scalar = (clamped as f32) / 100.0;

        unsafe {
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            let should_uninit = hr.is_ok();
            let result = (|| -> AppResult<u8> {
                let enumerator: IMMDeviceEnumerator =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                        .map_err(|e| AppError::WindowsApi(format!("Audio enumerator failed: {e}")))?;
                let device = enumerator
                    .GetDefaultAudioEndpoint(flow, eConsole)
                    .map_err(|e| AppError::WindowsApi(format!("Default audio endpoint failed: {e}")))?;
                let vol: IAudioEndpointVolume = device
                    .Activate(CLSCTX_ALL, None)
                    .map_err(|e| AppError::WindowsApi(format!("IAudioEndpointVolume failed: {e}")))?;
                vol.SetMasterVolumeLevelScalar(scalar, std::ptr::null())
                    .map_err(|e| AppError::WindowsApi(format!("SetMasterVolumeLevelScalar failed: {e}")))?;
                Ok(clamped)
            })();
            if should_uninit {
                CoUninitialize();
            }
            result
        }
    }

    #[cfg(target_os = "windows")]
    pub fn get_master_audio() -> AppResult<(u8, bool)> {
        Self::get_endpoint_audio(windows::Win32::Media::Audio::eRender)
    }

    #[cfg(not(target_os = "windows"))]
    pub fn get_master_audio() -> AppResult<(u8, bool)> {
        Ok((64, false))
    }

    #[cfg(target_os = "windows")]
    pub fn set_master_volume(percent: u8) -> AppResult<u8> {
        Self::set_endpoint_volume(windows::Win32::Media::Audio::eRender, percent)
    }

    #[cfg(not(target_os = "windows"))]
    pub fn set_master_volume(percent: u8) -> AppResult<u8> {
        Ok(percent.min(100))
    }

    #[cfg(target_os = "windows")]
    pub fn get_mic_volume() -> Option<u8> {
        Self::get_endpoint_audio(windows::Win32::Media::Audio::eCapture)
            .ok()
            .map(|(vol, _)| vol)
    }

    #[cfg(not(target_os = "windows"))]
    pub fn get_mic_volume() -> Option<u8> {
        Some(100)
    }

    #[cfg(target_os = "windows")]
    pub fn set_mic_volume(percent: u8) -> AppResult<u8> {
        Self::set_endpoint_volume(windows::Win32::Media::Audio::eCapture, percent)
    }

    #[cfg(not(target_os = "windows"))]
    pub fn set_mic_volume(percent: u8) -> AppResult<u8> {
        Ok(percent.min(100))
    }

    #[cfg(target_os = "windows")]
    fn set_endpoint_mute(
        flow: windows::Win32::Media::Audio::EDataFlow,
        muted: bool,
    ) -> AppResult<bool> {
        use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
        use windows::Win32::Media::Audio::{eConsole, IMMDeviceEnumerator, MMDeviceEnumerator};
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
        };

        unsafe {
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            let should_uninit = hr.is_ok();
            let result = (|| -> AppResult<bool> {
                let enumerator: IMMDeviceEnumerator =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                        .map_err(|e| AppError::WindowsApi(format!("Audio enumerator failed: {e}")))?;
                let device = enumerator
                    .GetDefaultAudioEndpoint(flow, eConsole)
                    .map_err(|e| AppError::WindowsApi(format!("Default audio endpoint failed: {e}")))?;
                let vol: IAudioEndpointVolume = device
                    .Activate(CLSCTX_ALL, None)
                    .map_err(|e| AppError::WindowsApi(format!("IAudioEndpointVolume failed: {e}")))?;
                vol.SetMute(muted, std::ptr::null())
                    .map_err(|e| AppError::WindowsApi(format!("SetMute failed: {e}")))?;
                Ok(muted)
            })();
            if should_uninit {
                CoUninitialize();
            }
            result
        }
    }

    /// Real mute state of the default capture (microphone) endpoint; `None` if there is no mic.
    #[cfg(target_os = "windows")]
    pub fn get_mic_muted() -> Option<bool> {
        use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
        use windows::Win32::Media::Audio::{eCapture, eConsole, IMMDeviceEnumerator, MMDeviceEnumerator};
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
        };
        unsafe {
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            let should_uninit = hr.is_ok();
            let result = (|| -> Option<bool> {
                let enumerator: IMMDeviceEnumerator =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
                let device = enumerator.GetDefaultAudioEndpoint(eCapture, eConsole).ok()?;
                let vol: IAudioEndpointVolume = device.Activate(CLSCTX_ALL, None).ok()?;
                vol.GetMute().ok().map(|m| m.as_bool())
            })();
            if should_uninit {
                CoUninitialize();
            }
            result
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn get_mic_muted() -> Option<bool> {
        None
    }

    #[cfg(target_os = "windows")]
    pub fn set_mute(muted: bool) -> AppResult<bool> {
        Self::set_endpoint_mute(windows::Win32::Media::Audio::eRender, muted)
    }

    #[cfg(target_os = "windows")]
    pub fn set_mic_mute(muted: bool) -> AppResult<bool> {
        Self::set_endpoint_mute(windows::Win32::Media::Audio::eCapture, muted)
    }

    #[cfg(not(target_os = "windows"))]
    pub fn set_mute(muted: bool) -> AppResult<bool> {
        Ok(muted)
    }

    #[cfg(not(target_os = "windows"))]
    pub fn set_mic_mute(muted: bool) -> AppResult<bool> {
        Ok(muted)
    }

    pub fn get_brightness_cached() -> (u8, bool) {
        #[cfg(target_os = "windows")]
        {
            BRIGHTNESS_PROBE_STARTED.get_or_init(|| {
                std::thread::Builder::new()
                    .name("wmi-brightness-probe".into())
                    .spawn(|| {
                        use std::os::windows::process::CommandExt;
                        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
                        let out = std::process::Command::new("powershell.exe")
                            .args([
                                "-NoProfile",
                                "-NonInteractive",
                                "-Command",
                                "(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty CurrentBrightness)",
                            ])
                            .creation_flags(CREATE_NO_WINDOW)
                            .output();
                        let val = out
                            .ok()
                            .filter(|o| o.status.success())
                            .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<u8>().ok());
                        if let Ok(mut g) = CACHED_BRIGHTNESS.lock() {
                            *g = Some(match val {
                                Some(pct) => (pct.min(100), true),
                                None => (80, false),
                            });
                        }
                    })
                    .ok();
            });
        }

        CACHED_BRIGHTNESS
            .lock()
            .ok()
            .and_then(|g| *g)
            .unwrap_or((80, false))
    }

    /// Records a brightness value observed from a WMI change event (implies WMI support).
    pub fn note_brightness(percent: u8) {
        if let Ok(mut g) = CACHED_BRIGHTNESS.lock() {
            *g = Some((percent.min(100), true));
        }
    }

    pub fn set_display_brightness(percent: u8) -> u8 {
        let clamped = percent.min(100);
        let supported = CACHED_BRIGHTNESS
            .lock()
            .ok()
            .and_then(|g| *g)
            .map(|(_, s)| s)
            .unwrap_or(false);

        if let Ok(mut g) = CACHED_BRIGHTNESS.lock() {
            *g = Some((clamped, supported));
        }

        #[cfg(target_os = "windows")]
        if supported {
            std::thread::Builder::new()
                .name("wmi-brightness-set".into())
                .spawn(move || {
                    use std::os::windows::process::CommandExt;
                    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
                    let script = format!(
                        "$m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction SilentlyContinue | Select-Object -First 1; if ($m) {{ Invoke-CimMethod -InputObject $m -MethodName WmiSetBrightness -Arguments @{{Timeout=1; Brightness={clamped}}} | Out-Null }}"
                    );
                    let _ = std::process::Command::new("powershell.exe")
                        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
                        .creation_flags(CREATE_NO_WINDOW)
                        .output();
                })
                .ok();
        }

        clamped
    }
}
