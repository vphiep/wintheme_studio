import { useRef, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { useMotionEngine } from '../../animations/motion-provider';
import { panelVariants } from '../../animations/motion-variants';
import { accessibleSpring } from '../../animations/reduced-motion';
import { useForegroundTransition, useGlassSurface } from '../../design-system/liquid-glass';
import type { GlassRadius } from '../../design-system/tokens';
import type { GlassMaterialVariant } from '../../types/liquidGlass';

const RADIUS_MAP: Record<GlassRadius, number> = {
  sm: 10,
  md: 16,
  lg: 22,
  xl: 28,
  pill: 9999,
};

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
  variant,
  radius = 'md',
  elevated = false,
  adaptiveTintHex,
  interactive = false,
  className = '',
  onClick,
}: SpringPanelProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const spring = accessibleSpring(getSpring('smooth'), reducedMotion);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const glass = useGlassSurface({
    role: 'panel',
    preset: variant,
    borderRadius: RADIUS_MAP[radius],
    shadowIntensity: elevated ? 0.42 : undefined,
    tint: adaptiveTintHex,
  });
  useForegroundTransition(surfaceRef, glass.foregroundCssVars, undefined, reducedMotion);

  return (
    <motion.div
      ref={surfaceRef}
      variants={panelVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      whileHover={interactive && !reducedMotion ? { scale: 1.012 } : undefined}
      whileTap={interactive && !reducedMotion ? { scale: 0.985 } : undefined}
      transition={spring}
      onClick={onClick}
      data-spring-panel
      data-foreground-scheme={glass.appearanceInfo.foregroundScheme}
      data-glass-material={glass.family}
      data-glass-backend={glass.backend}
      style={{
        ...glass.surfaceStyle,
        color: 'var(--foreground-primary)',
        willChange: 'transform, opacity',
      }}
      className={`lg-surface relative overflow-hidden ${interactive ? 'cursor-pointer' : ''}`}
    >
      {glass.renderSpecularLayer && (
        <div aria-hidden className="lg-specular-layer" style={glass.specularStyle} />
      )}
      {glass.renderEdgeRing && (
        <div aria-hidden className="lg-edge-ring" style={glass.edgeRingStyle} />
      )}
      <div className={`relative z-10 h-full ${className}`}>{children}</div>
    </motion.div>
  );
}
