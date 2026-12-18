//! Desktop backdrop pixel sampling and reusable-DIB GDI capture primitives.
//!
//! - `sample_around`: lightweight multi-zone environmental probe (left, right, bottom and top
//!   perimeter strips) used as fallback when the WebGL2 live lens is unavailable.
//! - `GdiRectCapturer`: reusable-HDC / reusable-DIBSection GDI capturer used as an automatic
//!   fallback when DXGI Desktop Duplication is unavailable (e.g. rotated displays, RDP, hybrid GPU
//!   restrictions, or transient access-lost states) and for Glass Test Lab captures.
//! - `pack_bgra_region_to_rgba`: shared BGRA -> RGBA packet encoder with fast 1:1 row swizzle,
//!   monitor-edge clamp extension (for Notch top-margin overhang), and 2x2/bilinear downsampling.

use serde::Serialize;

#[derive(Debug, Clone, Copy, Serialize, Default)]
pub struct BackdropSample {
    /// Relative luminance 0..1 (sRGB-weighted average of the sampled strips).
    pub luminance: f32,
    /// Average color as [r, g, b].
    pub color: [u8; 3],
    /// Luminance spread between darkest and brightest sample (0..1): busy vs. flat backdrop.
    pub contrast: f32,
    /// 4x2 spatial color grid around the surface: [top(4), bottom(4)] in [r, g, b].
    pub palette_grid: [[u8; 3]; 8],
    pub valid: bool,
}

/// Clamped source sub-rectangle inside a monitor (in monitor-local coordinates) together with
/// the virtual target offset needed to reconstruct out-of-monitor overhang (such as Notch mode's
/// negative top margin `y = -LENS_MARGIN_PX`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClampedMonitorRegion {
    /// Monitor-local source box `[src_x0..src_x1, src_y0..src_y1]` (guaranteed valid & non-empty).
    pub src_x0: u32,
    pub src_y0: u32,
    pub src_x1: u32,
    pub src_y1: u32,
    /// Target origin relative to the monitor's top-left corner (may be negative for overhang).
    pub rel_x0: i32,
    pub rel_y0: i32,
    /// Original requested physical target size.
    pub target_w: i32,
    pub target_h: i32,
}

impl ClampedMonitorRegion {
    #[inline]
    pub fn copy_w(&self) -> u32 {
        self.src_x1 - self.src_x0
    }

    #[inline]
    pub fn copy_h(&self) -> u32 {
        self.src_y1 - self.src_y0
    }
}

/// Clamps a physical desktop capture rect `(x, y, w, h)` against a monitor's desktop coordinates
/// `(mon_left, mon_top, mon_right, mon_bottom)`. Returns `None` if there is no overlap.
pub fn clamp_capture_box_to_monitor(
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    mon_rect: (i32, i32, i32, i32),
) -> Option<ClampedMonitorRegion> {
    let (ml, mt, mr, mb) = mon_rect;
    let mon_w = mr - ml;
    let mon_h = mb - mt;
    if w <= 0 || h <= 0 || mon_w <= 0 || mon_h <= 0 {
        return None;
    }
    let rel_x0 = x - ml;
    let rel_y0 = y - mt;
    let rel_x1 = rel_x0.saturating_add(w);
    let rel_y1 = rel_y0.saturating_add(h);

    let sx0 = rel_x0.clamp(0, mon_w);
    let sy0 = rel_y0.clamp(0, mon_h);
    let sx1 = rel_x1.clamp(sx0, mon_w);
    let sy1 = rel_y1.clamp(sy0, mon_h);
    if sx1 <= sx0 || sy1 <= sy0 {
        return None;
    }
    Some(ClampedMonitorRegion {
        src_x0: sx0 as u32,
        src_y0: sy0 as u32,
        src_x1: sx1 as u32,
        src_y1: sy1 as u32,
        rel_x0,
        rel_y0,
        target_w: w,
        target_h: h,
    })
}

/// Swizzles one row of tightly packed BGRA8 pixels into opaque RGBA8 (`alpha = 255`).
#[inline]
pub fn swizzle_bgra_row_to_rgba(src_bgra: &[u8], dst_rgba: &mut [u8]) {
    debug_assert_eq!(src_bgra.len(), dst_rgba.len());
    debug_assert_eq!(src_bgra.len() % 4, 0);
    for (s, d) in src_bgra.chunks_exact(4).zip(dst_rgba.chunks_exact_mut(4)) {
        let px = u32::from_le_bytes([s[0], s[1], s[2], s[3]]);
        // Input LE u32: 0xAA_RR_GG_BB -> Output LE u32: 0xFF_BB_GG_RR
        let rgba = (px & 0x0000_FF00)
            | ((px & 0x00FF_0000) >> 16)
            | ((px & 0x0000_00FF) << 16)
            | 0xFF00_0000;
        d.copy_from_slice(&rgba.to_le_bytes());
    }
}

/// Encodes a BGRA8 surface (with arbitrary row pitch `row_pitch` bytes) covering `region` into
/// `out` as `[out_w: u32 LE, out_h: u32 LE, RGBA...]`.
///
/// - Fast path: 1:1 resolution inside the monitor does direct row-by-row `u32` BGRA->RGBA swizzle.
/// - Overhang path: 1:1 resolution with negative top/left overhang (e.g. Notch margin above screen
///   `y = 0`) swizzles interior rows directly and clamp-extends edge pixels smoothly (no black bleed).
/// - Scaled path: performs 2x2 area-averaged downsampling (or point-clamped bilinear) directly into
///   `out` without invoking GDI `HALFTONE`.
pub fn pack_bgra_region_to_rgba(
    src_base: &[u8],
    row_pitch: usize,
    region: &ClampedMonitorRegion,
    out_w: usize,
    out_h: usize,
    out: &mut Vec<u8>,
) -> bool {
    let copy_w = region.copy_w() as usize;
    let copy_h = region.copy_h() as usize;
    if copy_w == 0 || copy_h == 0 || out_w == 0 || out_h == 0 {
        return false;
    }
    let min_src_bytes = (copy_h - 1)
        .saturating_mul(row_pitch)
        .saturating_add(copy_w * 4);
    if src_base.len() < min_src_bytes {
        return false;
    }

    let total = 8 + out_w * out_h * 4;
    out.clear();
    if out.capacity() < total {
        out.reserve(total - out.capacity());
    }
    out.resize(total, 0);
    out[0..4].copy_from_slice(&(out_w as u32).to_le_bytes());
    out[4..8].copy_from_slice(&(out_h as u32).to_le_bytes());

    let pixels = &mut out[8..];
    let dst_stride = out_w * 4;

    // Fast path 1: exact 1:1 with zero monitor overhang.
    let exact_1to1 = out_w == region.target_w as usize && out_h == region.target_h as usize;
    let no_x_overhang =
        region.rel_x0 == region.src_x0 as i32 && copy_w == region.target_w as usize;
    let no_y_overhang =
        region.rel_y0 == region.src_y0 as i32 && copy_h == region.target_h as usize;

    if exact_1to1 && no_x_overhang && no_y_overhang {
        for y in 0..out_h {
            let s_off = y * row_pitch;
            let d_off = y * dst_stride;
            swizzle_bgra_row_to_rgba(
                &src_base[s_off..s_off + dst_stride],
                &mut pixels[d_off..d_off + dst_stride],
            );
        }
        return true;
    }

    // Fast path 2: exact 1:1 horizontally inside monitor with only vertical overhang
    // (the standard Notch mode case: `rel_y0 = -LENS_MARGIN_PX`).
    if exact_1to1 && no_x_overhang {
        let src_y0 = region.src_y0 as i32;
        let max_sy = (copy_h - 1) as i32;
        for oy in 0..out_h {
            let my = region.rel_y0 + oy as i32;
            let sy = (my - src_y0).clamp(0, max_sy) as usize;
            let s_off = sy * row_pitch;
            let d_off = oy * dst_stride;
            swizzle_bgra_row_to_rgba(
                &src_base[s_off..s_off + dst_stride],
                &mut pixels[d_off..d_off + dst_stride],
            );
        }
        return true;
    }

    // General path: arbitrary overhang and/or downsampling.
    // Precompute X lookup table so inner row loops stay branch-free.
    let src_x0 = region.src_x0 as i32;
    let src_y0 = region.src_y0 as i32;
    let max_sx = (copy_w - 1) as i32;
    let max_sy = (copy_h - 1) as i32;
    let tw = region.target_w as i64;
    let th = region.target_h as i64;
    let downsample = out_w < region.target_w as usize || out_h < region.target_h as usize;

    let mut x_idx0 = Vec::with_capacity(out_w);
    let mut x_idx1 = if downsample {
        Vec::with_capacity(out_w)
    } else {
        Vec::new()
    };
    for ox in 0..out_w {
        let tx0 = ((ox as i64 * tw) / out_w as i64) as i32;
        let sx0 = (region.rel_x0 + tx0 - src_x0).clamp(0, max_sx) as usize;
        x_idx0.push(sx0 * 4);
        if downsample {
            let tx1 = ((((ox as i64) * 2 + 1) * tw) / (out_w as i64 * 2)) as i32;
            let sx1 = (region.rel_x0 + tx1 - src_x0).clamp(0, max_sx) as usize;
            x_idx1.push(sx1 * 4);
        }
    }

    if downsample {
        // 2x2 box average per output pixel: crisp, shimmer-free downsampling at minimal CPU cost.
        for oy in 0..out_h {
            let ty0 = ((oy as i64 * th) / out_h as i64) as i32;
            let ty1 = ((((oy as i64) * 2 + 1) * th) / (out_h as i64 * 2)) as i32;
            let sy0 = (region.rel_y0 + ty0 - src_y0).clamp(0, max_sy) as usize;
            let sy1 = (region.rel_y0 + ty1 - src_y0).clamp(0, max_sy) as usize;
            let row0 = &src_base[sy0 * row_pitch..];
            let row1 = &src_base[sy1 * row_pitch..];
            let dst_row = &mut pixels[oy * dst_stride..(oy + 1) * dst_stride];
            for ox in 0..out_w {
                let bx0 = x_idx0[ox];
                let bx1 = x_idx1[ox];
                let b = (row0[bx0] as u32
                    + row0[bx1] as u32
                    + row1[bx0] as u32
                    + row1[bx1] as u32
                    + 2)
                    >> 2;
                let g = (row0[bx0 + 1] as u32
                    + row0[bx1 + 1] as u32
                    + row1[bx0 + 1] as u32
                    + row1[bx1 + 1] as u32
                    + 2)
                    >> 2;
                let r = (row0[bx0 + 2] as u32
                    + row0[bx1 + 2] as u32
                    + row1[bx0 + 2] as u32
                    + row1[bx1 + 2] as u32
                    + 2)
                    >> 2;
                let d = ox * 4;
                dst_row[d] = r as u8;
                dst_row[d + 1] = g as u8;
                dst_row[d + 2] = b as u8;
                dst_row[d + 3] = 255;
            }
        }
    } else {
        for oy in 0..out_h {
            let ty = ((oy as i64 * th) / out_h as i64) as i32;
            let sy = (region.rel_y0 + ty - src_y0).clamp(0, max_sy) as usize;
            let row = &src_base[sy * row_pitch..];
            let dst_row = &mut pixels[oy * dst_stride..(oy + 1) * dst_stride];
            for ox in 0..out_w {
                let bx = x_idx0[ox];
                let d = ox * 4;
                dst_row[d] = row[bx + 2];
                dst_row[d + 1] = row[bx + 1];
                dst_row[d + 2] = row[bx];
                dst_row[d + 3] = 255;
            }
        }
    }
    true
}

/// Fast FNV-1a over 8-byte words; includes the 8-byte `[w, h]` header so any resize is always a change.
pub fn frame_hash(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    let mut words = bytes.chunks_exact(8);
    for w in &mut words {
        h = (h ^ u64::from_le_bytes(w.try_into().unwrap())).wrapping_mul(0x0100_0000_01b3);
    }
    for &b in words.remainder() {
        h = (h ^ b as u64).wrapping_mul(0x0100_0000_01b3);
    }
    h | 1
}

/// Reusable-DIB GDI screen-region capturer.
///
/// Reuses `CreateCompatibleDC` + `CreateDIBSection` across consecutive frames of the same output
/// size, uses `BitBlt(..., SRCCOPY)` (without `CAPTUREBLT` or `HALFTONE`) on 1:1 captures, and
/// swizzles directly into a caller-owned output `Vec<u8>`.
#[cfg(windows)]
pub struct GdiRectCapturer {
    mem_dc: windows::Win32::Graphics::Gdi::HDC,
    dib: windows::Win32::Graphics::Gdi::HBITMAP,
    old_obj: windows::Win32::Graphics::Gdi::HGDIOBJ,
    bits: *mut u8,
    dib_w: i32,
    dib_h: i32,
}

#[cfg(windows)]
impl GdiRectCapturer {
    pub fn new() -> Self {
        Self {
            mem_dc: windows::Win32::Graphics::Gdi::HDC::default(),
            dib: windows::Win32::Graphics::Gdi::HBITMAP::default(),
            old_obj: windows::Win32::Graphics::Gdi::HGDIOBJ::default(),
            bits: std::ptr::null_mut(),
            dib_w: 0,
            dib_h: 0,
        }
    }

    fn release_dib(&mut self) {
        use windows::Win32::Graphics::Gdi::{DeleteDC, DeleteObject, SelectObject};
        unsafe {
            if !self.mem_dc.is_invalid() {
                if !self.old_obj.is_invalid() {
                    SelectObject(self.mem_dc, self.old_obj);
                    self.old_obj = Default::default();
                }
                if !self.dib.is_invalid() {
                    let _ = DeleteObject(self.dib.into());
                    self.dib = Default::default();
                }
                let _ = DeleteDC(self.mem_dc);
                self.mem_dc = Default::default();
            }
            self.bits = std::ptr::null_mut();
            self.dib_w = 0;
            self.dib_h = 0;
        }
    }

    fn ensure_surface(
        &mut self,
        screen: windows::Win32::Graphics::Gdi::HDC,
        w: i32,
        h: i32,
    ) -> bool {
        use windows::Win32::Graphics::Gdi::{
            CreateCompatibleDC, CreateDIBSection, SelectObject, SetStretchBltMode, BITMAPINFO,
            BITMAPINFOHEADER, BI_RGB, COLORONCOLOR, DIB_RGB_COLORS,
        };
        if !self.mem_dc.is_invalid()
            && !self.dib.is_invalid()
            && !self.bits.is_null()
            && self.dib_w == w
            && self.dib_h == h
        {
            return true;
        }
        self.release_dib();
        unsafe {
            let mem = CreateCompatibleDC(Some(screen));
            if mem.is_invalid() {
                return false;
            }
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h, // top-down
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits: *mut std::ffi::c_void = std::ptr::null_mut();
            let Ok(dib) = CreateDIBSection(Some(mem), &info, DIB_RGB_COLORS, &mut bits, None, 0)
            else {
                let _ = windows::Win32::Graphics::Gdi::DeleteDC(mem);
                return false;
            };
            if bits.is_null() {
                let _ = windows::Win32::Graphics::Gdi::DeleteObject(dib.into());
                let _ = windows::Win32::Graphics::Gdi::DeleteDC(mem);
                return false;
            }
            let old = SelectObject(mem, dib.into());
            SetStretchBltMode(mem, COLORONCOLOR);
            self.mem_dc = mem;
            self.dib = dib;
            self.old_obj = old;
            self.bits = bits as *mut u8;
            self.dib_w = w;
            self.dib_h = h;
            true
        }
    }

    /// Captures physical desktop rect `(x, y, w, h)` into `out` as `[out_w LE, out_h LE, RGBA...]`.
    pub fn capture_into(
        &mut self,
        x: i32,
        y: i32,
        w: i32,
        h: i32,
        out_w: i32,
        out_h: i32,
        out: &mut Vec<u8>,
    ) -> bool {
        use windows::Win32::Graphics::Gdi::{BitBlt, GetDC, ReleaseDC, StretchBlt, SRCCOPY};
        if w <= 0 || h <= 0 || out_w <= 0 || out_h <= 0 {
            return false;
        }
        unsafe {
            let screen = GetDC(None);
            if screen.is_invalid() {
                return false;
            }
            let ok = if self.ensure_surface(screen, out_w, out_h) {
                if out_w == w && out_h == h {
                    BitBlt(self.mem_dc, 0, 0, out_w, out_h, Some(screen), x, y, SRCCOPY).is_ok()
                } else {
                    StretchBlt(
                        self.mem_dc,
                        0,
                        0,
                        out_w,
                        out_h,
                        Some(screen),
                        x,
                        y,
                        w,
                        h,
                        SRCCOPY,
                    )
                    .as_bool()
                }
            } else {
                false
            };
            ReleaseDC(None, screen);

            if !ok || self.bits.is_null() {
                return false;
            }
            let ow = out_w as usize;
            let oh = out_h as usize;
            let n_bytes = ow * oh * 4;
            let src = std::slice::from_raw_parts(self.bits, n_bytes);
            let total = 8 + n_bytes;
            out.clear();
            if out.capacity() < total {
                out.reserve(total - out.capacity());
            }
            out.resize(total, 0);
            out[0..4].copy_from_slice(&(out_w as u32).to_le_bytes());
            out[4..8].copy_from_slice(&(out_h as u32).to_le_bytes());
            swizzle_bgra_row_to_rgba(src, &mut out[8..]);
            true
        }
    }
}

#[cfg(windows)]
impl Drop for GdiRectCapturer {
    fn drop(&mut self) {
        self.release_dib();
    }
}

#[cfg(windows)]
pub fn sample_around(x: i32, y: i32, w: i32, h: i32) -> BackdropSample {
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits,
        ReleaseDC, SelectObject, SetStretchBltMode, StretchBlt, BITMAPINFO, BITMAPINFOHEADER,
        BI_RGB, COLORONCOLOR, DIB_RGB_COLORS, SRCCOPY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN,
    };

    const CELL: i32 = 4;
    const SIDE_W: i32 = 48;
    const H_STRIP: i32 = 40;
    const GAP: i32 = 6;

    unsafe {
        let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        let strip_h = h.clamp(16, 140);
        let strip_w = w.clamp(32, 900);
        let top = y.max(vy);

        #[derive(Clone, Copy)]
        enum StripKind {
            Left,
            Right,
            Top,
            Bottom,
        }

        let mut regions: Vec<(StripKind, i32, i32, i32, i32)> = Vec::with_capacity(4);
        let lx = x - GAP - SIDE_W;
        if lx >= vx && top + strip_h <= vy + vh {
            regions.push((StripKind::Left, lx, top, SIDE_W, strip_h));
        }
        let rx = x + w + GAP;
        if rx + SIDE_W <= vx + vw && top + strip_h <= vy + vh {
            regions.push((StripKind::Right, rx, top, SIDE_W, strip_h));
        }
        let bx = x.max(vx);
        let bw = strip_w.min(vx + vw - bx);
        let by = y + h + GAP;
        if bw > 8 && by + H_STRIP <= vy + vh {
            regions.push((StripKind::Bottom, bx, by, bw, H_STRIP));
        }
        let ty = y - GAP - 28;
        if bw > 8 && ty >= vy && ty + 28 <= vy + vh {
            regions.push((StripKind::Top, bx, ty, bw, 28));
        }

        if regions.is_empty() {
            return BackdropSample::default();
        }

        let screen = GetDC(None);
        if screen.is_invalid() {
            return BackdropSample::default();
        }
        let mem = CreateCompatibleDC(Some(screen));
        let bmp = CreateCompatibleBitmap(screen, CELL, CELL);
        let old = SelectObject(mem, bmp.into());
        SetStretchBltMode(mem, COLORONCOLOR);

        let mut sum = [0f64; 3];
        let mut n = 0f64;
        let (mut lo, mut hi) = (1f32, 0f32);
        let mut buf = [0u8; (CELL * CELL * 4) as usize];

        let mut left_top: Option<[f64; 3]> = None;
        let mut left_bot: Option<[f64; 3]> = None;
        let mut right_top: Option<[f64; 3]> = None;
        let mut right_bot: Option<[f64; 3]> = None;
        let mut top_cols: Option<[[f64; 3]; 4]> = None;
        let mut bot_cols: Option<[[f64; 3]; 4]> = None;

        for (kind, rx, ry, rw, rh) in regions {
            if !StretchBlt(mem, 0, 0, CELL, CELL, Some(screen), rx, ry, rw, rh, SRCCOPY).as_bool() {
                continue;
            }
            let mut info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: CELL,
                    biHeight: -CELL,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let lines = GetDIBits(
                mem,
                bmp,
                0,
                CELL as u32,
                Some(buf.as_mut_ptr() as *mut _),
                &mut info,
                DIB_RGB_COLORS,
            );
            if lines <= 0 {
                continue;
            }

            let mut col_sum = [[0f64; 3]; 4];
            let mut top_half = [0f64; 3];
            let mut bot_half = [0f64; 3];
            for (idx, px) in buf.chunks_exact(4).enumerate() {
                let cx = idx % (CELL as usize);
                let cy = idx / (CELL as usize);
                let (b, g, r) = (px[0] as f64, px[1] as f64, px[2] as f64);
                sum[0] += r;
                sum[1] += g;
                sum[2] += b;
                n += 1.0;

                col_sum[cx][0] += r / (CELL as f64);
                col_sum[cx][1] += g / (CELL as f64);
                col_sum[cx][2] += b / (CELL as f64);

                let half_count = (CELL * CELL / 2) as f64;
                if cy < (CELL as usize) / 2 {
                    top_half[0] += r / half_count;
                    top_half[1] += g / half_count;
                    top_half[2] += b / half_count;
                } else {
                    bot_half[0] += r / half_count;
                    bot_half[1] += g / half_count;
                    bot_half[2] += b / half_count;
                }

                let l = ((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255.0) as f32;
                lo = lo.min(l);
                hi = hi.max(l);
            }

            match kind {
                StripKind::Left => {
                    left_top = Some(top_half);
                    left_bot = Some(bot_half);
                }
                StripKind::Right => {
                    right_top = Some(top_half);
                    right_bot = Some(bot_half);
                }
                StripKind::Top => top_cols = Some(col_sum),
                StripKind::Bottom => bot_cols = Some(col_sum),
            }
        }

        SelectObject(mem, old);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(mem);
        ReleaseDC(None, screen);

        if n == 0.0 {
            return BackdropSample::default();
        }
        let avg = [sum[0] / n, sum[1] / n, sum[2] / n];
        let lum = ((0.2126 * avg[0] + 0.7152 * avg[1] + 0.0722 * avg[2]) / 255.0) as f32;

        let mix = |a: [f64; 3], b: [f64; 3], t: f64| -> [f64; 3] {
            [
                a[0] + (b[0] - a[0]) * t,
                a[1] + (b[1] - a[1]) * t,
                a[2] + (b[2] - a[2]) * t,
            ]
        };
        let to_u8 = |c: [f64; 3]| -> [u8; 3] {
            [
                c[0].round().clamp(0.0, 255.0) as u8,
                c[1].round().clamp(0.0, 255.0) as u8,
                c[2].round().clamp(0.0, 255.0) as u8,
            ]
        };

        let lt = left_top.unwrap_or(avg);
        let lb = left_bot.unwrap_or(lt);
        let rt = right_top.unwrap_or(avg);
        let rb = right_bot.unwrap_or(rt);

        let top_row = match top_cols {
            Some(tc) => [
                mix(lt, tc[0], 0.55),
                tc[1],
                tc[2],
                mix(rt, tc[3], 0.55),
            ],
            None => [
                lt,
                mix(lt, rt, 0.35),
                mix(lt, rt, 0.65),
                rt,
            ],
        };
        let bot_row = match bot_cols {
            Some(bc) => [
                mix(lb, bc[0], 0.6),
                bc[1],
                bc[2],
                mix(rb, bc[3], 0.6),
            ],
            None => [
                lb,
                mix(lb, rb, 0.35),
                mix(lb, rb, 0.65),
                rb,
            ],
        };

        let palette_grid = [
            to_u8(top_row[0]),
            to_u8(top_row[1]),
            to_u8(top_row[2]),
            to_u8(top_row[3]),
            to_u8(bot_row[0]),
            to_u8(bot_row[1]),
            to_u8(bot_row[2]),
            to_u8(bot_row[3]),
        ];

        BackdropSample {
            luminance: lum.clamp(0.0, 1.0),
            color: to_u8(avg),
            contrast: (hi - lo).clamp(0.0, 1.0),
            palette_grid,
            valid: true,
        }
    }
}

#[cfg(not(windows))]
pub fn sample_around(_x: i32, _y: i32, _w: i32, _h: i32) -> BackdropSample {
    BackdropSample::default()
}

/// Live "lens" capture for one-shot / Glass Lab captures: copies physical screen rect
/// `(x, y, w, h)` scaled to `out_w x out_h` as `[out_w: u32 LE, out_h: u32 LE, RGBA...]`
/// using a thread-local reusable DIB surface.
#[cfg(windows)]
pub fn capture_rect(x: i32, y: i32, w: i32, h: i32, out_w: i32, out_h: i32) -> Option<Vec<u8>> {
    use std::cell::RefCell;

    thread_local! {
        static LOCAL_CAPTURER: RefCell<GdiRectCapturer> = RefCell::new(GdiRectCapturer::new());
    }
    let mut out = Vec::with_capacity(8 + (out_w.max(0) as usize) * (out_h.max(0) as usize) * 4);
    let ok = LOCAL_CAPTURER
        .with(|c| c.borrow_mut().capture_into(x, y, w, h, out_w, out_h, &mut out));
    ok.then_some(out)
}

#[cfg(not(windows))]
pub fn capture_rect(
    _x: i32,
    _y: i32,
    _w: i32,
    _h: i32,
    _out_w: i32,
    _out_h: i32,
) -> Option<Vec<u8>> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamp_capture_box_handles_notch_overhang_and_negative_origin_monitors() {
        // Notch mode on primary 2560x1440 monitor with -16px top margin overhang.
        let r = clamp_capture_box_to_monitor(1000, -16, 552, 260, (0, 0, 2560, 1440)).unwrap();
        assert_eq!((r.src_x0, r.src_y0, r.src_x1, r.src_y1), (1000, 0, 1552, 244));
        assert_eq!((r.rel_x0, r.rel_y0), (1000, -16));
        assert_eq!((r.copy_w(), r.copy_h()), (552, 244));

        // Left secondary monitor at [-1080..0, 0..1920].
        let left_mon =
            clamp_capture_box_to_monitor(-700, 10, 400, 100, (-1080, 0, 0, 1920)).unwrap();
        assert_eq!(
            (
                left_mon.src_x0,
                left_mon.src_y0,
                left_mon.src_x1,
                left_mon.src_y1
            ),
            (380, 10, 780, 110)
        );

        // Completely off-monitor returns None.
        assert!(clamp_capture_box_to_monitor(3000, 0, 200, 100, (0, 0, 2560, 1440)).is_none());
    }

    #[test]
    fn pack_bgra_region_swizzles_1to1_and_clamp_extends_notch_overhang() {
        // 2x2 monitor slice: row 0 = blue (B=255,G=0,R=0), row 1 = red (B=0,G=0,R=255), pitch = 16 (padded)
        let mut src = vec![0u8; 32];
        // Row 0: two BGRA blue pixels
        src[0..4].copy_from_slice(&[255, 10, 20, 0]);
        src[4..8].copy_from_slice(&[255, 10, 20, 0]);
        // Row 1: two BGRA red pixels
        src[16..20].copy_from_slice(&[30, 40, 250, 0]);
        src[20..24].copy_from_slice(&[30, 40, 250, 0]);

        // Target has 1px top overhang (rel_y0 = -1, target_h = 3) over the 2px slice.
        let region = ClampedMonitorRegion {
            src_x0: 0,
            src_y0: 0,
            src_x1: 2,
            src_y1: 2,
            rel_x0: 0,
            rel_y0: -1,
            target_w: 2,
            target_h: 3,
        };
        let mut out = Vec::new();
        assert!(pack_bgra_region_to_rgba(&src, 16, &region, 2, 3, &mut out));
        assert_eq!(u32::from_le_bytes(out[0..4].try_into().unwrap()), 2);
        assert_eq!(u32::from_le_bytes(out[4..8].try_into().unwrap()), 3);
        let px = &out[8..];
        // Row 0 (overhang) clamp-extends monitor row 0 -> RGBA(20, 10, 255, 255)
        assert_eq!(&px[0..4], &[20, 10, 255, 255]);
        // Row 1 (monitor row 0) -> RGBA(20, 10, 255, 255)
        assert_eq!(&px[8..12], &[20, 10, 255, 255]);
        // Row 2 (monitor row 1) -> RGBA(250, 40, 30, 255)
        assert_eq!(&px[16..20], &[250, 40, 30, 255]);
    }

    #[test]
    fn pack_bgra_region_downsamples_2x2_cleanly() {
        // 4x2 BGRA image -> 2x1 RGBA output.
        let mut src = Vec::new();
        // Row 0: left pair (B=0,G=0,R=100), right pair (B=200,G=100,R=0)
        for _ in 0..2 {
            src.extend_from_slice(&[0, 0, 100, 0]);
        }
        for _ in 0..2 {
            src.extend_from_slice(&[200, 100, 0, 0]);
        }
        // Row 1: left pair (B=0,G=0,R=200), right pair (B=100,G=200,R=0)
        for _ in 0..2 {
            src.extend_from_slice(&[0, 0, 200, 0]);
        }
        for _ in 0..2 {
            src.extend_from_slice(&[100, 200, 0, 0]);
        }
        let region = ClampedMonitorRegion {
            src_x0: 0,
            src_y0: 0,
            src_x1: 4,
            src_y1: 2,
            rel_x0: 0,
            rel_y0: 0,
            target_w: 4,
            target_h: 2,
        };
        let mut out = Vec::new();
        assert!(pack_bgra_region_to_rgba(&src, 16, &region, 2, 1, &mut out));
        let px = &out[8..];
        assert_eq!(&px[0..4], &[150, 0, 0, 255]);
        assert_eq!(&px[4..8], &[0, 150, 150, 255]);
    }
}
