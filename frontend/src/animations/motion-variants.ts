import type { Variants } from 'framer-motion';
import { motionTokens } from './motion-tokens';

export const panelVariants: Variants = {
  initial: { opacity: 0, y: 10, scale: 0.98 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -6, scale: 0.985 },
};

export const popoverVariants: Variants = {
  initial: { opacity: 0, y: -8, scale: 0.94 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -6, scale: 0.95 },
};

export const windowVariants: Variants = {
  initial: { opacity: 0, scale: 0.95, y: 14 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.96, y: 10 },
};

export const staggerContainerVariants: Variants = {
  initial: {},
  animate: {
    transition: {
      staggerChildren: motionTokens.stagger.menuItem,
    },
  },
};

export const menuItemVariants: Variants = {
  initial: { opacity: 0, x: -6 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -4 },
};

export const expansionVariants: Variants = {
  collapsed: { opacity: 0, scale: 0.96 },
  expanded: { opacity: 1, scale: 1 },
};

export const dragSurfaceVariants: Variants = {
  idle: { scale: 1 },
  dragging: { scale: 1.03 },
};
