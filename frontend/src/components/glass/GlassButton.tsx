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

export interface GlassButtonProps {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: 'primary' | 'glass' | 'danger';
  material?: GlassMaterialInput;
  size?: 'sm' | 'md' | 'lg';
  accentHex?: string;
  className?: string;
  style?: MotionStyle & React.CSSProperties;
  type?: 'button' | 'submit' | 'reset';
}

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'px-3 py-1.5 text-[11px]',
  md: 'px-4 py-2 text-xs',
  lg: 'px-5 py-2.5 text-sm',
};

/**
 * Interactive Liquid Glass button powered by LiquidGlassEngine and Spring Motion Engine.
 */
export function GlassButton({
  children,
  onClick,
  disabled = false,
  variant = 'glass',
  material,
  size = 'md',
  accentHex,
  className = '',
  style,
  type = 'button',
}: GlassButtonProps) {
  const { getSpring, reducedMotion } = useMotionEngine();

  const basePreset: GlassMaterialInput =
    material ??
    (variant === 'primary'
      ? {
          preset: 'thin',
          tint: accentHex,
          opacity: 0.24,
          borderRadius: 999,
          borderOpacity: 0.42,
          highlightIntensity: 0.78,
          reflectionIntensity: 0.72,
          shadowIntensity: 0.34,
        }
      : variant === 'danger'
      ? {
          preset: 'thin',
          tint: '#F43F5E',
          opacity: 0.2,
          borderRadius: 999,
          borderOpacity: 0.36,
          highlightIntensity: 0.6,
          shadowIntensity: 0.28,
        }
      : {
          preset: 'thin',
          borderRadius: 999,
          highlightIntensity: 0.65,
          reflectionIntensity: 0.6,
          shadowIntensity: 0.24,
        });

  const resolved = useResolvedGlassMaterial(basePreset);
  const transition = accessibleSpring(getSpring('snappy'), reducedMotion);

  const mergedStyle: MotionStyle & React.CSSProperties = {
    ...resolved.containerStyle,
    ...(variant === 'primary' && accentHex
      ? {
          backgroundImage: `linear-gradient(145deg, ${accentHex}66 0%, ${accentHex}29 65%, rgba(255,255,255,0.12) 100%)`,
          color: '#FFFFFF',
        }
      : variant === 'danger'
      ? {
          backgroundImage:
            'linear-gradient(145deg, rgba(244,63,94,0.34) 0%, rgba(244,63,94,0.14) 100%)',
          color: resolved.isLightSurface ? '#9F1239' : '#FFE4E6',
        }
      : {}),
    ...style,
    willChange: 'transform, opacity',
  };

  return (
    <motion.button
      type={type}
      disabled={disabled}
      onClick={onClick}
      whileHover={disabled || reducedMotion ? undefined : motionTokens.interaction.hover}
      whileTap={disabled || reducedMotion ? undefined : motionTokens.interaction.press}
      transition={transition}
      style={mergedStyle}
      className={`lg-surface relative inline-flex items-center justify-center gap-2 overflow-hidden font-medium transition-[filter] hover:brightness-110 disabled:pointer-events-none disabled:opacity-45 ${SIZE_CLASSES[size]} ${className}`}
    >
      {resolved.renderSpecularLayer && (
        <span
          aria-hidden
          className="lg-specular-layer"
          style={resolved.specularStyle}
        />
      )}
      {resolved.renderEdgeRing && (
        <span
          aria-hidden
          className="lg-edge-ring"
          style={resolved.edgeRingStyle}
        />
      )}
      <span className="relative z-10 inline-flex items-center gap-2">
        {children}
      </span>
    </motion.button>
  );
}
