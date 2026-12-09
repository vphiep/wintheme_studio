import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import type { AnimationQuality, LightingStudioConfig } from '../../types/liquidGlass';
import { toHex, type FullscreenView, type Rgb } from './fullscreenViews';

// three.js only loads once the lighting layer is actually shown.
const AudioVisualizerCanvas = lazy(() =>
  import('../dynamic-island/visualizer/AudioVisualizerCanvas').then((m) => ({
    default: m.AudioVisualizerCanvas,
  }))
);

export type LightingLevel = 'off' | 'soft' | 'vivid';
export const LIGHTING_LEVELS: LightingLevel[] = ['off', 'soft', 'vivid'];

/** Rendered at this fraction of the screen and scaled up: the glow is soft, so it looks the same
 *  at a quarter of the pixels (and GPU fill-rate) of a native fullscreen canvas. */
const RENDER_SCALE = 0.5;
const MAX_FPS = 45;
const QUALITY_ORDER: AnimationQuality[] = ['low', 'balanced', 'high', 'ultra'];

/**
 * Where the light may show for each view: only the empty zones around the content, never behind
 * titles, lyrics or controls, so the text keeps its contrast whatever the visualizer does.
 */
const SIDE_MARGINS =
  'linear-gradient(90deg, #000 0%, rgba(0,0,0,0.85) 20%, transparent 33%, transparent 67%, rgba(0,0,0,0.85) 80%, #000 100%)';
function maskFor(view: FullscreenView): string {
  switch (view) {
    case 'compact_bar':
      // The card spans the middle band: light above and below it.
      return 'linear-gradient(180deg, #000 0%, rgba(0,0,0,0.7) 20%, transparent 33%, transparent 70%, rgba(0,0,0,0.7) 82%, #000 100%)';
    case 'vinyl_deck':
      // A halo around the record (the canvas is mirrored so focal modes glow on that side).
      return 'radial-gradient(ellipse 25% 80% at 6% 50%, #000 0%, rgba(0,0,0,0.75) 60%, transparent 100%)';
    default:
      // Artwork hero, radial studio and lyrics card keep a centred column: light in the margins.
      return SIDE_MARGINS;
  }
}

interface FullscreenLightingProps {
  /** The user's Lighting Studio settings (same mode / colours / reactivity as the island). */
  lighting: LightingStudioConfig;
  accent: Rgb;
  hasArtwork: boolean;
  view: FullscreenView;
  level: LightingLevel;
  isPlaying: boolean;
}

export function FullscreenLighting({
  lighting,
  accent,
  hasArtwork,
  view,
  level,
  isPlaying,
}: FullscreenLightingProps) {
  // Paused music: fade down, then stop rendering entirely (no GPU work for a still screen).
  const [frozen, setFrozen] = useState(false); // render a few frames first, so a paused track still shows its light
  useEffect(() => {
    if (isPlaying) {
      setFrozen(false);
      return;
    }
    const id = window.setTimeout(() => setFrozen(true), 1400);
    return () => window.clearTimeout(id);
  }, [isPlaying]);

  const config = useMemo<LightingStudioConfig>(() => {
    const quality = QUALITY_ORDER[Math.min(QUALITY_ORDER.indexOf(lighting.quality), 1)] ?? 'balanced';
    // Follow the artwork like the island does, unless the user pinned custom colours.
    const followArtwork = hasArtwork && lighting.color_mode !== 'custom';
    const lift = (c: Rgb, k: number): Rgb => c.map((v) => Math.round(Math.min(255, v * k))) as Rgb;
    const shift = (c: Rgb): Rgb => [c[2], c[0], c[1]];
    return {
      ...lighting,
      quality,
      fps_limit: Math.min(MAX_FPS, lighting.fps_limit || MAX_FPS),
      ...(followArtwork
        ? {
            primary_color: toHex(accent),
            secondary_color: toHex(lift(shift(accent), 0.9)),
            accent_color: toHex(lift(accent, 1.25)),
          }
        : null),
    };
  }, [lighting, accent, hasArtwork]);

  if (level === 'off') return null;
  const mask = maskFor(view);
  const mirror = view === 'vinyl_deck';
  const strength = (level === 'vivid' ? 0.95 : 0.6) * (view === 'lyrics_card' ? 0.7 : 1);

  return (
    <motion.div
      aria-hidden
      data-fs-lighting={level}
      initial={{ opacity: 0 }}
      animate={{ opacity: isPlaying ? strength : strength * 0.35 }}
      transition={{ duration: 1.1, ease: 'easeOut' }}
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{ WebkitMaskImage: mask, maskImage: mask, mixBlendMode: 'screen' }}
    >
      <div className="absolute inset-0" style={mirror ? { transform: 'scaleX(-1)' } : undefined}>
        {/* The engine sizes its canvas from this (unscaled) box, so it renders at RENDER_SCALE;
            only the canvas itself is stretched back to full screen. A transform on the box would
            be measured too (getBoundingClientRect) and defeat the point. */}
        <style>{`[data-fs-lighting-surface] > div { overflow: visible !important; }
[data-fs-lighting-surface] canvas { transform: scale(${1 / RENDER_SCALE}); transform-origin: 0 0; }`}</style>
        <div
          data-fs-lighting-surface
          className="absolute left-0 top-0"
          style={{ width: `${RENDER_SCALE * 100}%`, height: `${RENDER_SCALE * 100}%` }}
        >
          <Suspense fallback={null}>
            <AudioVisualizerCanvas config={config} frame={undefined} isPlaying={isPlaying} paused={frozen} />
          </Suspense>
        </div>
      </div>
    </motion.div>
  );
}
