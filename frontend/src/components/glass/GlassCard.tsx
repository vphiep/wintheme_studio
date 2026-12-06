import type React from 'react';
import type { ReactNode } from 'react';
import { motion, type MotionStyle } from 'framer-motion';
import {
  useResolvedGlassMaterial,
  type GlassMaterialInput,
} from '../../design-system/liquid-glass';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import { motionTokens } from '../../animations/motion-tokens';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';

export interface GlassCardProps {
  children?: ReactNode;
  title?: string;
  subtitle?: string;
  badge?: ReactNode;
  footer?: ReactNode;
  material?: GlassMaterialInput;
  interactive?: boolean;
  onClick?: () => void;
  className?: string;
  style?: MotionStyle & React.CSSProperties;
}

/**
 * Structured Liquid Glass card with optional header, badge, and footer,
 * driven by LiquidGlassMaterial Engine and Global Spring Motion Engine.
 */
export function GlassCard({
  children,
  title,
  subtitle,
  badge,
  footer,
  material = 'regular',
  interactive = false,
  onClick,
  className = '',
  style,
}: GlassCardProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const resolved = useResolvedGlassMaterial(material);
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);

  const inner = (
    <>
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
      <div className="relative z-10 flex h-full flex-col p-4">
        {(title || subtitle || badge) && (
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              {title && (
                <h3
                  style={{
                    ...TYPOGRAPHY_TOKENS['heading-medium'],
                    color: resolved.textColor,
                  }}
                >
                  {title}
                </h3>
              )}
              {subtitle && (
                <p
                  className="mt-0.5"
                  style={{
                    ...TYPOGRAPHY_TOKENS['body-small'],
                    color: resolved.mutedTextColor,
                  }}
                >
                  {subtitle}
                </p>
              )}
            </div>
            {badge && <div className="shrink-0">{badge}</div>}
          </div>
        )}

        {children && <div className="flex-1">{children}</div>}

        {footer && (
          <div
            className="mt-3 border-t pt-3"
            style={{
              borderColor: resolved.isLightSurface
                ? 'rgba(15,23,42,0.1)'
                : 'rgba(255,255,255,0.12)',
            }}
          >
            {footer}
          </div>
        )}
      </div>
    </>
  );

  if (!interactive && !onClick) {
    return (
      <div
        style={{
          ...resolved.containerStyle,
          ...style,
        }}
        className={`lg-surface relative overflow-hidden ${className}`}
      >
        {inner}
      </div>
    );
  }

  return (
    <motion.div
      style={{
        ...resolved.containerStyle,
        ...style,
        willChange: 'transform, opacity',
      }}
      whileHover={reducedMotion ? undefined : motionTokens.interaction.hover}
      whileTap={reducedMotion ? undefined : motionTokens.interaction.press}
      transition={spring}
      onClick={onClick}
      className={`lg-surface relative overflow-hidden ${
        onClick ? 'cursor-pointer' : ''
      } ${className}`}
    >
      {inner}
    </motion.div>
  );
}
