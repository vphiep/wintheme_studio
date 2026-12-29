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

use std::collections::VecDeque;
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
/// Ceiling (~60 Hz) once the desktop behind the Island has been moving for a while. A drag or a
/// scroll is over within `MOTION_BURST` and keeps the full rate; what goes on longer is a video, a
/// game or an animated page, where every extra frame costs a readback, an IPC round trip and a
/// glass redraw that nobody can tell apart.
const SUSTAINED_CAPTURE_INTERVAL: Duration = Duration::from_millis(16);
const MOTION_BURST: Duration = Duration::from_millis(1500);
/// A pause this long between two frames ends a motion burst.
const MOTION_GAP: Duration = Duration::from_millis(250);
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
    /// Cold-start single GDI seed used only before DXGI has received its first DWM present.
    GdiSeed,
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

/// Bounded ring-buffer capacity for per-frame correlated stage timings.
const STAGE_TRACE_CAP: usize = 64;

/// Granular per-stage capture durations (microseconds) correlated by frame `seq`.
#[derive(Debug, Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureStageBreakdown {
    pub dxgi_acquire_wait_us: u32,
    pub gpu_copy_us: u32,
    pub gpu_map_wait_us: u32,
    pub cpu_swizzle_us: u32,
}

/// Correlated end-to-end Rust pipeline trace for one backdrop frame (`seq`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackdropFrameStageTrace {
    pub seq: u64,
    pub backend: CaptureBackendKind,
    pub from_cache: bool,
    pub out_width: u32,
    pub out_height: u32,
    pub payload_bytes: u32,
    pub dxgi_acquire_wait_us: u32,
    pub gpu_copy_us: u32,
    pub gpu_map_wait_us: u32,
    pub cpu_swizzle_us: u32,
    pub publish_us: u32,
    pub queue_wait_us: u32,
    pub ipc_handler_us: u32,
    pub ipc_fast_path: bool,
    pub delivered: bool,
    pub published_mono_us: u64,
    pub delivered_mono_us: u64,
}

static PROCESS_ORIGIN: OnceLock<Instant> = OnceLock::new();

#[inline]
fn mono_us() -> u64 {
    PROCESS_ORIGIN
        .get_or_init(Instant::now)
        .elapsed()
        .as_micros() as u64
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
    pub published_mono_us: u64,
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
    /// Last capture execution duration in microseconds (strictly excluding `AcquireNextFrame` wait).
    pub last_capture_us: u32,
    pub avg_capture_us: u32,
    /// Live DXGI Desktop Duplication presents copied from DWM.
    pub dxgi_frames_captured: u64,
    /// Target-resize / fresh frames satisfied directly from DXGI's cached GPU desktop surface
    /// without blocking on `AcquireNextFrame` or invoking GDI.
    pub dxgi_cached_crops: u64,
    /// Cold-start GDI seed frames (honestly attributed, never labeled DXGI).
    pub gdi_seed_frames: u64,
    /// Full GDI fallback frames when DXGI Desktop Duplication is unavailable or lost.
    pub gdi_fallback_frames: u64,
    /// Pure DXGI GPU-copy + staging Map + BGRA->RGBA swizzle latency (excludes `AcquireNextFrame` wait).
    pub last_dxgi_capture_us: u32,
    pub avg_dxgi_capture_us: u32,
    /// Pure GDI seed / fallback capture latency.
    pub last_gdi_capture_us: u32,
    pub avg_gdi_capture_us: u32,
    /// Last kernel `AcquireNextFrame` wait duration in microseconds (tracked separately from capture time).
    pub last_acquire_wait_us: u32,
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
    dxgi_frames_captured: u64,
    dxgi_cached_crops: u64,
    gdi_seed_frames: u64,
    gdi_fallback_frames: u64,
    last_capture_us: u32,
    avg_capture_us_f: f64,
    last_dxgi_capture_us: u32,
    avg_dxgi_capture_us_f: f64,
    last_gdi_capture_us: u32,
    avg_gdi_capture_us_f: f64,
    last_acquire_wait_us: u32,
    stage_traces: VecDeque<BackdropFrameStageTrace>,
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

    pub fn record_acquire_wait(&mut self, wait_us: u32) {
        self.last_acquire_wait_us = wait_us;
    }

    pub fn record_cold_start_gdi_seed(&mut self, capture_us: u32) {
        self.gdi_seed_frames += 1;
        self.last_gdi_capture_us = capture_us;
        if self.avg_gdi_capture_us_f == 0.0 {
            self.avg_gdi_capture_us_f = capture_us as f64;
        } else {
            self.avg_gdi_capture_us_f =
                self.avg_gdi_capture_us_f * 0.85 + (capture_us as f64) * 0.15;
        }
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
        self.publish_with_origin(target, bytes, capture_duration_us, backend, false)
    }

    /// Same as `publish`, additionally recording whether a `Dxgi` frame came from GPU-cached
    /// desktop cropping (so resize/spring crops are distinguishable from fresh DWM presents).
    pub fn publish_with_origin(
        &mut self,
        target: CaptureTarget,
        bytes: Vec<u8>,
        capture_duration_us: u32,
        backend: CaptureBackendKind,
        from_dxgi_cache: bool,
    ) -> (bool, bool) {
        self.publish_traced(
            target,
            bytes,
            capture_duration_us,
            backend,
            from_dxgi_cache,
            CaptureStageBreakdown::default(),
        )
    }

    /// Publishes a frame together with its granular stage breakdown, recording a correlated entry
    /// keyed by `seq` in the bounded 64-frame trace ring buffer.
    pub fn publish_traced(
        &mut self,
        target: CaptureTarget,
        bytes: Vec<u8>,
        capture_duration_us: u32,
        backend: CaptureBackendKind,
        from_dxgi_cache: bool,
        stages: CaptureStageBreakdown,
    ) -> (bool, bool) {
        let t_pub = Instant::now();
        if bytes.len() < 8 {
            self.recycle_buffer(bytes);
            return (false, false);
        }
        let payload_bytes = bytes.len().min(u32::MAX as usize) as u32;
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

        // Strict per-backend latency attribution: GDI seeds / fallbacks NEVER pollute DXGI timings.
        match backend {
            CaptureBackendKind::Dxgi => {
                self.last_dxgi_capture_us = capture_duration_us;
                if self.avg_dxgi_capture_us_f == 0.0 {
                    self.avg_dxgi_capture_us_f = capture_duration_us as f64;
                } else {
                    self.avg_dxgi_capture_us_f =
                        self.avg_dxgi_capture_us_f * 0.85 + (capture_duration_us as f64) * 0.15;
                }
            }
            CaptureBackendKind::GdiSeed | CaptureBackendKind::GdiFallback => {
                self.last_gdi_capture_us = capture_duration_us;
                if self.avg_gdi_capture_us_f == 0.0 {
                    self.avg_gdi_capture_us_f = capture_duration_us as f64;
                } else {
                    self.avg_gdi_capture_us_f =
                        self.avg_gdi_capture_us_f * 0.85 + (capture_duration_us as f64) * 0.15;
                }
            }
            CaptureBackendKind::Idle => {}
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
        match backend {
            CaptureBackendKind::Dxgi => {
                if from_dxgi_cache {
                    self.dxgi_cached_crops += 1;
                } else {
                    self.dxgi_frames_captured += 1;
                }
            }
            CaptureBackendKind::GdiSeed => self.gdi_seed_frames += 1,
            CaptureBackendKind::GdiFallback => self.gdi_fallback_frames += 1,
            CaptureBackendKind::Idle => {}
        }

        let published_mono_us = mono_us();
        let next = CapturedFrame {
            seq: self.seq,
            hash,
            width,
            height,
            target,
            bytes,
            capture_duration_us,
            backend,
            published_mono_us,
        };
        if let Some(old) = self.latest.replace(next) {
            self.frames_superseded += 1;
            self.recycle_buffer(old.bytes);
        }

        let publish_us = t_pub.elapsed().as_micros().min(u32::MAX as u128) as u32;
        if self.stage_traces.len() >= STAGE_TRACE_CAP {
            self.stage_traces.pop_front();
        }
        self.stage_traces.push_back(BackdropFrameStageTrace {
            seq: self.seq,
            backend,
            from_cache: from_dxgi_cache,
            out_width: width,
            out_height: height,
            payload_bytes,
            dxgi_acquire_wait_us: stages.dxgi_acquire_wait_us,
            gpu_copy_us: stages.gpu_copy_us,
            gpu_map_wait_us: stages.gpu_map_wait_us,
            cpu_swizzle_us: stages.cpu_swizzle_us,
            publish_us,
            queue_wait_us: 0,
            ipc_handler_us: 0,
            ipc_fast_path: false,
            delivered: false,
            published_mono_us,
            delivered_mono_us: 0,
        });

        let should_notify = std::mem::replace(&mut self.notify_armed, false);
        (true, should_notify)
    }

    pub fn record_ipc_delivery(
        &mut self,
        seq: u64,
        queue_wait_us: u32,
        ipc_handler_us: u32,
        ipc_fast_path: bool,
        delivered_mono_us: u64,
    ) {
        if let Some(entry) = self.stage_traces.iter_mut().rev().find(|e| e.seq == seq) {
            entry.queue_wait_us = queue_wait_us;
            entry.ipc_handler_us = ipc_handler_us;
            entry.ipc_fast_path = ipc_fast_path;
            entry.delivered = true;
            entry.delivered_mono_us = delivered_mono_us;
        }
    }

    pub fn snapshot_stage_traces(&self) -> Vec<BackdropFrameStageTrace> {
        self.stage_traces.iter().cloned().collect()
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
            dxgi_frames_captured: self.dxgi_frames_captured,
            dxgi_cached_crops: self.dxgi_cached_crops,
            gdi_seed_frames: self.gdi_seed_frames,
            gdi_fallback_frames: self.gdi_fallback_frames,
            last_dxgi_capture_us: self.last_dxgi_capture_us,
            avg_dxgi_capture_us: self.avg_dxgi_capture_us_f.round() as u32,
            last_gdi_capture_us: self.last_gdi_capture_us,
            avg_gdi_capture_us: self.avg_gdi_capture_us_f.round() as u32,
            last_acquire_wait_us: self.last_acquire_wait_us,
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

/// Clamps DXGI dirty rects to `[0..tex_w, 0..tex_h]` and drops empty rects so incremental
/// `CopySubresourceRegion` updates into `cached_desktop` are always bounds-safe and bit-exact.
pub fn clamp_dirty_rects_for_cache(
    dirty_rects: &[(i32, i32, i32, i32)],
    tex_w: u32,
    tex_h: u32,
) -> Vec<(u32, u32, u32, u32)> {
    let max_x = tex_w as i32;
    let max_y = tex_h as i32;
    let mut out = Vec::with_capacity(dirty_rects.len());
    for &(l, t, r, b) in dirty_rects {
        let x0 = l.clamp(0, max_x);
        let y0 = t.clamp(0, max_y);
        let x1 = r.clamp(0, max_x);
        let y1 = b.clamp(0, max_y);
        if x1 > x0 && y1 > y0 {
            out.push((x0 as u32, y0 as u32, x1 as u32, y1 as u32));
        }
    }
    out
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
        D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_DEFAULT, D3D11_USAGE_STAGING,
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

    use super::{
        any_dxgi_change_intersects, clamp_dirty_rects_for_cache, CaptureStageBreakdown, CaptureTarget,
    };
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
        /// Live DWM present captured and encoded into `out`.
        /// `capture_us` strictly measures post-`AcquireNextFrame` dirty-check + GPU copy + map + swizzle.
        Captured {
            capture_us: u32,
            stages: CaptureStageBreakdown,
        },
        /// Target resized or fresh frame requested on a static desktop: cropped directly from
        /// DXGI's GPU-cached desktop surface without waiting for a new DWM present or calling GDI.
        CachedCrop {
            capture_us: u32,
            stages: CaptureStageBreakdown,
        },
        /// No DWM frame arrived within timeout and no cached desktop crop was needed/available.
        Timeout { wait_us: u32 },
        /// DWM frame arrived, but only cursor moved or dirty/move rects missed the Island.
        SkippedOutsideTarget { wait_us: u32 },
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
        /// GPU-resident copy of the latest DWM composed monitor surface (`D3D11_USAGE_DEFAULT`).
        /// Updated via async VRAM-to-VRAM `CopyResource` on every presented frame so Island
        /// hover/collapse resizes on a static desktop re-crop in <1ms via DXGI with zero GDI seeds.
        cached_desktop: Option<ID3D11Texture2D>,
        cached_w: u32,
        cached_h: u32,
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
                    cached_desktop: None,
                    cached_w: 0,
                    cached_h: 0,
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

        pub fn has_cached_desktop(&self) -> bool {
            self.cached_desktop.is_some()
        }

        fn ensure_cached_desktop(&mut self, w: u32, h: u32) -> Option<ID3D11Texture2D> {
            if let Some(ref tex) = self.cached_desktop {
                if self.cached_w == w && self.cached_h == h {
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
                Usage: D3D11_USAGE_DEFAULT,
                BindFlags: 0,
                CPUAccessFlags: 0,
                MiscFlags: 0,
            };
            let mut tex: Option<ID3D11Texture2D> = None;
            unsafe {
                self.device
                    .CreateTexture2D(&desc, None, Some(&mut tex))
                    .ok()?;
            }
            let tex = tex?;
            self.cached_w = w;
            self.cached_h = h;
            self.cached_desktop = Some(tex.clone());
            Some(tex)
        }

        /// Synchronizes `cached_desktop` with the latest presented DWM surface on the same adapter
        /// & immediate context.
        ///
        /// - Cold-start or resolution change (`cached_w != tex_w || cached_h != tex_h`): recreates
        ///   `cached_desktop` and runs full `CopyResource` so no stale dimensions can survive.
        /// - Incremental dirty-only frames (`use_dirty_rects` with `move_tuples.is_empty()` and
        ///   `1..=16` dirty rects): copies ONLY the clamped dirty boxes via `CopySubresourceRegion`,
        ///   keeping `cached_desktop` 100% bit-exact with zero staleness and minimal GPU bandwidth.
        /// - Otherwise: runs async full `CopyResource`.
        unsafe fn sync_cached_desktop(
            &mut self,
            desktop_tex: &ID3D11Texture2D,
            tex_w: u32,
            tex_h: u32,
            use_dirty_rects: bool,
        ) {
            let had_matching_cache =
                self.cached_desktop.is_some() && self.cached_w == tex_w && self.cached_h == tex_h;
            let Some(cached) = self.ensure_cached_desktop(tex_w, tex_h) else {
                return;
            };
            let (Ok(dst_r), Ok(src_r)) = (
                cached.cast::<ID3D11Resource>(),
                desktop_tex.cast::<ID3D11Resource>(),
            ) else {
                return;
            };

            if had_matching_cache
                && use_dirty_rects
                && self.move_tuples.is_empty()
                && !self.dirty_tuples.is_empty()
                && self.dirty_tuples.len() <= 16
            {
                let clamped = clamp_dirty_rects_for_cache(&self.dirty_tuples, tex_w, tex_h);
                if !clamped.is_empty() {
                    for (x0, y0, x1, y1) in clamped {
                        let src_box = D3D11_BOX {
                            left: x0,
                            top: y0,
                            front: 0,
                            right: x1,
                            bottom: y1,
                            back: 1,
                        };
                        self.context.CopySubresourceRegion(
                            &dst_r,
                            0,
                            x0,
                            y0,
                            0,
                            &src_r,
                            0,
                            Some(&src_box),
                        );
                    }
                    return;
                }
            }

            self.context.CopyResource(&dst_r, &src_r);
        }

        unsafe fn copy_and_pack_texture(
            &mut self,
            src_tex: &ID3D11Texture2D,
            tex_w: u32,
            tex_h: u32,
            region: &ClampedMonitorRegion,
            target: CaptureTarget,
            out: &mut Vec<u8>,
        ) -> Option<(bool, u32, u32, u32)> {
            if region.src_x1 > tex_w || region.src_y1 > tex_h {
                return None;
            }
            let copy_w = region.copy_w();
            let copy_h = region.copy_h();
            let t_copy_sub = std::time::Instant::now();
            let staging = self.ensure_staging(copy_w, copy_h)?;
            let src_box = D3D11_BOX {
                left: region.src_x0,
                top: region.src_y0,
                front: 0,
                right: region.src_x1,
                bottom: region.src_y1,
                back: 1,
            };
            let dst_res: ID3D11Resource = staging.cast().ok()?;
            let src_res: ID3D11Resource = src_tex.cast().ok()?;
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
            let gpu_copy_us = t_copy_sub.elapsed().as_micros().min(u32::MAX as u128) as u32;

            let t_map = std::time::Instant::now();
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            if self
                .context
                .Map(&dst_res, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                .is_err()
            {
                return None;
            }
            let gpu_map_wait_us = t_map.elapsed().as_micros().min(u32::MAX as u128) as u32;

            let t_swizzle = std::time::Instant::now();
            let ok = if !mapped.pData.is_null() {
                let row_pitch = mapped.RowPitch as usize;
                let total_mapped = row_pitch.saturating_mul(copy_h as usize);
                let src_slice =
                    std::slice::from_raw_parts(mapped.pData as *const u8, total_mapped);
                pack_bgra_region_to_rgba(
                    src_slice,
                    row_pitch,
                    region,
                    target.out_width as usize,
                    target.out_height as usize,
                    out,
                )
            } else {
                false
            };
            self.context.Unmap(&dst_res, 0);
            let cpu_swizzle_us = t_swizzle.elapsed().as_micros().min(u32::MAX as u128) as u32;
            Some((ok, gpu_copy_us, gpu_map_wait_us, cpu_swizzle_us))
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
        ///
        /// When `AcquireNextFrame` times out on a static desktop during a resize or fresh request
        /// and a GPU-cached desktop surface is available, immediately re-crops from the cached GPU
        /// surface in <1 ms instead of falling back to GDI.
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

            let target_changed = target != self.last_captured_target;

            unsafe {
                let t_wait = std::time::Instant::now();
                let mut frame_info = DXGI_OUTDUPL_FRAME_INFO::default();
                let mut resource: Option<IDXGIResource> = None;
                let res =
                    self.duplication
                        .AcquireNextFrame(timeout_ms, &mut frame_info, &mut resource);
                let wait_us = t_wait.elapsed().as_micros().min(u32::MAX as u128) as u32;

                if let Err(err) = res {
                    let code = err.code();
                    if code == DXGI_ERROR_WAIT_TIMEOUT {
                        if (force_copy || target_changed) && self.cached_desktop.is_some() {
                            if let Some(cached) = self.cached_desktop.clone() {
                                let (cw, ch) = (self.cached_w, self.cached_h);
                                let t_copy = std::time::Instant::now();
                                match self.copy_and_pack_texture(
                                    &cached, cw, ch, &region, target, out,
                                ) {
                                    Some((true, gpu_copy_us, gpu_map_wait_us, cpu_swizzle_us)) => {
                                        let capture_us = t_copy
                                            .elapsed()
                                            .as_micros()
                                            .min(u32::MAX as u128)
                                            as u32;
                                        self.last_captured_target = target;
                                        return DxgiAcquireOutcome::CachedCrop {
                                            capture_us,
                                            stages: CaptureStageBreakdown {
                                                dxgi_acquire_wait_us: wait_us,
                                                gpu_copy_us,
                                                gpu_map_wait_us,
                                                cpu_swizzle_us,
                                            },
                                        };
                                    }
                                    Some((false, _, _, _)) => {}
                                    // Device lost / Map failure / resolution out of bounds:
                                    // trigger clean DXGI recovery instead of stalling in Timeout.
                                    None => return DxgiAcquireOutcome::Lost,
                                }
                            }
                        }
                        return DxgiAcquireOutcome::Timeout { wait_us };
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

                // Measure pure DXGI post-acquire processing (dirty-rect query + GPU copy + map + swizzle).
                let t_copy = std::time::Instant::now();

                let desktop_updated =
                    frame_info.LastPresentTime != 0 || frame_info.AccumulatedFrames > 0;

                // Pointer-only update (LastPresentTime == 0): never copy unless we still need
                // a forced/resized crop. When `cached_desktop` is populated, crop from our
                // verified GPU snapshot instead of reading driver-dependent pointer-only frames.
                if !desktop_updated {
                    if !self.has_presented_frame {
                        return DxgiAcquireOutcome::Timeout { wait_us };
                    }
                    if !force_copy && !target_changed {
                        return DxgiAcquireOutcome::SkippedOutsideTarget { wait_us };
                    }
                    if let Some(cached) = self.cached_desktop.clone() {
                        let (cw, ch) = (self.cached_w, self.cached_h);
                        match self.copy_and_pack_texture(&cached, cw, ch, &region, target, out) {
                            Some((true, gpu_copy_us, gpu_map_wait_us, cpu_swizzle_us)) => {
                                let capture_us =
                                    t_copy.elapsed().as_micros().min(u32::MAX as u128) as u32;
                                self.last_captured_target = target;
                                return DxgiAcquireOutcome::CachedCrop {
                                    capture_us,
                                    stages: CaptureStageBreakdown {
                                        dxgi_acquire_wait_us: wait_us,
                                        gpu_copy_us,
                                        gpu_map_wait_us,
                                        cpu_swizzle_us,
                                    },
                                };
                            }
                            Some((false, _, _, _)) => return DxgiAcquireOutcome::Timeout { wait_us },
                            None => return DxgiAcquireOutcome::Lost,
                        }
                    }
                } else {
                    self.has_presented_frame = true;
                }

                let Some(resource) = resource else {
                    return DxgiAcquireOutcome::Timeout { wait_us };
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

                // Dirty/move rect intersection culling: skip staging Map & CPU swizzle when
                // window movement or repaint happened elsewhere on the screen!
                if !force_copy
                    && !target_changed
                    && !self.frame_touches_region(&frame_info, &region)
                {
                    // Synchronize `cached_desktop` incrementally via dirty-rect CopySubresourceRegion
                    // (or full CopyResource on first frame / move rects / resolution change) so no
                    // stale region can ever persist when the Island later expands.
                    if desktop_updated {
                        self.sync_cached_desktop(&desktop_tex, tex_desc.Width, tex_desc.Height, true);
                    }
                    return DxgiAcquireOutcome::SkippedOutsideTarget { wait_us };
                }

                // Copy & Map ONLY the tiny Island rect FIRST so synchronous `Map(D3D11_MAP_READ)`
                // never stalls behind a full-monitor `CopyResource` in the D3D11 command queue!
                let pack_result = self.copy_and_pack_texture(
                    &desktop_tex,
                    tex_desc.Width,
                    tex_desc.Height,
                    &region,
                    target,
                    out,
                );
                let capture_us = t_copy.elapsed().as_micros().min(u32::MAX as u128) as u32;

                // Enqueue the async VRAM-to-VRAM snapshot AFTER `Unmap` (runs in background on GPU
                // while CPU publishes & transfers IPC, keeping future hover crops sub-ms with zero
                // critical-path stall).
                if desktop_updated {
                    self.sync_cached_desktop(&desktop_tex, tex_desc.Width, tex_desc.Height, false);
                }

                match pack_result {
                    Some((true, gpu_copy_us, gpu_map_wait_us, cpu_swizzle_us)) => {
                        self.last_captured_target = target;
                        DxgiAcquireOutcome::Captured {
                            capture_us,
                            stages: CaptureStageBreakdown {
                                dxgi_acquire_wait_us: wait_us,
                                gpu_copy_us,
                                gpu_map_wait_us,
                                cpu_swizzle_us,
                            },
                        }
                    }
                    Some((false, _, _, _)) => DxgiAcquireOutcome::Timeout { wait_us },
                    None => DxgiAcquireOutcome::Lost,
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

/// Returns the bounded ring buffer of correlated per-frame stage traces (newest last, up to 64).
pub fn stage_traces() -> Vec<BackdropFrameStageTrace> {
    service()
        .slot
        .lock()
        .map(|s| s.snapshot_stage_traces())
        .unwrap_or_default()
}

/// Records IPC delivery latency & fast-path attribution against the correlated frame `seq`.
pub fn record_ipc_delivery(
    seq: u64,
    published_mono_us: u64,
    ipc_handler_us: u32,
    ipc_fast_path: bool,
) {
    let delivered_mono_us = mono_us();
    let queue_wait_us = delivered_mono_us
        .saturating_sub(published_mono_us)
        .min(u32::MAX as u64) as u32;
    if let Ok(mut s) = service().slot.lock() {
        s.record_ipc_delivery(
            seq,
            queue_wait_us,
            ipc_handler_us,
            ipc_fast_path,
            delivered_mono_us,
        );
    }
}

/// Records a cold-start GDI seed performed by the IPC handler when the worker hadn't produced its
/// first frame yet, ensuring every GDI capture is attributed accurately in telemetry.
pub fn record_cold_start_gdi_seed(capture_us: u32) {
    let svc = service();
    if let Ok(mut s) = svc.slot.lock() {
        s.record_cold_start_gdi_seed(capture_us);
    }
}

/// Zero-blocking fast path used inline by `capture_island_backdrop` before resorting to
/// `tokio::task::spawn_blocking`.
///
/// Returns `Some(FrameTakeResult)` immediately (<5 µs, no thread-pool context switch) whenever
/// the capture target hasn't changed and `fresh` is false, or whenever a matching frame is already
/// resident in `LatestFrameSlot`. Returns `None` only when the caller needs to wait on the worker.
pub fn try_fetch_latest_frame_fast(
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
        if changed {
            return None;
        }
        c.overlay_visible = true;
        c.last_consumer_touch = Instant::now();
        if c.app.is_none() {
            c.app = Some(app.clone());
        }
        false
    };

    if fresh || target_changed {
        return None;
    }

    let mut s = svc.slot.lock().unwrap_or_else(|e| e.into_inner());
    Some(s.take_latest(false))
}

/// Non-blocking latest-frame-wins read used by `capture_island_backdrop` when `target` changed or
/// `fresh` was requested.
///
/// Updates the capture target rect, wakes the dedicated DXGI capture thread if paused, and
/// returns the newest pre-captured frame immediately (or waits briefly up to 45 ms when a resized
/// or initial frame is needed — typically satisfied in ~1–9 ms from DXGI's cached desktop texture).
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
        // If `!fresh` and this exact target was already published & delivered, avoid burning the
        // wait timeout waiting for an unchanged hash that will not re-publish.
        if !fresh
            && s.last_published_target == target
            && s.last_delivered_seq == s.seq
            && s.last_delivered_w == target.out_width as u32
            && s.last_delivered_h == target.out_height as u32
        {
            return Some(s.take_latest(false));
        }
        // Disarm async `island:backdrop-ready` notifications while this IPC call is synchronously
        // waiting on `slot_cv` so the worker never emits a redundant trailing event for the frame
        // we are about to return directly (`take_latest` re-arms `notify_armed = true` on exit).
        s.notify_armed = false;
        // Wake worker and wait briefly for the initial/resized frame (bounded at 45 ms).
        svc.ctrl_cv.notify_one();
        let deadline = Instant::now() + Duration::from_millis(45);
        while s.latest.as_ref().map(|f| f.target != target).unwrap_or(true) {
            if !fresh && s.last_published_target == target && s.last_delivered_seq == s.seq {
                break;
            }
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

/// Tracks how long the desktop has been changing without a pause, to pace the capture.
#[derive(Default)]
struct MotionPacer {
    burst_start: Option<Instant>,
    last_frame: Option<Instant>,
}

impl MotionPacer {
    fn on_frame(&mut self, now: Instant) {
        let paused = self
            .last_frame
            .map_or(true, |last| now.saturating_duration_since(last) > MOTION_GAP);
        if paused {
            self.burst_start = Some(now);
        }
        self.last_frame = Some(now);
    }

    fn min_interval(&self) -> Duration {
        match (self.burst_start, self.last_frame) {
            (Some(start), Some(last)) if last.saturating_duration_since(start) > MOTION_BURST => {
                SUSTAINED_CAPTURE_INTERVAL
            }
            _ => MIN_CAPTURE_INTERVAL,
        }
    }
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
    let mut pacer = MotionPacer::default();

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
                // Drop DXGI resources while parked so VRAM and DWM hooks are completely freed, and
                // allow immediate DXGI re-open on wake (no spurious 5s GDI fallback delay).
                #[cfg(windows)]
                {
                    if dxgi_dup.is_some() {
                        dxgi_dup = None;
                        last_dxgi_attempt = Instant::now() - DXGI_REPROBE_INTERVAL;
                    }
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

        // Enforce minimum inter-frame spacing (~120 Hz, ~60 Hz under sustained motion) unless target resized or fresh frame
        // was explicitly demanded.
        if !target_changed && !force_fresh {
            let elapsed = last_publish_at.elapsed();
            let min_interval = pacer.min_interval();
            if elapsed < min_interval {
                std::thread::sleep(min_interval - elapsed);
            }
        }

        #[cfg(windows)]
        {
            // Re-open DXGI immediately if Island moved to another monitor, or after reprobe interval.
            if let Some(ref dup) = dxgi_dup {
                if !dup.covers_target(target) {
                    dxgi_dup = None;
                    last_dxgi_attempt = Instant::now() - DXGI_REPROBE_INTERVAL;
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
                // Non-blocking poll (0 ms) when resizing/refreshing with a GPU-cached desktop
                // surface ready: grabs a live DWM frame if available, else immediately crops from
                // the cached GPU surface in <1 ms with zero 12ms wait and zero GDI seed.
                // Steady-state kernel wait is bounded at 8 ms (down from 25 ms) so target changes
                // wake promptly while still using ~0% CPU on a static desktop.
                let need_immediate = force_fresh || target_changed;
                let wait_ms = if need_immediate && dup.has_cached_desktop() {
                    0
                } else if need_immediate || !dup.has_presented_frame() {
                    12
                } else {
                    8
                };
                match dup.acquire_region(target, wait_ms, need_immediate, &mut buf) {
                    dxgi::DxgiAcquireOutcome::Captured { capture_us, stages } => {
                        last_seen_target = target;
                        last_publish_at = Instant::now();
                        pacer.on_frame(last_publish_at);
                        let (published, should_notify, seq) = {
                            let mut s = svc.slot.lock().unwrap_or_else(|e| e.into_inner());
                            s.record_acquire_wait(stages.dxgi_acquire_wait_us);
                            let (pub_ok, notify) = s.publish_traced(
                                target,
                                buf,
                                capture_us,
                                CaptureBackendKind::Dxgi,
                                false,
                                stages,
                            );
                            let seq = s.seq;
                            svc.slot_cv.notify_all();
                            (pub_ok, notify, seq)
                        };
                        if published && should_notify {
                            if let Some(ref app) = app_opt {
                                emit_frame_ready(app, seq);
                            }
                        }
                        continue;
                    }
                    dxgi::DxgiAcquireOutcome::CachedCrop { capture_us, stages } => {
                        last_seen_target = target;
                        last_publish_at = Instant::now();
                        let (published, should_notify, seq) = {
                            let mut s = svc.slot.lock().unwrap_or_else(|e| e.into_inner());
                            s.record_acquire_wait(stages.dxgi_acquire_wait_us);
                            let (pub_ok, notify) = s.publish_traced(
                                target,
                                buf,
                                capture_us,
                                CaptureBackendKind::Dxgi,
                                true,
                                stages,
                            );
                            let seq = s.seq;
                            svc.slot_cv.notify_all();
                            (pub_ok, notify, seq)
                        };
                        if published && should_notify {
                            if let Some(ref app) = app_opt {
                                emit_frame_ready(app, seq);
                            }
                        }
                        continue;
                    }
                    dxgi::DxgiAcquireOutcome::SkippedOutsideTarget { wait_us } => {
                        let mut s = svc.slot.lock().unwrap_or_else(|e| e.into_inner());
                        s.record_acquire_wait(wait_us);
                        s.record_skipped_outside_dirty(CaptureBackendKind::Dxgi);
                        s.recycle_buffer(buf);
                        continue;
                    }
                    dxgi::DxgiAcquireOutcome::Timeout { wait_us } => {
                        // Cold-start static desktop BEFORE DXGI has ever observed a DWM present:
                        // seed ONE frame via reusable GDI so glass is immediately populated, and
                        // attribute it honestly as `CaptureBackendKind::GdiSeed` (NEVER `Dxgi`!).
                        if need_immediate && !dup.has_cached_desktop() {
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
                                    s.record_acquire_wait(wait_us);
                                    let (pub_ok, notify) = s.publish_with_origin(
                                        target,
                                        buf,
                                        dur_us,
                                        CaptureBackendKind::GdiSeed,
                                        false,
                                    );
                                    let seq = s.seq;
                                    svc.slot_cv.notify_all();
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
                        let mut s = svc.slot.lock().unwrap_or_else(|e| e.into_inner());
                        s.record_acquire_wait(wait_us);
                        s.recycle_buffer(buf);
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
                    svc.slot_cv.notify_all();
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
    fn capture_pace_drops_only_under_sustained_motion() {
        let t0 = Instant::now();
        let mut pacer = MotionPacer::default();
        assert_eq!(pacer.min_interval(), MIN_CAPTURE_INTERVAL);
        // A one second drag keeps the full rate.
        for ms in (0..1000).step_by(8) {
            pacer.on_frame(t0 + Duration::from_millis(ms));
            assert_eq!(pacer.min_interval(), MIN_CAPTURE_INTERVAL);
        }
        // Motion that goes on and on is captured at the lower rate...
        for ms in (1000..3000).step_by(16) {
            pacer.on_frame(t0 + Duration::from_millis(ms));
        }
        assert_eq!(pacer.min_interval(), SUSTAINED_CAPTURE_INTERVAL);
        // ...until the desktop rests: the next movement starts at the full rate again.
        pacer.on_frame(t0 + Duration::from_millis(3400));
        assert_eq!(pacer.min_interval(), MIN_CAPTURE_INTERVAL);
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

    #[test]
    fn backend_attribution_keeps_dxgi_gdi_seed_and_cached_crop_metrics_strictly_separated() {
        let mut slot = LatestFrameSlot::new();
        let target = CaptureTarget {
            x: 100,
            y: 0,
            width: 320,
            height: 80,
            out_width: 320,
            out_height: 80,
        };
        let target_expanded = CaptureTarget {
            x: 50,
            y: 0,
            width: 520,
            height: 260,
            out_width: 520,
            out_height: 260,
        };

        // 1. Cold-start GDI seed must be counted as gdi_seed_frames and NEVER pollute DXGI timings.
        slot.record_acquire_wait(12_000);
        assert_eq!(
            slot.publish_with_origin(target, make_packet(8, 8, 10), 17_500, CaptureBackendKind::GdiSeed, false),
            (true, true)
        );
        let m1 = slot.snapshot_metrics(true, true, target);
        assert_eq!(m1.backend, CaptureBackendKind::GdiSeed);
        assert_eq!(m1.gdi_seed_frames, 1);
        assert_eq!(m1.dxgi_frames_captured, 0);
        assert_eq!(m1.dxgi_cached_crops, 0);
        assert_eq!(m1.last_gdi_capture_us, 17_500);
        assert_eq!(m1.last_dxgi_capture_us, 0);
        assert_eq!(m1.avg_dxgi_capture_us, 0);
        assert_eq!(m1.last_acquire_wait_us, 12_000);

        let _ = slot.take_latest(false);

        // 2. Real DXGI live frame records pure DXGI latency cleanly.
        slot.record_acquire_wait(8_100);
        assert_eq!(
            slot.publish_with_origin(target, make_packet(8, 8, 20), 850, CaptureBackendKind::Dxgi, false),
            (true, true)
        );
        let _ = slot.take_latest(false);

        // 3. Static-desktop resize cropped from DXGI GPU cache counts under dxgi_cached_crops (0 GDI seeds).
        slot.record_acquire_wait(15);
        assert_eq!(
            slot.publish_with_origin(target_expanded, make_packet(8, 8, 30), 790, CaptureBackendKind::Dxgi, true),
            (true, true)
        );
        let m2 = slot.snapshot_metrics(true, true, target_expanded);
        assert_eq!(m2.backend, CaptureBackendKind::Dxgi);
        assert_eq!(m2.dxgi_frames_captured, 1);
        assert_eq!(m2.dxgi_cached_crops, 1);
        assert_eq!(m2.gdi_seed_frames, 1);
        assert_eq!(m2.gdi_fallback_frames, 0);
        assert_eq!(m2.last_dxgi_capture_us, 790);
        assert!(m2.avg_dxgi_capture_us < 1_000, "DXGI average must never include GDI or AcquireNextFrame wait");
        assert_eq!(m2.last_gdi_capture_us, 17_500);
        assert_eq!(m2.last_acquire_wait_us, 15);
    }

    #[test]
    fn clamp_dirty_rects_for_cache_clips_out_of_bounds_and_drops_empty_rects() {
        let dirty = vec![
            (-20, -10, 100, 50),     // overhangs top-left -> (0, 0, 100, 50)
            (1800, 1000, 2000, 1200), // overhangs bottom-right -> (1800, 1000, 1920, 1080)
            (500, 500, 500, 600),    // zero width -> dropped
            (2000, 100, 2100, 200),  // fully outside -> dropped
            (10, 20, 30, 40),        // interior -> preserved
        ];
        let clamped = clamp_dirty_rects_for_cache(&dirty, 1920, 1080);
        assert_eq!(
            clamped,
            vec![(0, 0, 100, 50), (1800, 1000, 1920, 1080), (10, 20, 30, 40)]
        );
    }

    #[test]
    fn stage_trace_ring_buffer_bounds_memory_and_correlates_by_seq() {
        let mut slot = LatestFrameSlot::new();
        let target = CaptureTarget {
            x: 0,
            y: 0,
            width: 370,
            height: 90,
            out_width: 8,
            out_height: 8,
        };
        for i in 0..80u8 {
            let (pub_ok, _) = slot.publish_traced(
                target,
                make_packet(8, 8, i.wrapping_add(1)),
                850,
                CaptureBackendKind::Dxgi,
                false,
                CaptureStageBreakdown {
                    dxgi_acquire_wait_us: 7_000,
                    gpu_copy_us: 18,
                    gpu_map_wait_us: 780,
                    cpu_swizzle_us: 40,
                },
            );
            assert!(pub_ok);
            if let FrameTakeResult::NewFrame(f) = slot.take_latest(false) {
                slot.record_ipc_delivery(f.seq, 3_200, 2, true, f.published_mono_us + 3_200);
            }
        }
        let traces = slot.snapshot_stage_traces();
        assert_eq!(traces.len(), STAGE_TRACE_CAP);
        assert_eq!(traces.last().unwrap().seq, 80);
        assert!(traces.last().unwrap().delivered);
        assert!(traces.last().unwrap().ipc_fast_path);
        assert_eq!(traces.last().unwrap().gpu_copy_us, 18);
        assert_eq!(traces.last().unwrap().gpu_map_wait_us, 780);
        assert_eq!(traces.last().unwrap().queue_wait_us, 3_200);
    }
}
