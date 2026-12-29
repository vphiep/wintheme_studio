//! Phase 2C — DXGI Adapter, Output Enumeration, Refresh Rate, and Desktop Duplication Diagnostics.

use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::native_diagnostics::session::EnvironmentContext;
use crate::native_diagnostics::{TestCaseResult, TestStatus};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DxgiOutputInfo {
    pub device_name: String,
    pub desktop_rect: (i32, i32, i32, i32),
    pub width: i32,
    pub height: i32,
    pub attached_to_desktop: bool,
    pub rotation: u32,
    pub refresh_rate_hz: u32,
    pub duplicate_output_ok: bool,
    pub duplicate_output_hr: String,
    #[serde(default)]
    pub duplicate_output1_ok: bool,
    #[serde(default)]
    pub duplicate_output1_hr: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub desktop_image_in_system_memory: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duplication_mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DxgiAdapterInfo {
    pub index: u32,
    pub description: String,
    pub vendor_id: String,
    pub device_id: String,
    pub dedicated_vram_mb: u64,
    pub shared_system_mem_mb: u64,
    pub is_software_warp: bool,
    #[serde(default)]
    pub d3d11_feature_level: String,
    #[serde(default)]
    pub d3d11_create_hr: String,
    pub outputs: Vec<DxgiOutputInfo>,
}

#[cfg(target_os = "windows")]
fn query_output_refresh_hz(device_name_wide: &[u16]) -> u32 {
    use windows::core::PCWSTR;
    use windows::Win32::Graphics::Gdi::{EnumDisplaySettingsW, DEVMODEW, ENUM_CURRENT_SETTINGS};
    let mut dm = DEVMODEW {
        dmSize: std::mem::size_of::<DEVMODEW>() as u16,
        ..Default::default()
    };
    unsafe {
        if EnumDisplaySettingsW(PCWSTR(device_name_wide.as_ptr()), ENUM_CURRENT_SETTINGS, &mut dm)
            .as_bool()
        {
            dm.dmDisplayFrequency
        } else {
            0
        }
    }
}

#[cfg(target_os = "windows")]
pub fn enumerate_dxgi_topology(probe_duplication: bool) -> Result<Vec<DxgiAdapterInfo>, String> {
    use windows::core::Interface;
    use windows::Win32::Graphics::Direct3D::{
        D3D_DRIVER_TYPE_UNKNOWN, D3D_FEATURE_LEVEL, D3D_FEATURE_LEVEL_11_0, D3D_FEATURE_LEVEL_11_1,
    };
    use windows::Win32::Graphics::Direct3D11::{
        D3D11CreateDevice, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_SDK_VERSION,
    };
    use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIFactory1, IDXGIOutput1, IDXGIOutput5, DXGI_ADAPTER_FLAG_SOFTWARE,
    };

    unsafe {
        let factory: IDXGIFactory1 =
            CreateDXGIFactory1().map_err(|e| format!("CreateDXGIFactory1 failed: {e}"))?;
        let mut adapters = Vec::new();
        let mut idx: u32 = 0;

        while let Ok(adapter) = factory.EnumAdapters1(idx) {
            let desc = adapter
                .GetDesc1()
                .map_err(|e| format!("GetDesc1 failed on adapter {idx}: {e}"))?;
            let name_len = desc
                .Description
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(desc.Description.len());
            let description = String::from_utf16_lossy(&desc.Description[..name_len]);
            let is_software = (desc.Flags & (DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32)) != 0;

            let mut d3d_dev = None;
            let mut achieved_fl = D3D_FEATURE_LEVEL(0);
            let mut d3d11_create_hr = "skipped".to_string();
            if probe_duplication && !is_software {
                let levels = [D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0];
                match D3D11CreateDevice(
                    &adapter,
                    D3D_DRIVER_TYPE_UNKNOWN,
                    windows::Win32::Foundation::HMODULE::default(),
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                    Some(&levels),
                    D3D11_SDK_VERSION,
                    Some(&mut d3d_dev),
                    Some(&mut achieved_fl),
                    None,
                ) {
                    Ok(()) => d3d11_create_hr = "0x00000000".into(),
                    Err(e) => {
                        d3d11_create_hr =
                            format!("0x{:08X} ({})", e.code().0 as u32, e.message());
                    }
                }
            }
            let d3d11_feature_level = match achieved_fl {
                fl if fl == D3D_FEATURE_LEVEL_11_1 => "11_1".into(),
                fl if fl == D3D_FEATURE_LEVEL_11_0 => "11_0".into(),
                D3D_FEATURE_LEVEL(0) => "none".into(),
                D3D_FEATURE_LEVEL(v) => format!("0x{v:X}"),
            };

            let mut outputs = Vec::new();
            let mut out_idx: u32 = 0;
            while let Ok(output) = adapter.EnumOutputs(out_idx) {
                if let Ok(od) = output.GetDesc() {
                    let dlen = od
                        .DeviceName
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(od.DeviceName.len());
                    let device_name = String::from_utf16_lossy(&od.DeviceName[..dlen]);
                    let r = od.DesktopCoordinates;
                    let hz = query_output_refresh_hz(&od.DeviceName);

                    let mut dup_ok = false;
                    let mut dup_hr = "skipped".to_string();
                    let mut dup1_ok = false;
                    let mut dup1_hr = "skipped".to_string();
                    let mut in_sys_mem = None;
                    let mut dup_mode = None;

                    if probe_duplication {
                        if let Some(ref dev) = d3d_dev {
                            if let Ok(out5) = output.cast::<IDXGIOutput5>() {
                                let fmts = [DXGI_FORMAT_B8G8R8A8_UNORM];
                                match out5.DuplicateOutput1(dev, 0, &fmts) {
                                    Ok(dupl) => {
                                        let dd = dupl.GetDesc();
                                        in_sys_mem = Some(dd.DesktopImageInSystemMemory.as_bool());
                                        dup_mode = Some(format!(
                                            "{}x{} fmt={:?} rot={}",
                                            dd.ModeDesc.Width,
                                            dd.ModeDesc.Height,
                                            dd.ModeDesc.Format.0,
                                            dd.Rotation.0
                                        ));
                                        dup1_ok = true;
                                        dup1_hr = "0x00000000".into();
                                        drop(dupl);
                                    }
                                    Err(e) => {
                                        dup1_hr = format!(
                                            "0x{:08X} ({})",
                                            e.code().0 as u32,
                                            e.message()
                                        );
                                    }
                                }
                            } else {
                                dup1_hr = "IDXGIOutput5-unsupported".into();
                            }

                            match output.cast::<IDXGIOutput1>() {
                                Ok(out1) => match out1.DuplicateOutput(dev) {
                                    Ok(dupl) => {
                                        if in_sys_mem.is_none() {
                                            let dd = dupl.GetDesc();
                                            in_sys_mem =
                                                Some(dd.DesktopImageInSystemMemory.as_bool());
                                            dup_mode = Some(format!(
                                                "{}x{} fmt={:?} rot={}",
                                                dd.ModeDesc.Width,
                                                dd.ModeDesc.Height,
                                                dd.ModeDesc.Format.0,
                                                dd.Rotation.0
                                            ));
                                        }
                                        dup_ok = true;
                                        dup_hr = "0x00000000".into();
                                    }
                                    Err(e) => {
                                        dup_hr = format!(
                                            "0x{:08X} ({})",
                                            e.code().0 as u32,
                                            e.message()
                                        );
                                    }
                                },
                                Err(e) => {
                                    dup_hr = format!("IDXGIOutput1 cast 0x{:08X}", e.code().0 as u32);
                                }
                            }
                        } else {
                            dup_hr = "no-d3d11-device".into();
                            dup1_hr = "no-d3d11-device".into();
                        }
                    }

                    outputs.push(DxgiOutputInfo {
                        device_name,
                        desktop_rect: (r.left, r.top, r.right, r.bottom),
                        width: (r.right - r.left).max(0),
                        height: (r.bottom - r.top).max(0),
                        attached_to_desktop: od.AttachedToDesktop.as_bool(),
                        rotation: od.Rotation.0 as u32,
                        refresh_rate_hz: hz,
                        duplicate_output_ok: dup_ok || dup1_ok,
                        duplicate_output_hr: dup_hr,
                        duplicate_output1_ok: dup1_ok,
                        duplicate_output1_hr: dup1_hr,
                        desktop_image_in_system_memory: in_sys_mem,
                        duplication_mode: dup_mode,
                    });
                }
                out_idx += 1;
            }

            adapters.push(DxgiAdapterInfo {
                index: idx,
                description,
                vendor_id: format!("0x{:04X}", desc.VendorId),
                device_id: format!("0x{:04X}", desc.DeviceId),
                dedicated_vram_mb: (desc.DedicatedVideoMemory as u64) / (1024 * 1024),
                shared_system_mem_mb: (desc.SharedSystemMemory as u64) / (1024 * 1024),
                is_software_warp: is_software,
                d3d11_feature_level,
                d3d11_create_hr,
                outputs,
            });
            idx += 1;
        }
        Ok(adapters)
    }
}

#[cfg(not(target_os = "windows"))]
pub fn enumerate_dxgi_topology(_probe_duplication: bool) -> Result<Vec<DxgiAdapterInfo>, String> {
    Err("DXGI requires Windows".into())
}

pub fn run_dxgi_suite(env: &EnvironmentContext, logs: &mut Vec<String>) -> Vec<TestCaseResult> {
    let mut results = Vec::new();
    let t0 = Instant::now();

    match enumerate_dxgi_topology(true) {
        Ok(adapters) => {
            let hw_adapters = adapters.iter().filter(|a| !a.is_software_warp).count();
            let attached_outputs: Vec<&DxgiOutputInfo> = adapters
                .iter()
                .flat_map(|a| a.outputs.iter())
                .filter(|o| o.attached_to_desktop)
                .collect();
            let any_dup_ok = attached_outputs.iter().any(|o| o.duplicate_output_ok);
            let dup_hrs: Vec<String> = attached_outputs
                .iter()
                .map(|o| format!("{}={}", o.device_name, o.duplicate_output_hr))
                .collect();

            logs.push(format!(
                "[dxgi] adapters={} (hw={}), attached_outputs={}, duplicate_output_ok={}, hrs={:?}",
                adapters.len(),
                hw_adapters,
                attached_outputs.len(),
                any_dup_ok,
                dup_hrs
            ));

            results.push(TestCaseResult {
                id: "dxgi.adapter_and_output_enumeration".into(),
                suite: "dxgi".into(),
                name: "DXGI Adapter, Output Geometry & Refresh Rate Enumeration".into(),
                status: if !adapters.is_empty() && !attached_outputs.is_empty() {
                    TestStatus::Pass
                } else {
                    TestStatus::Fail
                },
                duration_ms: t0.elapsed().as_millis() as u64,
                summary: format!(
                    "{} adapter(s) ({} hardware), {} attached output(s): {}",
                    adapters.len(),
                    hw_adapters,
                    attached_outputs.len(),
                    attached_outputs
                        .iter()
                        .map(|o| format!("{} ({}x{}@{}Hz)", o.device_name, o.width, o.height, o.refresh_rate_hz))
                        .collect::<Vec<_>>()
                        .join(", ")
                ),
                reason: if attached_outputs.is_empty() {
                    Some("No attached DXGI display outputs enumerated".into())
                } else {
                    None
                },
                needed_to_complete: None,
                artifacts: vec![],
                details: serde_json::json!({ "adapters": adapters }),
            });

            // Separate Desktop Duplication capability verdict so isolated desktop E_ACCESSDENIED
            // is reported transparently as PARTIAL rather than masking adapter health.
            let dup_status = if any_dup_ok {
                TestStatus::Pass
            } else if !env.is_interactive_default_desktop {
                TestStatus::Partial
            } else {
                TestStatus::Fail
            };
            results.push(TestCaseResult {
                id: "dxgi.desktop_duplication_probe".into(),
                suite: "dxgi".into(),
                name: "DXGI IDXGIOutput1::DuplicateOutput Acquisition Probe".into(),
                status: dup_status,
                duration_ms: t0.elapsed().as_millis() as u64,
                summary: if any_dup_ok {
                    format!("IDXGIOutput1::DuplicateOutput succeeded ({})", dup_hrs.join(", "))
                } else {
                    format!("IDXGIOutput1::DuplicateOutput unavailable ({})", dup_hrs.join(", "))
                },
                reason: (!any_dup_ok).then(|| {
                    if !env.is_interactive_default_desktop {
                        format!(
                            "Windows denies DXGI Desktop Duplication (E_ACCESSDENIED) on isolated desktop '{}'",
                            env.desktop_name
                        )
                    } else {
                        format!("DuplicateOutput failed on interactive desktop: {}", dup_hrs.join(", "))
                    }
                }),
                needed_to_complete: (!any_dup_ok).then(|| {
                    "Run `cargo run --manifest-path src-tauri/Cargo.toml --bin native-test-harness -- --all` directly in a normal Windows user terminal on `WinSta0\\Default`."
                        .into()
                }),
                artifacts: vec![],
                details: serde_json::json!({
                    "desktopName": env.desktop_name,
                    "isInteractiveDefaultDesktop": env.is_interactive_default_desktop,
                    "duplicationResults": dup_hrs,
                }),
            });
        }
        Err(err) => {
            logs.push(format!("[dxgi] error: {err}"));
            results.push(TestCaseResult {
                id: "dxgi.adapter_and_output_enumeration".into(),
                suite: "dxgi".into(),
                name: "DXGI Adapter, Output Geometry & Refresh Rate Enumeration".into(),
                status: TestStatus::Fail,
                duration_ms: t0.elapsed().as_millis() as u64,
                summary: err.clone(),
                reason: Some(err),
                needed_to_complete: None,
                artifacts: vec![],
                details: serde_json::json!({}),
            });
        }
    }

    results
}
