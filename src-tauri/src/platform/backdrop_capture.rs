//! Asynchronous, zero-DWM-stall Live Backdrop Capture pipeline for Dynamic Island.
//!
//! Architecture:
//! - Dedicated background OS thread (`island-backdrop-capture`), decoupled from Tauri's UI thread
//!   and Tokio worker pool.
//! - Primary capture backend (Windows): DXGI Desktop Duplication (`IDXGIOutputDuplication`) on the
//!   adapter/output covering the Island's physical rect. Reads DWM's already-composed GPU surface
//!   without locking GDI or forcing synchronous `CAPTUREBLT` redirection flushes.
//!   - Blocks efficiently in `AcquireNextFrame` (0% CPU on a static desktop).
//!   - Skips cursor-only updates (`LastPresentTime == 0`) and frames whose dirty/move rects do not
//!     intersect the Island's capture rect (0 GPU copy, 0 CPU swizzle, 0 IPC).
//!   - Copies ONLY the Island's tiny clamped rect into a persistent reusable `D3D11_USAGE_STAGING`
//!     texture via `CopySubresourceRegion`.
//!   - Automatically handles `DXGI_ERROR_ACCESS_LOST`, display changes, monitor switches, and
//!     falls back seamlessly to a reusable-DIB `GdiRectCapturer` when DXGI duplication is
//!     unavailable (e.g. rotated displays, RDP, UAC), re-probing DXGI automatically.
//! - Synchronization: strict single-slot latest-frame-wins mailbox (`LatestFrameSlot`, queue depth
//!   always <= 1). Obsolete unconsumed frames are immediately overwritten and their buffers reused.
//! - Event-driven delivery: emits `island:backdrop-ready` at most once per consumer pull cycle
//!   (`notify_armed` guarded under the same mutex as the frame slot), guaranteeing zero IPC floods
//!   and zero lost wakeups.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::platform::backdrop_sampler::{frame_hash, ClampedMonitorRegion};
use crate::windows::island_window::DYNAMIC_ISLAND_LABEL;

/// Event emitted to the Dynamic Island webview (at most once per fetch cycle) when a newer
/// backdrop frame is ready in the latest-frame-wins slot.
pub const EVENT_BACKDROP_READY: &str = "island:backdrop-ready";

/// Capture ceiling (~120 Hz): prevents over-capturing on 200 Hz+ displays while keeping motion
/// tightly synchronized with high-refresh desktop dragging.
const MIN_CAPTURE_INTERVAL: Duration = Duration::from_millis(8);
/// GDI fallback active/idle cadence when DXGI Desktop Duplication is unavailable.
const GDI_ACTIVE_INTERVAL: Duration = Duration::from_millis(16);
const GDI_IDLE_MAX_INTERVAL: Duration = Duration::from_millis(200);
const GDI_IDLE_STEP: Duration = Duration::from_millis(24);
/// Re-probe DXGI periodically while running on GDI fallback (recovers after UAC / lock screen).
const DXGI_REPROBE_INTERVAL: Duration = Duration::from_secs(5);
/// If no consumer fetches or pings for this long, release DXGI resources and park the thread.
const CONSUMER_INACTIVITY_TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CaptureBackendKind {
    #[default]
    Idle,
    Dxgi,
    GdiFallback,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct CaptureTarget {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub out_width: i32,
    pub out_height: i32,
}

impl CaptureTarget {
    #[inline]
    pub fn is_valid(&self) -> bool {
        self.width > 0 && self.height > 0 && self.out_width > 0 && self.out_height > 0
    }
}

#[derive(Debug, Clone)]
pub struct CapturedFrame {
    pub seq: u64,
    pub hash: u64,
    pub width: u32,
    pub height: u32,
    pub target: CaptureTarget,
    /// Tightly packed `[width: u32 LE, height: u32 LE, RGBA...]`.
    pub bytes: Vec<u8>,
    pub capture_duration_us: u32,
    pub backend: CaptureBackendKind,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackdropCaptureMetrics {
    pub backend: CaptureBackendKind,
    pub active: bool,
    pub overlay_visible: bool,
    pub frames_captured: u64,
    pub frames_delivered: u64,
    pub frames_superseded: u64,
    pub frames_skipped_unchanged: u64,
    pub frames_skipped_outside_dirty: u64,
    pub recovery_restarts: u64,
    pub queue_depth: usize,
    pub last_capture_us: u32,
    pub avg_capture_us: u32,
    pub last_seq: u64,
    pub target_width: i32,
    pub target_height: i32,
    pub out_width: i32,
    pub out_height: i32,
}

#[derive(Debug)]
pub enum FrameTakeResult {
    /// Newer pixel buffer ready (moved out without copying).
    NewFrame(CapturedFrame),
    /// Consumer already holds the newest frame; returns the 8-byte `[w, h]` unchanged header.
    Unchanged { width: u32, height: u32, seq: u64 },
    /// No frame has been captured for the current target yet.
    Empty,
}

/// Pure, bounded (queue depth <= 1) latest-frame-wins frame slot with buffer reuse and
/// race-free single-shot consumer notification arming.
#[derive(Debug, Default)]
pub struct LatestFrameSlot {
    latest: Option<CapturedFrame>,
    /// Spare pixel buffer reclaimed from superseded frames to avoid per-frame allocations.
    spare_buf: Option<Vec<u8>>,
    seq: u64,
    last_published_hash: u64,
    last_published_target: CaptureTarget,
    last_delivered_seq: u64,
    last_delivered_w: u32,
    last_delivered_h: u32,
    /// When true, the next `publish` returns `should_notify = true` and disarms itself until
    /// the consumer pulls again — bounding pending IPC wakeup events to at most 1.
    notify_armed: bool,
    /// Monotonically incremented when consumer demands pixels even if hash is unchanged
    /// (e.g. WebGL context restore or fresh mount).
    fresh_gen: u64,
    served_fresh_gen: u64,
    // Metrics
    backend: CaptureBackendKind,
    frames_captured: u64,
    frames_delivered: u64,
    frames_superseded: u64,
    frames_skipped_unchanged: u64,
    frames_skipped_outside_dirty: u64,
    recovery_restarts: u64,
    last_capture_us: u32,
    avg_capture_us_f: f64,
}

impl LatestFrameSlot {
    pub fn new() -> Self {
        Self {
            notify_armed: true,
            ..Self::default()
        }
    }

    /// Reclaims a previously superseded buffer (if any) so the producer can write into it
    /// without heap allocation.
    pub fn take_spare_buffer(&mut self, min_capacity: usize) -> Vec<u8> {
        if let Some(mut buf) = self.spare_buf.take() {
            buf.clear();
            if buf.capacity() < min_capacity {
                buf.reserve(min_capacity - buf.capacity());
            }
            return buf;
        }
        Vec::with_capacity(min_capacity)
    }

    /// Returns a buffer back to the single-entry spare pool when discarding an unchanged capture.
    pub fn recycle_buffer(&mut self, mut buf: Vec<u8>) {
        buf.clear();
        if self
            .spare_buf
            .as_ref()
            .map(|s| s.capacity() < buf.capacity())
            .unwrap_or(true)
        {
            self.spare_buf = Some(buf);
        }
    }

    /// Requests a fresh pixel frame even if the screen content hash has not changed.
    pub fn request_fresh(&mut self) {
        self.fresh_gen = self.fresh_gen.wrapping_add(1).max(1);
        self.last_published_hash = 0;
        self.notify_armed = true;
    }

    pub fn needs_fresh(&self) -> bool {
        self.fresh_gen != self.served_fresh_gen
    }

    pub fn record_skipped_outside_dirty(&mut self, backend: CaptureBackendKind) {
        self.backend = backend;
        self.frames_skipped_outside_dirty += 1;
    }

    pub fn record_recovery(&mut self) {
        self.recovery_restarts += 1;
    }

    pub fn set_backend(&mut self, backend: CaptureBackendKind) {
        self.backend = backend;
    }

    /// Publishes a freshly captured RGBA packet (`[w LE, h LE, RGBA...]`).
    ///
    /// - If the hash and target match the last published frame AND no fresh frame was requested,
    ///   recycles `bytes` and returns `(false, false)` (unchanged, no notification).
    /// - Otherwise stores the frame in the single slot (reclaiming any unconsumed older frame's
    ///   buffer and incrementing `frames_superseded`), bumps `seq`, and returns
    ///   `(true, should_notify)`.
    pub fn publish(
        &mut self,
        target: CaptureTarget,
        bytes: Vec<u8>,
        capture_duration_us: u32,
        backend: CaptureBackendKind,
    ) -> (bool, bool) {
        if bytes.len() < 8 {
            self.recycle_buffer(bytes);
            return (false, false);
        }
        let width = u32::from_le_bytes(bytes[0..4].try_into().unwrap());
        let height = u32::from_le_bytes(bytes[4..8].try_into().unwrap());
        let hash = frame_hash(&bytes);
        let force = self.needs_fresh();

        self.backend = backend;
        self.last_capture_us = capture_duration_us;
        if self.avg_capture_us_f == 0.0 {
            self.avg_capture_us_f = capture_duration_us as f64;
        } else {
            self.avg_capture_us_f =
                self.avg_capture_us_f * 0.85 + (capture_duration_us as f64) * 0.15;
        }

        if !force
            && self.last_published_hash != 0
            && self.last_published_hash == hash
            && self.last_published_target == target
        {
            self.frames_skipped_unchanged += 1;
            self.recycle_buffer(bytes);
            return (false, false);
        }

        self.seq = self.seq.wrapping_add(1).max(1);
        self.last_published_hash = hash;
        self.last_published_target = target;
        self.served_fresh_gen = self.fresh_gen;
        self.frames_captured += 1;

        let next = CapturedFrame {
            seq: self.seq,
            hash,
            width,
            height,
            target,
            bytes,
            capture_duration_us,
            backend,
        };
        if let Some(old) = self.latest.replace(next) {
            self.frames_superseded += 1;
            self.recycle_buffer(old.bytes);
        }

        let should_notify = std::mem::replace(&mut self.notify_armed, false);
        (true, should_notify)
    }

    /// Consumes the newest frame if available and newer than `last_delivered_seq`, re-arming
    /// `notify_armed = true` atomically under the same lock so no subsequent publish can miss
    /// waking the consumer.
    pub fn take_latest(&mut self, fresh: bool) -> FrameTakeResult {
        if fresh {
            self.request_fresh();
        }
        self.notify_armed = true;

        if let Some(frame) = self.latest.take() {
            if fresh || frame.seq != self.last_delivered_seq {
                self.last_delivered_seq = frame.seq;
                self.last_delivered_w = frame.width;
                self.last_delivered_h = frame.height;
                self.frames_delivered += 1;
                return FrameTakeResult::NewFrame(frame);
            }
            // Identical seq already delivered: recycle buffer.
            let w = frame.width;
            let h = frame.height;
            let s = frame.seq;
            self.recycle_buffer(frame.bytes);
            return FrameTakeResult::Unchanged {
                width: w,
                height: h,
                seq: s,
            };
        }

        if !fresh && self.last_delivered_seq != 0 && self.last_delivered_w > 0 && self.last_delivered_h > 0 {
            return FrameTakeResult::Unchanged {
                width: self.last_delivered_w,
                height: self.last_delivered_h,
                seq: self.last_delivered_seq,
            };
        }

        FrameTakeResult::Empty
    }

    pub fn clear_frames(&mut self) {
        if let Some(old) = self.latest.take() {
            self.recycle_buffer(old.bytes);
        }
        self.last_published_hash = 0;
        self.last_delivered_seq = 0;
        self.notify_armed = false;
        self.backend = CaptureBackendKind::Idle;
    }

    pub fn queue_depth(&self) -> usize {
        usize::from(self.latest.is_some())
    }

    pub fn snapshot_metrics(
        &self,
        active: bool,
        overlay_visible: bool,
        target: CaptureTarget,
    ) -> BackdropCaptureMetrics {
        BackdropCaptureMetrics {
            backend: self.backend,
            active,
            overlay_visible,
            frames_captured: self.frames_captured,
            frames_delivered: self.frames_delivered,
            frames_superseded: self.frames_superseded,
            frames_skipped_unchanged: self.frames_skipped_unchanged,
            frames_skipped_outside_dirty: self.frames_skipped_outside_dirty,
            recovery_restarts: self.recovery_restarts,
            queue_depth: self.queue_depth(),
            last_capture_us: self.last_capture_us,
            avg_capture_us: self.avg_capture_us_f.round() as u32,
            last_seq: self.seq,
            target_width: target.width,
            target_height: target.height,
            out_width: target.out_width,
            out_height: target.out_height,
        }
    }
}

/// Pure rectangle intersection test `(left, top, right, bottom)`.
#[inline]
pub fn rect_intersects(a: (i32, i32, i32, i32), b: (i32, i32, i32, i32)) -> bool {
    a.0 < b.2 && a.2 > b.0 && a.1 < b.3 && a.3 > b.1
}

/// Pure check: does any DXGI dirty rect or move rect (destination or source) intersect the
/// Island's monitor-local clamped capture region?
pub fn any_dxgi_change_intersects(
    region: &ClampedMonitorRegion,
    dirty_rects: &[(i32, i32, i32, i32)],
    move_rects: &[((i32, i32, i32, i32), (i32, i32))],
) -> bool {
    let target = (
        region.src_x0 as i32,
        region.src_y0 as i32,
        region.src_x1 as i32,
        region.src_y1 as i32,
    );
    for &dirty in dirty_rects {
        if rect_intersects(target, dirty) {
            return true;
        }
    }
    for &(dst, src_pt) in move_rects {
        if rect_intersects(target, dst) {
            return true;
        }
        let w = dst.2 - dst.0;
        let h = dst.3 - dst.1;
        let src = (src_pt.0, src_pt.1, src_pt.0 + w, src_pt.1 + h);
        if rect_intersects(target, src) {
            return true;
        }
    }
    false
}

/// Computes the adaptive GDI fallback sleep interval: stays fast while frames change and backs
/// off smoothly toward `GDI_IDLE_MAX_INTERVAL` when the desktop is static.
pub fn next_gdi_fallback_interval(current: Duration, changed: bool) -> Duration {
    if changed {
        GDI_ACTIVE_INTERVAL
    } else {
        (current + GDI_IDLE_STEP).min(GDI_IDLE_MAX_INTERVAL)
    }
}

// ------------------------------------------------------------------------------------------------
// Windows DXGI Desktop Duplication backend
// ------------------------------------------------------------------------------------------------

#[cfg(windows)]
mod dxgi {
    use windows::core::Interface;
    use windows::Win32::Foundation::{HMODULE, RECT};
    use windows::Win32::Graphics::Direct3D::{
        D3D_DRIVER_TYPE_UNKNOWN, D3D_FEATURE_LEVEL_11_0,
    };
    use windows::Win32::Graphics::Direct3D11::{
        D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Resource, ID3D11Texture2D,
        D3D11_BOX, D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
        D3D11_CREATE_DEVICE_SINGLETHREADED, D3D11_MAP_READ, D3D11_MAPPED_SUBRESOURCE,
        D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
    };
    use windows::Win32::Graphics::Dxgi::Common::{
        DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_MODE_ROTATION_IDENTITY, DXGI_MODE_ROTATION_UNSPECIFIED,
        DXGI_SAMPLE_DESC,
    };
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIAdapter1, IDXGIFactory1, IDXGIOutput1, IDXGIOutput5,
        IDXGIOutputDuplication, IDXGIResource, DXGI_ERROR_ACCESS_LOST, DXGI_ERROR_DEVICE_REMOVED,
        DXGI_ERROR_DEVICE_RESET, DXGI_ERROR_INVALID_CALL, DXGI_ERROR_NOT_FOUND,
        DXGI_ERROR_WAIT_TIMEOUT, DXGI_OUTDUPL_FRAME_INFO, DXGI_OUTDUPL_MOVE_RECT,
    };

    use super::{any_dxgi_change_intersects, CaptureTarget};
    use crate::platform::backdrop_sampler::{
        clamp_capture_box_to_monitor, pack_bgra_region_to_rgba, ClampedMonitorRegion,
    };

    struct FrameReleaseGuard(IDXGIOutputDuplication);
    impl Drop for FrameReleaseGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = self.0.ReleaseFrame();
            }
        }
    }

    pub enum DxgiAcquireOutcome {
        /// Frame captured and encoded into `out`.
        Captured,
        /// No DWM frame arrived within timeout.
        Timeout,
        /// DWM frame arrived, but only cursor moved or dirty/move rects missed the Island.
        SkippedOutsideTarget,
        /// Duplicator lost access or output changed; caller must tear down and reinitialize.
        Lost,
    }

    pub struct DxgiDuplicator {
        device: ID3D11Device,
        context: ID3D11DeviceContext,
        duplication: IDXGIOutputDuplication,
        monitor_rect: (i32, i32, i32, i32),
        staging: Option<ID3D11Texture2D>,
        staging_w: u32,
        staging_h: u32,
        dirty_buf: Vec<RECT>,
        move_buf: Vec<DXGI_OUTDUPL_MOVE_RECT>,
        dirty_tuples: Vec<(i32, i32, i32, i32)>,
        move_tuples: Vec<((i32, i32, i32, i32), (i32, i32))>,
        has_presented_frame: bool,
        last_captured_target: CaptureTarget,
    }

    impl DxgiDuplicator {
        /// Opens DXGI Desktop Duplication for the monitor covering `target`.
        pub fn open_for_target(target: CaptureTarget) -> Option<Self> {
            let cx = target.x + target.width / 2;
            let cy = target.y + target.height / 2;
            let t_rect = (
                target.x,
                target.y,
                target.x + target.width,
                target.y + target.height,
            );

            unsafe {
                let factory: IDXGIFactory1 = CreateDXGIFactory1().ok()?;
                let mut best: Option<(IDXGIAdapter1, IDXGIOutput1, (i32, i32, i32, i32), i64)> =
                    None;

                let mut adapter_idx = 0u32;
                loop {
                    let adapter = match factory.EnumAdapters1(adapter_idx) {
                        Ok(a) => a,
                        Err(e) if e.code() == DXGI_ERROR_NOT_FOUND => break,
                        Err(_) => break,
                    };
                    adapter_idx += 1;

                    let mut out_idx = 0u32;
                    loop {
                        let output = match adapter.EnumOutputs(out_idx) {
                            Ok(o) => o,
                            Err(e) if e.code() == DXGI_ERROR_NOT_FOUND => break,
                            Err(_) => break,
                        };
                        out_idx += 1;

                        let Ok(desc) = output.GetDesc() else {
                            continue;
                        };
                        if !desc.AttachedToDesktop.as_bool() {
                            continue;
                        }
                        let r = desc.DesktopCoordinates;
                        let mon_rect = (r.left, r.top, r.right, r.bottom);
                        let contains_center =
                            cx >= r.left && cx < r.right && cy >= r.top && cy < r.bottom;
                        let iw = (t_rect.2.min(r.right) - t_rect.0.max(r.left)).max(0) as i64;
                        let ih = (t_rect.3.min(r.bottom) - t_rect.1.max(r.top)).max(0) as i64;
                        let area = iw * ih;
                        if !contains_center && area == 0 {
                            continue;
                        }
                        // Rotated monitors (portrait 90/270) store surfaces in unrotated panel
                        // orientation: let GDI fallback handle them cleanly without orientation bugs.
                        if desc.Rotation != DXGI_MODE_ROTATION_IDENTITY
                            && desc.Rotation != DXGI_MODE_ROTATION_UNSPECIFIED
                        {
                            return None;
                        }
                        let Ok(output1) = output.cast::<IDXGIOutput1>() else {
                            continue;
                        };
                        let score = if contains_center {
                            i64::MAX / 2 + area
                        } else {
                            area
                        };
                        if best.as_ref().map(|b| score > b.3).unwrap_or(true) {
                            best = Some((adapter.clone(), output1, mon_rect, score));
                        }
                    }
                }

                let (adapter, output1, monitor_rect, _) = best?;
                let levels = [D3D_FEATURE_LEVEL_11_0];
                let mut device: Option<ID3D11Device> = None;
                let mut context: Option<ID3D11DeviceContext> = None;
                D3D11CreateDevice(
                    &adapter,
                    D3D_DRIVER_TYPE_UNKNOWN,
                    HMODULE::default(),
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_SINGLETHREADED,
                    Some(&levels),
                    D3D11_SDK_VERSION,
                    Some(&mut device),
                    None,
                    Some(&mut context),
                )
                .ok()?;
                let device = device?;
                let context = context?;

                // Prefer `DuplicateOutput1` requesting `BGRA8_UNORM` so HDR displays still deliver
                // clean 8-bit sRGB pixels; fall back to `DuplicateOutput` on older DXGI runtimes.
                let duplication = if let Ok(output5) = output1.cast::<IDXGIOutput5>() {
                    let fmts = [DXGI_FORMAT_B8G8R8A8_UNORM];
                    output5
                        .DuplicateOutput1(&device, 0, &fmts)
                        .or_else(|_| output1.DuplicateOutput(&device))
                        .ok()?
                } else {
                    output1.DuplicateOutput(&device).ok()?
                };

                Some(Self {
                    device,
                    context,
                    duplication,
                    monitor_rect,
                    staging: None,
                    staging_w: 0,
                    staging_h: 0,
                    dirty_buf: Vec::new(),
                    move_buf: Vec::new(),
                    dirty_tuples: Vec::new(),
                    move_tuples: Vec::new(),
                    has_presented_frame: false,
                    last_captured_target: CaptureTarget::default(),
                })
            }
        }

        pub fn covers_target(&self, target: CaptureTarget) -> bool {
            let cx = target.x + target.width / 2;
            let cy = target.y + target.height / 2;
            let (ml, mt, mr, mb) = self.monitor_rect;
            cx >= ml && cx < mr && cy >= mt && cy < mb
        }

        pub fn has_presented_frame(&self) -> bool {
            self.has_presented_frame
        }

        fn ensure_staging(&mut self, w: u32, h: u32) -> Option<ID3D11Texture2D> {
            if let Some(ref tex) = self.staging {
                if self.staging_w == w && self.staging_h == h {
                    return Some(tex.clone());
                }
            }
            let desc = D3D11_TEXTURE2D_DESC {
                Width: w,
                Height: h,
                MipLevels: 1,
                ArraySize: 1,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                Usage: D3D11_USAGE_STAGING,
                BindFlags: 0,
                CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                MiscFlags: 0,
            };
            let mut tex: Option<ID3D11Texture2D> = None;
            unsafe {
                self.device
                    .CreateTexture2D(&desc, None, Some(&mut tex))
                    .ok()?;
            }
            let tex = tex?;
            self.staging_w = w;
            self.staging_h = h;
            self.staging = Some(tex.clone());
            Some(tex)
        }

        /// Queries DXGI dirty & move rects for the currently acquired frame and checks whether
        /// any change overlaps `region`.
        unsafe fn frame_touches_region(
            &mut self,
            frame_info: &DXGI_OUTDUPL_FRAME_INFO,
            region: &ClampedMonitorRegion,
        ) -> bool {
            if frame_info.TotalMetadataBufferSize == 0 {
                // No metadata provided: conservatively assume touched.
                return true;
            }
            let max_bytes = frame_info.TotalMetadataBufferSize as usize;

            // Move rects
            self.move_tuples.clear();
            let move_cap = (max_bytes / std::mem::size_of::<DXGI_OUTDUPL_MOVE_RECT>()).max(1);
            if self.move_buf.len() < move_cap {
                self.move_buf
                    .resize(move_cap, DXGI_OUTDUPL_MOVE_RECT::default());
            }
            let mut move_bytes_req = 0u32;
            let move_buf_bytes =
                (self.move_buf.len() * std::mem::size_of::<DXGI_OUTDUPL_MOVE_RECT>()) as u32;
            if self
                .duplication
                .GetFrameMoveRects(
                    move_buf_bytes,
                    self.move_buf.as_mut_ptr(),
                    &mut move_bytes_req,
                )
                .is_ok()
            {
                let count =
                    (move_bytes_req as usize) / std::mem::size_of::<DXGI_OUTDUPL_MOVE_RECT>();
                for m in &self.move_buf[..count] {
                    self.move_tuples.push((
                        (
                            m.DestinationRect.left,
                            m.DestinationRect.top,
                            m.DestinationRect.right,
                            m.DestinationRect.bottom,
                        ),
                        (m.SourcePoint.x, m.SourcePoint.y),
                    ));
                }
            }

            // Dirty rects
            self.dirty_tuples.clear();
            let dirty_cap = (max_bytes / std::mem::size_of::<RECT>()).max(1);
            if self.dirty_buf.len() < dirty_cap {
                self.dirty_buf.resize(dirty_cap, RECT::default());
            }
            let mut dirty_bytes_req = 0u32;
            let dirty_buf_bytes = (self.dirty_buf.len() * std::mem::size_of::<RECT>()) as u32;
            if self
                .duplication
                .GetFrameDirtyRects(
                    dirty_buf_bytes,
                    self.dirty_buf.as_mut_ptr(),
                    &mut dirty_bytes_req,
                )
                .is_ok()
            {
                let count = (dirty_bytes_req as usize) / std::mem::size_of::<RECT>();
                for r in &self.dirty_buf[..count] {
                    self.dirty_tuples.push((r.left, r.top, r.right, r.bottom));
                }
            }

            if self.dirty_tuples.is_empty() && self.move_tuples.is_empty() {
                // Metadata buffer was non-zero but yielded 0 rects -> treat as touched if uncertain.
                return true;
            }
            any_dxgi_change_intersects(region, &self.dirty_tuples, &self.move_tuples)
        }

        /// Acquires the next DWM frame (blocking up to `timeout_ms`) and, if it intersects
        /// `target`, copies ONLY the clamped Island rect into `out`.
        pub fn acquire_region(
            &mut self,
            target: CaptureTarget,
            timeout_ms: u32,
            force_copy: bool,
            out: &mut Vec<u8>,
        ) -> DxgiAcquireOutcome {
            let Some(region) = clamp_capture_box_to_monitor(
                target.x,
                target.y,
                target.width,
                target.height,
                self.monitor_rect,
            ) else {
                return DxgiAcquireOutcome::Lost;
            };

            unsafe {
                let mut frame_info = DXGI_OUTDUPL_FRAME_INFO::default();
                let mut resource: Option<IDXGIResource> = None;
                let res =
                    self.duplication
                        .AcquireNextFrame(timeout_ms, &mut frame_info, &mut resource);
                if let Err(err) = res {
                    let code = err.code();
                    if code == DXGI_ERROR_WAIT_TIMEOUT {
                        return DxgiAcquireOutcome::Timeout;
                    }
                    if code == DXGI_ERROR_ACCESS_LOST
                        || code == DXGI_ERROR_INVALID_CALL
                        || code == DXGI_ERROR_DEVICE_REMOVED
                        || code == DXGI_ERROR_DEVICE_RESET
                    {
                        return DxgiAcquireOutcome::Lost;
                    }
                    return DxgiAcquireOutcome::Lost;
                }
                let _release_guard = FrameReleaseGuard(self.duplication.clone());

                let target_changed = target != self.last_captured_target;
                let desktop_updated =
                    frame_info.LastPresentTime != 0 || frame_info.AccumulatedFrames > 0;

                // Pointer-only update (LastPresentTime == 0): never copy unless we still need
                // an initial/forced copy of an already-presented desktop surface.
                if !desktop_updated {
                    if !self.has_presented_frame {
                        return DxgiAcquireOutcome::Timeout;
                    }
                    if !force_copy && !target_changed {
                        return DxgiAcquireOutcome::SkippedOutsideTarget;
                    }
                } else {
                    self.has_presented_frame = true;
                }

                // Dirty/move rect intersection culling: skip GPU copy when window movement or
                // repaint happened elsewhere on the screen!
                if !force_copy
                    && !target_changed
                    && !self.frame_touches_region(&frame_info, &region)
                {
                    return DxgiAcquireOutcome::SkippedOutsideTarget;
                }

                let Some(resource) = resource else {
                    return DxgiAcquireOutcome::Timeout;
                };
                let Ok(desktop_tex) = resource.cast::<ID3D11Texture2D>() else {
                    return DxgiAcquireOutcome::Lost;
                };

                let mut tex_desc = D3D11_TEXTURE2D_DESC::default();
                desktop_tex.GetDesc(&mut tex_desc);
                if tex_desc.Format != DXGI_FORMAT_B8G8R8A8_UNORM {
                    // Non-BGRA8 (e.g. 16F HDR when DuplicateOutput1 wasn't available): fall back.
                    return DxgiAcquireOutcome::Lost;
                }

                // Clamp against actual texture dimensions in case mode changed mid-frame.
                let max_w = tex_desc.Width;
                let max_h = tex_desc.Height;
                if region.src_x1 > max_w || region.src_y1 > max_h {
                    return DxgiAcquireOutcome::Lost;
                }

                let copy_w = region.copy_w();
                let copy_h = region.copy_h();
                let Some(staging) = self.ensure_staging(copy_w, copy_h) else {
                    return DxgiAcquireOutcome::Lost;
                };

                let src_box = D3D11_BOX {
                    left: region.src_x0,
                    top: region.src_y0,
                    front: 0,
                    right: region.src_x1,
                    bottom: region.src_y1,
                    back: 1,
                };
                let dst_res: ID3D11Resource = match staging.cast() {
                    Ok(r) => r,
                    Err(_) => return DxgiAcquireOutcome::Lost,
                };
                let src_res: ID3D11Resource = match desktop_tex.cast() {
                    Ok(r) => r,
                    Err(_) => return DxgiAcquireOutcome::Lost,
                };
                self.context.CopySubresourceRegion(
                    &dst_res,
                    0,
                    0,
                    0,
                    0,
                    &src_res,
                    0,
                    Some(&src_box),
                );

                let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
                if self
                    .context
                    .Map(&dst_res, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                    .is_err()
                {
                    return DxgiAcquireOutcome::Lost;
                }

                let ok = if !mapped.pData.is_null() {
                    let row_pitch = mapped.RowPitch as usize;
                    let total_mapped = row_pitch.saturating_mul(copy_h as usize);
                    let src_slice =
                        std::slice::from_raw_parts(mapped.pData as *const u8, total_mapped);
                    pack_bgra_region_to_rgba(
                        src_slice,
                        row_pitch,
                        &region,
                        target.out_width as usize,
                        target.out_height as usize,
                        out,
                    )
                } else {
                    false
                };
                self.context.Unmap(&dst_res, 0);

                if ok {
                    self.last_captured_target = target;
                    DxgiAcquireOutcome::Captured
                } else {
                    DxgiAcquireOutcome::Timeout
                }
            }
        }
    }
}

// ------------------------------------------------------------------------------------------------
// Global background capture worker coordinator
// ------------------------------------------------------------------------------------------------

struct ControlState {
    active: bool,
    overlay_visible: bool,
    shutdown: bool,
    target: CaptureTarget,
    last_consumer_touch: Instant,
    app: Option<AppHandle>,
}

struct CaptureService {
    ctrl: Mutex<ControlState>,
    ctrl_cv: Condvar,
    slot: Mutex<LatestFrameSlot>,
    slot_cv: Condvar,
    started: AtomicBool,
}

static SERVICE: OnceLock<CaptureService> = OnceLock::new();

fn service() -> &'static CaptureService {
    SERVICE.get_or_init(|| CaptureService {
        ctrl: Mutex::new(ControlState {
            active: false,
            overlay_visible: true,
            shutdown: false,
            target: CaptureTarget::default(),
            last_consumer_touch: Instant::now(),
            app: None,
        }),
        ctrl_cv: Condvar::new(),
        slot: Mutex::new(LatestFrameSlot::new()),
        slot_cv: Condvar::new(),
        started: AtomicBool::new(false),
    })
}

fn ensure_worker_started() {
    let svc = service();
    if svc
        .started
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
    {
        let _ = std::thread::Builder::new()
            .name("island-backdrop-capture".into())
            .spawn(capture_worker_loop);
    }
}

/// Called by `DynamicWindowManager` whenever the overlay window hides, parks, suppresses for
/// fullscreen, or reveals. Immediately releases DXGI duplication and parks the capture thread
/// while hidden so the Island consumes 0% CPU/GPU when not on screen.
pub fn set_overlay_visible(visible: bool) {
    let svc = service();
    if let Ok(mut c) = svc.ctrl.lock() {
        if c.overlay_visible == visible {
            return;
        }
        c.overlay_visible = visible;
        if !visible {
            if let Ok(mut s) = svc.slot.lock() {
                s.clear_frames();
            }
        }
        svc.ctrl_cv.notify_one();
    }
}

/// Pauses live backdrop capture and clears cached buffers (`release_island_backdrop`).
pub fn pause() {
    let svc = service();
    if let Ok(mut c) = svc.ctrl.lock() {
        c.active = false;
        svc.ctrl_cv.notify_one();
    }
    if let Ok(mut s) = svc.slot.lock() {
        s.clear_frames();
    }
}

/// Cleanly stops the capture worker thread on application exit.
pub fn shutdown() {
    let svc = service();
    if let Ok(mut c) = svc.ctrl.lock() {
        c.shutdown = true;
        c.active = false;
        svc.ctrl_cv.notify_one();
    }
}

/// Returns live capture performance and synchronization diagnostics.
pub fn metrics() -> BackdropCaptureMetrics {
    let svc = service();
    let (active, visible, target) = svc
        .ctrl
        .lock()
        .map(|c| (c.active, c.overlay_visible, c.target))
        .unwrap_or((false, false, CaptureTarget::default()));
    svc.slot
        .lock()
        .map(|s| s.snapshot_metrics(active, visible, target))
        .unwrap_or_default()
}

/// Non-blocking latest-frame-wins read used by `capture_island_backdrop`.
///
/// Updates the capture target rect, wakes the dedicated DXGI capture thread if paused, and
/// returns the newest pre-captured frame immediately (or an 8-byte unchanged header when nothing
/// behind the Island changed). Only blocks briefly (up to 60 ms) on cold-start / explicit
/// `fresh` requests when the slot is completely empty so the first paint never flashes fallback.
pub fn fetch_latest_frame(
    app: &AppHandle,
    target: CaptureTarget,
    fresh: bool,
) -> Option<FrameTakeResult> {
    if !target.is_valid() {
        return None;
    }
    ensure_worker_started();
    let svc = service();

    let target_changed = {
        let mut c = svc.ctrl.lock().unwrap_or_else(|e| e.into_inner());
        let changed = c.target != target || !c.active;
        c.target = target;
        c.active = true;
        c.overlay_visible = true;
        c.last_consumer_touch = Instant::now();
        c.app = Some(app.clone());
        if changed || fresh {
            svc.ctrl_cv.notify_one();
        }
        changed
    };

    // Fast path: check the single-slot latest frame under one lock.
    let mut s = svc.slot.lock().unwrap_or_else(|e| e.into_inner());
    let need_wait = fresh || target_changed;
    if need_wait {
        if fresh {
            s.request_fresh();
        }
        // If we already have a frame matching the new target (and not stale), return immediately.
        if let Some(ref f) = s.latest {
            if f.target == target {
                return Some(s.take_latest(false));
            }
        }
        // Wake worker and wait briefly for the initial/resized frame (bounded at 60 ms).
        svc.ctrl_cv.notify_one();
        let deadline = Instant::now() + Duration::from_millis(60);
        while s.latest.as_ref().map(|f| f.target != target).unwrap_or(true) {
            let rem = deadline.saturating_duration_since(Instant::now());
            if rem.is_zero() {
                break;
            }
            let (guard, timeout) = svc
                .slot_cv
                .wait_timeout(s, rem)
                .unwrap_or_else(|e| e.into_inner());
            s = guard;
            if timeout.timed_out() {
                break;
            }
        }
        if fresh && s.latest.is_none() {
            s.notify_armed = true;
            return Some(FrameTakeResult::Empty);
        }
        let res = s.take_latest(false);
        return Some(res);
    }

    Some(s.take_latest(false))
}

fn emit_frame_ready(app: &AppHandle, seq: u64) {
    let _ = app.emit_to(DYNAMIC_ISLAND_LABEL, EVENT_BACKDROP_READY, seq);
}

#[allow(dead_code)]
fn epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn capture_worker_loop() {
    let svc = service();

    #[cfg(windows)]
    let mut dxgi_dup: Option<dxgi::DxgiDuplicator> = None;
    #[cfg(windows)]
    let mut gdi_cap = crate::platform::backdrop_sampler::GdiRectCapturer::new();
    #[cfg(windows)]
    let mut last_dxgi_attempt = Instant::now() - DXGI_REPROBE_INTERVAL;
    #[cfg(windows)]
    let mut gdi_interval = GDI_ACTIVE_INTERVAL;
    let mut last_publish_at = Instant::now() - MIN_CAPTURE_INTERVAL;
    let mut last_seen_target = CaptureTarget::default();

    loop {
        // 1. Check active / visible / inactivity state; park with 0% CPU when idle/hidden.
        let (target, app_opt) = {
            let mut c = svc.ctrl.lock().unwrap_or_else(|e| e.into_inner());
            loop {
                if c.shutdown {
                    return;
                }
                let inactive_too_long = c.last_consumer_touch.elapsed() > CONSUMER_INACTIVITY_TIMEOUT;
                if c.active && c.overlay_visible && c.target.is_valid() && !inactive_too_long {
                    break (c.target, c.app.clone());
                }
                if inactive_too_long && c.active {
                    c.active = false;
                }
                // Drop DXGI resources while parked so VRAM and DWM hooks are completely freed.
                #[cfg(windows)]
                {
                    dxgi_dup = None;
                }
                if let Ok(mut s) = svc.slot.lock() {
                    s.set_backend(CaptureBackendKind::Idle);
                }
                c = svc.ctrl_cv.wait(c).unwrap_or_else(|e| e.into_inner());
            }
        };

        let target_changed = target != last_seen_target;
        let force_fresh = svc
            .slot
            .lock()
            .map(|s| s.needs_fresh())
            .unwrap_or(false);

        // Enforce minimum inter-frame spacing (~120 Hz cap) unless target resized or fresh frame
        // was explicitly demanded.
        if !target_changed && !force_fresh {
            let elapsed = last_publish_at.elapsed();
            if elapsed < MIN_CAPTURE_INTERVAL {
                std::thread::sleep(MIN_CAPTURE_INTERVAL - elapsed);
            }
        }

        #[cfg(windows)]
        {
            // Re-open DXGI if Island moved to another monitor or reprobe timer elapsed.
            if let Some(ref dup) = dxgi_dup {
                if !dup.covers_target(target) {
                    dxgi_dup = None;
                }
            }
            if dxgi_dup.is_none() && last_dxgi_attempt.elapsed() >= DXGI_REPROBE_INTERVAL {
                last_dxgi_attempt = Instant::now();
                dxgi_dup = dxgi::DxgiDuplicator::open_for_target(target);
            }

            let min_bytes = 8 + (target.out_width as usize) * (target.out_height as usize) * 4;
            let mut buf = svc
                .slot
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .take_spare_buffer(min_bytes);

            if let Some(ref mut dup) = dxgi_dup {
                let t0 = Instant::now();
                // Use short timeout when a fresh/initial frame is needed so we can seed via GDI
                // immediately on a static desktop; otherwise block up to 25 ms in kernel (~0% CPU,
                // while still reacting quickly to target resize/fresh requests).
                let wait_ms = if force_fresh || target_changed || !dup.has_presented_frame() {
                    12
                } else {
                    25
                };
                match dup.acquire_region(target, wait_ms, force_fresh || target_changed, &mut buf) {
                    dxgi::DxgiAcquireOutcome::Captured => {
                        let dur_us = t0.elapsed().as_micros().min(u32::MAX as u128) as u32;
                        last_seen_target = target;
                        last_publish_at = Instant::now();
                        let (published, should_notify, seq) = {
                            let mut s = svc.slot.lock().unwrap_or_else(|e| e.into_inner());
                            let (pub_ok, notify) =
                                s.publish(target, buf, dur_us, CaptureBackendKind::Dxgi);
                            let seq = s.seq;
                            if pub_ok {
                                svc.slot_cv.notify_all();
                            }
                            (pub_ok, notify, seq)
                        };
                        if published && should_notify {
                            if let Some(ref app) = app_opt {
                                emit_frame_ready(app, seq);
                            }
                        }
                        continue;
                    }
                    dxgi::DxgiAcquireOutcome::SkippedOutsideTarget => {
                        let mut s = svc.slot.lock().unwrap_or_else(|e| e.into_inner());
                        s.record_skipped_outside_dirty(CaptureBackendKind::Dxgi);
                        s.recycle_buffer(buf);
                        continue;
                    }
                    dxgi::DxgiAcquireOutcome::Timeout => {
                        // Static desktop right after launch or resize: seed ONE frame via reusable
                        // GDI so the glass never waits blank for the user to move a window!
                        if force_fresh || target_changed {
                            let g0 = Instant::now();
                            let ok = gdi_cap.capture_into(
                                target.x,
                                target.y,
                                target.width,
                                target.height,
                                target.out_width,
                                target.out_height,
                                &mut buf,
                            );
                            if ok {
                                let dur_us =
                                    g0.elapsed().as_micros().min(u32::MAX as u128) as u32;
                                last_seen_target = target;
                                last_publish_at = Instant::now();
                                let (published, should_notify, seq) = {
                                    let mut s =
                                        svc.slot.lock().unwrap_or_else(|e| e.into_inner());
                                    let (pub_ok, notify) = s.publish(
                                        target,
                                        buf,
                                        dur_us,
                                        CaptureBackendKind::Dxgi,
                                    );
                                    let seq = s.seq;
                                    if pub_ok {
                                        svc.slot_cv.notify_all();
                                    }
                                    (pub_ok, notify, seq)
                                };
                                if published && should_notify {
                                    if let Some(ref app) = app_opt {
                                        emit_frame_ready(app, seq);
                                    }
                                }
                                continue;
                            }
                        }
                        svc.slot
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .recycle_buffer(buf);
                        continue;
                    }
                    dxgi::DxgiAcquireOutcome::Lost => {
                        dxgi_dup = None;
                        last_dxgi_attempt = Instant::now();
                        let mut s = svc.slot.lock().unwrap_or_else(|e| e.into_inner());
                        s.record_recovery();
                        s.recycle_buffer(buf);
                        // Fall through immediately to GDI fallback for zero-gap recovery.
                    }
                }
            }

            // Fallback path: reusable-DIB GDI BitBlt (only active when DXGI is unavailable).
            let mut buf = svc
                .slot
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .take_spare_buffer(min_bytes);
            let t0 = Instant::now();
            let ok = gdi_cap.capture_into(
                target.x,
                target.y,
                target.width,
                target.height,
                target.out_width,
                target.out_height,
                &mut buf,
            );
            if ok {
                let dur_us = t0.elapsed().as_micros().min(u32::MAX as u128) as u32;
                last_seen_target = target;
                let (published, should_notify, seq) = {
                    let mut s = svc.slot.lock().unwrap_or_else(|e| e.into_inner());
                    let (pub_ok, notify) =
                        s.publish(target, buf, dur_us, CaptureBackendKind::GdiFallback);
                    let seq = s.seq;
                    if pub_ok {
                        svc.slot_cv.notify_all();
                    }
                    (pub_ok, notify, seq)
                };
                gdi_interval = next_gdi_fallback_interval(gdi_interval, published);
                if published {
                    last_publish_at = Instant::now();
                    if should_notify {
                        if let Some(ref app) = app_opt {
                            emit_frame_ready(app, seq);
                        }
                    }
                }
            } else {
                svc.slot
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .recycle_buffer(buf);
                gdi_interval = GDI_IDLE_MAX_INTERVAL;
            }

            // Sleep interruptibly on `ctrl_cv` so resize/fresh/hide wakes immediately.
            let c = svc.ctrl.lock().unwrap_or_else(|e| e.into_inner());
            let _ = svc.ctrl_cv.wait_timeout(c, gdi_interval);
        }

        #[cfg(not(windows))]
        {
            let _ = (target, app_opt, target_changed, force_fresh, last_seen_target);
            last_publish_at = Instant::now();
            let c = svc.ctrl.lock().unwrap_or_else(|e| e.into_inner());
            let _ = svc.ctrl_cv.wait_timeout(c, Duration::from_millis(250));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn make_packet(w: u32, h: u32, fill: u8) -> Vec<u8> {
        let mut buf = vec![fill; 8 + (w * h * 4) as usize];
        buf[0..4].copy_from_slice(&w.to_le_bytes());
        buf[4..8].copy_from_slice(&h.to_le_bytes());
        buf
    }

    #[test]
    fn latest_frame_wins_overwrites_obsolete_frames_and_bounds_queue_to_one() {
        let mut slot = LatestFrameSlot::new();
        let target = CaptureTarget {
            x: 100,
            y: 0,
            width: 8,
            height: 8,
            out_width: 8,
            out_height: 8,
        };

        // Arm consumer notification (as after a consumer fetch).
        assert!(matches!(slot.take_latest(false), FrameTakeResult::Empty));

        // Rapid burst of 5 distinct frames before consumer reads: queue depth stays <= 1
        // and only ONE notification fires (no IPC flood!).
        let mut notifications = 0;
        for v in 1u8..=5 {
            let (published, should_notify) =
                slot.publish(target, make_packet(8, 8, v), 120, CaptureBackendKind::Dxgi);
            assert!(published);
            if should_notify {
                notifications += 1;
            }
            assert_eq!(slot.queue_depth(), 1, "queue depth must never exceed 1");
        }
        assert_eq!(
            notifications, 1,
            "producer must emit at most one wakeup per consumer fetch cycle"
        );

        let m = slot.snapshot_metrics(true, true, target);
        assert_eq!(m.frames_captured, 5);
        assert_eq!(m.frames_superseded, 4);

        // Consumer receives the NEWEST frame (v = 5), never stale frames 1..4.
        match slot.take_latest(false) {
            FrameTakeResult::NewFrame(f) => {
                assert_eq!(f.bytes[8], 5);
                assert_eq!(f.seq, 5);
            }
            other => panic!("expected newest frame, got {other:?}"),
        }
        assert_eq!(slot.queue_depth(), 0);

        // Pulling again with no new capture returns Unchanged (no redundant upload).
        assert!(matches!(
            slot.take_latest(false),
            FrameTakeResult::Unchanged {
                width: 8,
                height: 8,
                seq: 5
            }
        ));
    }

    #[test]
    fn unchanged_frame_is_skipped_until_fresh_is_requested() {
        let mut slot = LatestFrameSlot::new();
        let target = CaptureTarget {
            x: 0,
            y: 0,
            width: 4,
            height: 4,
            out_width: 4,
            out_height: 4,
        };
        let _ = slot.take_latest(false);
        let (pub1, notify1) =
            slot.publish(target, make_packet(4, 4, 42), 90, CaptureBackendKind::Dxgi);
        assert!(pub1 && notify1);
        assert!(matches!(slot.take_latest(false), FrameTakeResult::NewFrame(_)));

        // Identical pixels: skipped without incrementing seq or notifying.
        let (pub2, notify2) =
            slot.publish(target, make_packet(4, 4, 42), 80, CaptureBackendKind::Dxgi);
        assert!(!pub2 && !notify2);
        assert_eq!(slot.snapshot_metrics(true, true, target).frames_skipped_unchanged, 1);

        // Explicit fresh request (e.g. WebGL context restore): identical pixels MUST publish.
        slot.request_fresh();
        let (pub3, notify3) =
            slot.publish(target, make_packet(4, 4, 42), 85, CaptureBackendKind::Dxgi);
        assert!(pub3 && notify3);
        assert!(matches!(slot.take_latest(false), FrameTakeResult::NewFrame(_)));
    }

    #[test]
    fn dirty_and_move_rect_culling_skips_unrelated_screen_updates() {
        let region = ClampedMonitorRegion {
            src_x0: 1000,
            src_y0: 0,
            src_x1: 1552,
            src_y1: 244,
            rel_x0: 1000,
            rel_y0: -16,
            target_w: 552,
            target_h: 260,
        };
        // Dirty rect on taskbar at bottom of 2560x1440 screen: does NOT touch Island.
        assert!(!any_dxgi_change_intersects(
            &region,
            &[(0, 1392, 2560, 1440)],
            &[]
        ));
        // Dirty rect directly overlapping Island: DOES touch.
        assert!(any_dxgi_change_intersects(
            &region,
            &[(900, 100, 1200, 500)],
            &[]
        ));
        // Move rect whose destination slides behind Island: DOES touch.
        assert!(any_dxgi_change_intersects(
            &region,
            &[],
            &[((1100, 50, 1700, 600), (800, 50))]
        ));
        // Move rect entirely below Island: does NOT touch.
        assert!(!any_dxgi_change_intersects(
            &region,
            &[],
            &[((400, 400, 1200, 900), (350, 400))]
        ));
    }

    #[test]
    fn spare_buffer_pool_reuses_capacity_across_superseded_frames() {
        let mut slot = LatestFrameSlot::new();
        let target = CaptureTarget {
            x: 0,
            y: 0,
            width: 32,
            height: 16,
            out_width: 32,
            out_height: 16,
        };
        let b1 = make_packet(32, 16, 1);
        let cap1 = b1.capacity();
        slot.publish(target, b1, 100, CaptureBackendKind::Dxgi);
        slot.publish(target, make_packet(32, 16, 2), 100, CaptureBackendKind::Dxgi);
        // Frame 1's buffer was recycled into spare_buf; taking spare reuses its capacity.
        let reused = slot.take_spare_buffer(cap1);
        assert!(reused.capacity() >= cap1);
        assert!(reused.is_empty());
    }

    #[test]
    fn gdi_fallback_interval_ramps_down_when_static_and_snaps_back_on_motion() {
        let mut d = GDI_ACTIVE_INTERVAL;
        for _ in 0..20 {
            d = next_gdi_fallback_interval(d, false);
        }
        assert_eq!(d, GDI_IDLE_MAX_INTERVAL);
        assert_eq!(next_gdi_fallback_interval(d, true), GDI_ACTIVE_INTERVAL);
    }

    #[test]
    fn concurrent_producer_consumer_preserves_monotonic_seq_and_unit_queue_bound() {
        let slot = Arc::new(Mutex::new(LatestFrameSlot::new()));
        let target = CaptureTarget {
            x: 0,
            y: 0,
            width: 16,
            height: 8,
            out_width: 16,
            out_height: 8,
        };
        let done = Arc::new(AtomicBool::new(false));

        let prod_slot = Arc::clone(&slot);
        let prod_done = Arc::clone(&done);
        let producer = std::thread::spawn(move || {
            for i in 1u32..=200 {
                let mut g = prod_slot.lock().unwrap();
                let mut buf = g.take_spare_buffer(8 + 16 * 8 * 4);
                buf.resize(8 + 16 * 8 * 4, (i % 251) as u8);
                buf[0..4].copy_from_slice(&16u32.to_le_bytes());
                buf[4..8].copy_from_slice(&8u32.to_le_bytes());
                // Ensure unique hash per frame
                buf[8..12].copy_from_slice(&i.to_le_bytes());
                g.publish(target, buf, 50, CaptureBackendKind::Dxgi);
                assert!(g.queue_depth() <= 1);
            }
            prod_done.store(true, Ordering::SeqCst);
        });

        let mut last_seq = 0u64;
        let mut received = 0u64;
        loop {
            let res = slot.lock().unwrap().take_latest(false);
            if let FrameTakeResult::NewFrame(f) = res {
                assert!(f.seq > last_seq, "sequences must be strictly monotonic");
                last_seq = f.seq;
                received += 1;
            }
            if done.load(Ordering::SeqCst) {
                if let FrameTakeResult::NewFrame(f) = slot.lock().unwrap().take_latest(false) {
                    assert!(f.seq > last_seq);
                    received += 1;
                }
                break;
            }
            std::thread::yield_now();
        }
        producer.join().unwrap();
        assert!(received >= 1);
        let final_m = slot.lock().unwrap().snapshot_metrics(true, true, target);
        assert_eq!(final_m.frames_captured, 200);
        assert_eq!(final_m.frames_delivered + final_m.frames_superseded, 200);
        assert_eq!(final_m.queue_depth, 0);
    }

    #[test]
    fn recovery_and_visibility_state_transitions() {
        let mut slot = LatestFrameSlot::new();
        let target = CaptureTarget {
            x: 1004,
            y: 0,
            width: 552,
            height: 260,
            out_width: 552,
            out_height: 260,
        };
        slot.record_recovery();
        slot.record_recovery();
        slot.set_backend(CaptureBackendKind::GdiFallback);
        let m = slot.snapshot_metrics(true, false, target);
        assert_eq!(m.recovery_restarts, 2);
        assert_eq!(m.backend, CaptureBackendKind::GdiFallback);
        assert_eq!(m.overlay_visible, false);

        // Requesting a fresh frame after clearing the slot must still force republish of identical bytes.
        let mut buf = make_packet(8, 8, 99);
        assert_eq!(slot.publish(target, buf.clone(), 40, CaptureBackendKind::Dxgi), (true, true));
        assert!(matches!(slot.take_latest(false), FrameTakeResult::NewFrame(_)));
        assert_eq!(slot.publish(target, buf.clone(), 40, CaptureBackendKind::Dxgi), (false, false));

        slot.request_fresh();
        assert!(slot.needs_fresh());
        buf[0..4].copy_from_slice(&8u32.to_le_bytes());
        assert_eq!(slot.publish(target, buf, 45, CaptureBackendKind::Dxgi), (true, true));
        assert!(!slot.needs_fresh());
        assert!(matches!(slot.take_latest(false), FrameTakeResult::NewFrame(_)));

        // Global visibility toggle transitions without starting the OS thread.
        set_overlay_visible(false);
        assert!(!metrics().overlay_visible);
        set_overlay_visible(true);
        assert!(metrics().overlay_visible);
        pause();
        assert!(!metrics().active);
    }
}
