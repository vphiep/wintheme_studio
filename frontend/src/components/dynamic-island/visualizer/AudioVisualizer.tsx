import type { AudioSpectrumFrame, LightingStudioConfig } from '../../../types/liquidGlass';
import { Suspense, lazy, memo } from 'react';
import type { AdaptiveVisualizerPalette } from './AdaptiveVisualizerColorEngine';

// three.js (~500 kB) is only fetched/parsed once a visualizer is actually shown.
const AudioVisualizerCanvas = lazy(() =>
  import('./AudioVisualizerCanvas').then((m) => ({ default: m.AudioVisualizerCanvas }))
);

interface AudioVisualizerProps {
  config: LightingStudioConfig;
  adaptivePalette?: AdaptiveVisualizerPalette;
  frame?: AudioSpectrumFrame;
  isPlaying: boolean;
  active: boolean;
}

export const AudioVisualizer = memo(function AudioVisualizer({
  config,
  adaptivePalette,
  frame,
  isPlaying,
  active,
}: AudioVisualizerProps) {
  if (!active) return null;

  // Ambient Glow hugs the bottom edge at full strength (phone-style); the other modes keep
  // the right-weighted vignette so they sit behind the artwork/controls.
  const isAurora = config.mode === 'aurora';
  const isSilkWave = config.mode === 'silk_wave';
  const isDuo = config.mode === 'duo';
  const mask =
    isAurora || isSilkWave
      ? 'linear-gradient(to top, rgba(0,0,0,1) 0%, rgba(0,0,0,0.92) 52%, transparent 100%)'
      : isDuo
      ? 'radial-gradient(ellipse 60% 95% at 70% 50%, rgba(0,0,0,1) 0%, rgba(0,0,0,0.85) 60%, transparent 100%)'
      : 'radial-gradient(ellipse 76% 74% at 72% 48%, rgba(0,0,0,0.92) 0%, rgba(0,0,0,0.34) 56%, transparent 94%)';

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
      style={{
        borderRadius: 'inherit',
        WebkitMaskImage: mask,
        maskImage: mask,
      }}
    >
      <Suspense fallback={null}>
      <AudioVisualizerCanvas
        config={config}
        adaptivePalette={adaptivePalette}
        frame={frame}
        isPlaying={isPlaying}
        paused={!active}
        className={isAurora || isSilkWave ? 'opacity-95' : isDuo ? 'opacity-80' : 'opacity-55'}
      />
      </Suspense>
    </div>
  );
});
