import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import type { AnimationQuality, LightingStudioConfig } from '../../types/liquidGlass';
import { toHex, type FullscreenView, type Rgb } from './fullscreenViews';
import type { LightingStage } from './fullscreenLayout';
import { luminousPalette, type ArtworkPalette } from './artworkPalette';
import type { FullscreenVisualizerMode } from './fullscreenVisualizerPresets';
import { NEUTRAL_GAINS, studioFeed } from './studioFeed';

// three.js only loads once the lighting layer is actually shown.
const AudioVisualizerCanvas = lazy(() =>
  import('../dynamic-island/visualizer/AudioVisualizerCanvas').then((m) => ({
    default: m.AudioVisualizerCanvas,
  }))
);
const FullscreenVisualizerCanvas = lazy(() =>
  import('./FullscreenVisualizerCanvas').then((m) => ({
    default: m.FullscreenVisualizerCanvas,
  }))
);

export type LightingLevel = 'off' | 'soft' | 'vivid';
export const LIGHTING_LEVELS: LightingLevel[] = ['off', 'soft', 'vivid'];

/** Drawn at native resolution up to about 1440p worth of pixels; larger or HiDPI screens step
 *  down just enough to stay inside this budget. */
const PIXEL_BUDGET = 2560 * 1440;
const MAX_FPS = 60;
const QUALITY_ORDER: AnimationQuality[] = ['low', 'balanced', 'high', 'ultra'];
const MIN_QUALITY_INDEX = 2;

interface FullscreenLightingProps {
  /** The user's Lighting Studio settings (same mode / colours / reactivity as the island). */
  lighting: LightingStudioConfig;
  accent: Rgb;
  /** Colours of the cover; null without one. */
  palette: ArtworkPalette | null;
  hasArtwork: boolean;
  view: FullscreenView;
  /** Lyrics column open beside the player. */
  split: boolean;
  /** Where the canvas goes and how it is masked (`lightingStage` in fullscreenLayout.ts). */
  stage: LightingStage;
  level: LightingLevel;
  vizMode: FullscreenVisualizerMode;
  isPlaying: boolean;
}

export function FullscreenLighting({
  lighting,
  accent,
  palette,
  hasArtwork,
  view,
  split,
  stage,
  level,
  vizMode,
  isPlaying,
}: FullscreenLightingProps) {
  // Paused music: fade down, then stop rendering entirely (no GPU work for a still screen).
  const [frozen, setFrozen] = useState(false);
  useEffect(() => {
    setFrozen(false);
    if (isPlaying) return;
    const id = window.setTimeout(() => setFrozen(true), 1400);
    return () => window.clearTimeout(id);
  }, [isPlaying, vizMode]);

  const config = useMemo<LightingStudioConfig>(() => {
    const quality = QUALITY_ORDER[Math.max(QUALITY_ORDER.indexOf(lighting.quality), MIN_QUALITY_INDEX)] ?? 'high';
    const followArtwork = hasArtwork && lighting.color_mode !== 'custom';
    const lift = (c: Rgb, k: number): Rgb => c.map((v) => Math.round(Math.min(255, v * k))) as Rgb;
    const shift = (c: Rgb): Rgb => [c[2], c[0], c[1]];
    return {
      ...lighting,
      quality,
      fps_limit: Math.min(MAX_FPS, Math.max(lighting.fps_limit || MAX_FPS, 50)),
      ...(followArtwork
        ? {
            primary_color: toHex(accent),
            secondary_color: toHex(lift(shift(accent), 0.9)),
            accent_color: toHex(lift(accent, 1.25)),
          }
        : null),
    };
  }, [lighting, accent, hasArtwork]);

  const studioConfig = useMemo<LightingStudioConfig>(() => ({ ...config, ...NEUTRAL_GAINS }), [config]);
  const feed = useMemo(() => studioFeed(lighting.audio_sensitivity), [lighting.audio_sensitivity]);

  const { color_mode, primary_color, secondary_color, accent_color } = lighting;
  const light = useMemo<ArtworkPalette>(() => {
    if (palette && color_mode !== 'custom') return luminousPalette(palette);
    const rgb = (hex: string): Rgb => {
      const n = Number.parseInt(hex.replace('#', ''), 16);
      return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : accent;
    };
    return [rgb(primary_color), rgb(secondary_color), rgb(accent_color), rgb(primary_color)];
  }, [palette, accent, color_mode, primary_color, secondary_color, accent_color]);

  if (level === 'off') return null;

  const isStudioSync = vizMode === 'studio_sync';
  // The hole is a picture of its own rather than light over the backdrop: thinned out it turns grey.
  const baseStrength = level === 'vivid' ? 0.96 : vizMode === 'hole' ? 0.84 : 0.64;
  const targetOpacity = (isPlaying ? baseStrength : baseStrength * 0.38) * (isStudioSync ? stage.opacityScale : 1);

  return (
    <motion.div
      aria-hidden
      data-fs-lighting={level}
      data-fs-lighting-viz={vizMode}
      data-fs-lighting-view={view}
      initial={false}
      animate={{ opacity: targetOpacity }}
      transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
      className="pointer-events-none absolute overflow-hidden"
      style={{
        ...(isStudioSync ? stage.box : { left: '0%', top: '0%', width: '100%', height: '100%' }),
        transition: 'left 650ms cubic-bezier(0.22,1,0.36,1), top 650ms cubic-bezier(0.22,1,0.36,1), width 650ms cubic-bezier(0.22,1,0.36,1), height 650ms cubic-bezier(0.22,1,0.36,1)',
        WebkitMaskImage: isStudioSync ? stage.maskImage : undefined,
        maskImage: isStudioSync ? stage.maskImage : undefined,
        mixBlendMode: 'screen',
      }}
    >
      <div className="absolute inset-0" style={isStudioSync && stage.mirror ? { transform: 'scaleX(-1)' } : undefined}>
        <Suspense fallback={null}>
          {vizMode === 'studio_sync' ? (
            <AudioVisualizerCanvas
              config={studioConfig}
              transform={feed}
              frame={undefined}
              isPlaying={isPlaying}
              paused={frozen}
              pixelBudget={PIXEL_BUDGET}
              centred={stage.centredOrb}
            />
          ) : (
            <FullscreenVisualizerCanvas
              mode={vizMode}
              palette={light}
              layoutKey={`${view}-${split}-${vizMode === 'hole'}`}
              config={config}
              isPlaying={isPlaying}
              paused={frozen}
              pixelBudget={PIXEL_BUDGET}
            />
          )}
        </Suspense>
      </div>
    </motion.div>
  );
}
