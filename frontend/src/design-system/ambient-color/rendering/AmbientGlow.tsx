import { useMotionEngine } from '../../../animations/motion-provider';
import type { ResolvedAmbientVisuals } from '../core/AmbientColorTypes';
import { rgbaFromHex } from '../processing/ColorNormalizer';

interface AmbientGlowProps {
  visuals: ResolvedAmbientVisuals;
  bass?: number;
  beat?: number;
  playing: boolean;
  hovered?: boolean;
}

/**
 * Soft audio-reactive luminance modulation originating from extracted palette hues.
 * Clamped smoothly so 100% intensity + beats never produce harsh neon bloom or overexposure.
 */
export function AmbientGlow({
  visuals,
  bass = 0,
  beat = 0,
  playing,
  hovered = false,
}: AmbientGlowProps) {
  const { reducedMotion } = useMotionEngine();
  const hoverLift = hovered ? 0.08 : 0;
  const targetOpacity = Math.min(0.62, visuals.glowOpacity + hoverLift);

  // This layer sits inside AmbientBlur's `filter: blur()`; changing its transform per audio frame
  // forced the whole blur to re-rasterise ~20x/s (main GPU cost of the island). Audio now only
  // nudges opacity, which the compositor can apply to the already-blurred texture.
  const audioLift =
    playing && !reducedMotion ? Math.min(0.1, bass * 0.06 + beat * 0.05) : 0;

  // Quantised + CSS transition: a framer `animate` here created a new animation on every
  // spectrum frame (~20 Hz) even when the value had not visibly changed.
  const opacity = Math.round(Math.min(0.7, targetOpacity + audioLift) * 100) / 100;

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0"
      style={{
        opacity,
        transition: `opacity ${reducedMotion ? 80 : 240}ms ease-out`,
        background: `radial-gradient(circle at 22% 45%, ${rgbaFromHex(
          visuals.palette.primary,
          0.52
        )} 0%, transparent 56%), radial-gradient(circle at 78% 58%, ${rgbaFromHex(
          visuals.palette.accent,
          0.44
        )} 0%, transparent 58%)`,
      }}
    />
  );
}
