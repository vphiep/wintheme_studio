import type React from 'react';
import type { ReactNode } from 'react';
import { AnimatePresence, motion, type MotionStyle } from 'framer-motion';
import {
  useResolvedGlassMaterial,
  type GlassMaterialInput,
} from '../../design-system/liquid-glass';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import { popoverVariants } from '../../animations/motion-variants';

export interface GlassPopoverProps {
  open: boolean;
  children: ReactNode;
  material?: GlassMaterialInput;
  placement?: 'top' | 'bottom' | 'left' | 'right';
  className?: string;
  style?: MotionStyle & React.CSSProperties;
}

const ORIGIN_BY_PLACEMENT: Record<'top' | 'bottom' | 'left' | 'right', string> = {
  top: '50% 100%',
  bottom: '50% 0%',
  left: '100% 50%',
  right: '0% 50%',
};

/**
 * Floating Liquid Glass popover surface animated with unified spring physics.
 */
export function GlassPopover({
  open,
  children,
  material = 'frosted',
  placement = 'bottom',
  className = '',
  style,
}: GlassPopoverProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const resolved = useResolvedGlassMaterial(material);
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          data-foreground-scheme={resolved.appearanceInfo.foregroundScheme}
          data-glass-material={resolved.family}
          data-glass-backend={resolved.backend}
          variants={popoverVariants}
          initial={reducedMotion ? { opacity: 0 } : 'initial'}
          animate={reducedMotion ? { opacity: 1 } : 'animate'}
          exit={reducedMotion ? { opacity: 0 } : 'exit'}
          transition={spring}
          style={{
            ...resolved.containerStyle,
            transformOrigin: ORIGIN_BY_PLACEMENT[placement],
            willChange: 'transform, opacity',
            ...style,
          }}
          className={`lg-surface relative overflow-hidden p-3 ${className}`}
        >
          {resolved.renderSpecularLayer && (
            <div
              aria-hidden
              className="lg-specular-layer"
              style={resolved.specularStyle}
            />
          )}
          {resolved.renderEdgeRing && (
            <div
              aria-hidden
              className="lg-edge-ring"
              style={resolved.edgeRingStyle}
            />
          )}
          <div className="relative z-10">{children}</div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
