import { useEffect, useRef, useState } from 'react';
import type { AudioSpectrumFrame, LightingStudioConfig } from '../../../types/liquidGlass';
import { getLatestSpectrum, subscribeSpectrum } from '../../../media/spectrumBus';
import type { AdaptiveVisualizerPalette } from './AdaptiveVisualizerColorEngine';
import { AudioVisualizerEngine } from './visualizer-engine';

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
  className = '',
}: AudioVisualizerCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<AudioVisualizerEngine | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // A fresh <canvas> per engine: the previous engine force-releases its WebGL context on
    // dispose, and a lost context can never be re-acquired from the same canvas element.
    const canvas = document.createElement('canvas');
    canvas.className = 'h-full w-full block';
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
    } catch {
      canvas.remove();
      canvasRef.current = null;
      setWebglUnavailable(true);
      return;
    }

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      engine.resize(rect.width, rect.height);
    };
    updateSize();

    const observer = new ResizeObserver(updateSize);
    observer.observe(container);
    engine.startLoop();

    const onVisibility = () => {
      engine.setPaused(document.hidden || paused);
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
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
    engineRef.current?.setAudioFrame(frame ?? getLatestSpectrum(), isPlaying);
  }, [frame, isPlaying]);

  // Feed the WebGL engine at full backend rate straight from the shared bus — no React render.
  useEffect(
    () =>
      subscribeSpectrum((next) => {
        engineRef.current?.setAudioFrame(next, isPlayingRef.current);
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
