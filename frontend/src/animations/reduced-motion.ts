import { useEffect, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import type { Transition } from 'framer-motion';
import type { SpringPhysicsConfig } from './spring-presets';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function readMediaReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

export function useAccessibleReducedMotion(osReducedMotion = false): boolean {
  const fmReduced = Boolean(useReducedMotion());
  const [mediaReduced, setMediaReduced] = useState<boolean>(readMediaReducedMotion);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(REDUCED_MOTION_QUERY);
    const update = () => setMediaReduced(mq.matches);
    update();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', update);
      return () => mq.removeEventListener('change', update);
    }
    mq.addListener(update);
    return () => mq.removeListener(update);
  }, []);

  return mediaReduced || fmReduced || osReducedMotion;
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
