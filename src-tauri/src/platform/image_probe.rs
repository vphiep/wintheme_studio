//! Small image checks through WIC (the Windows imaging component): real pixel size of an encoded
//! picture, and whether two encodings show the same picture. Used to accept a higher-resolution
//! cover only when it really is the track's cover.

/// Side of the comparison grid. Coarse on purpose: JPEG noise and resampling vanish, layout stays.
const GRID: usize = 24;

#[derive(Debug, Clone, PartialEq)]
pub struct ImageProbe {
    pub width: u32,
    pub height: u32,
    /// `GRID * GRID` RGB samples in 0..1, row by row, over the whole picture.
    grid: Vec<[f32; 3]>,
}

impl ImageProbe {
    pub fn short_side(&self) -> u32 {
        self.width.min(self.height)
    }

    /// Same picture at another size or compression: same shape, same layout, same colours.
    pub fn same_picture(&self, other: &ImageProbe) -> bool {
        let ratio = |p: &ImageProbe| p.width as f32 / p.height.max(1) as f32;
        if (ratio(self) / ratio(other) - 1.0).abs() > 0.06 {
            return false;
        }
        let (correlation, difference) = compare(&self.grid, &other.grid);
        // Nearly flat pictures have no layout to correlate: only the colours decide.
        difference < 0.035 || (correlation > 0.9 && difference < 0.13)
    }
}

/// Luminance correlation (-1..1) and mean absolute colour difference (0..1) of two grids.
fn compare(a: &[[f32; 3]], b: &[[f32; 3]]) -> (f32, f32) {
    let n = a.len().min(b.len()).max(1) as f32;
    let luma = |c: &[f32; 3]| 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    let mean = |g: &[[f32; 3]]| g.iter().map(luma).sum::<f32>() / n;
    let (ma, mb) = (mean(a), mean(b));
    let (mut cov, mut va, mut vb, mut diff) = (0.0, 0.0, 0.0, 0.0);
    for (ca, cb) in a.iter().zip(b) {
        let (da, db) = (luma(ca) - ma, luma(cb) - mb);
        cov += da * db;
        va += da * da;
        vb += db * db;
        diff += ca.iter().zip(cb).map(|(x, y)| (x - y).abs()).sum::<f32>() / 3.0;
    }
    let correlation = if va > 1e-5 && vb > 1e-5 { cov / (va * vb).sqrt() } else { 0.0 };
    (correlation, diff / n)
}

pub fn mime_of(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        Some("image/png")
    } else if bytes.len() > 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

/// Decodes `bytes` just enough to know its size and coarse look. `None` when it is not a picture.
#[cfg(target_os = "windows")]
pub fn probe(bytes: &[u8]) -> Option<ImageProbe> {
    use windows::Win32::Graphics::Imaging::{
        CLSID_WICImagingFactory, GUID_WICPixelFormat24bppBGR, IWICImagingFactory,
        WICBitmapDitherTypeNone, WICBitmapInterpolationModeFant, WICBitmapPaletteTypeCustom,
        WICDecodeMetadataCacheOnDemand,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
    };

    mime_of(bytes)?;
    struct ComScope(bool);
    impl Drop for ComScope {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    unsafe {
        // An already initialised thread (either model) keeps its own state.
        let _com = ComScope(CoInitializeEx(None, COINIT_MULTITHREADED).is_ok());
        let factory: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER).ok()?;
        let stream = factory.CreateStream().ok()?;
        stream.InitializeFromMemory(bytes).ok()?;
        let decoder = factory
            .CreateDecoderFromStream(&stream, std::ptr::null(), WICDecodeMetadataCacheOnDemand)
            .ok()?;
        let frame = decoder.GetFrame(0).ok()?;
        let (mut width, mut height) = (0u32, 0u32);
        frame.GetSize(&mut width, &mut height).ok()?;
        if width == 0 || height == 0 {
            return None;
        }
        let converter = factory.CreateFormatConverter().ok()?;
        converter
            .Initialize(
                &frame,
                &GUID_WICPixelFormat24bppBGR,
                WICBitmapDitherTypeNone,
                None,
                0.0,
                WICBitmapPaletteTypeCustom,
            )
            .ok()?;
        let scaler = factory.CreateBitmapScaler().ok()?;
        scaler
            .Initialize(&converter, GRID as u32, GRID as u32, WICBitmapInterpolationModeFant)
            .ok()?;
        let stride = (GRID * 3).next_multiple_of(4);
        let mut pixels = vec![0u8; stride * GRID];
        scaler.CopyPixels(std::ptr::null(), stride as u32, &mut pixels).ok()?;
        let grid = (0..GRID * GRID)
            .map(|i| {
                let o = (i / GRID) * stride + (i % GRID) * 3;
                [2, 1, 0].map(|c| f32::from(pixels[o + c]) / 255.0)
            })
            .collect();
        Some(ImageProbe { width, height, grid })
    }
}

#[cfg(not(target_os = "windows"))]
pub fn probe(_bytes: &[u8]) -> Option<ImageProbe> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A test picture: a bright disc at `(cx, cy)` (0..1) on a colour gradient.
    fn png(side: u32, cx: f32, cy: f32) -> Vec<u8> {
        let mut data = Vec::with_capacity((side * side * 3) as usize);
        for y in 0..side {
            for x in 0..side {
                let (u, v) = (x as f32 / side as f32, y as f32 / side as f32);
                let inside = ((u - cx).powi(2) + (v - cy).powi(2)).sqrt() < 0.22;
                let c = if inside { [250, 240, 200] } else { [(u * 160.0) as u8, 30, (v * 160.0) as u8] };
                data.extend_from_slice(&c);
            }
        }
        let mut out = Vec::new();
        let mut enc = png::Encoder::new(&mut out, side, side);
        enc.set_color(png::ColorType::Rgb);
        enc.set_depth(png::BitDepth::Eight);
        enc.write_header().unwrap().write_image_data(&data).unwrap();
        out
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn recognises_the_same_picture_at_another_size_and_rejects_others() {
        let small = probe(&png(100, 0.3, 0.4)).expect("small");
        let large = probe(&png(640, 0.3, 0.4)).expect("large");
        let other = probe(&png(640, 0.72, 0.7)).expect("other");
        assert_eq!((small.width, large.short_side()), (100, 640));
        assert!(small.same_picture(&large));
        assert!(!small.same_picture(&other));
    }

    #[test]
    fn unknown_bytes_are_not_images() {
        assert_eq!(mime_of(b"<html></html>"), None);
        assert!(probe(b"<html></html>").is_none());
    }
}
