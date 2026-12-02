import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useMotionEngine } from '../../animations/motion-provider';
import { windowVariants } from '../../animations/motion-variants';
import { accessibleSpring } from '../../animations/reduced-motion';
import { buildGlassSurfaceStyle } from '../../design-system/materials';
import type { GlassMaterialVariant } from '../../types/liquidGlass';

interface SpringWindowProps {
  open: boolean;
  children: ReactNode;
  material?: GlassMaterialVariant;
  accentHex?: string;
  className?: string;
}

export function SpringWindow({
  open,
  children,
  material = 'thick',
  accentHex = '#0A84FF',
  className = '',
}: SpringWindowProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const spring = accessibleSpring(getSpring('heavy'), reducedMotion);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          variants={windowVariants}
          initial="initial"
          animate="animate"
          exit="exit"
          transition={spring}
          style={{
            ...buildGlassSurfaceStyle(material, {
              radius: 'xl',
              elevated: true,
              reflection: true,
              adaptiveTintHex: accentHex,
            }),
            willChange: 'transform, opacity',
          }}
          className={`shadow-2xl ${className}`}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
