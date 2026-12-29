import type { AudioSpectrumFrame } from '../types/liquidGlass';

/**
 * The page's half of `src-tauri/src/platform/spectrum_buffer.rs`: audio frames read straight from
 * memory the native capture thread writes to (WebView2 shared buffer), without a message per frame.
 * The layout is described there and pinned by `spectrumShared.golden.json`.
 */

const MAGIC = 0x50535457;
const VERSION = 1;
const HEADER = 16;
const LATEST = 8;
const SLOT = 112;
const SLOTS = 2;
const BANDS = 24;
const WAVE = 32;
const WORDS = HEADER + SLOT * SLOTS;
const SEQ_BEGIN = 0;
const SEQ_END = 1;
const CAPTURED_AT = 2;
const FLAGS = 4;
const SCALARS = 6;
const SPECTRUM = SCALARS + 12;
const WAVEFORM = SPECTRUM + BANDS;
const LEVELS = WAVEFORM + WAVE;
const PLAYING = 1;
const HAS_LEVELS = 2;

export interface SharedFrame {
  frame: AudioSpectrumFrame;
  /** When it was captured, in milliseconds since 1970. */
  capturedAt: number;
}

export class SharedSpectrum {
  private ints: Int32Array;
  private floats: Float32Array;
  private times: Float64Array;
  private seen = 0;

  private constructor(memory: ArrayBuffer) {
    this.ints = new Int32Array(memory, 0, WORDS);
    this.floats = new Float32Array(memory, 0, WORDS);
    this.times = new Float64Array(memory, 0, WORDS / 2);
  }

  /** Null when the memory is not a spectrum of this version. */
  static over(memory: ArrayBuffer): SharedSpectrum | null {
    if (memory.byteLength < WORDS * 4) return null;
    const head = new Uint32Array(memory, 0, 6);
    const expected = [MAGIC, VERSION, SLOT, SLOTS, BANDS, WAVE];
    return expected.every((v, i) => head[i] === v) ? new SharedSpectrum(memory) : null;
  }

  /** The newest frame, or null when there is none since the last call. */
  next(): SharedFrame | null {
    // A second look is enough: the slot is only rewritten once every two frames.
    for (let attempt = 0; attempt < 3; attempt++) {
      const seq = Atomics.load(this.ints, LATEST);
      if (seq === 0 || seq === this.seen) return null;
      const at = HEADER + ((seq >>> 0) % SLOTS) * SLOT;
      if (Atomics.load(this.ints, at + SEQ_END) !== seq) continue;
      const read = this.read(at);
      // Overwritten while it was copied: take the newer one.
      if (Atomics.load(this.ints, at + SEQ_BEGIN) !== seq) continue;
      this.seen = seq;
      return read;
    }
    return null;
  }

  private read(at: number): SharedFrame {
    const f = this.floats;
    const s = at + SCALARS;
    const list = (from: number, count: number) => Array.from(f.subarray(at + from, at + from + count));
    const flags = this.ints[at + FLAGS];
    return {
      capturedAt: this.times[(at + CAPTURED_AT) / 2],
      frame: {
        playing: (flags & PLAYING) !== 0,
        amplitude: f[s],
        peak: f[s + 1],
        sub_bass: f[s + 2],
        bass: f[s + 3],
        mid: f[s + 4],
        high_mid: f[s + 5],
        treble: f[s + 6],
        beat: f[s + 7],
        transient: f[s + 8],
        energy: f[s + 9],
        melody: f[s + 10],
        melody_clarity: f[s + 11],
        spectrum: list(SPECTRUM, BANDS),
        waveform: list(WAVEFORM, WAVE),
        ...(flags & HAS_LEVELS ? { levels: list(LEVELS, BANDS) } : {}),
      },
    };
  }
}

interface SharedBufferEvent extends Event {
  additionalData?: { kind?: string };
  getBuffer(): ArrayBuffer;
}
interface WebViewHost {
  addEventListener(type: 'sharedbufferreceived', fn: (e: SharedBufferEvent) => void): void;
  removeEventListener(type: 'sharedbufferreceived', fn: (e: SharedBufferEvent) => void): void;
}

/** Asks the backend for the memory. Null when this WebView2 cannot share any (then use events). */
export async function openSharedSpectrum(ask: () => Promise<boolean>): Promise<SharedSpectrum | null> {
  const host = (window as unknown as { chrome?: { webview?: Partial<WebViewHost> } }).chrome?.webview;
  if (!host?.addEventListener || !host.removeEventListener) return null;
  let receive: (e: SharedBufferEvent) => void = () => undefined;
  try {
    const received = new Promise<SharedSpectrum | null>((resolve) => {
      receive = (e) => {
        if (e.additionalData?.kind === 'audio-spectrum') resolve(SharedSpectrum.over(e.getBuffer()));
      };
      host.addEventListener!('sharedbufferreceived', receive);
    });
    return (await ask()) ? await received : null;
  } catch {
    return null;
  } finally {
    host.removeEventListener('sharedbufferreceived', receive);
  }
}
