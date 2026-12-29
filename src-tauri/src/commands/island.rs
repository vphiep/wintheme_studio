use tauri::{AppHandle, State};

use crate::errors::{AppError, AppResult};
use crate::events::emit_workspace_updated;
use crate::models::liquid_glass::{
    BrowserMediaContext, DynamicIslandConfig, DynamicIslandMode, DynamicIslandState,
    LiquidGlassWorkspace, MediaSessionInfo,
};
use crate::platform::displays::{DisplayBounds, DisplayPlatform};
use crate::platform::media_session::MediaSessionPlatform;
use crate::windows::island_window::IslandWindowManager;
use crate::AppState;

#[tauri::command]
pub async fn get_liquid_glass_workspace(
    state: State<'_, AppState>,
) -> AppResult<LiquidGlassWorkspace> {
    state.db.get_liquid_glass_workspace()
}

/// Saves the workspace-level fields (material, tint, lighting). The island config is owned by
/// `update_island_config`: whatever `island` the caller sends is ignored in favour of the live
/// runtime config, so a stale copy can no longer roll island settings back.
#[tauri::command]
pub async fn save_liquid_glass_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace: LiquidGlassWorkspace,
) -> AppResult<LiquidGlassWorkspace> {
    let live_island = state.island.snapshot()?.config;
    let saved = state.db.update_liquid_glass_workspace(|ws| {
        *ws = LiquidGlassWorkspace {
            island: live_island,
            ..workspace
        };
        Ok(())
    })?;
    publish_workspace(&app, &state, &saved);
    Ok(saved)
}

/// Applies a partial `LightingStudioConfig` (only the keys present in `patch`) atomically.
/// This is the write path for every lighting control: island popover, in-island studio,
/// Studio pages and presets.
#[tauri::command]
pub async fn update_lighting_config(
    app: AppHandle,
    state: State<'_, AppState>,
    patch: serde_json::Value,
) -> AppResult<LiquidGlassWorkspace> {
    let saved = state.db.update_liquid_glass_workspace(|ws| {
        ws.lighting = ws.lighting.with_patch(&patch)?;
        Ok(())
    })?;
    publish_workspace(&app, &state, &saved);
    Ok(saved)
}

fn publish_workspace(app: &AppHandle, state: &AppState, workspace: &LiquidGlassWorkspace) {
    state
        .audio_viz
        .configure_lighting(&workspace.lighting, workspace.island.audio_visualization_enabled);
    emit_workspace_updated(app, workspace);
}

#[tauri::command]
pub async fn get_island_state(state: State<'_, AppState>) -> AppResult<DynamicIslandState> {
    state.island.snapshot()
}

#[tauri::command]
pub async fn set_island_mode(
    app: AppHandle,
    state: State<'_, AppState>,
    mode: DynamicIslandMode,
) -> AppResult<DynamicIslandState> {
    state.island.set_mode(&app, mode)
}

#[tauri::command]
pub async fn update_island_config(
    app: AppHandle,
    state: State<'_, AppState>,
    config: DynamicIslandConfig,
) -> AppResult<DynamicIslandState> {
    state
        .audio_viz
        .configure(config.audio_visualization_enabled, config.visualization_fps);
    state
        .osd
        .configure(config.system_hud_enabled, config.hide_windows_osd);
    crate::windows::hotkey_manager::GlobalHotkeyManager::configure(
        config.global_hotkey_enabled,
        &config.global_hotkey_shortcut,
        &config.global_hotkey_action,
    );
    state.island.update_config(&app, &state.db, config)
}

#[tauri::command]
pub async fn control_media_session(
    app: AppHandle,
    state: State<'_, AppState>,
    action: String,
) -> AppResult<DynamicIslandState> {
    let selected = crate::platform::media_session::get_selected_session_id();
    if state.queue.as_island_media_overlay(selected.as_deref()).is_some() {
        let _ = state.queue.transport(&app, &state.db, &action, None);
    } else {
        let _ = MediaSessionPlatform::control_playback(&action);
    }
    let _ = state.island.sync_gsmtc_with_queue(&app, &state.queue);
    state.island.snapshot()
}

/// The playing track's cover at full resolution, as raw image bytes; empty when the thumbnail in
/// the island state is already the best available (see `services/hires_artwork.rs`).
#[tauri::command]
pub async fn get_hires_artwork(app: AppHandle, track_id: String) -> AppResult<tauri::ipc::Response> {
    use crate::platform::{local_player, media_session, media_site};
    use crate::services::hires_artwork::{browser_artwork_urls, is_music_source, ArtworkQuery};
    use crate::services::music_import::model::ProviderKind;

    let bytes = tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let st = app.try_state::<AppState>()?;
        let media = st.island.media_for_hires_artwork(&track_id)?;
        // The cover may arrive after the title: a new thumbnail is a new question.
        let thumbnail = media_session::thumbnail_bytes(&track_id).filter(|_| !media.artwork_is_browser_fallback);
        let key = format!("{track_id}#{}", thumbnail.as_ref().map_or(0, Vec::len));
        st.hires_artwork.resolve(&key, || {
            let site_id = media.site_id.as_deref();
            let app_id = media.source_app_id.to_ascii_lowercase();
            let in_browser = media_site::is_browser_aumid(&media.source_app_id);
            let page = media.browser_context.as_ref().filter(|_| in_browser);
            let local_image = st
                .queue
                .local_file_for_track(&track_id)
                .and_then(|file| local_player::read_file_cover(&file, 1000, 4_000_000));
            let mut provider_urls = Vec::new();
            if app_id.contains("spotify") || site_id == Some("spotify") {
                provider_urls.extend(st.queue.spotify_provider().current_cover_url(&media.title));
            }
            if app_id.contains("soundcloud") || site_id == Some("soundcloud") {
                provider_urls.extend(
                    st.music_import
                        .search_track_artwork(ProviderKind::Soundcloud, &format!("{} {}", media.title, media.artist)),
                );
            }
            ArtworkQuery {
                track_id: track_id.clone(),
                title: media.title.clone(),
                artist: media.artist.clone(),
                thumbnail,
                direct_urls: page
                    .map(|p| browser_artwork_urls(p.artwork_url.as_deref(), &p.page_url))
                    .unwrap_or_default(),
                provider_urls,
                local_image,
                allow_search: is_music_source(&media.source_app_id, site_id),
                region: st.music_import.region().map(str::to_string),
            }
        })
    })
    .await
    .map_err(|e| AppError::Internal(format!("Artwork worker failed: {e}")))?;
    Ok(tauri::ipc::Response::new(bytes.map(|b| b.as_ref().clone()).unwrap_or_default()))
}

#[tauri::command]
pub async fn push_island_notification(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
    body: String,
    app_name: String,
    severity: String,
) -> AppResult<DynamicIslandState> {
    state
        .notifications
        .push_internal(&app, title, body, app_name, severity)
}

#[tauri::command]
pub async fn dismiss_island_notification(
    app: AppHandle,
    state: State<'_, AppState>,
    notification_id: Option<String>,
    collapse_after: Option<bool>,
) -> AppResult<DynamicIslandState> {
    if let Some(ref id) = notification_id {
        state.notifications.sync_banner_dismissed(&app, id);
    }
    state.island.dismiss_notification_with_options(
        &app,
        notification_id,
        collapse_after.unwrap_or(false),
    )
}

#[tauri::command]
pub async fn update_island_media(
    app: AppHandle,
    state: State<'_, AppState>,
    media: MediaSessionInfo,
) -> AppResult<DynamicIslandState> {
    state.island.update_media(&app, media)
}

#[tauri::command]
pub async fn seek_media_session(
    app: AppHandle,
    state: State<'_, AppState>,
    position_seconds: f64,
) -> AppResult<DynamicIslandState> {
    let selected = crate::platform::media_session::get_selected_session_id();
    if state.queue.as_island_media_overlay(selected.as_deref()).is_some() {
        let snap = state
            .queue
            .transport(&app, &state.db, "seek", Some(position_seconds))?;
        let _ = state.island.sync_gsmtc_with_queue(&app, &state.queue);
        return state.island.confirm_seek(&app, snap.position_seconds);
    }
    let Some(confirmed) = MediaSessionPlatform::seek_playback(position_seconds) else {
        return Err(AppError::WindowsApi(
            "Active Windows media session did not confirm timeline seek.".into(),
        ));
    };
    state.island.confirm_seek(&app, confirmed)
}

#[tauri::command]
pub async fn reveal_island_window(app: AppHandle) -> AppResult<()> {
    crate::windows::island_window::IslandWindowManager::reveal(&app);
    Ok(())
}

#[tauri::command]
pub async fn set_island_quick_popover_open(
    app: AppHandle,
    state: State<'_, AppState>,
    open: bool,
) -> AppResult<()> {
    let snap = state.island.snapshot()?;
    IslandWindowManager::set_quick_popover_open(&app, &snap.config, snap.mode, open)
}

#[tauri::command]
pub async fn set_island_layout_bounds(
    app: AppHandle,
    state: State<'_, AppState>,
    width: f64,
    height: f64,
) -> AppResult<()> {
    let snap = state.island.snapshot()?;
    IslandWindowManager::set_overlay_layout_bounds(&app, &snap.config, snap.mode, width, height)
}

/// The overlay finished its exit animation (the entrance played backwards): close the window now.
#[tauri::command]
pub async fn finish_island_exit(app: AppHandle, generation: u32) -> AppResult<()> {
    IslandWindowManager::finish_exit(&app, generation)
}

/// The overlay finished its fullscreen exit animation: hide the window until fullscreen ends.
#[tauri::command]
pub async fn finish_fullscreen_hide(app: AppHandle, generation: u32) -> AppResult<()> {
    IslandWindowManager::finish_fullscreen_hide(&app, generation)
}

#[tauri::command]
pub async fn select_media_session(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: Option<String>,
) -> AppResult<DynamicIslandState> {
    let next = state.island.select_session(&app, session_id)?;
    let _ = state.island.sync_gsmtc_with_queue(&app, &state.queue);
    state.island.snapshot().or(Ok(next))
}

#[tauri::command]
pub async fn report_browser_media(
    app: AppHandle,
    state: State<'_, AppState>,
    context: Option<BrowserMediaContext>,
) -> AppResult<DynamicIslandState> {
    state.island.update_browser_context(&app, context)
}

#[tauri::command]
pub async fn open_studio_section(
    app: AppHandle,
    section: String,
    tab: Option<String>,
) -> AppResult<()> {
    crate::windows::lifecycle::WindowLifecycleManager::show_or_recreate_main_window_at(
        &app,
        Some(&section),
        tab.as_deref(),
    );
    Ok(())
}

#[tauri::command]
pub async fn list_display_bounds() -> AppResult<Vec<DisplayBounds>> {
    Ok(DisplayPlatform::enumerate_display_bounds())
}

#[tauri::command]
pub async fn set_island_input_focus(app: AppHandle, active: bool) -> AppResult<()> {
    crate::windows::dynamic_window_manager::DynamicWindowManager::set_input_focus(&app, active)
}

#[tauri::command]
pub async fn set_island_hit_regions(
    app: AppHandle,
    state: State<'_, AppState>,
    state_hint: String,
    notch: bool,
    animating: bool,
    popover_height: Option<f64>,
    regions: Vec<crate::windows::dynamic_window_manager::RoundedHitRect>,
) -> AppResult<()> {
    let snap = state.island.snapshot()?;
    crate::windows::dynamic_window_manager::DynamicWindowManager::update_hit_regions(
        &app,
        &snap.config,
        snap.mode,
        &state_hint,
        notch,
        animating,
        popover_height,
        regions,
    )
}

#[tauri::command]
pub async fn get_island_window_diagnostics(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<crate::windows::dynamic_window_manager::DynamicWindowDiagnostics> {
    let snap = state.island.snapshot()?;
    Ok(crate::windows::dynamic_window_manager::DynamicWindowManager::diagnostics(&app, &snap.config))
}

/// Opens (or reveals in Explorer) a file dropped on the island's file shelf.
/// Executables and scripts are always revealed instead of launched.
#[tauri::command]
pub async fn open_shelf_item(path: String, reveal: bool) -> AppResult<()> {
    let p = std::path::PathBuf::from(&path);
    if !p.is_absolute() || !p.exists() {
        return Err(crate::errors::AppError::WindowsApi(format!(
            "Shelf item no longer exists: {path}"
        )));
    }
    const RISKY: [&str; 12] = [
        "exe", "bat", "cmd", "com", "ps1", "vbs", "js", "msi", "scr", "lnk", "reg", "hta",
    ];
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    let reveal = reveal || RISKY.contains(&ext.as_str());
    crate::platform::win32::Win32Platform::shell_open_path(&p, reveal)
}

/// Probe the desktop pixels around the island overlay so the shared LiquidGlassMaterial
/// engine can adapt transparency, tint absorption and edge lighting to the real backdrop.
#[tauri::command]
pub async fn sample_island_backdrop(
    app: AppHandle,
) -> AppResult<crate::platform::backdrop_sampler::BackdropSample> {
    use tauri::Manager;
    let Some(win) = app.get_webview_window(crate::windows::island_window::DYNAMIC_ISLAND_LABEL)
    else {
        return Ok(Default::default());
    };
    let pos = win.outer_position().map_err(|e| AppError::Internal(e.to_string()))?;
    let size = win.outer_size().map_err(|e| AppError::Internal(e.to_string()))?;
    let (x, y, w, h) = (pos.x, pos.y, size.width as i32, size.height as i32);
    Ok(tauri::async_runtime::spawn_blocking(move || {
        crate::platform::backdrop_sampler::sample_around(x, y, w, h)
    })
    .await
    .unwrap_or_default())
}

/// HWND currently excluded from capture (0 = none), so a re-created window is excluded again.
static LENS_EXCLUDED_HWND: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

pub(crate) fn is_overlay_excluded_from_capture() -> bool {
    LENS_EXCLUDED_HWND.load(std::sync::atomic::Ordering::SeqCst) != 0
}

/// `SetWindowDisplayAffinity` must run on the thread that owns the window (the UI thread).
fn set_capture_exclusion(app: &AppHandle, hwnd: isize, exclude: bool) -> bool {
    let (tx, rx) = std::sync::mpsc::channel();
    let scheduled = app
        .run_on_main_thread(move || {
            let _ = tx.send(crate::platform::win32::Win32Platform::set_exclude_from_capture(
                hwnd, exclude,
            ));
        })
        .is_ok();
    scheduled
        && rx
            .recv_timeout(std::time::Duration::from_millis(500))
            .unwrap_or(false)
}

/// Liquid Glass lens: returns the latest desktop pixels directly behind the glass from the
/// asynchronous DXGI Desktop Duplication (with reusable-DIB GDI fallback) capture worker.
/// `x, y, width, height` is the glass rect in CSS px of the overlay viewport; `scale` (0.1..1)
/// downsamples the physical pixels. Binary response: `[w: u32 LE, h: u32 LE, RGBA...]`, or the
/// 8-byte header alone when the frame is unchanged. Excludes the island window from capture first.
#[tauri::command]
pub async fn capture_island_backdrop(
    app: AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale: f64,
    fresh: Option<bool>,
) -> AppResult<tauri::ipc::Response> {
    use std::sync::atomic::Ordering;
    use tauri::Manager;
    use crate::platform::backdrop_capture::{self, CaptureTarget, FrameTakeResult};

    let want_fresh = fresh.unwrap_or(false);
    let Some(win) = app.get_webview_window(crate::windows::island_window::DYNAMIC_ISLAND_LABEL)
    else {
        return Err(AppError::Internal("island window is closed".into()));
    };
    let hwnd = win.hwnd().map_err(|e| AppError::Internal(e.to_string()))?.0 as isize;
    if LENS_EXCLUDED_HWND.load(Ordering::SeqCst) != hwnd {
        let handle = app.clone();
        let ok = tauri::async_runtime::spawn_blocking(move || set_capture_exclusion(&handle, hwnd, true))
            .await
            .unwrap_or(false);
        if !ok {
            return Err(AppError::WindowsApi("WDA_EXCLUDEFROMCAPTURE is not supported".into()));
        }
        LENS_EXCLUDED_HWND.store(hwnd, Ordering::SeqCst);
    }

    // Fast path: use cached physical window position + scale from DynamicWindowManager to avoid
    // synchronous cross-thread Win32 queries on every frame.
    let (win_x, win_y, sf) =
        if let Some((px, py, _pw, _ph, cached_sf)) = IslandWindowManager::cached_window_rect() {
            (px, py, cached_sf.max(0.5))
        } else {
            let sf = win.scale_factor().unwrap_or(1.0).max(0.5);
            let pos = win.inner_position().map_err(|e| AppError::Internal(e.to_string()))?;
            (pos.x, pos.y, sf)
        };

    let px = win_x + (x * sf).round() as i32;
    let py = win_y + (y * sf).round() as i32;
    let pw = (width * sf).round().max(1.0) as i32;
    let ph = (height * sf).round().max(1.0) as i32;
    let k = scale.clamp(0.1, 1.0);
    // Preserve source aspect ratio when clamping high-DPI captures into 1024x512 so backdrop
    // texture UV sampling never stretches horizontally or vertically on 200% 4K monitors.
    let raw_w = (pw as f64 * k).max(1.0);
    let raw_h = (ph as f64 * k).max(1.0);
    let fit = (1024.0 / raw_w).min(512.0 / raw_h).min(1.0);
    let ow = ((raw_w * fit).round() as i32).clamp(1, 1024);
    let oh = ((raw_h * fit).round() as i32).clamp(1, 512);
    let target = CaptureTarget {
        x: px,
        y: py,
        width: pw,
        height: ph,
        out_width: ow,
        out_height: oh,
    };

    let t_ipc = std::time::Instant::now();
    // Fast inline path: steady-state reads (`!target_changed && !want_fresh`) complete in <5 µs
    // directly under `LatestFrameSlot`'s mutex without spawning a Tokio blocking thread-pool hop.
    let mut used_fast_path = false;
    let result = match backdrop_capture::try_fetch_latest_frame_fast(&app, target, want_fresh) {
        Some(fast) => {
            used_fast_path = true;
            Some(fast)
        }
        None => {
            let app_for_cap = app.clone();
            tauri::async_runtime::spawn_blocking(move || {
                backdrop_capture::fetch_latest_frame(&app_for_cap, target, want_fresh)
            })
            .await
            .ok()
            .flatten()
        }
    };

    match result {
        Some(FrameTakeResult::NewFrame(frame)) => {
            let ipc_us = t_ipc.elapsed().as_micros().min(u32::MAX as u128) as u32;
            backdrop_capture::record_ipc_delivery(
                frame.seq,
                frame.published_mono_us,
                ipc_us,
                used_fast_path,
            );
            Ok(tauri::ipc::Response::new(frame.bytes))
        }
        Some(FrameTakeResult::Unchanged { width, height, .. }) => {
            let mut hdr = Vec::with_capacity(8);
            hdr.extend_from_slice(&width.to_le_bytes());
            hdr.extend_from_slice(&height.to_le_bytes());
            Ok(tauri::ipc::Response::new(hdr))
        }
        Some(FrameTakeResult::Empty) | None => {
            // Cold-start fallback if the worker could not produce the first frame within 45 ms.
            let t_gdi = std::time::Instant::now();
            let bytes = tauri::async_runtime::spawn_blocking(move || {
                crate::platform::backdrop_sampler::capture_rect(px, py, pw, ph, ow, oh)
            })
            .await
            .ok()
            .flatten()
            .ok_or_else(|| AppError::WindowsApi("backdrop capture failed".into()))?;
            let dur_us = t_gdi.elapsed().as_micros().min(u32::MAX as u128) as u32;
            backdrop_capture::record_cold_start_gdi_seed(dur_us);
            Ok(tauri::ipc::Response::new(bytes))
        }
    }
}

/// Live performance & synchronization metrics for the Dynamic Island backdrop capture worker.
#[tauri::command]
pub async fn get_island_backdrop_metrics(
) -> AppResult<crate::platform::backdrop_capture::BackdropCaptureMetrics> {
    Ok(crate::platform::backdrop_capture::metrics())
}

/// Correlated per-frame stage timings (DXGI wait -> GPU copy -> Map -> Swizzle -> Publish -> Queue -> IPC)
/// for the last 64 captured frames.
#[tauri::command]
pub async fn get_island_backdrop_stage_trace(
) -> AppResult<Vec<crate::platform::backdrop_capture::BackdropFrameStageTrace>> {
    Ok(crate::platform::backdrop_capture::stage_traces())
}

/// Reports whether a webview currently has active `audio:spectrum` JS consumers so idle Island /
/// minimized Studio windows avoid running continuous 2048-point WASAPI FFTs.
#[tauri::command]
pub async fn set_audio_spectrum_subscribed(window: tauri::WebviewWindow, subscribed: bool) -> AppResult<()> {
    crate::events::set_audio_spectrum_subscribed(window.label(), subscribed);
    Ok(())
}

/// Hands the calling page its shared spectrum memory. False: the page has to listen to
/// `audio:spectrum` instead (old WebView2 runtime).
#[tauri::command]
pub async fn attach_audio_spectrum_buffer(window: tauri::WebviewWindow) -> AppResult<bool> {
    Ok(
        tauri::async_runtime::spawn_blocking(move || crate::platform::spectrum_buffer::attach(&window))
            .await
            .unwrap_or(false),
    )
}

/// Turns the lens off: pauses the background capture worker and restores screenshot visibility.
#[tauri::command]
pub async fn release_island_backdrop(app: AppHandle) -> AppResult<()> {
    use std::sync::atomic::Ordering;
    use tauri::Manager;
    crate::platform::backdrop_capture::pause();
    if let Some(win) = app.get_webview_window(crate::windows::island_window::DYNAMIC_ISLAND_LABEL) {
        let hwnd = win.hwnd().ok().map(|h| h.0 as isize);
        if let Some(hwnd) = hwnd {
            let handle = app.clone();
            let ok = tauri::async_runtime::spawn_blocking(move || set_capture_exclusion(&handle, hwnd, false))
                .await
                .unwrap_or(false);
            if !ok {
                tracing::warn!("release_island_backdrop: could not clear WDA_EXCLUDEFROMCAPTURE");
            }
        }
    }
    LENS_EXCLUDED_HWND.store(0, Ordering::SeqCst);
    Ok(())
}

/// Glass Test Lab: main window excluded from capture while the lab shows the real desktop.
static LAB_EXCLUDED_HWND: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);
static LAB_LAST_HASH: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Glass Test Lab: the desktop directly behind a rect of the studio's main window, through the
/// same native capture as the island's lens (`capture_rect`), so the lab previews the glass over
/// the real desktop with the real background input. The main window is excluded from screen
/// capture while this runs (it is opaque: without that the capture would only see itself);
/// `release_lab_backdrop` restores it. Same binary format as `capture_island_backdrop`; the
/// output keeps the rect's aspect ratio (at most 1280x800).
#[tauri::command]
pub async fn capture_lab_backdrop(
    app: AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale: f64,
    fresh: Option<bool>,
) -> AppResult<tauri::ipc::Response> {
    use std::sync::atomic::Ordering;
    use tauri::Manager;
    if fresh.unwrap_or(false) {
        LAB_LAST_HASH.store(0, Ordering::SeqCst);
    }
    let Some(win) = app.get_webview_window("main") else {
        return Err(AppError::Internal("main window is closed".into()));
    };
    let hwnd = win.hwnd().map_err(|e| AppError::Internal(e.to_string()))?.0 as isize;
    if LAB_EXCLUDED_HWND.load(Ordering::SeqCst) != hwnd {
        let handle = app.clone();
        let ok = tauri::async_runtime::spawn_blocking(move || set_capture_exclusion(&handle, hwnd, true))
            .await
            .unwrap_or(false);
        if !ok {
            return Err(AppError::WindowsApi("WDA_EXCLUDEFROMCAPTURE is not supported".into()));
        }
        LAB_EXCLUDED_HWND.store(hwnd, Ordering::SeqCst);
    }
    let sf = win.scale_factor().unwrap_or(1.0).max(0.5);
    let pos = win.inner_position().map_err(|e| AppError::Internal(e.to_string()))?;
    let px = pos.x + (x * sf).round() as i32;
    let py = pos.y + (y * sf).round() as i32;
    let pw = (width * sf).round().max(1.0) as i32;
    let ph = (height * sf).round().max(1.0) as i32;
    let k = scale
        .clamp(0.1, 1.0)
        .min(1280.0 / pw as f64)
        .min(800.0 / ph as f64);
    let ow = ((pw as f64 * k).round() as i32).max(1);
    let oh = ((ph as f64 * k).round() as i32).max(1);
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        crate::platform::backdrop_sampler::capture_rect(px, py, pw, ph, ow, oh)
    })
    .await
    .ok()
    .flatten()
    .ok_or_else(|| AppError::WindowsApi("backdrop capture failed".into()))?;
    let hash = crate::platform::backdrop_sampler::frame_hash(&bytes);
    if LAB_LAST_HASH.swap(hash, Ordering::SeqCst) == hash {
        return Ok(tauri::ipc::Response::new(bytes[..8].to_vec()));
    }
    Ok(tauri::ipc::Response::new(bytes))
}

/// Glass Test Lab: the main window shows up in screenshots / screen sharing again.
#[tauri::command]
pub async fn release_lab_backdrop(app: AppHandle) -> AppResult<()> {
    use std::sync::atomic::Ordering;
    let hwnd = LAB_EXCLUDED_HWND.swap(0, Ordering::SeqCst);
    LAB_LAST_HASH.store(0, Ordering::SeqCst);
    if hwnd != 0 {
        let handle = app.clone();
        let ok = tauri::async_runtime::spawn_blocking(move || set_capture_exclusion(&handle, hwnd, false))
            .await
            .unwrap_or(false);
        if !ok {
            tracing::warn!("release_lab_backdrop: could not clear WDA_EXCLUDEFROMCAPTURE");
        }
    }
    Ok(())
}

/// Returns the current cursor position in logical CSS coordinates relative to the Dynamic Island
/// overlay viewport, or `None` if outside/closed. Used to verify stationary hover even when
/// `WS_EX_NOACTIVATE` or window resizing causes WebView2 to miss mouseenter/mouseleave.
#[tauri::command]
pub async fn get_island_cursor_pos(app: AppHandle) -> AppResult<Option<(f64, f64)>> {
    #[cfg(target_os = "windows")]
    {
        use tauri::Manager;
        use windows::Win32::Foundation::{HWND, POINT, RECT};
        use windows::Win32::Graphics::Gdi::ScreenToClient;
        use windows::Win32::UI::WindowsAndMessaging::{GetClientRect, GetCursorPos};

        let Some(win) = app.get_webview_window(crate::windows::island_window::DYNAMIC_ISLAND_LABEL)
        else {
            return Ok(None);
        };
        let Ok(hwnd) = win.hwnd() else {
            return Ok(None);
        };
        let scale = win.scale_factor().unwrap_or(1.0).max(0.5);
        let hwnd_win = HWND(hwnd.0 as *mut std::ffi::c_void);
        let mut pt = POINT::default();
        let mut rect = RECT::default();
        let inside = unsafe {
            GetCursorPos(&mut pt).is_ok()
                && GetClientRect(hwnd_win, &mut rect).is_ok()
                && ScreenToClient(hwnd_win, &mut pt).as_bool()
                && pt.x >= rect.left
                && pt.x <= rect.right
                && pt.y >= rect.top
                && pt.y <= rect.bottom
        };
        if inside {
            return Ok(Some((pt.x as f64 / scale, pt.y as f64 / scale)));
        }
        Ok(None)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        Ok(None)
    }
}

/// Temporary dismiss: hide the overlay for `duration_ms` (called after the exit animation).
/// Background services keep running; a single authoritative deadline restores it.
#[tauri::command]
pub async fn island_hide_temporarily(app: AppHandle, duration_ms: u32) -> AppResult<u32> {
    IslandWindowManager::hide_temporarily(&app, duration_ms)
}

/// Opens or closes the fullscreen music player ("Pin full screen"). Returns the new state.
#[tauri::command]
pub async fn set_media_fullscreen(app: AppHandle, on: bool) -> AppResult<bool> {
    crate::windows::media_fullscreen::set_open(&app, on)
}

/// The fullscreen player starts to fade out (its window closes when that is done).
#[tauri::command]
pub async fn media_fullscreen_leaving() -> AppResult<()> {
    crate::windows::media_fullscreen::leaving();
    Ok(())
}

/// Manual restore before the deadline (cancels it). Returns false when nothing was hidden.
#[tauri::command]
pub async fn island_restore_temporary(app: AppHandle) -> AppResult<bool> {
    IslandWindowManager::restore_temporary(&app, "manual")
}

/// Smart Island input from the overlay: its resting footprint (DIPs, without hover/expanded
/// growth or the compact form), whether it renders as a notch, and whether the user is
/// interacting with it (placement changes wait until that ends).
#[tauri::command]
pub async fn report_island_footprint(
    width: f64,
    height: f64,
    compact_width: Option<f64>,
    notch: bool,
    interacting: bool,
) -> AppResult<()> {
    crate::services::smart_island::report_footprint(
        width,
        height,
        compact_width.unwrap_or(0.0),
        notch,
        interacting,
    );
    Ok(())
}

/// Current Smart Island placement (and diagnostics when enabled in settings).
#[tauri::command]
pub async fn get_smart_island_status() -> AppResult<Option<crate::services::smart_island::runtime::SmartIslandStatus>> {
    Ok(crate::services::smart_island::status())
}

/// Glides the island back to its default spot and keeps it there for the app in front.
/// Returns false when Smart Island is not running (the island already sits at its default).
#[tauri::command]
pub async fn recenter_smart_island() -> AppResult<bool> {
    Ok(crate::services::smart_island::recenter())
}
