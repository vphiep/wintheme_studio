import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { onFrameStart } from '../animations/framePacing';
import { isTauriRuntime } from '../services/tauriClient';
import type { AudioSpectrumFrame } from '../types/liquidGlass';
import { openSharedSpectrum, type SharedSpectrum } from './spectrumShared';

function reportAudioDemand(subscribed: boolean) {
  if (!isTauriRuntime()) return;
  void invoke('set_audio_spectrum_subscribed', { subscribed }).catch(() => undefined);
}

/**
 * Shared, per-webview audio spectrum bus.
 *
 * The backend produces frames at up to the configured visualizer FPS. Pushing every
 * frame straight into React state re-rendered the whole Dynamic Island tree (framer-motion,
 * backdrop-filter layers…) 30–120×/s in every window — the main CPU sink of WebView2.
 *
 * - One source per webview, shared by all consumers: memory the native side writes to
 *   (`spectrumShared.ts`), or the `audio:spectrum` event where WebView2 cannot share any.
 * - Imperative consumers (WebGL visualizer) subscribe at full rate without touching React.
 * - React consumers use `useThrottledSpectrum`, capped to a low Hz and paused while hidden.
 */

type SpectrumListener = (frame: AudioSpectrumFrame) => void;

const listeners = new Set<SpectrumListener>();
let latestFrame: AudioSpectrumFrame | undefined;
let unlistenPromise: Promise<UnlistenFn> | null = null;

/** Asked for once per page; the page keeps the memory for its lifetime. */
let sharedPromise: Promise<SharedSpectrum | null> | null = null;
let shared: SharedSpectrum | null = null;
let lastNews = 0;
/** When the latest frame was captured, on the clock of `performance.now()`. */
let latestAt = 0;
/** From the system clock (the native side's) to `performance.now()`. */
let clockOffset = 0;

/** Twice per native frame, so nothing is missed; slower while no sound is playing. */
const POLL_MS = 12;
const QUIET_POLL_MS = 50;
const QUIET_AFTER_MS = 1000;
/** A page that slept must not react to the sound from before. */
const STALE_MS = 1000;

function deliver(frame: AudioSpectrumFrame, at = performance.now()) {
  latestFrame = frame;
  latestAt = at;
  listeners.forEach((fn) => fn(frame));
}

/** Takes the newest frame out of shared memory and hands it to every subscriber. */
function pull() {
  const news = listeners.size > 0 ? shared?.next() : null;
  if (!news) return;
  const now = performance.now();
  const offset = now - Date.now();
  // `Date.now()` counts whole milliseconds: only follow it when the system clock was changed.
  if (Math.abs(offset - clockOffset) > 5) clockOffset = offset;
  const at = Math.min(now, news.capturedAt + clockOffset);
  lastNews = now;
  if (now - at < STALE_MS) deliver(news.frame, at);
}

async function openSource(): Promise<UnlistenFn> {
  sharedPromise ??= openSharedSpectrum(() => invoke<boolean>('attach_audio_spectrum_buffer'));
  shared = await sharedPromise;
  if (!shared) {
    // To this window only: a listener without a target also gets the frames sent to the others.
    return listen<AudioSpectrumFrame>('audio:spectrum', (ev) => deliver(ev.payload), {
      target: getCurrentWindow().label,
    });
  }
  // Everything that draws gets sound as fresh as it can be; the timer is for the rest.
  const stopFrames = onFrameStart(pull);
  let timer = 0;
  const poll = () => {
    pull();
    timer = window.setTimeout(poll, performance.now() - lastNews > QUIET_AFTER_MS ? QUIET_POLL_MS : POLL_MS);
  };
  poll();
  return () => {
    window.clearTimeout(timer);
    stopFrames();
  };
}

/**
 * Browser dev server only (no Tauri backend): a synthetic 120 BPM beat so visualizers can be
 * designed and checked in a normal browser. Never runs inside the app.
 */
let synthTimer: number | null = null;
function startDevSynth() {
  const dev = (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV === true;
  if (synthTimer !== null || !dev || isTauriRuntime()) return;
  const t0 = performance.now();
  synthTimer = window.setInterval(() => {
    const t = (performance.now() - t0) / 1000;
    const kick = Math.exp(-((t * 2) % 1) * 7);
    const hat = Math.exp(-((t * 4 + 0.5) % 1) * 14);
    const swell = 0.5 + 0.5 * Math.sin(t * 0.37);
    const spectrum = Array.from({ length: 24 }, (_, i) => {
      const x = i / 23;
      const wobble = 0.5 + 0.5 * Math.sin(t * 1.3 + i * 0.6) * Math.sin(t * 0.41 + i * 1.7);
      return Math.min(1, (1 - x) * 0.6 * kick + 0.28 * wobble * (0.5 + swell * 0.5) + x * 0.32 * hat);
    });
    const frame: AudioSpectrumFrame = {
      playing: true,
      amplitude: 0.3 + 0.4 * kick,
      peak: 0.85,
      sub_bass: kick * 0.9,
      bass: 0.25 + 0.65 * kick,
      mid: 0.35 + 0.25 * swell,
      high_mid: 0.3,
      treble: 0.2 + 0.5 * hat,
      beat: kick > 0.6 ? kick : 0,
      transient: hat * 0.6,
      energy: 0.5,
      spectrum,
    };
    deliver(frame);
  }, 33);
}

function ensureListening() {
  startDevSynth();
  if (unlistenPromise || !isTauriRuntime()) return;
  reportAudioDemand(true);
  unlistenPromise = openSource();
}

function stopListeningIfIdle() {
  if (listeners.size === 0 && synthTimer !== null) {
    window.clearInterval(synthTimer);
    synthTimer = null;
  }
  if (listeners.size > 0 || !unlistenPromise) return;
  reportAudioDemand(false);
  const pending = unlistenPromise;
  unlistenPromise = null;
  void pending.then((fn) => fn()).catch(() => undefined);
}

// Report idle state once on overlay/studio mount so the native WASAPI thread skips FFT when
// nobody in this webview subscribes to audio:spectrum.
if (typeof window !== 'undefined' && isTauriRuntime()) {
  window.addEventListener('beforeunload', () => reportAudioDemand(false));
  // Defer slightly so any synchronous first-render subscriber registers first.
  window.setTimeout(() => {
    if (listeners.size === 0) reportAudioDemand(false);
  }, 150);
}

export function getLatestSpectrum(): AudioSpectrumFrame | undefined {
  return latestFrame;
}

/**
 * When the latest frame was captured (`performance.now()` clock). Motion that follows the sound
 * measures time between frames with this, not with the moment it happened to read them.
 */
export function getLatestSpectrumTime(): number {
  return latestAt;
}

export function subscribeSpectrum(fn: SpectrumListener): () => void {
  listeners.add(fn);
  ensureListening();
  return () => {
    listeners.delete(fn);
    stopListeningIfIdle();
  };
}

function isSilent(frame: AudioSpectrumFrame | undefined) {
  return !frame || (!frame.playing && frame.amplitude < 0.005);
}

/**
 * React-friendly spectrum, throttled to `maxHz` (default 20) and frozen while the document is
 * hidden or `enabled` is false. Consecutive silent frames are collapsed into a single update.
 */
export function useThrottledSpectrum(
  maxHz = 20,
  enabled = true
): AudioSpectrumFrame | undefined {
  const [frame, setFrame] = useState<AudioSpectrumFrame | undefined>(() =>
    enabled ? latestFrame : undefined
  );
  const lastCommitRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const committedRef = useRef<AudioSpectrumFrame | undefined>(enabled ? latestFrame : undefined);

  useEffect(() => {
    if (!enabled) {
      committedRef.current = undefined;
      setFrame(undefined);
      return;
    }

    const interval = 1000 / Math.max(1, maxHz);

    const commit = () => {
      timerRef.current = null;
      if (document.hidden) return;
      const next = latestFrame;
      if (isSilent(next) && isSilent(committedRef.current)) return;
      committedRef.current = next;
      lastCommitRef.current = performance.now();
      setFrame(next);
    };

    const onFrame = () => {
      if (timerRef.current !== null || document.hidden) return;
      const wait = interval - (performance.now() - lastCommitRef.current);
      if (wait <= 0) commit();
      else timerRef.current = window.setTimeout(commit, wait);
    };

    const onVisibility = () => {
      if (!document.hidden) onFrame();
    };

    const unsubscribe = subscribeSpectrum(onFrame);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [maxHz, enabled]);

  return frame;
}
