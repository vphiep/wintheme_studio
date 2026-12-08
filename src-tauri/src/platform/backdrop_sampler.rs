//! Samples the desktop pixels immediately around the Dynamic Island overlay window.
//!
//! The island is a transparent WebView2 window: Chromium's `backdrop-filter` cannot see the
//! desktop behind a transparent top-level window, so the web layer has no idea whether it sits
//! on a white browser tab or a black wallpaper. This sampler gives the LiquidGlassMaterial
//! engine a cheap environmental probe (two tiny strips left/right of the window, downscaled by
//! GDI to 4x4 each) so the glass can adapt its opacity, tint absorption and edge lighting.
//! The overlay itself is never inside the sampled area, so it can never sample itself.

use serde::Serialize;

#[derive(Debug, Clone, Copy, Serialize, Default)]
pub struct BackdropSample {
    /// Relative luminance 0..1 (sRGB-weighted average of the sampled strips).
    pub luminance: f32,
    /// Average color as #RRGGBB.
    pub color: [u8; 3],
    /// Luminance spread between darkest and brightest sample (0..1): busy vs. flat backdrop.
    pub contrast: f32,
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
    const STRIP_W: i32 = 40;
    const GAP: i32 = 6;

    unsafe {
        let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        let strip_h = h.clamp(16, 96);
        let top = y.max(vy);

        let mut regions: Vec<(i32, i32, i32, i32)> = Vec::with_capacity(2);
        let lx = x - GAP - STRIP_W;
        if lx >= vx {
            regions.push((lx, top, STRIP_W, strip_h));
        }
        let rx = x + w + GAP;
        if rx + STRIP_W <= vx + vw {
            regions.push((rx, top, STRIP_W, strip_h));
        }
        regions.retain(|r| r.1 + r.3 <= vy + vh);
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

        for (rx, ry, rw, rh) in regions {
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
            for px in buf.chunks_exact(4) {
                let (b, g, r) = (px[0] as f64, px[1] as f64, px[2] as f64);
                sum[0] += r;
                sum[1] += g;
                sum[2] += b;
                n += 1.0;
                let l = ((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255.0) as f32;
                lo = lo.min(l);
                hi = hi.max(l);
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
        BackdropSample {
            luminance: lum.clamp(0.0, 1.0),
            color: [avg[0] as u8, avg[1] as u8, avg[2] as u8],
            contrast: (hi - lo).clamp(0.0, 1.0),
            valid: true,
        }
    }
}

#[cfg(not(windows))]
pub fn sample_around(_x: i32, _y: i32, _w: i32, _h: i32) -> BackdropSample {
    BackdropSample::default()
}
