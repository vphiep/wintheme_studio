import type React from 'react';
import type { ReactNode } from 'react';
import { motion, type MotionStyle } from 'framer-motion';
import {
  useResolvedGlassMaterial,
  type GlassMaterialInput,
} from '../../design-system/liquid-glass';
import type { GlassRadius } from '../../design-system/tokens';
import type { GlassMaterialVariant } from '../../types/liquidGlass';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import { motionTokens } from '../../animations/motion-tokens';

const RADIUS_PX_MAP: Record<GlassRadius, number> = {
  sm: 10,
  md: 16,
  lg: 22,
  xl: 28,
  pill: 999,
};

export interface GlassPanelProps {
  children: ReactNode;
  material?: GlassMaterialInput;
  variant?: GlassMaterialVariant;
  radius?: GlassRadius;
  elevated?: boolean;
  reflection?: boolean;
  adaptiveTintHex?: string;
  interactive?: boolean;
  allowOverflow?: boolean;
  className?: string;
  style?: MotionStyle & React.CSSProperties;
  onClick?: () => void;
}

/**
 * Unified Liquid Glass panel built on the centralized LiquidGlassMaterial Engine
 * and Global Spring Motion Engine.
 */
export function GlassPanel({
  children,
  material,
  variant = 'regular',
  radius = 'md',
  elevated = false,
  reflection = true,
  adaptiveTintHex,
  interactive = false,
  allowOverflow = false,
  className = '',
  style,
  onClick,
}: GlassPanelProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const radiusPx = RADIUS_PX_MAP[radius];

  const materialInput: GlassMaterialInput =
    material ?? {
      preset: variant,
      borderRadius: radiusPx,
      tint: adaptiveTintHex,
      shadowIntensity: elevated ? 0.48 : undefined,
      reflectionIntensity: reflection ? undefined : 0,
      highlightIntensity: reflection ? undefined : 0.08,
    };

  const resolved = useResolvedGlassMaterial(materialInput);
  const transition = accessibleSpring(getSpring('snappy'), reducedMotion);

  const layers = (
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
      <div className="relative z-10 h-full">{children}</div>
    </>
  );

  if (!interactive) {
    return (
      <div
        style={{
          ...resolved.containerStyle,
          ...style,
          ...(allowOverflow ? { overflow: 'visible' } : {}),
        }}
        className={`${allowOverflow ? 'relative' : 'lg-surface relative overflow-hidden'} ${className}`}
      >
        {layers}
      </div>
    );
  }

  return (
    <motion.div
      style={{
        ...resolved.containerStyle,
        ...style,
        willChange: 'transform, opacity',
        ...(allowOverflow ? { overflow: 'visible' } : {}),
      }}
      whileHover={reducedMotion ? undefined : motionTokens.interaction.hover}
      whileTap={reducedMotion ? undefined : motionTokens.interaction.press}
      transition={transition}
      onClick={onClick}
      className={`${allowOverflow ? 'relative cursor-pointer' : 'lg-surface relative overflow-hidden cursor-pointer'} ${className}`}
    >
      {layers}
    </motion.div>
  );
}
