import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { getLatestSpectrumTime } from '../../media/spectrumBus';
import type { AnimationQuality, LightingStudioConfig } from '../../types/liquidGlass';
import { toHex, type FullscreenView, type Rgb } from './fullscreenViews';
import type { LightingStage } from './fullscreenLayout';
import { luminousPalette, type ArtworkPalette } from './artworkPalette';
import type { FullscreenVisualizerMode, SilkStyle } from './fullscreenVisualizerPresets';
import { useLook } from './personalization/LookContext';
import { idsIn, type FullscreenConfig, type SettingId } from './personalization/schema';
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
/** The same for each quality the user can choose, and the detail that goes with it. */
const QUALITIES: Record<Exclude<FullscreenConfig['viz.quality'], 'auto'>, { detail: AnimationQuality; pixels: number }> = {
  performance: { detail: 'low', pixels: 1600 * 900 },
  balanced: { detail: 'balanced', pixels: 1920 * 1080 },
  high: { detail: 'high', pixels: PIXEL_BUDGET },
  ultra: { detail: 'ultra', pixels: 3840 * 2160 },
};
const LAYOUT_IDS = [...idsIn('layout'), 'artwork.size', 'controls.size', 'controls.gap', 'controls.style'] as SettingId[];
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
  silkStyle: SilkStyle;
  isPlaying: boolean;
  /** Being looked at in the Studio: the scene keeps moving at full light while the music rests. */
  awake?: boolean;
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
  silkStyle,
  isPlaying,
  awake = false,
}: FullscreenLightingProps) {
  const { cfg, tuning, vizPalette } = useLook();
  const lit = isPlaying || awake;
  // Paused music: fade down, then stop rendering entirely (no GPU work for a still screen).
  const [frozen, setFrozen] = useState(false);
  useEffect(() => {
    setFrozen(false);
    if (lit) return;
    const id = window.setTimeout(() => setFrozen(true), 1400);
    return () => window.clearTimeout(id);
  }, [lit, vizMode]);

  /** Whatever moves the player around on the screen makes the scene look for it again. */
  const layoutKey = LAYOUT_IDS.map((id) => cfg[id]).join();

  const chosen = cfg['viz.quality'] === 'auto' ? null : QUALITIES[cfg['viz.quality']];
  const fps = cfg['viz.fps'] === 'auto' ? null : Number(cfg['viz.fps']);
  const pixelBudget = chosen?.pixels ?? PIXEL_BUDGET;

  const config = useMemo<LightingStudioConfig>(() => {
    const quality = chosen?.detail ?? QUALITY_ORDER[Math.max(QUALITY_ORDER.indexOf(lighting.quality), MIN_QUALITY_INDEX)] ?? 'high';
    const followArtwork = hasArtwork && lighting.color_mode !== 'custom';
    const lift = (c: Rgb, k: number): Rgb => c.map((v) => Math.round(Math.min(255, v * k))) as Rgb;
    const shift = (c: Rgb): Rgb => [c[2], c[0], c[1]];
    return {
      ...lighting,
      quality,
      fps_limit: fps ?? Math.min(MAX_FPS, Math.max(lighting.fps_limit || MAX_FPS, 50)),
      ...(followArtwork
        ? {
            primary_color: toHex(accent),
            secondary_color: toHex(lift(shift(accent), 0.9)),
            accent_color: toHex(lift(accent, 1.25)),
          }
        : null),
    };
  }, [lighting, accent, hasArtwork, chosen, fps]);

  const studioConfig = useMemo<LightingStudioConfig>(
    () => ({
      ...config,
      ...NEUTRAL_GAINS,
      distortion: config.distortion * tuning.amplitude,
      glow_intensity: config.glow_intensity * tuning.glow,
      ...(vizPalette
        ? { primary_color: toHex(vizPalette[0]), secondary_color: toHex(vizPalette[1]), accent_color: toHex(vizPalette[2]) }
        : null),
    }),
    [config, tuning, vizPalette]
  );
  const feed = useMemo(() => studioFeed(lighting.audio_sensitivity, getLatestSpectrumTime, tuning), [lighting.audio_sensitivity, tuning]);

  const { color_mode, primary_color, secondary_color, accent_color } = lighting;
  const light = useMemo<ArtworkPalette>(() => {
    if (vizPalette) return luminousPalette(vizPalette);
    if (palette && color_mode !== 'custom') return luminousPalette(palette);
    const rgb = (hex: string): Rgb => {
      const n = Number.parseInt(hex.replace('#', ''), 16);
      return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : accent;
    };
    return [rgb(primary_color), rgb(secondary_color), rgb(accent_color), rgb(primary_color)];
  }, [vizPalette, palette, accent, color_mode, primary_color, secondary_color, accent_color]);

  if (level === 'off') return null;

  const isStudioSync = vizMode === 'studio_sync';
  // The hole is a picture of its own rather than light over the backdrop: thinned out it turns grey.
  const baseStrength = level === 'vivid' ? 0.96 : vizMode === 'hole' ? 0.84 : 0.64;
  const targetOpacity = Math.min(
    1,
    (lit ? baseStrength : baseStrength * 0.38) * (isStudioSync ? stage.opacityScale : 1) * (cfg['viz.opacity'] / 100)
  );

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
              pixelBudget={pixelBudget}
              centred={stage.centredOrb}
            />
          ) : (
            <FullscreenVisualizerCanvas
              mode={vizMode}
              silk={silkStyle}
              palette={light}
              layoutKey={`${view}-${split}-${vizMode === 'hole'}-${layoutKey}`}
              config={config}
              tuning={tuning}
              isPlaying={isPlaying}
              paused={frozen}
              pixelBudget={pixelBudget}
            />
          )}
        </Suspense>
      </div>
    </motion.div>
  );
}
