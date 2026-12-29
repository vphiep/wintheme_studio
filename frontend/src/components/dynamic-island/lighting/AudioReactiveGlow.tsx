import { useMotionEngine } from '../../../animations/motion-provider';
import type { AudioSpectrumFrame, LightingStudioConfig } from '../../../types/liquidGlass';

interface AudioReactiveGlowProps {
  lighting: LightingStudioConfig;
  frame?: AudioSpectrumFrame;
  isPlaying: boolean;
  radius: number | 'inherit';
}

/**
 * Subtle internal edge luminance driven by audio beat without drawing a competing outer border.
 */
export function AudioReactiveGlow({
  lighting,
  frame,
  isPlaying,
  radius,
}: AudioReactiveGlowProps) {
  const { reducedMotion } = useMotionEngine();
  const active = isPlaying && lighting.audio_reactivity_enabled;
  const bass = active ? frame?.bass ?? 0 : 0;
  const beat = active ? frame?.beat ?? 0 : 0;
  const glowScale = Math.max(0.2, Math.min(1.2, lighting.glow_intensity));

  // Quantised opacity + stepped CSS transition (compositor, 15 fps): a framer `animate` restarted
  // an animation on every spectrum frame (~20 Hz).
  const opacity = active
    ? Math.round(Math.min(0.42, (0.08 + bass * 0.2 + beat * 0.22) * glowScale) * 100) / 100
    : 0;

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 z-0"
      style={{
        opacity,
        transition: `opacity ${reducedMotion ? 80 : 200}ms ${active ? 'steps(3, jump-start)' : 'ease-out'}`,
        borderRadius: radius,
        // Fixed shadow radius: animating the blur radius repainted the layer every audio frame;
        // the beat now only drives opacity (compositor-only).
        boxShadow: `inset 0 0 22px ${lighting.primary_color}1C, inset 0 1px 0 ${lighting.accent_color}26`,
      }}
    />
  );
}
