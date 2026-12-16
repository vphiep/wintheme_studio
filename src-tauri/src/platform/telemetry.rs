use std::sync::Mutex;

use crate::models::liquid_glass::SystemTelemetry;
use crate::platform::audio::AudioPlatform;

static PREV_CPU_TIMES: Mutex<Option<(u64, u64, u64)>> = Mutex::new(None);

pub struct TelemetryPlatform;

impl TelemetryPlatform {
    #[cfg(target_os = "windows")]
    fn sample_cpu_percent() -> f32 {
        use windows::Win32::Foundation::FILETIME;
        use windows::Win32::System::Threading::GetSystemTimes;

        let ft_to_u64 = |ft: FILETIME| -> u64 { ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64) };

        let mut idle = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();
        if unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)) }.is_err() {
            return 0.0;
        }
        let i = ft_to_u64(idle);
        let k = ft_to_u64(kernel);
        let u = ft_to_u64(user);

        if let Ok(mut guard) = PREV_CPU_TIMES.lock() {
            let pct = if let Some((pi, pk, pu)) = *guard {
                let di = i.saturating_sub(pi);
                let dk = k.saturating_sub(pk);
                let du = u.saturating_sub(pu);
                let total = dk + du;
                if total > 0 {
                    (((total.saturating_sub(di)) as f64 / total as f64) * 100.0).clamp(0.0, 100.0) as f32
                } else {
                    0.0
                }
            } else {
                8.0
            };
            *guard = Some((i, k, u));
            pct
        } else {
            0.0
        }
    }

    #[cfg(target_os = "windows")]
    fn sample_memory_percent() -> f32 {
        use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

        let mut status = MEMORYSTATUSEX {
            dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        if unsafe { GlobalMemoryStatusEx(&mut status) }.is_ok() {
            status.dwMemoryLoad as f32
        } else {
            45.0
        }
    }

    #[cfg(target_os = "windows")]
    pub fn sample_telemetry() -> SystemTelemetry {
        use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
        use windows::Win32::UI::WindowsAndMessaging::{
            SystemParametersInfoW, SPI_GETCLIENTAREAANIMATION,
        };

        let mut power = SYSTEM_POWER_STATUS::default();
        let (battery_percent, on_ac_power) = unsafe {
            if GetSystemPowerStatus(&mut power).is_ok() {
                let pct = if power.BatteryLifePercent <= 100 {
                    Some(power.BatteryLifePercent)
                } else {
                    None
                };
                (pct, power.ACLineStatus == 1)
            } else {
                (None, true)
            }
        };

        let mut animations_enabled: i32 = 1;
        unsafe {
            let _ = SystemParametersInfoW(
                SPI_GETCLIENTAREAANIMATION,
                0,
                Some(&mut animations_enabled as *mut i32 as *mut std::ffi::c_void),
                Default::default(),
            );
        }

        let (volume_percent, muted) = AudioPlatform::get_master_audio().unwrap_or((64, false));
        let (brightness_percent, brightness_supported) = AudioPlatform::get_brightness_cached();

        let network = crate::platform::system_status::network_status();

        let privacy = crate::platform::system_status::privacy_usage();
        SystemTelemetry {
            battery_percent,
            on_ac_power,
            volume_percent,
            muted,
            // mic_active = microphone switched on (not muted); mic_in_use = an app is capturing.
            mic_active: !AudioPlatform::get_mic_muted().unwrap_or(true),
            mic_in_use: !privacy.mic_apps.is_empty(),
            camera_in_use: !privacy.camera_apps.is_empty(),
            mic_apps: privacy.mic_apps,
            camera_apps: privacy.camera_apps,
            network_connected: network.connected,
            network_label: network.label,
            network_type: network.kind,
            cpu_usage_percent: Self::sample_cpu_percent(),
            memory_usage_percent: Self::sample_memory_percent(),
            reduced_motion: animations_enabled == 0,
            brightness_percent,
            brightness_supported,
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn sample_telemetry() -> SystemTelemetry {
        SystemTelemetry::default()
    }
}
