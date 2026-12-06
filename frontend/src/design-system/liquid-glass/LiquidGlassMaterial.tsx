import type React from 'react';
import { motion } from 'framer-motion';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import type { AudioSpectrumFrame, GlassMaterialVariant } from '../../types/liquidGlass';
import {
  resolveAdaptiveGlassPolarity,
  useGlassEnvironment,
} from './glass-environment';
import { GLASS_ROLE_PRESETS, type GlassSurfaceRole } from './glass-presets';
import { computeLiquidGlassStyle } from './LiquidGlassSurface';

interface LiquidGlassMaterialProps {
  children: React.ReactNode;
  variant?: GlassMaterialVariant;
  role?: GlassSurfaceRole;
  tone?: 'dark' | 'light' | 'adaptive';
  radius?: number;
  width?: number;
  height?: number;
  hovered?: boolean;
  pressed?: boolean;
  isPlaying?: boolean;
  audioVizEnabled?: boolean;
  spectrum?: AudioSpectrumFrame;
  ambientColors?: [string, string, string];
  glowIntensity?: number;
  className?: string;
  onClick?: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onMouseMove?: () => void;
}

export function LiquidGlassMaterial({
  children,
  variant,
  role = 'panel',
  tone = 'adaptive',
  radius,
  width,
  height,
  hovered = false,
  pressed = false,
  isPlaying = false,
  audioVizEnabled = true,
  spectrum,
  ambientColors,
  glowIntensity = 0.72,
  className = '',
  onClick,
  onMouseEnter,
  onMouseLeave,
  onMouseMove,
}: LiquidGlassMaterialProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const env = useGlassEnvironment();
  const rolePreset = GLASS_ROLE_PRESETS[role];
  const effectiveVariant = variant ?? rolePreset.variant;
  const effectiveRadius = radius ?? rolePreset.radiusPx;
  const spring = accessibleSpring(getSpring('bouncy'), reducedMotion);

  const polarity = resolveAdaptiveGlassPolarity(
    env,
    tone === 'adaptive' ? undefined : tone
  );
  const isLight =
    effectiveVariant === 'light'
      ? true
      : effectiveVariant === 'dark'
      ? false
      : polarity.isLightSurface;

  const baseStyle = computeLiquidGlassStyle({
    variant: effectiveVariant ?? 'regular',
    radiusPx: effectiveRadius,
    isLightSurface: isLight,
    dominantColor: env.dominantColor,
    tintAlphaHex: polarity.tintAlphaHex,
    elevated: rolePreset.elevated,
  });

  const reactive = isPlaying && audioVizEnabled;
  const amp = reactive ? spectrum?.amplitude ?? 0.14 : 0;
  const bass = reactive ? spectrum?.bass ?? 0.14 : 0;
  const mid = reactive ? spectrum?.mid ?? 0.1 : 0;
  const treble = reactive ? spectrum?.treble ?? 0.1 : 0;

  const [c1, c2, c3] = ambientColors ?? ['#38BDF8', '#14B8A6', '#60A5FA'];
  const ambientOpacity = reactive
    ? Math.min(0.65, (0.14 + amp * 0.48) * glowIntensity)
    : hovered
    ? 0.18
    : 0.08;

  return (
    <motion.div
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onMouseMove={onMouseMove}
      onClick={onClick}
      initial={false}
      animate={{
        ...(width !== undefined ? { width } : {}),
        ...(height !== undefined ? { height } : {}),
        borderRadius: effectiveRadius,
        scale: pressed && !reducedMotion ? 0.975 : hovered && !reducedMotion ? 1.015 : 1,
      }}
      transition={spring}
      style={{
        ...baseStyle,
        color: isLight ? '#0F172A' : '#F8FAFC',
        willChange: 'width, height, border-radius, transform',
      }}
      className={`lg-surface select-none ${className}`}
    >
      {/* Ambient / Audio-Reactive Color Illumination Layer */}
      <motion.div
        aria-hidden
        animate={{
          opacity: ambientOpacity,
          scale: reactive && !reducedMotion ? 1 + bass * 0.08 : 1,
        }}
        transition={{ duration: reducedMotion ? 0.08 : 0.22, ease: 'easeOut' }}
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          background: `radial-gradient(circle at 20% 35%, ${c1}55, transparent 56%), radial-gradient(circle at 55% 82%, ${c2}48, transparent 58%), radial-gradient(circle at 86% 28%, ${c3}44, transparent 56%)`,
          filter: 'blur(20px)',
        }}
      />

      {/* Specular Reflection Layer */}
      <motion.div
        aria-hidden
        className="lg-specular-layer"
        animate={{
          x: reactive && !reducedMotion ? `${(bass - treble) * 14}%` : hovered ? '6%' : '0%',
          opacity: (reactive ? 0.24 + mid * 0.18 : hovered ? 0.24 : 0.15) * rolePreset.specularStrength,
        }}
        transition={{ duration: reducedMotion ? 0.08 : 0.35, ease: 'easeOut' }}
      />

      {/* Inner Refraction Ring */}
      <div
        aria-hidden
        className="lg-edge-ring transition-opacity duration-300"
        style={{
          borderRadius: Math.max(8, effectiveRadius - 1),
          borderColor: reactive
            ? `rgba(103, 232, 249, ${0.14 + amp * 0.2})`
            : 'rgba(255, 255, 255, 0.10)',
        }}
      />

      <div className="relative z-10 h-full w-full">{children}</div>
    </motion.div>
  );
}
