import { useEffect, useRef, useState } from 'react';
import { getLatestSpectrum, subscribeSpectrum } from '../../media/spectrumBus';
import type { LightingStudioConfig } from '../../types/liquidGlass';
import { FullscreenVisualizerEngine } from './FullscreenVisualizerEngine';
import type { FullscreenVisualizerMode } from './fullscreenVisualizerPresets';

interface FullscreenVisualizerCanvasProps {
  mode: FullscreenVisualizerMode;
  config: LightingStudioConfig;
  isPlaying: boolean;
  paused?: boolean;
  pixelBudget?: number;
}

export function FullscreenVisualizerCanvas({
  mode,
  config,
  isPlaying,
  paused = false,
  pixelBudget = 0,
}: FullscreenVisualizerCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<FullscreenVisualizerEngine | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const playingRef = useRef(isPlaying);
  playingRef.current = isPlaying;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'block h-full w-full';
    container.appendChild(canvas);

    let engine: FullscreenVisualizerEngine;
    try {
      engine = new FullscreenVisualizerEngine(canvas, mode, config, () => setUnavailable(true));
      engineRef.current = engine;
      engine.setPixelBudget(pixelBudget);
    } catch {
      canvas.remove();
      setUnavailable(true);
      return;
    }

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      engine.resize(rect.width, rect.height);
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(container);
    engine.startLoop();

    const onVisibility = () => engine.setPaused(document.hidden || paused);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      ro.disconnect();
      engine.dispose();
      engineRef.current = null;
      canvas.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.update(mode, config);
  }, [mode, config]);

  useEffect(() => {
    engineRef.current?.setPixelBudget(pixelBudget);
  }, [pixelBudget]);

  useEffect(() => {
    engineRef.current?.setAudioFrame(getLatestSpectrum(), isPlaying);
  }, [isPlaying]);

  useEffect(
    () =>
      subscribeSpectrum((next) => {
        engineRef.current?.setAudioFrame(next, playingRef.current);
      }),
    []
  );

  useEffect(() => {
    engineRef.current?.setPaused(paused || document.hidden);
  }, [paused]);

  if (unavailable) return null;
  return <div ref={containerRef} className="pointer-events-none absolute inset-0 overflow-hidden" />;
}
