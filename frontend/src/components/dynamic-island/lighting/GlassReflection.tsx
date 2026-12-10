import { useMotionEngine } from '../../../animations/motion-provider';
import type { AudioSpectrumFrame } from '../../../types/liquidGlass';

interface GlassReflectionProps {
  frame?: AudioSpectrumFrame;
  isPlaying: boolean;
  hovered: boolean;
  reactivityEnabled: boolean;
}

/**
 * Sheen sliding across the glass with the music. The island re-renders on every spectrum frame
 * (~20 Hz); a framer `animate` here restarted a JS-driven animation each time and wrote
 * `transform` on every display frame (200/s on a 200 Hz screen), which kept the renderer's style
 * heap churning. A CSS transition on transform/opacity runs on the compositor instead, and the
 * quantised targets leave the DOM untouched when the music barely moves.
 */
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

  const x = active && !reducedMotion ? Math.round((mid - treble) * 20) / 2 : hovered ? 4 : 0;
  const opacity = Math.round((active ? 0.14 + mid * 0.12 : hovered ? 0.16 : 0.09) * 100) / 100;
  const duration = reducedMotion ? 80 : 320;

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute -inset-x-[14%] inset-y-0 z-0"
      style={{
        borderRadius: 'inherit',
        background:
          'linear-gradient(126deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.03) 32%, transparent 54%, rgba(255,255,255,0.06) 100%)',
        transform: `translate3d(${x}%, 0, 0)`,
        opacity,
        transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
        willChange: 'transform, opacity',
      }}
    />
  );
}
