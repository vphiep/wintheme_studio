use crate::errors::{AppError, AppResult};

pub struct AudioPlatform;

impl AudioPlatform {
    #[cfg(target_os = "windows")]
    pub fn get_master_audio() -> AppResult<(u8, bool)> {
        use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
        use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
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
                    .GetDefaultAudioEndpoint(eRender, eConsole)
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

    #[cfg(not(target_os = "windows"))]
    pub fn get_master_audio() -> AppResult<(u8, bool)> {
        Ok((64, false))
    }

    #[cfg(target_os = "windows")]
    pub fn set_master_volume(percent: u8) -> AppResult<u8> {
        use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
        use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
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
                    .GetDefaultAudioEndpoint(eRender, eConsole)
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

    #[cfg(not(target_os = "windows"))]
    pub fn set_master_volume(percent: u8) -> AppResult<u8> {
        Ok(percent.min(100))
    }

    #[cfg(target_os = "windows")]
    pub fn set_mute(muted: bool) -> AppResult<bool> {
        use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
        use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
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
                    .GetDefaultAudioEndpoint(eRender, eConsole)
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

    #[cfg(not(target_os = "windows"))]
    pub fn set_mute(muted: bool) -> AppResult<bool> {
        Ok(muted)
    }
}
