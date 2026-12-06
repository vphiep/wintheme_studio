import type React from 'react';
import type { MotionStyle } from 'framer-motion';
import {
  LiquidGlassSurface,
  type GlassMaterialInput,
  type GlassSurfaceRole,
} from '../../design-system/liquid-glass';

export interface GlassSurfaceProps {
  children: React.ReactNode;
  material?: GlassMaterialInput;
  role?: GlassSurfaceRole;
  radiusPx?: number;
  elevated?: boolean;
  tone?: 'dark' | 'light' | 'adaptive';
  className?: string;
  style?: MotionStyle & React.CSSProperties;
}

/**
 * Reusable primitive glass surface consuming the centralized LiquidGlassMaterial Engine.
 */
export function GlassSurface({
  children,
  material = 'regular',
  role = 'panel',
  radiusPx,
  elevated,
  tone,
  className = '',
  style,
}: GlassSurfaceProps) {
  return (
    <LiquidGlassSurface
      material={material}
      role={role}
      radiusPx={radiusPx}
      elevated={elevated}
      tone={tone}
      className={className}
      style={style}
    >
      {children}
    </LiquidGlassSurface>
  );
}
