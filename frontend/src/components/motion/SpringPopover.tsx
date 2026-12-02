import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useMotionEngine } from '../../animations/motion-provider';
import { popoverVariants } from '../../animations/motion-variants';
import { accessibleSpring } from '../../animations/reduced-motion';
import { buildGlassSurfaceStyle } from '../../design-system/materials';
import type { GlassMaterialVariant } from '../../types/liquidGlass';

interface SpringPopoverProps {
  open: boolean;
  children: ReactNode;
  onClose: () => void;
  material?: GlassMaterialVariant;
  accentHex?: string;
  className?: string;
}

export function SpringPopover({
  open,
  children,
  onClose,
  material = 'thick',
  accentHex = '#0A84FF',
  className = '',
}: SpringPopoverProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);

  return (
    <AnimatePresence>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={onClose} />
          <motion.div
            variants={popoverVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={spring}
            style={{
              ...buildGlassSurfaceStyle(material, {
                radius: 'lg',
                elevated: true,
                reflection: true,
                adaptiveTintHex: accentHex,
              }),
              willChange: 'transform, opacity',
            }}
            className={`z-50 shadow-2xl ${className}`}
          >
            {children}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
