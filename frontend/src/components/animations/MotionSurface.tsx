import type { ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { getSpringTransition, surfaceEntranceVariants } from './motionPresets';

interface MotionSurfaceProps {
  children: ReactNode;
  className?: string;
  interactive?: boolean;
  onClick?: () => void;
}

export function MotionSurface({
  children,
  className = '',
  interactive = false,
  onClick,
}: MotionSurfaceProps) {
  const prefersReduced = Boolean(useReducedMotion());

  return (
    <motion.div
      variants={surfaceEntranceVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      whileHover={interactive && !prefersReduced ? { scale: 1.01 } : undefined}
      whileTap={interactive && !prefersReduced ? { scale: 0.985 } : undefined}
      transition={getSpringTransition('fluid', prefersReduced)}
      onClick={onClick}
      className={className}
      style={{ willChange: 'transform, opacity' }}
    >
      {children}
    </motion.div>
  );
}
