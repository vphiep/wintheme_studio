import { motion } from 'framer-motion';
import { useMotionEngine } from '../../../animations/motion-provider';
import type { AudioSpectrumFrame } from '../../../types/liquidGlass';

interface GlassReflectionProps {
  frame?: AudioSpectrumFrame;
  isPlaying: boolean;
  hovered: boolean;
  reactivityEnabled: boolean;
}

export function GlassReflection({
  frame,
  isPlaying,
  hovered,
  reactivityEnabled,
}: GlassReflectionProps) {
  const { reducedMotion } = useMotionEngine();
  const active = isPlaying && reactivityEnabled;
  const mid = active ? frame?.mid ?? 0 : 0;
  const treble = active ? frame?.treble ?? 0 : 0;

  return (
    <motion.div
      aria-hidden
      animate={{
        x: active && !reducedMotion ? `${(mid - treble) * 10}%` : hovered ? '4%' : '0%',
        opacity: active ? 0.14 + mid * 0.12 : hovered ? 0.16 : 0.09,
      }}
      transition={{ duration: reducedMotion ? 0.08 : 0.32, ease: 'easeOut' }}
      className="pointer-events-none absolute -inset-x-[14%] inset-y-0 z-0"
      style={{
        borderRadius: 'inherit',
        background:
          'linear-gradient(126deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.03) 32%, transparent 54%, rgba(255,255,255,0.06) 100%)',
      }}
    />
  );
}
