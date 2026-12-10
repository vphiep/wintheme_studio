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

/** Drawn at native resolution up to about 1440p worth of pixels; larger or HiDPI screens step
 *  down just enough to stay inside this budget. (Rendering at half size and stretching the
 *  canvas made every mode look soft and blurry.) */
const PIXEL_BUDGET = 2560 * 1440;
const MAX_FPS = 60;
const QUALITY_ORDER: AnimationQuality[] = ['low', 'balanced', 'high', 'ultra'];
/** Full screen needs the detailed geometry and MSAA of `high` at least: a coarse orb or wave
 *  mesh shows its facets at this size. */
const MIN_QUALITY_INDEX = 2;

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
      // A halo around the record reaching past its edge (the record itself covers the middle of
      // it; the canvas is mirrored so focal modes glow on that side), plus a soft wash along the
      // top and bottom edges so the light reads on the whole screen.
      return 'radial-gradient(ellipse 48% 100% at 4% 50%, #000 0%, rgba(0,0,0,0.9) 55%, transparent 100%), linear-gradient(180deg, rgba(0,0,0,0.55) 0%, transparent 22%, transparent 78%, rgba(0,0,0,0.55) 100%)';
    case 'glass_card':
      // The card is glass: the light may glow behind it (softened, the glass blurs it) and
      // runs full strength around it.
      return 'radial-gradient(ellipse 70% 62% at 50% 50%, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0.7) 60%, #000 100%)';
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
    const quality = QUALITY_ORDER[Math.max(QUALITY_ORDER.indexOf(lighting.quality), MIN_QUALITY_INDEX)] ?? 'high';
    // Follow the artwork like the island does, unless the user pinned custom colours.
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

  if (level === 'off') return null;
  const mask = maskFor(view);
  const mirror = view === 'vinyl_deck';
  // Same strength in every view: lyrics carry no backdrop of their own any more, so the light
  // no longer needs dimming behind them.
  const strength = level === 'vivid' ? 0.95 : 0.6;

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
        <Suspense fallback={null}>
          <AudioVisualizerCanvas
            config={config}
            frame={undefined}
            isPlaying={isPlaying}
            paused={frozen}
            pixelBudget={PIXEL_BUDGET}
          />
        </Suspense>
      </div>
    </motion.div>
  );
}
