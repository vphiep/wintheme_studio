import { useReducedMotion } from 'framer-motion';
import type { Transition } from 'framer-motion';
import type { SpringPhysicsConfig } from './spring-presets';

export function useAccessibleReducedMotion(osReducedMotion = false): boolean {
  const mediaReduced = Boolean(useReducedMotion());
  return mediaReduced || osReducedMotion;
}

export function accessibleSpring(
  spring: SpringPhysicsConfig,
  reducedMotion: boolean
): Transition {
  if (reducedMotion) {
    return { duration: 0.08, ease: 'linear' };
  }
  return spring;
}
