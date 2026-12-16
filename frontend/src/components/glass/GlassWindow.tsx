import type React from 'react';
import type { ReactNode } from 'react';
import { motion, type MotionStyle } from 'framer-motion';
import {
  useResolvedGlassMaterial,
  type GlassMaterialInput,
} from '../../design-system/liquid-glass';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import { windowVariants } from '../../animations/motion-variants';

export interface GlassWindowProps {
  title: string;
  subtitle?: string;
  children: ReactNode;
  actions?: ReactNode;
  material?: GlassMaterialInput;
  onClose?: () => void;
  className?: string;
  style?: MotionStyle & React.CSSProperties;
}

/**
 * Floating Liquid Glass window chrome with luminous top bevel, subtle header bar,
 * and unified Spring Motion window entrance.
 */
export function GlassWindow({
  title,
  subtitle,
  children,
  actions,
  material = 'thick',
  onClose,
  className = '',
  style,
}: GlassWindowProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const resolved = useResolvedGlassMaterial(material);
  const spring = accessibleSpring(getSpring('smooth'), reducedMotion);

  const dividerColor = resolved.isLightSurface
    ? 'rgba(15,23,42,0.1)'
    : 'rgba(255,255,255,0.12)';

  return (
    <motion.section
      variants={windowVariants}
      initial={reducedMotion ? { opacity: 0 } : 'initial'}
      animate={reducedMotion ? { opacity: 1 } : 'animate'}
      exit={reducedMotion ? { opacity: 0 } : 'exit'}
      transition={spring}
      style={{
        ...resolved.containerStyle,
        ...resolved.foregroundCssVars,
        willChange: 'transform, opacity',
        ...style,
      }}
      data-foreground-scheme={resolved.appearanceInfo.foregroundScheme}
      data-glass-material={resolved.appearanceInfo.material}
      className={`lg-surface relative overflow-hidden ${className}`}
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

      <div className="relative z-10 flex flex-col">
        <header
          className="flex items-center justify-between gap-3 border-b px-4 py-3"
          style={{ borderColor: dividerColor }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-1.5 shrink-0" aria-hidden>
              <button
                type="button"
                onClick={onClose}
                disabled={!onClose}
                aria-label="Close window"
                className="h-2.5 w-2.5 rounded-full bg-rose-400/90 shadow-inner transition-transform hover:scale-110 disabled:cursor-default disabled:hover:scale-100"
              />
              <span className="h-2.5 w-2.5 rounded-full bg-amber-300/90 shadow-inner" />
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/90 shadow-inner" />
            </div>

            <div className="min-w-0">
              <h4
                className="truncate text-xs font-semibold tracking-tight"
                style={{ color: resolved.textColor }}
              >
                {title}
              </h4>
              {subtitle && (
                <p
                  className="truncate text-[10px]"
                  style={{ color: resolved.mutedTextColor }}
                >
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          {actions && <div className="flex items-center gap-1.5">{actions}</div>}
        </header>

        <div className="p-4">{children}</div>
      </div>
    </motion.section>
  );
}
