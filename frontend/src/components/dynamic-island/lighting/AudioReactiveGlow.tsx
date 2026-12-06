import { motion } from 'framer-motion';
import { useMotionEngine } from '../../../animations/motion-provider';
import type { AudioSpectrumFrame, LightingStudioConfig } from '../../../types/liquidGlass';

interface AudioReactiveGlowProps {
  lighting: LightingStudioConfig;
  frame?: AudioSpectrumFrame;
  isPlaying: boolean;
  radius: number;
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

  return (
    <motion.div
      aria-hidden
      animate={{
        opacity: active
          ? Math.min(0.65, (0.14 + bass * 0.25 + beat * 0.26) * glowScale)
          : 0,
      }}
      transition={{ duration: reducedMotion ? 0.08 : 0.2, ease: 'easeOut' }}
      className="pointer-events-none absolute inset-0 z-0"
      style={{
        borderRadius: radius,
        // Fixed shadow radius: animating the blur radius repainted the layer every audio frame;
        // the beat now only drives opacity (compositor-only).
        boxShadow: `inset 0 0 24px ${lighting.primary_color}26, inset 0 1px 0 ${lighting.accent_color}33`,
      }}
    />
  );
}
