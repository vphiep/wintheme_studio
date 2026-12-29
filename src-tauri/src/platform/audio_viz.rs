use std::f32::consts::PI;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::AppHandle;

use crate::events::emit_audio_spectrum;
use crate::models::liquid_glass::{AudioSpectrumFrame, LightingStudioConfig};

const FFT_SIZE: usize = 2048;
const BAND_COUNT: usize = 24;
const WAVEFORM_POINTS: usize = 32;
/// Upper bound for `audio:spectrum` events per second.
const MAX_EMIT_FPS: u32 = 45;
/// The same while only the Island and Studio listen: they redraw at 30 fps, so more is wasted IPC.
const AMBIENT_EMIT_FPS: u32 = 30;
/// How often the capture loop checks whether Windows switched the default output device.
const DEFAULT_DEVICE_POLL: Duration = Duration::from_millis(1000);
/// Back-off before retrying after the endpoint disappeared or could not be opened.
const CAPTURE_RETRY_DELAY: Duration = Duration::from_millis(600);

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

#[derive(Clone, Copy)]
pub struct AudioAnalysisParams {
    pub audio_sensitivity: f32,
    pub bass_sensitivity: f32,
    pub mid_sensitivity: f32,
    pub treble_sensitivity: f32,
    pub noise_threshold: f32,
    pub beat_detection_enabled: bool,
    pub beat_threshold: f32,
    pub attack_speed: f32,
    pub release_speed: f32,
    pub smoothing: f32,
}

impl Default for AudioAnalysisParams {
    fn default() -> Self {
        Self {
            audio_sensitivity: 1.0,
            bass_sensitivity: 1.15,
            mid_sensitivity: 1.0,
            treble_sensitivity: 1.05,
            noise_threshold: 0.015,
            beat_detection_enabled: true,
            beat_threshold: 1.35,
            attack_speed: 0.55,
            release_speed: 0.22,
            smoothing: 0.35,
        }
    }
}

pub struct AudioDetectorState {
    /// Auto-gain references (recent loudest level) for the named bands and the 24-bar spectrum.
    pub band_refs: [f32; 5],
    pub spectrum_ref: f32,
    pub prev_bass_avg: f32,
    pub prev_flux_avg: f32,
    pub beat_cooldown: u8,
    pub prev_mags: [f32; FFT_SIZE / 2],
    pub hann_table: [f32; FFT_SIZE],
    /// Kick detector: the kick bands (dB) in the last two windows, their recent peak and usual rise.
    pub kick_db: [[f32; KICK_BANDS]; 2],
    pub kick_peak: [f32; KICK_BANDS],
    pub kick_rise_avg: f32,
    /// Slow average of every candidate tone (held chords fade out of the melody search), and the
    /// tone picked last.
    pub tone_avg: [f32; TONE_STEPS],
    pub last_tone: f32,
}

impl Default for AudioDetectorState {
    fn default() -> Self {
        let mut hann_table = [0.0f32; FFT_SIZE];
        let denom = (FFT_SIZE as f32 - 1.0).max(1.0);
        for (i, slot) in hann_table.iter_mut().enumerate() {
            *slot = 0.5 * (1.0 - ((2.0 * PI * i as f32) / denom).cos());
        }
        Self {
            band_refs: [0.0; 5],
            spectrum_ref: 0.0,
            prev_bass_avg: 0.0,
            prev_flux_avg: 0.0,
            beat_cooldown: 0,
            prev_mags: [0.0; FFT_SIZE / 2],
            hann_table,
            kick_db: [[-80.0; KICK_BANDS]; 2],
            kick_peak: [-80.0; KICK_BANDS],
            kick_rise_avg: 0.0,
            tone_avg: [0.0; TONE_STEPS],
            last_tone: 0.0,
        }
    }
}

/// Computes normalized RMS amplitude, peak amplitude, 5-band frequency energies (sub-bass 20-60Hz,
/// bass 60-250Hz, mid 250-2000Hz, high-mid 2000-6000Hz, treble 6000-16000Hz), beat onset,
/// spectral-flux transient, 24 log spectrum bands, and 32 real time-domain waveform points.
pub fn analyze_pcm_with_state(
    samples: &[f32],
    sample_rate: u32,
    params: &AudioAnalysisParams,
    detector: &mut AudioDetectorState,
) -> AudioSpectrumFrame {
    if samples.is_empty() || sample_rate == 0 {
        detector.prev_bass_avg *= 0.85;
        detector.prev_flux_avg *= 0.82;
        detector.beat_cooldown = detector.beat_cooldown.saturating_sub(1);
        return AudioSpectrumFrame::default();
    }

    let mut energy_acc = 0.0f32;
    let mut peak = 0.0f32;
    let mut buf = [Complex { re: 0.0, im: 0.0 }; FFT_SIZE];
    let count = samples.len().min(FFT_SIZE);

    for (i, &s) in samples.iter().take(count).enumerate() {
        let abs = s.abs();
        if abs > peak {
            peak = abs;
        }
        energy_acc += s * s;
        buf[i].re = s * detector.hann_table[i];
    }

    let raw_rms = (energy_acc / count as f32).sqrt();
    if raw_rms < params.noise_threshold {
        detector.prev_bass_avg *= 0.85;
        detector.prev_flux_avg *= 0.82;
        detector.beat_cooldown = detector.beat_cooldown.saturating_sub(1);
        detector.prev_mags.fill(0.0);
        return AudioSpectrumFrame::default();
    }

    // Soft-knee dynamic range compression so quiet tracks remain visible & loud tracks don't clip at 1.0
    let rms_scaled = raw_rms * 3.1 * params.audio_sensitivity;
    let amplitude = (rms_scaled / (1.0 + rms_scaled * 0.35)).clamp(0.0, 1.0);
    let peak_scaled = peak * 1.15 * params.audio_sensitivity;
    let peak_norm = (peak_scaled / (1.0 + peak_scaled * 0.2)).clamp(0.0, 1.0);

    // Real time-domain 32-point signed waveform preserving peak swing polarity
    let wave_window = count.min(768);
    let wave_start = count - wave_window;
    let stride = (wave_window / WAVEFORM_POINTS).max(1);
    let mut waveform = Vec::with_capacity(WAVEFORM_POINTS);
    let norm_gain = (1.6 * params.audio_sensitivity / (peak.max(0.18))).clamp(1.0, 4.5);
    for w in 0..WAVEFORM_POINTS {
        let seg_start = wave_start + (w * stride).min(wave_window - 1);
        let seg_end = (seg_start + stride).min(count);
        let mut max_signed = 0.0f32;
        for &s in &samples[seg_start..seg_end] {
            if s.abs() > max_signed.abs() {
                max_signed = s;
            }
        }
        waveform.push((max_signed * norm_gain).clamp(-1.0, 1.0));
    }

    fft_radix2(&mut buf);

    let bin_hz = sample_rate as f32 / FFT_SIZE as f32;
    let half = FFT_SIZE / 2;
    let mut mags = [0.0f32; FFT_SIZE / 2];
    let mut spectral_flux = 0.0f32;
    for (k, c) in buf.iter().take(half).enumerate() {
        let mag = (c.re * c.re + c.im * c.im).sqrt() / (FFT_SIZE as f32 * 0.25);
        mags[k] = mag;
        let diff = mag - detector.prev_mags[k];
        if diff > 0.0 {
            spectral_flux += diff;
        }
        detector.prev_mags[k] = mag;
    }

    // Mean bin magnitude of a band (no sensitivity applied yet).
    let band_level = |min_hz: f32, max_hz: f32| -> f32 {
        let lo = ((min_hz / bin_hz).floor() as usize).clamp(1, half - 1);
        let hi = ((max_hz / bin_hz).ceil() as usize).clamp(lo + 1, half);
        let sum: f32 = mags[lo..hi].iter().sum();
        sum / (hi - lo) as f32
    };

    // Auto-gain: real music spreads its energy over many bins, so a fixed scale left the bands
    // near 0.05 and the beat gate never opened. Each band is read against its own recent loudest
    // level (decaying over a few seconds), then the user's sensitivity is applied on top.
    let named = [
        (band_level(20.0, 60.0), params.bass_sensitivity),
        (band_level(60.0, 250.0), params.bass_sensitivity),
        (band_level(250.0, 2000.0), params.mid_sensitivity),
        (band_level(2000.0, 6000.0), params.mid_sensitivity),
        (band_level(6000.0, 16000.0), params.treble_sensitivity),
    ];
    let mut bands = [0.0f32; 5];
    for (i, (level, sens)) in named.into_iter().enumerate() {
        bands[i] = auto_gain(level, &mut detector.band_refs[i], sens * params.audio_sensitivity);
    }
    let [sub_bass, bass, mid, high_mid, treble] = bands;

    // Spectral flux transient (normalized)
    let flux_norm = (spectral_flux / 18.0 * params.audio_sensitivity).clamp(0.0, 1.0);
    let transient = ((flux_norm - detector.prev_flux_avg * 1.15) * 2.2).clamp(0.0, 1.0);
    detector.prev_flux_avg = detector.prev_flux_avg * 0.80 + flux_norm * 0.20;

    let low_energy = sub_bass * 0.55 + bass * 0.45;
    let delta_bass = low_energy - detector.prev_bass_avg;

    // Kicks are sudden rises between 56 and 165 Hz, measured in dB before any gain: in loud,
    // limited music the gained bands sit at their ceiling, where nothing can rise any more.
    let mut rise = 0.0f32;
    let mut kick_db = [0.0f32; KICK_BANDS];
    for (i, now) in kick_db.iter_mut().enumerate() {
        *now = to_db(band_level(spectrum_edge(i + 3), spectrum_edge(i + 4)));
        let peak = &mut detector.kick_peak[i];
        *peak = (*peak - 0.08).max(*now);
        // Dips far below the peak are two low tones beating, not silence between drums.
        let floor = *peak - 10.0;
        rise += (now.max(floor) - detector.kick_db[0][i].max(floor)).max(0.0);
    }
    rise /= KICK_BANDS as f32;
    detector.kick_db = [detector.kick_db[1], kick_db];
    let rise_gate = (detector.kick_rise_avg * 1.6 + 2.0) * params.beat_threshold.max(1.05) / 1.35;
    detector.kick_rise_avg += (rise - detector.kick_rise_avg) * 0.06;

    detector.beat_cooldown = detector.beat_cooldown.saturating_sub(1);
    let beat = if params.beat_detection_enabled
        && detector.beat_cooldown == 0
        && rise > rise_gate
    {
        detector.beat_cooldown = 5; // ~120-150ms guard against false double triggers
        (0.45 + (rise - rise_gate) * 0.09).clamp(0.0, 1.0)
    } else if params.beat_detection_enabled && delta_bass > 0.08 && detector.prev_bass_avg < 0.05 {
        // First hit from silence fires crisply even before history adapts
        detector.beat_cooldown = 5;
        (low_energy * 1.4).clamp(0.0, 1.0)
    } else {
        0.0
    };
    detector.prev_bass_avg = detector.prev_bass_avg * 0.84 + low_energy * 0.16;

    // 24 quasi-logarithmic frequency bands from 25Hz to 16kHz, sharing one auto-gain reference
    // so the spectrum keeps its shape (the loudest band reaches the top).
    let levels: Vec<f32> = (0..BAND_COUNT)
        .map(|b| band_level(spectrum_edge(b), spectrum_edge(b + 1)))
        .collect();
    let loudest = levels.iter().copied().fold(0.0f32, f32::max);
    auto_gain(loudest, &mut detector.spectrum_ref, 1.0);
    let spectrum_ref = detector.spectrum_ref;
    let spectrum: Vec<f32> = levels
        .iter()
        .enumerate()
        .map(|(b, &level)| {
            let band_sens = if b < 7 {
                params.bass_sensitivity
            } else if b < 17 {
                params.mid_sensitivity
            } else {
                params.treble_sensitivity
            };
            soft_knee(level / spectrum_ref * band_sens * params.audio_sensitivity)
        })
        .collect();

    let heard: Vec<f32> = levels.iter().map(|&l| (to_db(l) / 80.0 + 1.0).clamp(0.0, 1.0)).collect();
    let (melody, melody_clarity) = leading_tone(&mags, bin_hz, detector);

    let overall_energy = (amplitude * 0.4 + low_energy * 0.35 + mid * 0.15 + treble * 0.10).clamp(0.0, 1.0);

    AudioSpectrumFrame {
        playing: amplitude > 0.01,
        amplitude,
        peak: peak_norm,
        sub_bass,
        bass,
        mid,
        high_mid,
        treble,
        beat,
        transient,
        energy: overall_energy,
        spectrum,
        waveform,
        levels: heard,
        melody,
        melody_clarity,
    }
}

/// The spectrum bands that hold a kick drum (56-165 Hz).
const KICK_BANDS: usize = 4;

/// Lower edge (Hz) of spectrum band `b`.
fn spectrum_edge(b: usize) -> f32 {
    25.0 * (16_000.0f32 / 25.0).powf(b as f32 / BAND_COUNT as f32)
}

fn to_db(level: f32) -> f32 {
    20.0 * level.max(1e-5).log10()
}

/// Half semitones from E3 (165 Hz) to E6 (1319 Hz): where voices and lead instruments sing.
const TONE_STEPS: usize = 73;
const TONE_LOW_HZ: f32 = 164.81;

/// Height (0..1 over `TONE_STEPS`) and clarity of the tone that leads the music right now: the
/// candidate whose overtones are strongest, compared with what has been sounding for a while.
fn leading_tone(mags: &[f32], bin_hz: f32, detector: &mut AudioDetectorState) -> (f32, f32) {
    let average = &mut detector.tone_avg;
    let bin = |hz: f32| -> f32 {
        let x = hz / bin_hz;
        let i = x as usize;
        if i + 1 >= mags.len() {
            return 0.0;
        }
        let f = x - i as f32;
        (mags[i] * (1.0 - f) + mags[i + 1] * f).sqrt()
    };
    // How far a tone rises above its surroundings: the spill-over between two notes of a chord is
    // as loud as a note, but it has no peak.
    let at = |hz: f32| (bin(hz) - 0.5 * (bin(hz / 1.12) + bin(hz * 1.12))).max(0.0);
    let mut best = (0usize, 0.0f32);
    let mut sum = 0.0f32;
    for (i, average) in average.iter_mut().enumerate() {
        let hz = TONE_LOW_HZ * 2f32.powf(i as f32 / 24.0);
        let tone = at(hz) + 0.8 * at(hz * 2.0) + 0.6 * at(hz * 3.0) + 0.4 * at(hz * 4.0);
        let lead = (tone - *average * 0.6).max(0.0);
        *average += (tone - *average) * 0.02;
        sum += lead;
        // Tunes move in small steps: a tone near the last one wins over its own octave.
        let step = (i as f32 - detector.last_tone) / 10.0;
        let lead = lead * (1.0 + 0.3 * (-step * step).exp());
        if lead > best.1 {
            best = (i, lead);
        }
    }
    if best.1 <= 0.0 {
        return (0.0, 0.0);
    }
    detector.last_tone = best.0 as f32;
    let mean = sum / TONE_STEPS as f32;
    let clarity = ((best.1 / mean.max(1e-6) - 4.0) / 7.0).clamp(0.0, 1.0);
    (best.0 as f32 / (TONE_STEPS - 1) as f32, clarity)
}

/// Per-frame decay of an auto-gain reference: about 3 s to halve at 60 frames per second.
const AUTO_GAIN_DECAY: f32 = 0.996;
/// Lowest reference level (mean bin magnitude), so near-silence is not boosted to full scale.
const AUTO_GAIN_FLOOR: f32 = 0.012;

/// Gentle compression that maps 1.0 to 1.0 and keeps louder input from slamming the ceiling.
fn soft_knee(x: f32) -> f32 {
    let x = x.max(0.0);
    (x * 1.25 / (1.0 + x * 0.25)).clamp(0.0, 1.0)
}

/// Normalises `level` against a decaying "recent loudest" reference, then applies `sens`.
fn auto_gain(level: f32, reference: &mut f32, sens: f32) -> f32 {
    *reference = (*reference * AUTO_GAIN_DECAY).max(level).max(AUTO_GAIN_FLOOR);
    soft_knee(level / *reference * sens)
}

/// Legacy signature preserved for unit tests and compatibility.
pub fn analyze_pcm_window(
    samples: &[f32],
    sample_rate: u32,
    params: &AudioAnalysisParams,
    prev_bass_avg: f32,
) -> (AudioSpectrumFrame, f32) {
    let mut detector = AudioDetectorState {
        prev_bass_avg,
        ..Default::default()
    };
    let frame = analyze_pcm_with_state(samples, sample_rate, params, &mut detector);
    (frame, detector.prev_bass_avg)
}

pub fn smooth_ema(prev: &AudioSpectrumFrame, next: &AudioSpectrumFrame) -> AudioSpectrumFrame {
    smooth_ema_with_params(prev, next, &AudioAnalysisParams::default())
}

pub fn smooth_ema_with_params(
    prev: &AudioSpectrumFrame,
    next: &AudioSpectrumFrame,
    params: &AudioAnalysisParams,
) -> AudioSpectrumFrame {
    let smooth_blend = 1.0 - params.smoothing.clamp(0.0, 0.85) * 0.55;
    let attack = (params.attack_speed.clamp(0.15, 0.95) * smooth_blend).clamp(0.15, 0.92);
    let release = (params.release_speed.clamp(0.05, 0.75) * smooth_blend).clamp(0.05, 0.65);

    let ema = |p: f32, n: f32| -> f32 {
        let alpha = if n > p { attack } else { release };
        (p + alpha * (n - p)).clamp(0.0, 1.0)
    };
    let spectrum = prev
        .spectrum
        .iter()
        .zip(next.spectrum.iter())
        .map(|(&p, &n)| ema(p, n))
        .collect();

    // Waveform keeps instantaneous signed shape (lightly smoothed to avoid jitter without phase smearing)
    let waveform = if next.waveform.len() == WAVEFORM_POINTS {
        if prev.waveform.len() == WAVEFORM_POINTS {
            prev.waveform
                .iter()
                .zip(next.waveform.iter())
                .map(|(&p, &n)| (p + 0.68 * (n - p)).clamp(-1.0, 1.0))
                .collect()
        } else {
            next.waveform.clone()
        }
    } else {
        vec![0.0; WAVEFORM_POINTS]
    };

    let amplitude = ema(prev.amplitude, next.amplitude);
    AudioSpectrumFrame {
        playing: next.playing || amplitude > 0.012,
        amplitude,
        peak: ema(prev.peak, next.peak),
        sub_bass: ema(prev.sub_bass, next.sub_bass),
        bass: ema(prev.bass, next.bass),
        mid: ema(prev.mid, next.mid),
        high_mid: ema(prev.high_mid, next.high_mid),
        treble: ema(prev.treble, next.treble),
        beat: if next.beat > prev.beat {
            next.beat
        } else {
            (prev.beat * (1.0 - release * 1.15)).clamp(0.0, 1.0)
        },
        transient: if next.transient > prev.transient {
            next.transient
        } else {
            (prev.transient * (1.0 - release * 1.35)).clamp(0.0, 1.0)
        },
        energy: ema(prev.energy, next.energy),
        spectrum,
        waveform,
        // As heard: the fullscreen scenes smooth these at their own frame rate.
        levels: next.levels.clone(),
        melody: next.melody,
        melody_clarity: next.melody_clarity,
    }
}

pub struct AudioVisualizerService {
    enabled: Arc<AtomicBool>,
    fps: Arc<AtomicU32>,
    params: Arc<Mutex<AudioAnalysisParams>>,
}

fn params_from_lighting(lighting: &LightingStudioConfig) -> AudioAnalysisParams {
    AudioAnalysisParams {
        audio_sensitivity: lighting.audio_sensitivity,
        bass_sensitivity: lighting.bass_sensitivity,
        mid_sensitivity: lighting.mid_sensitivity,
        treble_sensitivity: lighting.treble_sensitivity,
        noise_threshold: lighting.noise_threshold,
        beat_detection_enabled: lighting.beat_detection_enabled,
        beat_threshold: lighting.beat_threshold,
        attack_speed: lighting.attack_speed,
        release_speed: lighting.release_speed,
        smoothing: lighting.smoothing,
    }
}

impl AudioVisualizerService {
    pub fn start(
        app: AppHandle,
        initial_enabled: bool,
        initial_fps: u32,
        initial_lighting: &LightingStudioConfig,
    ) -> Self {
        let enabled = Arc::new(AtomicBool::new(
            initial_enabled && initial_lighting.audio_reactivity_enabled,
        ));
        let fps = Arc::new(AtomicU32::new(initial_fps.clamp(15, 120)));
        let params = Arc::new(Mutex::new(params_from_lighting(initial_lighting)));

        let enabled_bg = Arc::clone(&enabled);
        let fps_bg = Arc::clone(&fps);
        let params_bg = Arc::clone(&params);

        std::thread::Builder::new()
            .name("wasapi-loopback-viz".into())
            .spawn(move || run_loop(app, enabled_bg, fps_bg, params_bg))
            .ok();

        Self {
            enabled,
            fps,
            params,
        }
    }

    pub fn configure(&self, enabled: bool, fps: u32) {
        self.enabled.store(enabled, Ordering::Relaxed);
        self.fps.store(fps.clamp(15, 120), Ordering::Relaxed);
    }

    pub fn configure_lighting(&self, lighting: &LightingStudioConfig, island_enabled: bool) {
        self.enabled.store(
            island_enabled && lighting.audio_reactivity_enabled,
            Ordering::Relaxed,
        );
        self.fps
            .store(lighting.fps_limit.clamp(15, 120), Ordering::Relaxed);
        if let Ok(mut guard) = self.params.lock() {
            *guard = params_from_lighting(lighting);
        }
    }
}

fn run_loop(
    app: AppHandle,
    enabled: Arc<AtomicBool>,
    fps: Arc<AtomicU32>,
    params: Arc<Mutex<AudioAnalysisParams>>,
) {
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
            if let Err(err) = capture_wasapi_session(&app, &enabled, &fps, &params, &mut smoothed) {
                tracing::debug!("WASAPI loopback standby: {}", err);
                std::thread::sleep(CAPTURE_RETRY_DELAY);
            }
        }

        #[cfg(not(target_os = "windows"))]
        {
            std::thread::sleep(Duration::from_millis(500));
        }
    }
}

/// True when the loopback stream is no longer following the current default output device.
/// `current == None` means Windows has no default output right now; capture is reopened so it
/// fails fast and retries until a device comes back.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn default_device_changed(captured: Option<&str>, current: Option<&str>) -> bool {
    current != captured
}

#[cfg(target_os = "windows")]
fn capture_wasapi_session(
    app: &AppHandle,
    enabled: &AtomicBool,
    fps: &AtomicU32,
    params_lock: &Mutex<AudioAnalysisParams>,
    smoothed: &mut AudioSpectrumFrame,
) -> Result<(), String> {
    use windows::Win32::Media::Audio::{
        eConsole, eRender, IAudioCaptureClient, IAudioClient, IMMDevice, IMMDeviceEnumerator,
        MMDeviceEnumerator, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK, WAVEFORMATEX,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_MULTITHREADED,
    };

    unsafe fn endpoint_id(device: &IMMDevice) -> Option<String> {
        let raw = device.GetId().ok()?;
        let id = raw.to_string().ok();
        CoTaskMemFree(Some(raw.0 as *const _));
        id
    }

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
            let captured_id = endpoint_id(&device);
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
            let mut detector = AudioDetectorState::default();
            let mut last_default_check = Instant::now();

            // Leaves with Ok when capture should simply be re-opened (disabled, or the user
            // switched the default output device), and with Err when the endpoint broke
            // (unplugged/disabled → AUDCLNT_E_DEVICE_INVALIDATED); the caller then waits
            // briefly and re-resolves whatever the default device is by then.
            let outcome: Result<(), String> = 'capture: loop {
                if !enabled.load(Ordering::Relaxed) {
                    break 'capture Ok(());
                }
                if last_default_check.elapsed() >= DEFAULT_DEVICE_POLL {
                    last_default_check = Instant::now();
                    let current_id = enumerator
                        .GetDefaultAudioEndpoint(eRender, eConsole)
                        .ok()
                        .and_then(|d| endpoint_id(&d));
                    if default_device_changed(captured_id.as_deref(), current_id.as_deref()) {
                        tracing::info!("Default audio output changed; reopening WASAPI loopback");
                        break 'capture Ok(());
                    }
                }

                let max_fps = if crate::events::fullscreen_player_visible(app) {
                    MAX_EMIT_FPS
                } else {
                    AMBIENT_EMIT_FPS
                };
                let frame_sleep_ms = 1000 / fps.load(Ordering::Relaxed).clamp(15, max_fps);

                // When no visible window currently subscribes to `audio:spectrum` (e.g. idle
                // Dynamic Island with no media playing), drain queued WASAPI packets cleanly
                // without float downmixing or 2048-point FFT computation.
                if !crate::events::has_active_audio_consumers(app) {
                    let mut pkt = capture.GetNextPacketSize().unwrap_or(0);
                    while pkt > 0 {
                        let mut data_ptr: *mut u8 = std::ptr::null_mut();
                        let mut frames_read = 0u32;
                        let mut flags = 0u32;
                        if capture
                            .GetBuffer(&mut data_ptr, &mut frames_read, &mut flags, None, None)
                            .is_err()
                        {
                            break;
                        }
                        let _ = capture.ReleaseBuffer(frames_read);
                        pkt = capture.GetNextPacketSize().unwrap_or(0);
                    }
                    ring.clear();
                    if smoothed.amplitude > 0.005 {
                        *smoothed = AudioSpectrumFrame::default();
                    }
                    std::thread::sleep(Duration::from_millis(120));
                    continue;
                }

                let mut packet_len = match capture.GetNextPacketSize() {
                    Ok(n) => n,
                    Err(e) => break 'capture Err(format!("GetNextPacketSize: {e}")),
                };
                let mut pushed_any = false;

                while packet_len > 0 {
                    let mut data_ptr: *mut u8 = std::ptr::null_mut();
                    let mut frames_read = 0u32;
                    let mut flags = 0u32;
                    if let Err(e) =
                        capture.GetBuffer(&mut data_ptr, &mut frames_read, &mut flags, None, None)
                    {
                        break 'capture Err(format!("GetBuffer: {e}"));
                    }

                    let silent = (flags & 0x2) != 0;
                    if silent || data_ptr.is_null() {
                        ring.resize(ring.len() + frames_read as usize, 0.0);
                        pushed_any = true;
                    } else if bits == 32 {
                        let floats = std::slice::from_raw_parts(
                            data_ptr as *const f32,
                            frames_read as usize * channels,
                        );
                        for frame in floats.chunks_exact(channels) {
                            let mono = frame.iter().sum::<f32>() / channels as f32;
                            ring.push(mono);
                        }
                        pushed_any = true;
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
                        pushed_any = true;
                    }

                    let _ = capture.ReleaseBuffer(frames_read);
                    packet_len = match capture.GetNextPacketSize() {
                        Ok(n) => n,
                        Err(e) => break 'capture Err(format!("GetNextPacketSize: {e}")),
                    };
                }

                // Retain trailing FFT_SIZE samples as a sliding window so consecutive FFTs have
                // zero phase-stall and immediate transient tracking without re-allocating.
                if ring.len() > FFT_SIZE {
                    let drop_n = ring.len() - FFT_SIZE;
                    ring.drain(..drop_n);
                }

                if ring.len() == FFT_SIZE && pushed_any {
                    let p = params_lock.lock().map(|g| *g).unwrap_or_default();
                    let raw = analyze_pcm_with_state(&ring, sample_rate, &p, &mut detector);
                    *smoothed = smooth_ema_with_params(smoothed, &raw, &p);

                    if smoothed.amplitude > 0.005 {
                        silent_ticks = 0;
                        emit_audio_spectrum(app, smoothed);
                    } else if silent_ticks < 3 {
                        silent_ticks += 1;
                        emit_audio_spectrum(app, smoothed);
                    }
                } else if smoothed.amplitude > 0.005 {
                    let p = params_lock.lock().map(|g| *g).unwrap_or_default();
                    let zero = AudioSpectrumFrame::default();
                    *smoothed = smooth_ema_with_params(smoothed, &zero, &p);
                    emit_audio_spectrum(app, smoothed);
                }

                std::thread::sleep(Duration::from_millis(frame_sleep_ms as u64));
            };

            let _ = audio_client.Stop();
            outcome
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

    /// Music-like test signal: a 120 BPM kick, a bass line, a chord and noise, at a realistic
    /// loudness (RMS around 0.15), streamed in 10 ms hops like the capture loop does.
    fn music_like_frames(seconds: f32) -> Vec<AudioSpectrumFrame> {
        let sr = 44_100u32;
        let total = (seconds * sr as f32) as usize;
        let mut seed = 0x1234_5678u32;
        let mut noise = move || {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            (seed as f32 / u32::MAX as f32) * 2.0 - 1.0
        };
        let signal: Vec<f32> = (0..total)
            .map(|i| {
                let t = i as f32 / sr as f32;
                let beat_t = t % 0.5;
                let kick = (2.0 * PI * (50.0 + 90.0 * (-beat_t * 30.0).exp()) * beat_t).sin()
                    * (-beat_t * 9.0).exp()
                    * 0.45;
                let bass = (2.0 * PI * 82.0 * t).sin() * 0.06;
                let chord = [261.6f32, 329.6, 392.0, 523.3]
                    .iter()
                    .map(|f| (2.0 * PI * f * t).sin())
                    .sum::<f32>()
                    * 0.025;
                kick + bass + chord + noise() * 0.03
            })
            .collect();
        let params = AudioAnalysisParams::default();
        let mut detector = AudioDetectorState::default();
        let mut smoothed = AudioSpectrumFrame::default();
        let hop = sr as usize / 100;
        let mut frames = Vec::new();
        let mut end = FFT_SIZE;
        while end <= total {
            let raw = analyze_pcm_with_state(&signal[end - FFT_SIZE..end], sr, &params, &mut detector);
            smoothed = smooth_ema_with_params(&smoothed, &raw, &params);
            frames.push(smoothed.clone());
            end += hop;
        }
        frames
    }

    #[test]
    fn real_music_levels_reach_a_visible_range_and_beats_fire() {
        let frames = music_like_frames(4.0);
        let settled = &frames[frames.len() / 4..];
        let max_bass = settled.iter().map(|f| f.bass).fold(0.0f32, f32::max);
        let min_bass = settled.iter().map(|f| f.bass).fold(1.0f32, f32::min);
        let max_bar = settled
            .iter()
            .flat_map(|f| f.spectrum.iter().copied())
            .fold(0.0f32, f32::max);
        // Count rising edges of the beat signal (one per kick).
        let mut beats = 0;
        let mut prev = 0.0f32;
        for f in settled {
            if f.beat > 0.3 && prev <= 0.3 {
                beats += 1;
            }
            prev = f.beat;
        }
        println!("bass {min_bass:.2}..{max_bass:.2}, max bar {max_bar:.2}, beats {beats}");
        assert!(max_bass > 0.6, "kicks should drive bass high, got {max_bass}");
        assert!(max_bass - min_bass > 0.3, "bass should move with the kick");
        assert!(max_bar > 0.6, "the loudest spectrum bar should be clearly visible");
        // 3 s of 120 BPM = 6 kicks.
        assert!((4..=8).contains(&beats), "expected ~6 beats, got {beats}");
    }

    /// Loud, limited music with the gains turned up: the displayed bass is pinned at the top, but
    /// every kick must still be found and the raw levels must still move.
    #[test]
    fn loud_music_with_high_gains_still_has_beats_and_levels() {
        let sr = 48_000u32;
        let params = AudioAnalysisParams {
            audio_sensitivity: 1.25,
            bass_sensitivity: 2.4,
            mid_sensitivity: 1.6,
            treble_sensitivity: 2.4,
            ..Default::default()
        };
        // A tune in half-second notes; none is an octave of a chord note, whose overtone it would be.
        let tune_hz = |t: f32| [587.3f32, 698.5, 440.0, 493.9][(t * 2.0) as usize % 4];
        let signal: Vec<f32> = (0..sr as usize * 6)
            .map(|i| {
                let t = i as f32 / sr as f32;
                let beat_t = t % 0.5;
                let kick = (2.0 * PI * (52.0 + 110.0 * (-beat_t * 35.0).exp()) * beat_t).sin()
                    * (-beat_t * 11.0).exp()
                    * 1.1;
                let bass = (2.0 * PI * 55.0 * t).sin() * 0.32;
                let lead = (2.0 * PI * tune_hz(t) * t).sin() * 0.30;
                let chord = [261.6f32, 329.6, 392.0]
                    .iter()
                    .map(|f| (2.0 * PI * f * t).sin())
                    .sum::<f32>()
                    * 0.10;
                ((kick + bass + chord + lead) * 1.4).tanh() * 0.95
            })
            .collect();
        let mut detector = AudioDetectorState::default();
        let mut smoothed = AudioSpectrumFrame::default();
        let (mut beats, mut prev) = (0, 0.0f32);
        let (mut low, mut high) = (1.0f32, 0.0f32);
        let (mut notes, mut right) = (0, 0);
        let hop = sr as usize / 40;
        for end in (FFT_SIZE..signal.len()).step_by(hop) {
            let raw = analyze_pcm_with_state(&signal[end - FFT_SIZE..end], sr, &params, &mut detector);
            smoothed = smooth_ema_with_params(&smoothed, &raw, &params);
            if end < sr as usize {
                prev = smoothed.beat;
                continue;
            }
            if smoothed.beat > 0.3 && prev <= 0.3 {
                beats += 1;
            }
            prev = smoothed.beat;
            low = low.min(smoothed.levels[4]);
            high = high.max(smoothed.levels[4]);
            // Only windows that hold a single note.
            let start = (end - FFT_SIZE) as f32 / sr as f32;
            if start % 0.5 < 0.5 - FFT_SIZE as f32 / sr as f32 {
                let expected = 12.0 * (tune_hz(start) / TONE_LOW_HZ).log2();
                notes += 1;
                right += usize::from((smoothed.melody * 36.0 - expected).abs() < 1.0);
            }
        }
        println!("beats {beats}, level {low:.2}..{high:.2}");
        // 5 s of 120 BPM = 10 kicks.
        assert!((9..=11).contains(&beats), "expected ~10 beats, got {beats}");
        assert!(high - low > 0.1, "the kick band should move, got {low}..{high}");
        assert!(high < 1.0, "raw levels must not be pinned at the top");
        println!("tune {right}/{notes}");
        assert!(right * 10 > notes * 6, "the tune was found in only {right} of {notes} frames");
    }

    #[test]
    fn fft_distinguishes_bass_from_treble_sine_wave() {
        let sr = 48_000u32;
        let params = AudioAnalysisParams::default();
        let bass_wave: Vec<f32> = (0..FFT_SIZE)
            .map(|i| (2.0 * PI * 110.0 * i as f32 / sr as f32).sin() * 0.6)
            .collect();
        let (bass_frame, _) = analyze_pcm_window(&bass_wave, sr, &params, 0.0);
        assert!(bass_frame.bass > bass_frame.treble);
        assert!(bass_frame.amplitude > 0.2);
        assert_eq!(bass_frame.spectrum.len(), 24);
        assert_eq!(bass_frame.waveform.len(), WAVEFORM_POINTS);
        assert!(bass_frame.beat > 0.1);

        let sub_bass_wave: Vec<f32> = (0..FFT_SIZE)
            .map(|i| (2.0 * PI * 42.0 * i as f32 / sr as f32).sin() * 0.7)
            .collect();
        let (sub_frame, _) = analyze_pcm_window(&sub_bass_wave, sr, &params, 0.0);
        assert!(sub_frame.sub_bass > sub_frame.mid);

        let treble_wave: Vec<f32> = (0..FFT_SIZE)
            .map(|i| (2.0 * PI * 8000.0 * i as f32 / sr as f32).sin() * 0.6)
            .collect();
        let (treble_frame, _) = analyze_pcm_window(&treble_wave, sr, &params, 0.0);
        assert!(treble_frame.treble > treble_frame.bass);
    }

    #[test]
    fn capture_follows_the_default_output_device() {
        assert!(!default_device_changed(Some("{speakers}"), Some("{speakers}")));
        assert!(default_device_changed(Some("{speakers}"), Some("{headphones}")));
        // Device unplugged with nothing to fall back to: reopen and keep retrying.
        assert!(default_device_changed(Some("{speakers}"), None));
    }

    #[test]
    fn noise_threshold_gates_near_silent_signals() {
        let params = AudioAnalysisParams {
            noise_threshold: 0.05,
            ..Default::default()
        };
        let quiet = vec![0.005f32; FFT_SIZE];
        let (frame, _) = analyze_pcm_window(&quiet, 48_000, &params, 0.0);
        assert_eq!(frame.amplitude, 0.0);
        assert!(!frame.playing);
    }
}
