import type { ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { buildGlassSurfaceStyle } from '../../design-system/materials';
import type { GlassRadius } from '../../design-system/tokens';
import type { GlassMaterialVariant } from '../../types/liquidGlass';
import { getSpringTransition } from '../animations/motionPresets';

interface GlassPanelProps {
  children: ReactNode;
  variant?: GlassMaterialVariant;
  radius?: GlassRadius;
  elevated?: boolean;
  reflection?: boolean;
  adaptiveTintHex?: string;
  interactive?: boolean;
  className?: string;
  onClick?: () => void;
}

export function GlassPanel({
  children,
  variant = 'regular',
  radius = 'md',
  elevated = false,
  reflection = true,
  adaptiveTintHex,
  interactive = false,
  className = '',
  onClick,
}: GlassPanelProps) {
  const reducedMotion = Boolean(useReducedMotion());
  const style = buildGlassSurfaceStyle(variant, {
    radius,
    elevated,
    adaptiveTintHex,
    reflection,
  });

  if (!interactive) {
    return (
      <div style={style} className={`relative overflow-hidden ${className}`}>
        {children}
      </div>
    );
  }

  return (
    <motion.div
      style={{ ...style, willChange: 'transform, opacity' }}
      whileHover={reducedMotion ? undefined : { scale: 1.01 }}
      whileTap={reducedMotion ? undefined : { scale: 0.985 }}
      transition={getSpringTransition('snappy', reducedMotion)}
      onClick={onClick}
      className={`relative overflow-hidden cursor-pointer ${className}`}
    >
      {children}
    </motion.div>
  );
}
