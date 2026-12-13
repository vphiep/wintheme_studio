//! Native Win32 clipboard: Unicode-safe text, file-list (CF_HDROP), bitmap/DIB image capture
//! encoded cleanly as PNG previews + full-resolution disk snapshots, and a lightweight
//! `GetClipboardSequenceNumber` change watcher emitting `clipboard:changed`.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

pub const EVENT_CLIPBOARD_CHANGED: &str = "clipboard:changed";
const MAX_TEXT_CHARS: usize = 20_000;
const MAX_PREVIEW_DIM: u32 = 420;
const MAX_STORED_IMAGES: usize = 36;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ClipboardEntry {
    /// "text" | "files" | "image"
    pub kind: String,
    pub text: String,
    pub files: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_data_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_height: Option<u32>,
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((triple >> 6) & 0x3F) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(triple & 0x3F) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn decode_base64(input: &str) -> Option<Vec<u8>> {
    fn val(b: u8) -> Option<u32> {
        match b {
            b'A'..=b'Z' => Some((b - b'A') as u32),
            b'a'..=b'z' => Some((b - b'a' + 26) as u32),
            b'0'..=b'9' => Some((b - b'0' + 52) as u32),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let clean: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if clean.len() % 4 != 0 {
        return None;
    }
    let mut out = Vec::with_capacity((clean.len() / 4) * 3);
    for chunk in clean.chunks_exact(4) {
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        let c = if chunk[2] == b'=' { 0 } else { val(chunk[2])? };
        let d = if chunk[3] == b'=' { 0 } else { val(chunk[3])? };
        let triple = (a << 18) | (b << 12) | (c << 6) | d;
        out.push(((triple >> 16) & 0xFF) as u8);
        if chunk[2] != b'=' {
            out.push(((triple >> 8) & 0xFF) as u8);
        }
        if chunk[3] != b'=' {
            out.push((triple & 0xFF) as u8);
        }
    }
    Some(out)
}

fn fnv1a_hash(width: u32, height: u32, rgba: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in width.to_le_bytes().into_iter().chain(height.to_le_bytes()) {
        hash ^= byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    // Step through pixels quickly while staying exact for small images
    let step = (rgba.len() / 16_384).max(1);
    for &b in rgba.iter().step_by(step) {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

pub(crate) fn encode_png_rgba(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut buf, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);
        let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
        writer.write_image_data(rgba).map_err(|e| e.to_string())?;
    }
    Ok(buf)
}

fn decode_png_rgba(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), String> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().map_err(|e| e.to_string())?;
    let mut raw = vec![0u8; reader.output_buffer_size().ok_or("Unknown PNG buffer size")?];
    let info = reader.next_frame(&mut raw).map_err(|e| e.to_string())?;
    raw.truncate(info.buffer_size());

    let rgba = match info.color_type {
        png::ColorType::Rgba => raw,
        png::ColorType::Rgb => {
            let mut out = Vec::with_capacity((info.width * info.height * 4) as usize);
            for px in raw.chunks_exact(3) {
                out.extend_from_slice(&[px[0], px[1], px[2], 255]);
            }
            out
        }
        png::ColorType::GrayscaleAlpha => {
            let mut out = Vec::with_capacity((info.width * info.height * 4) as usize);
            for px in raw.chunks_exact(2) {
                out.extend_from_slice(&[px[0], px[0], px[0], px[1]]);
            }
            out
        }
        png::ColorType::Grayscale => {
            let mut out = Vec::with_capacity((info.width * info.height * 4) as usize);
            for &g in &raw {
                out.extend_from_slice(&[g, g, g, 255]);
            }
            out
        }
        other => return Err(format!("Unsupported PNG color type: {other:?}")),
    };
    Ok((info.width, info.height, rgba))
}

fn downsample_rgba_if_needed(width: u32, height: u32, rgba: &[u8], max_dim: u32) -> (u32, u32, Vec<u8>) {
    let longest = width.max(height);
    if longest <= max_dim || width == 0 || height == 0 {
        return (width, height, rgba.to_vec());
    }
    let tw = ((width as u64 * max_dim as u64) / longest as u64).max(1) as u32;
    let th = ((height as u64 * max_dim as u64) / longest as u64).max(1) as u32;
    let mut out = vec![0u8; (tw * th * 4) as usize];
    for y in 0..th {
        let sy = ((y as u64 * height as u64) / th as u64).min(height as u64 - 1) as usize;
        for x in 0..tw {
            let sx = ((x as u64 * width as u64) / tw as u64).min(width as u64 - 1) as usize;
            let src_idx = (sy * width as usize + sx) * 4;
            let dst_idx = (y as usize * tw as usize + x as usize) * 4;
            out[dst_idx..dst_idx + 4].copy_from_slice(&rgba[src_idx..src_idx + 4]);
        }
    }
    (tw, th, out)
}

pub(crate) fn bgra_top_down_to_rgba(bgra: &mut [u8]) {
    let mut all_alpha_zero = true;
    for px in bgra.chunks_exact_mut(4) {
        px.swap(0, 2);
        if px[3] != 0 {
            all_alpha_zero = false;
        }
    }
    if all_alpha_zero {
        for px in bgra.chunks_exact_mut(4) {
            px[3] = 255;
        }
    }
}

fn persist_full_png_and_prune(dir: &Path, hash: u64, png_bytes: &[u8]) -> Option<String> {
    let folder = dir.join("clipboard_images");
    if std::fs::create_dir_all(&folder).is_err() {
        return None;
    }
    let file_path = folder.join(format!("cb-{hash:016x}.png"));
    if !file_path.exists() {
        let _ = std::fs::write(&file_path, png_bytes);
    }

    if let Ok(entries) = std::fs::read_dir(&folder) {
        let mut files: Vec<(std::time::SystemTime, PathBuf)> = entries
            .flatten()
            .filter_map(|e| {
                let p = e.path();
                if p.extension().and_then(|s| s.to_str()) != Some("png") {
                    return None;
                }
                let modified = e
                    .metadata()
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .unwrap_or(std::time::UNIX_EPOCH);
                Some((modified, p))
            })
            .collect();
        if files.len() > MAX_STORED_IMAGES {
            files.sort_by_key(|(t, _)| *t);
            let remove_count = files.len() - MAX_STORED_IMAGES;
            for (_, old_path) in files.into_iter().take(remove_count) {
                if old_path != file_path {
                    let _ = std::fs::remove_file(old_path);
                }
            }
        }
    }

    Some(file_path.to_string_lossy().to_string())
}

#[cfg(target_os = "windows")]
mod imp {
    use std::path::Path;

    use super::{
        bgra_top_down_to_rgba, decode_base64, decode_png_rgba, downsample_rgba_if_needed,
        encode_base64, encode_png_rgba, fnv1a_hash, persist_full_png_and_prune, ClipboardEntry,
        MAX_PREVIEW_DIM, MAX_TEXT_CHARS,
    };
    use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL};
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, DeleteDC, GetDIBits, GetObjectW, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HGDIOBJ,
    };
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber,
        IsClipboardFormatAvailable, OpenClipboard, SetClipboardData,
    };
    use windows::Win32::System::Memory::{
        GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE,
    };
    use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};

    const CF_BITMAP: u32 = 2;
    const CF_DIB: u32 = 8;
    const CF_UNICODETEXT: u32 = 13;
    const CF_HDROP: u32 = 15;
    const CF_DIBV5: u32 = 17;

    /// Another app may hold the clipboard for a moment; retry briefly.
    fn open() -> bool {
        for _ in 0..8 {
            if unsafe { OpenClipboard(None) }.is_ok() {
                return true;
            }
            std::thread::sleep(std::time::Duration::from_millis(15));
        }
        false
    }

    pub fn sequence() -> u32 {
        unsafe { GetClipboardSequenceNumber() }
    }

    pub fn read(image_dir: Option<&Path>) -> Option<ClipboardEntry> {
        if !open() {
            return None;
        }
        let result = unsafe {
            if IsClipboardFormatAvailable(CF_HDROP).is_ok() {
                read_files().map(|files| RawClip::Files(files))
            } else if IsClipboardFormatAvailable(CF_BITMAP).is_ok()
                || IsClipboardFormatAvailable(CF_DIB).is_ok()
                || IsClipboardFormatAvailable(CF_DIBV5).is_ok()
            {
                read_bitmap_rgba()
                    .map(|(w, h, rgba)| RawClip::Image(w, h, rgba))
                    .or_else(|| read_text().map(RawClip::Text))
            } else if IsClipboardFormatAvailable(CF_UNICODETEXT).is_ok() {
                read_text().map(RawClip::Text)
            } else {
                None
            }
        };
        unsafe {
            let _ = CloseClipboard();
        }

        match result? {
            RawClip::Files(files) => Some(ClipboardEntry {
                kind: "files".into(),
                text: String::new(),
                files,
                image_data_url: None,
                image_path: None,
                image_width: None,
                image_height: None,
            }),
            RawClip::Text(text) => Some(ClipboardEntry {
                kind: "text".into(),
                text,
                files: Vec::new(),
                image_data_url: None,
                image_path: None,
                image_width: None,
                image_height: None,
            }),
            RawClip::Image(w, h, rgba) => {
                let hash = fnv1a_hash(w, h, &rgba);
                let full_png = encode_png_rgba(w, h, &rgba).ok()?;
                let image_path = image_dir.and_then(|d| persist_full_png_and_prune(d, hash, &full_png));

                let (pw, ph, preview_rgba) = downsample_rgba_if_needed(w, h, &rgba, MAX_PREVIEW_DIM);
                let preview_png = if pw == w && ph == h {
                    full_png
                } else {
                    encode_png_rgba(pw, ph, &preview_rgba).unwrap_or(full_png)
                };
                let image_data_url = format!("data:image/png;base64,{}", encode_base64(&preview_png));

                Some(ClipboardEntry {
                    kind: "image".into(),
                    text: format!("img:{hash:016x}:{w}x{h}"),
                    files: Vec::new(),
                    image_data_url: Some(image_data_url),
                    image_path,
                    image_width: Some(w),
                    image_height: Some(h),
                })
            }
        }
    }

    enum RawClip {
        Files(Vec<String>),
        Text(String),
        Image(u32, u32, Vec<u8>),
    }

    unsafe fn read_bitmap_rgba() -> Option<(u32, u32, Vec<u8>)> {
        let handle = GetClipboardData(CF_BITMAP).ok()?;
        let hbitmap = HBITMAP(handle.0);
        if hbitmap.0.is_null() {
            return None;
        }
        let mut bmp = BITMAP::default();
        let got = GetObjectW(
            HGDIOBJ(hbitmap.0),
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut bmp as *mut _ as *mut std::ffi::c_void),
        );
        if got == 0 || bmp.bmWidth <= 0 || bmp.bmHeight <= 0 {
            return None;
        }
        let w = bmp.bmWidth as u32;
        let h = bmp.bmHeight as u32;
        if w > 8192 || h > 8192 {
            return None;
        }

        let hdc = CreateCompatibleDC(None);
        if hdc.0.is_null() {
            return None;
        }
        let mut bi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w as i32,
                // Negative height requests top-down pixel rows directly from GDI.
                biHeight: -(h as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };

        let mut buf = vec![0u8; (w as usize) * (h as usize) * 4];
        let lines = GetDIBits(
            hdc,
            hbitmap,
            0,
            h,
            Some(buf.as_mut_ptr() as *mut std::ffi::c_void),
            &mut bi,
            DIB_RGB_COLORS,
        );
        let _ = DeleteDC(hdc);

        if lines == 0 {
            return None;
        }
        bgra_top_down_to_rgba(&mut buf);
        Some((w, h, buf))
    }

    unsafe fn read_text() -> Option<String> {
        let handle = GetClipboardData(CF_UNICODETEXT).ok()?;
        let hglobal = HGLOBAL(handle.0);
        let ptr = GlobalLock(hglobal) as *const u16;
        if ptr.is_null() {
            return None;
        }
        let max_units = GlobalSize(hglobal) / 2;
        let mut len = 0usize;
        while len < max_units && *ptr.add(len) != 0 {
            len += 1;
        }
        let text = String::from_utf16_lossy(std::slice::from_raw_parts(ptr, len));
        let _ = GlobalUnlock(hglobal);
        let text: String = text.chars().take(MAX_TEXT_CHARS).collect();
        (!text.trim().is_empty()).then_some(text)
    }

    unsafe fn read_files() -> Option<Vec<String>> {
        let handle = GetClipboardData(CF_HDROP).ok()?;
        let hdrop = HDROP(handle.0);
        let count = DragQueryFileW(hdrop, u32::MAX, None);
        let mut files = Vec::new();
        for i in 0..count.min(200) {
            let len = DragQueryFileW(hdrop, i, None) as usize;
            let mut buf = vec![0u16; len + 1];
            let written = DragQueryFileW(hdrop, i, Some(&mut buf)) as usize;
            files.push(String::from_utf16_lossy(&buf[..written]));
        }
        (!files.is_empty()).then_some(files)
    }

    pub fn write_text(text: &str) -> Result<(), String> {
        let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe {
            let hglobal = GlobalAlloc(GMEM_MOVEABLE, wide.len() * 2).map_err(|e| e.to_string())?;
            let dst = GlobalLock(hglobal) as *mut u16;
            if dst.is_null() {
                let _ = GlobalFree(Some(hglobal));
                return Err("GlobalLock failed".into());
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr(), dst, wide.len());
            let _ = GlobalUnlock(hglobal);

            if !open() {
                let _ = GlobalFree(Some(hglobal));
                return Err("Clipboard is busy".into());
            }
            let _ = EmptyClipboard();
            let result = SetClipboardData(CF_UNICODETEXT, Some(HANDLE(hglobal.0)));
            let _ = CloseClipboard();
            match result {
                Ok(_) => Ok(()),
                Err(e) => {
                    let _ = GlobalFree(Some(hglobal));
                    Err(e.to_string())
                }
            }
        }
    }

    pub fn write_image(image_path: Option<&str>, image_data_url: Option<&str>) -> Result<(), String> {
        let png_bytes = if let Some(path) = image_path.filter(|p| !p.is_empty()) {
            std::fs::read(path).ok()
        } else {
            None
        }
        .or_else(|| {
            let url = image_data_url?;
            let b64 = url.split_once("base64,").map(|(_, d)| d).unwrap_or(url);
            decode_base64(b64)
        })
        .ok_or_else(|| "Clipboard image source missing or expired".to_string())?;

        let (w, h, rgba) = decode_png_rgba(&png_bytes)?;
        let header_size = std::mem::size_of::<BITMAPINFOHEADER>();
        let pixel_bytes = (w as usize) * (h as usize) * 4;
        let header = BITMAPINFOHEADER {
            biSize: header_size as u32,
            biWidth: w as i32,
            // Bottom-up DIB (positive biHeight) is universally supported for CF_DIB paste.
            biHeight: h as i32,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            biSizeImage: pixel_bytes as u32,
            ..Default::default()
        };

        unsafe {
            let hglobal = GlobalAlloc(GMEM_MOVEABLE, header_size + pixel_bytes)
                .map_err(|e| e.to_string())?;
            let dst = GlobalLock(hglobal) as *mut u8;
            if dst.is_null() {
                let _ = GlobalFree(Some(hglobal));
                return Err("GlobalLock failed".into());
            }
            std::ptr::copy_nonoverlapping(
                &header as *const BITMAPINFOHEADER as *const u8,
                dst,
                header_size,
            );

            let row_bytes = (w as usize) * 4;
            let dst_pixels = std::slice::from_raw_parts_mut(dst.add(header_size), pixel_bytes);
            for y in 0..(h as usize) {
                let src_y = (h as usize) - 1 - y;
                let src_row = &rgba[src_y * row_bytes..(src_y + 1) * row_bytes];
                let dst_row = &mut dst_pixels[y * row_bytes..(y + 1) * row_bytes];
                for (src_px, dst_px) in src_row.chunks_exact(4).zip(dst_row.chunks_exact_mut(4)) {
                    dst_px[0] = src_px[2];
                    dst_px[1] = src_px[1];
                    dst_px[2] = src_px[0];
                    dst_px[3] = src_px[3];
                }
            }
            let _ = GlobalUnlock(hglobal);

            if !open() {
                let _ = GlobalFree(Some(hglobal));
                return Err("Clipboard is busy".into());
            }
            let _ = EmptyClipboard();
            let result = SetClipboardData(CF_DIB, Some(HANDLE(hglobal.0)));
            let _ = CloseClipboard();
            match result {
                Ok(_) => Ok(()),
                Err(e) => {
                    let _ = GlobalFree(Some(hglobal));
                    Err(e.to_string())
                }
            }
        }
    }
}

#[cfg(target_os = "windows")]
pub fn read_entry(image_dir: Option<&Path>) -> Option<ClipboardEntry> {
    imp::read(image_dir)
}

#[cfg(target_os = "windows")]
pub fn write_text(text: &str) -> Result<(), String> {
    imp::write_text(text)
}

#[cfg(target_os = "windows")]
pub fn write_image(image_path: Option<&str>, image_data_url: Option<&str>) -> Result<(), String> {
    imp::write_image(image_path, image_data_url)
}

#[cfg(not(target_os = "windows"))]
pub fn read_entry(_image_dir: Option<&Path>) -> Option<ClipboardEntry> {
    None
}

#[cfg(not(target_os = "windows"))]
pub fn write_text(_text: &str) -> Result<(), String> {
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn write_image(_image_path: Option<&str>, _image_data_url: Option<&str>) -> Result<(), String> {
    Ok(())
}

/// Polls the clipboard *sequence number* (a cheap counter, no clipboard access) and only opens
/// the clipboard when it changes.
pub fn start_watcher(app: AppHandle, image_dir: Option<PathBuf>) {
    #[cfg(target_os = "windows")]
    {
        std::thread::Builder::new()
            .name("clipboard-watcher".into())
            .spawn(move || {
                let mut last_seq = imp::sequence();
                let mut last_key: Option<String> = None;
                loop {
                    std::thread::sleep(std::time::Duration::from_millis(600));
                    let seq = imp::sequence();
                    if seq == last_seq {
                        continue;
                    }
                    last_seq = seq;
                    if let Some(entry) = imp::read(image_dir.as_deref()) {
                        let key = format!(
                            "{}|{}|{}|{}",
                            entry.kind,
                            entry.text,
                            entry.files.join("\n"),
                            entry.image_path.as_deref().unwrap_or("")
                        );
                        if last_key.as_ref() != Some(&key) {
                            let _ = app.emit(EVENT_CLIPBOARD_CHANGED, &entry);
                            last_key = Some(key);
                        }
                    }
                }
            })
            .ok();
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (app, image_dir);
}

#[cfg(test)]
mod tests {
    use super::{
        bgra_top_down_to_rgba, decode_base64, decode_png_rgba, downsample_rgba_if_needed,
        encode_base64, encode_png_rgba,
    };

    #[test]
    fn png_and_base64_round_trip_preserves_rgba_and_alpha() {
        let mut bgra = vec![
            10, 20, 240, 0, // B=10, G=20, R=240, A=0 (all zero -> opaque 255)
            200, 100, 50, 0,
            0, 255, 0, 0,
            255, 255, 255, 0,
        ];
        bgra_top_down_to_rgba(&mut bgra);
        assert_eq!(bgra[0..4], [240, 20, 10, 255]);

        let png_bytes = encode_png_rgba(2, 2, &bgra).expect("png encodes");
        let b64 = encode_base64(&png_bytes);
        let decoded_bytes = decode_base64(&b64).expect("base64 decodes");
        let (w, h, rgba) = decode_png_rgba(&decoded_bytes).expect("png decodes");
        assert_eq!((w, h), (2, 2));
        assert_eq!(rgba, bgra);

        let large = vec![255u8; 800 * 400 * 4];
        let (tw, th, thumb) = downsample_rgba_if_needed(800, 400, &large, 200);
        assert_eq!((tw, th), (200, 100));
        assert_eq!(thumb.len(), 200 * 100 * 4);
    }
}
