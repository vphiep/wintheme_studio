import { motion } from 'framer-motion';
import { useMotionEngine } from '../../../animations/motion-provider';
import type { AudioSpectrumFrame, LightingStudioConfig } from '../../../types/liquidGlass';

interface AmbientLightingProps {
  lighting: LightingStudioConfig;
  frame?: AudioSpectrumFrame;
  isPlaying: boolean;
  hovered: boolean;
}

export function AmbientLighting({ lighting, frame, isPlaying, hovered }: AmbientLightingProps) {
  const { reducedMotion } = useMotionEngine();
  const active = isPlaying && lighting.audio_reactivity_enabled;
  const amp = active ? frame?.amplitude ?? 0.14 : 0;
  const bass = active ? frame?.bass ?? 0.12 : 0;
  const treble = active ? frame?.treble ?? 0.1 : 0;

  const opacity = active
    ? Math.min(0.68, (0.14 + amp * 0.45) * lighting.glow_intensity)
    : hovered
    ? 0.2
    : 0.1;

  return (
    <motion.div
      aria-hidden
      animate={{
        opacity,
        scale: active && !reducedMotion ? 1 + bass * 0.08 : 1,
      }}
      transition={{ duration: reducedMotion ? 0.08 : 0.24, ease: 'easeOut' }}
      className="pointer-events-none absolute inset-0 z-0"
      style={{
        background: `radial-gradient(circle at 20% 38%, ${lighting.primary_color}52, transparent 58%), radial-gradient(circle at 55% 80%, ${lighting.secondary_color}48, transparent 60%), radial-gradient(circle at 86% 28%, ${lighting.accent_color}44, transparent 56%)`,
        filter: `blur(${16 + treble * 6}px)`,
      }}
    />
  );
}
