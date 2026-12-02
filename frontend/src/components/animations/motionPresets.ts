import type { Transition, Variants } from 'framer-motion';
import { tokens } from '../../design-system/tokens';

export type InteractionStatus =
  | 'idle'
  | 'hover'
  | 'pressed'
  | 'focused'
  | 'expanded'
  | 'collapsed'
  | 'disabled'
  | 'loading'
  | 'success'
  | 'error';

export function getSpringTransition(
  preset: keyof typeof tokens.motion.spring,
  reducedMotion: boolean
): Transition {
  if (reducedMotion) {
    return { duration: 0.08, ease: 'linear' };
  }
  return tokens.motion.spring[preset];
}

export function getEaseTransition(
  duration: keyof typeof tokens.motion.duration,
  reducedMotion: boolean
): Transition {
  if (reducedMotion) {
    return { duration: 0.06, ease: 'linear' };
  }
  return {
    duration: tokens.motion.duration[duration],
    ease: tokens.motion.easing.standard,
  };
}

export const surfaceEntranceVariants: Variants = {
  initial: { opacity: 0, y: 8, scale: 0.985 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -6, scale: 0.985 },
};

export const modalVariants: Variants = {
  initial: { opacity: 0, scale: 0.95, y: 10 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.96, y: 6 },
};

export const interactiveButtonMotion = (disabled: boolean, reducedMotion: boolean) => {
  if (disabled || reducedMotion) return {};
  return {
    whileHover: { scale: 1.015 },
    whileTap: { scale: 0.975 },
    transition: tokens.motion.spring.snappy,
  };
};
