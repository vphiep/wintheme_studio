import { useEffect, useRef, useState } from 'react';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isTauriRuntime } from '../services/tauriClient';
import type { AudioSpectrumFrame } from '../types/liquidGlass';

/**
 * Shared, per-webview audio spectrum bus.
 *
 * The backend emits `audio:spectrum` at up to the configured visualizer FPS. Pushing every
 * frame straight into React state re-rendered the whole Dynamic Island tree (framer-motion,
 * backdrop-filter layers…) 30–120×/s in every window — the main CPU sink of WebView2.
 *
 * - One Tauri listener per webview, shared by all consumers.
 * - Imperative consumers (WebGL visualizer) subscribe at full rate without touching React.
 * - React consumers use `useThrottledSpectrum`, capped to a low Hz and paused while hidden.
 */

type SpectrumListener = (frame: AudioSpectrumFrame) => void;

const listeners = new Set<SpectrumListener>();
let latestFrame: AudioSpectrumFrame | undefined;
let unlistenPromise: Promise<UnlistenFn> | null = null;

function ensureListening() {
  if (unlistenPromise || !isTauriRuntime()) return;
  unlistenPromise = listen<AudioSpectrumFrame>('audio:spectrum', (ev) => {
    latestFrame = ev.payload;
    listeners.forEach((fn) => fn(ev.payload));
  });
}

function stopListeningIfIdle() {
  if (listeners.size > 0 || !unlistenPromise) return;
  const pending = unlistenPromise;
  unlistenPromise = null;
  void pending.then((fn) => fn()).catch(() => undefined);
}

export function getLatestSpectrum(): AudioSpectrumFrame | undefined {
  return latestFrame;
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
 * hidden. Consecutive silent frames are collapsed into a single update.
 */
export function useThrottledSpectrum(maxHz = 20): AudioSpectrumFrame | undefined {
  const [frame, setFrame] = useState<AudioSpectrumFrame | undefined>(() => latestFrame);
  const lastCommitRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const committedRef = useRef<AudioSpectrumFrame | undefined>(latestFrame);

  useEffect(() => {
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
  }, [maxHz]);

  return frame;
}
