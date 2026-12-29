import { useEffect, useRef, useState } from 'react';
import type { AudioSpectrumFrame, LightingStudioConfig } from '../../../types/liquidGlass';
import { getLatestSpectrum, subscribeSpectrum } from '../../../media/spectrumBus';
import type { AdaptiveVisualizerPalette } from './AdaptiveVisualizerColorEngine';
import { AudioVisualizerEngine } from './visualizer-engine';
import type { VisualizerLifecycleMetrics } from './visualizerResize';

interface AudioVisualizerCanvasProps {
  config: LightingStudioConfig;
  adaptivePalette?: AdaptiveVisualizerPalette;
  frame?: AudioSpectrumFrame;
  isPlaying: boolean;
  paused?: boolean;
  /** Caps the drawing buffer at about this many pixels; omit to follow the quality profile only. */
  pixelBudget?: number;
  /** Orb mode: draw the orb in the middle of the canvas (fullscreen stages) instead of to the right. */
  centred?: boolean;
  /** Rewrites live frames before they are drawn (the fullscreen player's `studioFeed`). */
  transform?: (frame: AudioSpectrumFrame) => AudioSpectrumFrame;
  className?: string;
}

export function AudioVisualizerCanvas({
  config,
  adaptivePalette,
  frame,
  isPlaying,
  paused = false,
  pixelBudget = 0,
  centred = false,
  transform,
  className = '',
}: AudioVisualizerCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<AudioVisualizerEngine | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const transformRef = useRef(transform);
  transformRef.current = transform;
  const liveBusActiveRef = useRef(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // A fresh <canvas> per engine: the previous engine force-releases its WebGL context on
    // dispose, and a lost context can never be re-acquired from the same canvas element.
    // Anchor at bottom-left (`bottom-0 left-0`) because WebGL viewport (0, 0) is bottom-left:
    // the engine sizes the canvas to quantized 128px buckets and draws into the exact visible
    // container viewport so CSS never stretches or reallocates the framebuffer during hover.
    const canvas = document.createElement('canvas');
    canvas.className = 'pointer-events-none absolute bottom-0 left-0 block';
    container.appendChild(canvas);
    canvasRef.current = canvas;

    let engine: AudioVisualizerEngine;
    try {
      engine = new AudioVisualizerEngine(
        canvas,
        config,
        () => setWebglUnavailable(true),
        adaptivePalette
      );
      engineRef.current = engine;
      engine.setPixelBudget(pixelBudget);
      engine.setOrbCentred(centred);
      engine.setAudioFrame(getLatestSpectrum() ?? frame, isPlayingRef.current);
    } catch {
      canvas.remove();
      canvasRef.current = null;
      setWebglUnavailable(true);
      return;
    }

    const syncFromClientBox = () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w > 0 && h > 0) {
        engine.resize(w, h);
      } else {
        const rect = container.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          engine.resize(rect.width, rect.height);
        }
      }
    };
    syncFromClientBox();

    // Use `entry.contentRect` (untransformed layout dimensions): avoids forcing layout reflow
    // AND prevents CSS transform scales (hover lift / press squish) from double-scaling WebGL.
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry && entry.contentRect.width > 0 && entry.contentRect.height > 0) {
        engine.resize(entry.contentRect.width, entry.contentRect.height);
      } else {
        syncFromClientBox();
      }
    });
    observer.observe(container);
    engine.setPaused(pausedRef.current || document.hidden);
    engine.startLoop();

    // Re-sync sharpness if the window moves to a monitor with a different DPI scale.
    let dprQuery: MediaQueryList | null = null;
    const onDprChange = () => {
      dprQuery?.removeEventListener('change', onDprChange);
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
        dprQuery.addEventListener('change', onDprChange);
      }
      syncFromClientBox();
    };
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      dprQuery.addEventListener('change', onDprChange);
    }

    const onVisibility = () => {
      engine.setPaused(document.hidden || pausedRef.current);
    };
    document.addEventListener('visibilitychange', onVisibility);

    const w = window as unknown as {
      __winthemeVisualizerDiagnostics?: () => VisualizerLifecycleMetrics;
    };
    const getDiag = () => engine.getMetrics();
    w.__winthemeVisualizerDiagnostics = getDiag;

    return () => {
      if (w.__winthemeVisualizerDiagnostics === getDiag) {
        delete w.__winthemeVisualizerDiagnostics;
      }
      dprQuery?.removeEventListener('change', onDprChange);
      document.removeEventListener('visibilitychange', onVisibility);
      observer.disconnect();
      engine.dispose();
      engineRef.current = null;
      canvas.remove();
      canvasRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.updateConfig(config);
  }, [config]);

  useEffect(() => {
    engineRef.current?.setPixelBudget(pixelBudget);
    engineRef.current?.setOrbCentred(centred);
  }, [pixelBudget, centred]);

  useEffect(() => {
    if (adaptivePalette) {
      engineRef.current?.setAdaptivePalette(adaptivePalette);
    }
  }, [adaptivePalette]);

  useEffect(() => {
    engineRef.current?.setPlaying(isPlaying);
  }, [isPlaying]);

  // Only push the React `frame` prop when no live spectrum bus stream is active (e.g. static
  // previews/tests); during live playback `subscribeSpectrum` feeds full-rate frames directly
  // without allowing throttled 20 Hz React hover commits to overwrite newer WASAPI frames.
  useEffect(() => {
    if (frame && !liveBusActiveRef.current && !getLatestSpectrum()) {
      engineRef.current?.setAudioFrame(frame, isPlayingRef.current);
    }
  }, [frame]);

  // Feed the WebGL engine at full backend rate straight from the shared bus — no React render.
  useEffect(
    () =>
      subscribeSpectrum((next) => {
        liveBusActiveRef.current = true;
        engineRef.current?.setAudioFrame(transformRef.current?.(next) ?? next, isPlayingRef.current);
      }),
    []
  );

  useEffect(() => {
    engineRef.current?.setPaused(paused || document.hidden);
  }, [paused]);

  if (webglUnavailable) {
    const amp = isPlaying && config.audio_reactivity_enabled ? frame?.amplitude ?? 0.2 : 0.05;
    const c1 = adaptivePalette?.primary ?? config.primary_color;
    const c2 = adaptivePalette?.secondary ?? config.secondary_color;
    return (
      <div
        className={`pointer-events-none absolute inset-0 transition-opacity duration-300 ${className}`}
        style={{
          opacity: 0.25 + amp * 0.55,
          background: `radial-gradient(circle at 30% 50%, ${c1}44, transparent 58%), radial-gradient(circle at 75% 50%, ${c2}38, transparent 58%)`,
        }}
      />
    );
  }

  return (
    <div ref={containerRef} className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`} />
  );
}
