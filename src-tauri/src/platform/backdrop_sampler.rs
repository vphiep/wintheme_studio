//! Samples the desktop pixels immediately around the Dynamic Island overlay window.
//!
//! The island is a transparent WebView2 window: Chromium's `backdrop-filter` cannot see the
//! desktop behind a transparent top-level window, so the web layer has no idea whether it sits
//! on a white browser tab or a dark wallpaper. This sampler gives the LiquidGlassMaterial
//! engine a fast multi-zone environmental probe (left, right, bottom and top perimeter strips
//! downscaled by GDI) so the glass can adapt its opacity, spatial color refraction, and edge
//! lighting in real time. The overlay itself is never inside the sampled area.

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

#[cfg(windows)]
pub fn sample_around(x: i32, y: i32, w: i32, h: i32) -> BackdropSample {
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits,
        ReleaseDC, SelectObject, SetStretchBltMode, StretchBlt, BITMAPINFO, BITMAPINFOHEADER,
        BI_RGB, DIB_RGB_COLORS, HALFTONE, SRCCOPY,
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
        SetStretchBltMode(mem, HALFTONE);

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

/// Live "lens" capture for the Liquid Glass surface: copies the desktop pixels directly BEHIND the
/// glass (physical screen rect `x, y, w, h`), scaled to `out_w x out_h`, as tightly packed RGBA
/// prefixed by `[out_w: u32 LE, out_h: u32 LE]`.
///
/// The island window must be excluded from capture (`WDA_EXCLUDEFROMCAPTURE`), otherwise it
/// would capture itself. The web layer refracts / frosts these pixels like Apple's Liquid Glass.
#[cfg(windows)]
pub fn capture_rect(x: i32, y: i32, w: i32, h: i32, out_w: i32, out_h: i32) -> Option<Vec<u8>> {
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC,
        SelectObject, SetBrushOrgEx, SetStretchBltMode, StretchBlt, BITMAPINFO, BITMAPINFOHEADER,
        BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, HALFTONE, SRCCOPY,
    };

    if w <= 0 || h <= 0 || out_w <= 0 || out_h <= 0 {
        return None;
    }
    unsafe {
        let screen = GetDC(None);
        if screen.is_invalid() {
            return None;
        }
        let mem = CreateCompatibleDC(Some(screen));
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: out_w,
                biHeight: -out_h, // top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut std::ffi::c_void = std::ptr::null_mut();
        let Ok(dib) = CreateDIBSection(Some(mem), &info, DIB_RGB_COLORS, &mut bits, None, 0) else {
            let _ = DeleteDC(mem);
            ReleaseDC(None, screen);
            return None;
        };
        let old = SelectObject(mem, dib.into());
        SetStretchBltMode(mem, HALFTONE);
        let _ = SetBrushOrgEx(mem, 0, 0, None);
        let ok = StretchBlt(mem, 0, 0, out_w, out_h, Some(screen), x, y, w, h, SRCCOPY | CAPTUREBLT)
            .as_bool();

        let mut out = None;
        if ok && !bits.is_null() {
            let n = (out_w * out_h) as usize;
            let src = std::slice::from_raw_parts(bits as *const u8, n * 4);
            let mut buf = Vec::with_capacity(8 + n * 4);
            buf.extend_from_slice(&(out_w as u32).to_le_bytes());
            buf.extend_from_slice(&(out_h as u32).to_le_bytes());
            for px in src.chunks_exact(4) {
                buf.extend_from_slice(&[px[2], px[1], px[0], 255]); // BGRA -> RGBA, opaque
            }
            out = Some(buf);
        }

        SelectObject(mem, old);
        let _ = DeleteObject(dib.into());
        let _ = DeleteDC(mem);
        ReleaseDC(None, screen);
        out
    }
}

#[cfg(not(windows))]
pub fn capture_rect(_x: i32, _y: i32, _w: i32, _h: i32, _out_w: i32, _out_h: i32) -> Option<Vec<u8>> {
    None
}
