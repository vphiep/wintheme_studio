import { useEffect, useRef, useState } from 'react';
import { getLatestSpectrum, getLatestSpectrumTime, subscribeSpectrum } from '../../media/spectrumBus';
import type { LightingStudioConfig } from '../../types/liquidGlass';
import type { ArtworkPalette } from './artworkPalette';
import { DEFAULT_LAYOUT, FullscreenVisualizerEngine, type PlayerLayout } from './FullscreenVisualizerEngine';
import { holePlace } from './fullscreenLayout';
import type { SceneMode } from './fullscreenScenes';
import type { SilkStyle } from './fullscreenVisualizerPresets';
import { isFullscreenView } from './fullscreenViews';
import type { VizTuning } from './vizTuning';

/** The player's place on screen, measured from the page: every view and window size just works. */
function measurePlayer(container: HTMLElement): PlayerLayout {
  const stage = container.closest('[data-media-fullscreen]');
  const main = stage?.querySelector('main');
  if (!stage || !main) return DEFAULT_LAYOUT;
  // The player is drawn smaller inside the Studio: everything is measured against its own frame.
  const { left, top, width: W, height: H } = stage.getBoundingClientRect();
  if (!W || !H) return DEFAULT_LAYOUT;
  const clip = (r: DOMRect): [number, number, number, number] => [
    ((r.left - left + r.width / 2) / W) * 2 - 1,
    1 - ((r.top - top + r.height / 2) / H) * 2,
    r.width / W,
    r.height / H,
  ];
  let focus = DEFAULT_LAYOUT.focus;
  let largest = W * H * 0.01;
  for (const img of main.querySelectorAll('img')) {
    const r = img.getBoundingClientRect();
    if (r.width * r.height <= largest || r.width > W * 0.6) continue;
    largest = r.width * r.height;
    const [x, y, , h] = clip(r);
    focus = [x, y, Math.min(0.55, h)];
  }
  const quiet = [main.firstElementChild?.firstElementChild, main.querySelector(':scope > [data-fs-lyrics-panel]')]
    .filter((el): el is Element => Boolean(el))
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0)
    // Views that span the whole screen keep their text in the middle.
    .map((r) => clip(r))
    .map(([x, y, w, h]): [number, number, number, number] => (w * h > 0.7 ? [0, 0, 0.42, 0.55] : [x, y, w, h]));
  const view = main.closest('[data-fs-view]')?.getAttribute('data-fs-view');
  const hole = holePlace(isFullscreenView(view) ? view : null, focus, quiet[0]);
  const words = main.querySelector('h1')?.parentElement?.getBoundingClientRect();
  const title = words && words.width > 0 && words.width < W * 0.7 ? clip(words) : null;
  return { focus, hole, quiet, title, reading: view === 'lyrics_card' };
}

interface FullscreenVisualizerCanvasProps {
  mode: SceneMode;
  /** Style of the `satin` scene. */
  silk: SilkStyle;
  /** The cover's four colours, as light. */
  palette: ArtworkPalette;
  /** Changes whenever the player rearranges itself (view, lyrics column). */
  layoutKey: string;
  config: LightingStudioConfig;
  tuning: VizTuning;
  isPlaying: boolean;
  paused?: boolean;
  pixelBudget?: number;
}

export function FullscreenVisualizerCanvas({
  mode,
  silk,
  palette,
  layoutKey,
  config,
  tuning,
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
      engine = new FullscreenVisualizerEngine(canvas, mode, silk, config, () => setUnavailable(true), tuning);
      engineRef.current = engine;
      engine.setPixelBudget(pixelBudget);
      engine.setPalette(palette);
      engine.setLayout(measurePlayer(container));
    } catch {
      canvas.remove();
      setUnavailable(true);
      return;
    }

    const updateSize = () => {
      // Layout size: the picture is not drawn anew when the player is merely shown smaller.
      engine.resize(container.clientWidth, container.clientHeight);
      engine.setLayout(measurePlayer(container));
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
    engineRef.current?.update(mode, silk, config, tuning);
  }, [mode, silk, config, tuning]);

  useEffect(() => engineRef.current?.setPalette(palette), [palette]);

  // The views slide and spring into place: look again until they have settled.
  useEffect(() => {
    const measure = () => {
      if (containerRef.current) engineRef.current?.setLayout(measurePlayer(containerRef.current));
    };
    const timers = [60, 350, 800, 1500].map((ms) => window.setTimeout(measure, ms));
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [layoutKey]);

  useEffect(() => {
    engineRef.current?.setPixelBudget(pixelBudget);
  }, [pixelBudget]);

  useEffect(() => {
    engineRef.current?.setAudioFrame(getLatestSpectrum(), isPlaying);
  }, [isPlaying]);

  useEffect(
    () =>
      subscribeSpectrum((next) => {
        engineRef.current?.setAudioFrame(next, playingRef.current, getLatestSpectrumTime());
      }),
    []
  );

  useEffect(() => {
    engineRef.current?.setPaused(paused || document.hidden);
  }, [paused]);

  if (unavailable) return null;
  return <div ref={containerRef} className="pointer-events-none absolute inset-0 overflow-hidden" />;
}
