//! Audio spectrum frames in memory shared with the pages (WebView2 shared buffer).
//!
//! A Tauri event is a script the main thread hands to the page: 40 frames a second meant 40
//! `ExecuteScript` calls a second for every window. Here the capture thread writes each frame into
//! memory the page has mapped as an `ArrayBuffer`, and the page reads it when it draws.
//!
//! One buffer per window (each webview has its own environment object). Two slots: a frame is
//! written into the slot the page is *not* pointed at, then `latest` moves on. The sequence number
//! at both ends of a slot tells the page when it was overwritten while reading. The page only
//! reads (`READ_ONLY`), the capture thread is the only writer.
//!
//! The page's half is `frontend/src/media/spectrumShared.ts`; `spectrumShared.golden.json` is
//! checked by the tests of both, so the two layouts cannot drift apart.

use std::sync::atomic::{fence, AtomicU32, Ordering};

use crate::models::liquid_glass::AudioSpectrumFrame;

const MAGIC: u32 = 0x5053_5457; // "WTSP"
const VERSION: u32 = 1;
const BANDS: usize = 24;
const WAVE: usize = 32;

// In 32-bit words.
const HEADER: usize = 16;
const LATEST: usize = 8;
const SLOT: usize = 112;
const SLOTS: usize = 2;
const SEQ_BEGIN: usize = 0;
const SEQ_END: usize = 1;
const CAPTURED_AT: usize = 2; // f64, milliseconds since 1970 like `performance.timeOrigin`
const FLAGS: usize = 4;
const SCALARS: usize = 6;
const SPECTRUM: usize = SCALARS + 12;
const WAVEFORM: usize = SPECTRUM + BANDS;
const LEVELS: usize = WAVEFORM + WAVE;
const WORDS: usize = HEADER + SLOT * SLOTS;

const PLAYING: u32 = 1;
const HAS_LEVELS: u32 = 2;

fn init(words: &[AtomicU32]) {
    for w in words {
        w.store(0, Ordering::Relaxed);
    }
    let header = [
        MAGIC,
        VERSION,
        SLOT as u32,
        SLOTS as u32,
        BANDS as u32,
        WAVE as u32,
    ];
    for (w, v) in words.iter().zip(header) {
        w.store(v, Ordering::Relaxed);
    }
}

fn put(words: &[AtomicU32], values: &[f32]) {
    for (i, w) in words.iter().enumerate() {
        let v = values
            .get(i)
            .copied()
            .filter(|v| v.is_finite())
            .unwrap_or(0.0);
        w.store(v.to_bits(), Ordering::Relaxed);
    }
}

/// Writes frame number `seq` (never 0, that means "nothing yet") and points the page at it.
fn publish(
    words: &[AtomicU32],
    seq: u32,
    frame: &AudioSpectrumFrame,
    captured_ms: f64,
    levels: bool,
) {
    let start = HEADER + (seq as usize % SLOTS) * SLOT;
    let slot = &words[start..start + SLOT];
    slot[SEQ_BEGIN].store(seq, Ordering::Relaxed);
    // The page must see the new number before any new value of this slot.
    fence(Ordering::Release);
    let at = captured_ms.to_bits();
    slot[CAPTURED_AT].store(at as u32, Ordering::Relaxed);
    slot[CAPTURED_AT + 1].store((at >> 32) as u32, Ordering::Relaxed);
    let levels = levels && !frame.levels.is_empty();
    slot[FLAGS].store(
        if frame.playing { PLAYING } else { 0 } | if levels { HAS_LEVELS } else { 0 },
        Ordering::Relaxed,
    );
    put(
        &slot[SCALARS..SPECTRUM],
        &[
            frame.amplitude,
            frame.peak,
            frame.sub_bass,
            frame.bass,
            frame.mid,
            frame.high_mid,
            frame.treble,
            frame.beat,
            frame.transient,
            frame.energy,
            frame.melody,
            frame.melody_clarity,
        ],
    );
    put(&slot[SPECTRUM..WAVEFORM], &frame.spectrum);
    put(&slot[WAVEFORM..LEVELS], &frame.waveform);
    put(
        &slot[LEVELS..LEVELS + BANDS],
        if levels { &frame.levels } else { &[] },
    );
    slot[SEQ_END].store(seq, Ordering::Release);
    words[LATEST].store(seq, Ordering::Release);
}

/// The next frame number: wraps past 0, which means "nothing yet".
fn next_seq(seq: u32) -> u32 {
    seq.wrapping_add(1).max(1)
}

#[cfg(target_os = "windows")]
pub use imp::{attach, detach, write};

#[cfg(target_os = "windows")]
mod imp {
    use std::collections::HashMap;
    use std::sync::atomic::AtomicU32;
    use std::sync::{mpsc, Mutex, OnceLock};
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    use tauri::{Runtime, WebviewWindow};
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment12, ICoreWebView2SharedBuffer, ICoreWebView2_17,
        COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
    };
    use windows::core::{w, Interface};

    use super::{init, next_seq, publish, WORDS};
    use crate::models::liquid_glass::AudioSpectrumFrame;

    struct Channel {
        /// Keeps the memory mapped; only touched on the main thread (`attach`, `detach`).
        buffer: ICoreWebView2SharedBuffer,
        words: *const AtomicU32,
        seq: u32,
    }
    // SAFETY: the mapping can be used from any thread; the COM object stays on the main thread.
    unsafe impl Send for Channel {}

    impl Channel {
        fn words(&self) -> &[AtomicU32] {
            // SAFETY: `words` points at `WORDS` aligned words that live as long as `buffer`.
            unsafe { std::slice::from_raw_parts(self.words, WORDS) }
        }
    }

    fn channels() -> &'static Mutex<HashMap<String, Channel>> {
        static CHANNELS: OnceLock<Mutex<HashMap<String, Channel>>> = OnceLock::new();
        CHANNELS.get_or_init(|| Mutex::new(HashMap::new()))
    }

    /// Gives the page of `window` its spectrum memory (a `sharedbufferreceived` event). Safe to
    /// call again after a reload: the page gets the same memory. False when this WebView2 runtime
    /// has no shared buffers; the page then keeps listening to the event. Blocks until the main
    /// thread has answered: not to be called from it.
    pub fn attach<R: Runtime>(window: &WebviewWindow<R>) -> bool {
        let label = window.label().to_string();
        let (done, answer) = mpsc::channel();
        let asked = window.with_webview(move |webview| {
            let result = (|| -> windows::core::Result<()> {
                // SAFETY: plain COM calls on the main thread, which owns the webview.
                unsafe {
                    let core = webview
                        .controller()
                        .CoreWebView2()?
                        .cast::<ICoreWebView2_17>()?;
                    let mut map = channels().lock().unwrap_or_else(|e| e.into_inner());
                    if !map.contains_key(&label) {
                        let env = webview.environment().cast::<ICoreWebView2Environment12>()?;
                        let buffer = env.CreateSharedBuffer((WORDS * 4) as u64)?;
                        let mut start = std::ptr::null_mut();
                        buffer.Buffer(&mut start)?;
                        if start.is_null() || start as usize % 8 != 0 {
                            return Err(windows::Win32::Foundation::E_POINTER.into());
                        }
                        let channel = Channel {
                            buffer,
                            words: start as *const AtomicU32,
                            seq: 0,
                        };
                        init(channel.words());
                        map.insert(label.clone(), channel);
                    }
                    core.PostSharedBufferToScript(
                        &map[&label].buffer,
                        COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
                        w!("{\"kind\":\"audio-spectrum\"}"),
                    )
                }
            })();
            if let Err(err) = &result {
                tracing::info!("Spectrum shared buffer unavailable, using events: {err}");
                // Runs on the main thread, where the buffer may be released.
                detach(&label);
            }
            let _ = done.send(result.is_ok());
        });
        asked.is_ok() && answer.recv_timeout(Duration::from_secs(3)).unwrap_or(false)
    }

    /// Frees the memory of a closed window. Call on the main thread.
    pub fn detach(label: &str) {
        let channel = channels()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(label);
        if let Some(channel) = channel {
            // SAFETY: nobody can reach `words` any more, the channel has left the map.
            let _ = unsafe { channel.buffer.Close() };
        }
    }

    /// Writes a frame for the page of `label`. False when that page has no shared memory.
    pub fn write(label: &str, frame: &AudioSpectrumFrame, levels: bool) -> bool {
        let mut map = channels().lock().unwrap_or_else(|e| e.into_inner());
        let Some(channel) = map.get_mut(label) else {
            return false;
        };
        let captured_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs_f64() * 1000.0)
            .unwrap_or(0.0);
        channel.seq = next_seq(channel.seq);
        publish(channel.words(), channel.seq, frame, captured_ms, levels);
        true
    }
}

#[cfg(not(target_os = "windows"))]
pub fn attach<R: tauri::Runtime>(_window: &tauri::WebviewWindow<R>) -> bool {
    false
}
#[cfg(not(target_os = "windows"))]
pub fn detach(_label: &str) {}
#[cfg(not(target_os = "windows"))]
pub fn write(_label: &str, _frame: &AudioSpectrumFrame, _levels: bool) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    fn memory() -> Vec<AtomicU32> {
        let words: Vec<AtomicU32> = (0..WORDS).map(|_| AtomicU32::new(7)).collect();
        init(&words);
        words
    }

    fn frame(k: f32) -> AudioSpectrumFrame {
        AudioSpectrumFrame {
            playing: true,
            amplitude: k,
            peak: k + 0.5,
            sub_bass: 0.125,
            bass: 0.25,
            mid: 0.375,
            high_mid: 0.5,
            treble: 0.625,
            beat: 0.75,
            transient: 0.875,
            energy: 1.0,
            spectrum: (0..BANDS).map(|i| k + i as f32 / 32.0).collect(),
            waveform: (0..WAVE).map(|i| k - i as f32 / 16.0).collect(),
            levels: (0..BANDS).map(|i| 1.0 - k - i as f32 / 64.0).collect(),
            melody: 0.0625,
            melody_clarity: 0.03125,
        }
    }

    fn values(words: &[AtomicU32]) -> Vec<u32> {
        words.iter().map(|w| w.load(Ordering::Relaxed)).collect()
    }

    /// The same words are read by `spectrumShared.test.ts`.
    #[test]
    fn layout_matches_the_page() {
        let words = memory();
        publish(&words, 1, &frame(0.25), 1_790_000_000_123.5, true);
        publish(&words, 2, &frame(0.5), 1_790_000_000_148.25, false);
        let golden: Vec<u32> = serde_json::from_str(include_str!(
            "../../../frontend/src/media/spectrumShared.golden.json"
        ))
        .unwrap_or_default();
        let ours = values(&words);
        assert!(
            ours == golden,
            "layout changed, new golden file:\n{}",
            serde_json::to_string(&ours).unwrap()
        );
    }

    #[test]
    fn frames_alternate_between_the_two_slots() {
        let words = memory();
        assert_eq!(
            words[LATEST].load(Ordering::Relaxed),
            0,
            "nothing published yet"
        );
        publish(&words, 1, &frame(0.25), 1.0, true);
        let first = values(&words[HEADER + SLOT..HEADER + 2 * SLOT]);
        publish(&words, 2, &frame(0.5), 2.0, true);
        assert_eq!(
            values(&words[HEADER + SLOT..HEADER + 2 * SLOT]),
            first,
            "frame 1 is still whole"
        );
        assert_eq!(words[LATEST].load(Ordering::Relaxed), 2);
    }

    #[test]
    fn a_page_reading_at_full_speed_never_sees_a_mixed_frame() {
        let words = std::sync::Arc::new(memory());
        let writer = words.clone();
        let handle = std::thread::spawn(move || {
            for seq in 1..40_000u32 {
                let mut f = AudioSpectrumFrame {
                    amplitude: seq as f32,
                    ..Default::default()
                };
                f.spectrum.fill(seq as f32);
                publish(&writer, seq, &f, seq as f64, false);
            }
        });
        let (mut read, mut torn) = (0, 0);
        while !handle.is_finished() {
            let seq = words[LATEST].load(Ordering::Acquire);
            if seq == 0 {
                continue;
            }
            let slot = &words[HEADER + (seq as usize % SLOTS) * SLOT..][..SLOT];
            if slot[SEQ_END].load(Ordering::Acquire) != seq {
                torn += 1;
                continue;
            }
            let got: Vec<f32> = slot[SPECTRUM..WAVEFORM]
                .iter()
                .map(|w| f32::from_bits(w.load(Ordering::Relaxed)))
                .collect();
            fence(Ordering::Acquire);
            if slot[SEQ_BEGIN].load(Ordering::Relaxed) != seq {
                torn += 1;
                continue;
            }
            assert!(
                got.iter().all(|&v| v == seq as f32),
                "frame {seq} mixed: {got:?}"
            );
            read += 1;
        }
        handle.join().unwrap();
        assert!(read > 0, "read {read}, rejected {torn}");
    }

    #[test]
    fn broken_or_short_values_become_zero() {
        let words = memory();
        let f = AudioSpectrumFrame {
            amplitude: f32::NAN,
            spectrum: vec![0.5; 3],
            ..Default::default()
        };
        publish(&words, 1, &f, 0.0, true);
        let slot = &words[HEADER + SLOT..];
        assert_eq!(slot[SCALARS].load(Ordering::Relaxed), 0);
        assert_eq!(
            f32::from_bits(slot[SPECTRUM + 2].load(Ordering::Relaxed)),
            0.5
        );
        assert_eq!(slot[SPECTRUM + 3].load(Ordering::Relaxed), 0);
        assert_eq!(
            slot[FLAGS].load(Ordering::Relaxed) & HAS_LEVELS,
            0,
            "no levels in the frame"
        );
    }

    #[test]
    fn the_number_never_becomes_zero() {
        assert_eq!(next_seq(0), 1);
        assert_eq!(next_seq(u32::MAX), 1);
    }
}
