import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { useMotionEngine } from '../../animations/motion-provider';
import { panelVariants } from '../../animations/motion-variants';
import { accessibleSpring } from '../../animations/reduced-motion';
import { buildGlassSurfaceStyle } from '../../design-system/materials';
import type { GlassRadius } from '../../design-system/tokens';
import type { GlassMaterialVariant } from '../../types/liquidGlass';

interface SpringPanelProps {
  children: ReactNode;
  variant?: GlassMaterialVariant;
  radius?: GlassRadius;
  elevated?: boolean;
  adaptiveTintHex?: string;
  interactive?: boolean;
  className?: string;
  onClick?: () => void;
}

export function SpringPanel({
  children,
  variant = 'regular',
  radius = 'md',
  elevated = false,
  adaptiveTintHex,
  interactive = false,
  className = '',
  onClick,
}: SpringPanelProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const spring = accessibleSpring(getSpring('smooth'), reducedMotion);
  const surfaceStyle = buildGlassSurfaceStyle(variant, {
    radius,
    elevated,
    adaptiveTintHex,
    reflection: true,
  });

  return (
    <motion.div
      variants={panelVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      whileHover={interactive && !reducedMotion ? { scale: 1.012 } : undefined}
      whileTap={interactive && !reducedMotion ? { scale: 0.985 } : undefined}
      transition={spring}
      onClick={onClick}
      style={{ ...surfaceStyle, willChange: 'transform, opacity' }}
      className={`relative overflow-hidden ${interactive ? 'cursor-pointer' : ''} ${className}`}
    >
      {children}
    </motion.div>
  );
}
