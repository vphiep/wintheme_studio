use std::f32::consts::PI;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tauri::AppHandle;

use crate::events::emit_audio_spectrum;
use crate::models::liquid_glass::AudioSpectrumFrame;

const FFT_SIZE: usize = 512;

#[derive(Clone, Copy)]
struct Complex {
    re: f32,
    im: f32,
}

impl Complex {
    #[inline]
    fn add(self, o: Self) -> Self {
        Self {
            re: self.re + o.re,
            im: self.im + o.im,
        }
    }
    #[inline]
    fn sub(self, o: Self) -> Self {
        Self {
            re: self.re - o.re,
            im: self.im - o.im,
        }
    }
    #[inline]
    fn mul(self, o: Self) -> Self {
        Self {
            re: self.re * o.re - self.im * o.im,
            im: self.re * o.im + self.im * o.re,
        }
    }
}

/// Pure-Rust in-place radix-2 Cooley-Tukey FFT for `FFT_SIZE` (power of 2) samples.
fn fft_radix2(buf: &mut [Complex]) {
    let n = buf.len();
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while (j & bit) != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            buf.swap(i, j);
        }
    }

    let mut len = 2;
    while len <= n {
        let ang = -2.0 * PI / (len as f32);
        let wlen = Complex {
            re: ang.cos(),
            im: ang.sin(),
        };
        for start in (0..n).step_by(len) {
            let mut w = Complex { re: 1.0, im: 0.0 };
            for k in 0..(len / 2) {
                let u = buf[start + k];
                let v = buf[start + k + len / 2].mul(w);
                buf[start + k] = u.add(v);
                buf[start + k + len / 2] = u.sub(v);
                w = w.mul(wlen);
            }
        }
        len <<= 1;
    }
}

/// Computes normalized RMS, Bass (20-250Hz), Mid (250-4000Hz), Treble (4k-16kHz), and 12 spectrum bars.
pub fn analyze_pcm_window(samples: &[f32], sample_rate: u32) -> AudioSpectrumFrame {
    if samples.is_empty() || sample_rate == 0 {
        return AudioSpectrumFrame::default();
    }

    let mut energy = 0.0f32;
    let mut buf = [Complex { re: 0.0, im: 0.0 }; FFT_SIZE];
    let count = samples.len().min(FFT_SIZE);

    for (i, &s) in samples.iter().take(count).enumerate() {
        energy += s * s;
        let hann = 0.5 * (1.0 - ((2.0 * PI * i as f32) / (FFT_SIZE as f32 - 1.0)).cos());
        buf[i].re = s * hann;
    }

    let rms = ((energy / count as f32).sqrt() * 2.8).clamp(0.0, 1.0);
    fft_radix2(&mut buf);

    let bin_hz = sample_rate as f32 / FFT_SIZE as f32;
    let half = FFT_SIZE / 2;
    let mut mags = [0.0f32; FFT_SIZE / 2];
    for (k, c) in buf.iter().take(half).enumerate() {
        mags[k] = (c.re * c.re + c.im * c.im).sqrt() / (FFT_SIZE as f32 * 0.25);
    }

    let avg_band = |min_hz: f32, max_hz: f32| -> f32 {
        let lo = ((min_hz / bin_hz).floor() as usize).clamp(1, half - 1);
        let hi = ((max_hz / bin_hz).ceil() as usize).clamp(lo + 1, half);
        let sum: f32 = mags[lo..hi].iter().sum();
        ((sum / (hi - lo) as f32) * 3.2).clamp(0.0, 1.0)
    };

    let bass = avg_band(20.0, 250.0);
    let mid = avg_band(250.0, 4000.0);
    let treble = avg_band(4000.0, 16000.0);

    let mut bands = Vec::with_capacity(12);
    let band_edges: &[(f32, f32)] = &[
        (30.0, 80.0),
        (80.0, 150.0),
        (150.0, 250.0),
        (250.0, 450.0),
        (450.0, 750.0),
        (750.0, 1200.0),
        (1200.0, 2000.0),
        (2000.0, 3200.0),
        (3200.0, 5000.0),
        (5000.0, 8000.0),
        (8000.0, 12000.0),
        (12000.0, 16000.0),
    ];
    for &(lo, hi) in band_edges {
        bands.push(avg_band(lo, hi));
    }

    AudioSpectrumFrame {
        rms,
        bass,
        mid,
        treble,
        bands,
    }
}

pub fn smooth_ema(prev: &AudioSpectrumFrame, next: &AudioSpectrumFrame) -> AudioSpectrumFrame {
    let ema = |p: f32, n: f32| -> f32 {
        let alpha = if n > p { 0.42 } else { 0.22 };
        (p + alpha * (n - p)).clamp(0.0, 1.0)
    };
    let bands = prev
        .bands
        .iter()
        .zip(next.bands.iter())
        .map(|(&p, &n)| ema(p, n))
        .collect();
    AudioSpectrumFrame {
        rms: ema(prev.rms, next.rms),
        bass: ema(prev.bass, next.bass),
        mid: ema(prev.mid, next.mid),
        treble: ema(prev.treble, next.treble),
        bands,
    }
}

pub struct AudioVisualizerService {
    enabled: Arc<AtomicBool>,
    fps: Arc<AtomicU32>,
}

impl AudioVisualizerService {
    pub fn start(app: AppHandle, initial_enabled: bool, initial_fps: u32) -> Self {
        let enabled = Arc::new(AtomicBool::new(initial_enabled));
        let fps = Arc::new(AtomicU32::new(initial_fps.clamp(10, 60)));

        let enabled_bg = Arc::clone(&enabled);
        let fps_bg = Arc::clone(&fps);

        std::thread::Builder::new()
            .name("wasapi-loopback-viz".into())
            .spawn(move || run_loop(app, enabled_bg, fps_bg))
            .ok();

        Self { enabled, fps }
    }

    pub fn configure(&self, enabled: bool, fps: u32) {
        self.enabled.store(enabled, Ordering::Relaxed);
        self.fps.store(fps.clamp(10, 60), Ordering::Relaxed);
    }
}

fn run_loop(app: AppHandle, enabled: Arc<AtomicBool>, fps: Arc<AtomicU32>) {
    let mut smoothed = AudioSpectrumFrame::default();
    let mut idle_zero_sent = false;

    loop {
        if !enabled.load(Ordering::Relaxed) {
            if !idle_zero_sent {
                smoothed = AudioSpectrumFrame::default();
                emit_audio_spectrum(&app, &smoothed);
                idle_zero_sent = true;
            }
            std::thread::sleep(Duration::from_millis(250));
            continue;
        }
        idle_zero_sent = false;

        #[cfg(target_os = "windows")]
        {
            if let Err(err) = capture_wasapi_session(&app, &enabled, &fps, &mut smoothed) {
                tracing::debug!("WASAPI loopback standby: {}", err);
                std::thread::sleep(Duration::from_millis(600));
            }
        }

        #[cfg(not(target_os = "windows"))]
        {
            std::thread::sleep(Duration::from_millis(500));
        }
    }
}

#[cfg(target_os = "windows")]
fn capture_wasapi_session(
    app: &AppHandle,
    enabled: &AtomicBool,
    fps: &AtomicU32,
    smoothed: &mut AudioSpectrumFrame,
) -> Result<(), String> {
    use windows::Win32::Media::Audio::{
        eConsole, eRender, IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator,
        MMDeviceEnumerator, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK, WAVEFORMATEX,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_MULTITHREADED,
    };

    unsafe {
        let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
        let should_uninit = hr.is_ok();

        let res = (|| -> Result<(), String> {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("MMDeviceEnumerator: {e}"))?;
            let device = enumerator
                .GetDefaultAudioEndpoint(eRender, eConsole)
                .map_err(|e| format!("GetDefaultAudioEndpoint: {e}"))?;
            let audio_client: IAudioClient = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("Activate IAudioClient: {e}"))?;

            let fmt_ptr: *mut WAVEFORMATEX = audio_client
                .GetMixFormat()
                .map_err(|e| format!("GetMixFormat: {e}"))?;
            let fmt = *fmt_ptr;
            let sample_rate = fmt.nSamplesPerSec;
            let channels = fmt.nChannels.max(1) as usize;
            let bits = fmt.wBitsPerSample;

            // 100ms buffer (1_000_000 in 100ns units)
            audio_client
                .Initialize(
                    AUDCLNT_SHAREMODE_SHARED,
                    AUDCLNT_STREAMFLAGS_LOOPBACK,
                    1_000_000,
                    0,
                    fmt_ptr,
                    None,
                )
                .map_err(|e| {
                    CoTaskMemFree(Some(fmt_ptr as *const _));
                    format!("IAudioClient::Initialize: {e}")
                })?;
            CoTaskMemFree(Some(fmt_ptr as *const _));

            let capture: IAudioCaptureClient = audio_client
                .GetService()
                .map_err(|e| format!("GetService IAudioCaptureClient: {e}"))?;
            audio_client.Start().map_err(|e| format!("Start: {e}"))?;

            let mut ring = Vec::with_capacity(FFT_SIZE * 2);
            let mut silent_ticks = 0u32;

            while enabled.load(Ordering::Relaxed) {
                let frame_sleep_ms = (1000 / fps.load(Ordering::Relaxed).clamp(10, 60)).max(16);
                let mut packet_len = capture.GetNextPacketSize().unwrap_or(0);

                while packet_len > 0 {
                    let mut data_ptr: *mut u8 = std::ptr::null_mut();
                    let mut frames_read = 0u32;
                    let mut flags = 0u32;
                    if capture
                        .GetBuffer(&mut data_ptr, &mut frames_read, &mut flags, None, None)
                        .is_err()
                    {
                        break;
                    }

                    let silent = (flags & 0x2) != 0; // AUDCLNT_BUFFERFLAGS_SILENT
                    if silent || data_ptr.is_null() {
                        ring.resize(ring.len() + frames_read as usize, 0.0);
                    } else if bits == 32 {
                        let floats = std::slice::from_raw_parts(
                            data_ptr as *const f32,
                            frames_read as usize * channels,
                        );
                        for frame in floats.chunks_exact(channels) {
                            let mono = frame.iter().sum::<f32>() / channels as f32;
                            ring.push(mono);
                        }
                    } else if bits == 16 {
                        let ints = std::slice::from_raw_parts(
                            data_ptr as *const i16,
                            frames_read as usize * channels,
                        );
                        for frame in ints.chunks_exact(channels) {
                            let mono = frame.iter().map(|&v| v as f32 / 32768.0).sum::<f32>()
                                / channels as f32;
                            ring.push(mono);
                        }
                    }

                    let _ = capture.ReleaseBuffer(frames_read);
                    packet_len = capture.GetNextPacketSize().unwrap_or(0);
                }

                if ring.len() >= FFT_SIZE {
                    let start = ring.len() - FFT_SIZE;
                    let raw = analyze_pcm_window(&ring[start..], sample_rate);
                    *smoothed = smooth_ema(smoothed, &raw);
                    ring.clear();

                    if smoothed.rms > 0.005 {
                        silent_ticks = 0;
                        emit_audio_spectrum(app, smoothed);
                    } else if silent_ticks < 3 {
                        silent_ticks += 1;
                        emit_audio_spectrum(app, smoothed);
                    }
                } else if smoothed.rms > 0.005 {
                    let zero = AudioSpectrumFrame::default();
                    *smoothed = smooth_ema(smoothed, &zero);
                    emit_audio_spectrum(app, smoothed);
                }

                std::thread::sleep(Duration::from_millis(frame_sleep_ms as u64));
            }

            let _ = audio_client.Stop();
            Ok(())
        })();

        if should_uninit {
            CoUninitialize();
        }
        res
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fft_distinguishes_bass_from_treble_sine_wave() {
        let sr = 48_000u32;
        let bass_wave: Vec<f32> = (0..FFT_SIZE)
            .map(|i| (2.0 * PI * 110.0 * i as f32 / sr as f32).sin() * 0.6)
            .collect();
        let bass_frame = analyze_pcm_window(&bass_wave, sr);
        assert!(bass_frame.bass > bass_frame.treble);
        assert!(bass_frame.rms > 0.2);

        let treble_wave: Vec<f32> = (0..FFT_SIZE)
            .map(|i| (2.0 * PI * 8000.0 * i as f32 / sr as f32).sin() * 0.6)
            .collect();
        let treble_frame = analyze_pcm_window(&treble_wave, sr);
        assert!(treble_frame.treble > treble_frame.bass);
    }
}
