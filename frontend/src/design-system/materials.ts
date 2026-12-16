import type React from 'react';
import type { MotionStyle } from 'framer-motion';
import type { GlassMaterialVariant } from '../types/liquidGlass';
import { LiquidGlassEngine } from './liquid-glass/LiquidGlassEngine';
import { tokens, type GlassRadius } from './tokens';

export interface GlassMaterialSpec {
  variant: GlassMaterialVariant;
  label: string;
  description: string;
  background: string;
  backdropFilter: string;
  borderColor: string;
  textColor: string;
  mutedColor: string;
  insetHighlight: string;
  shadow: string;
}

export const GLASS_MATERIALS: Record<GlassMaterialVariant, GlassMaterialSpec> = {
  clear: {
    variant: 'clear',
    label: 'Clear Liquid Glass',
    description: 'High-clarity optical Liquid Glass with crisp edge refraction and adaptive contrast veil.',
    background: 'rgba(255, 255, 255, 0.06)',
    backdropFilter: 'blur(12px) saturate(172%)',
    borderColor: tokens.glass.border.subtle,
    textColor: '#F8FAFC',
    mutedColor: '#CBD5E1',
    insetHighlight: tokens.glass.highlight.topRim,
    shadow: 'none',
  },
  'ultra-thin': {
    variant: 'ultra-thin',
    label: 'Ultra Thin Glass',
    description: 'Airy atmospheric veil ideal for floating HUD pills and subtle overlays.',
    background: tokens.glass.background.ultraThin,
    backdropFilter: `blur(${tokens.glass.blur.ultraThin}) saturate(165%)`,
    borderColor: tokens.glass.border.subtle,
    textColor: '#F8FAFC',
    mutedColor: '#CBD5E1',
    insetHighlight: tokens.glass.highlight.topRim,
    shadow: tokens.glass.shadow.ambient,
  },
  thin: {
    variant: 'thin',
    label: 'Thin Glass',
    description: 'Balanced translucent layer for floating docks and desktop widgets.',
    background: tokens.glass.background.thin,
    backdropFilter: `blur(${tokens.glass.blur.thin}) saturate(175%)`,
    borderColor: tokens.glass.border.dark,
    textColor: '#F8FAFC',
    mutedColor: '#94A3B8',
    insetHighlight: tokens.glass.highlight.topRim,
    shadow: tokens.glass.shadow.ambient,
  },
  regular: {
    variant: 'regular',
    label: 'Regular Glass',
    description: 'Balanced translucent Liquid Glass with moderate optical depth and crisp readability.',
    background: tokens.glass.background.regular,
    backdropFilter: `blur(${tokens.glass.blur.regular}) saturate(180%)`,
    borderColor: tokens.glass.border.dark,
    textColor: '#F8FAFC',
    mutedColor: '#94A3B8',
    insetHighlight: tokens.glass.highlight.topRim,
    shadow: tokens.glass.shadow.ambient,
  },
  frosted: {
    variant: 'frosted',
    label: 'Frosted Glass',
    description: 'Stronger wide-area diffusion and controlled translucency for dense panels and settings.',
    background: tokens.glass.background.thick,
    backdropFilter: `blur(${tokens.glass.blur.thick}) saturate(168%)`,
    borderColor: tokens.glass.border.specular,
    textColor: '#F8FAFC',
    mutedColor: '#CBD5E1',
    insetHighlight: tokens.glass.highlight.topRim,
    shadow: tokens.glass.shadow.ambient,
  },
  tinted: {
    variant: 'tinted',
    label: 'Tinted Glass',
    description: 'Controlled chromatic tint with preserved transparency and optical edge highlights.',
    background: 'rgba(56, 189, 248, 0.20)',
    backdropFilter: `blur(${tokens.glass.blur.regular}) saturate(192%)`,
    borderColor: tokens.glass.border.specular,
    textColor: '#F8FAFC',
    mutedColor: '#CBD5E1',
    insetHighlight: tokens.glass.highlight.topRim,
    shadow: tokens.glass.shadow.ambient,
  },
  thick: {
    variant: 'thick',
    label: 'Thick Glass',
    description: 'Dense high-legibility glass for dense controls and modal sheets.',
    background: tokens.glass.background.thick,
    backdropFilter: `blur(${tokens.glass.blur.thick}) saturate(185%)`,
    borderColor: tokens.glass.border.specular,
    textColor: '#FFFFFF',
    mutedColor: '#94A3B8',
    insetHighlight: tokens.glass.highlight.topRim,
    shadow: tokens.glass.shadow.elevated,
  },
  dark: {
    variant: 'dark',
    label: 'Dark Glass',
    description: 'Deep obsidian charcoal glass crafted for the Dynamic Island and dark shells.',
    background: tokens.glass.background.dark,
    backdropFilter: `blur(${tokens.glass.blur.dark}) saturate(180%)`,
    borderColor: tokens.glass.border.dark,
    textColor: '#F8FAFC',
    mutedColor: '#94A3B8',
    insetHighlight: tokens.glass.highlight.topRim,
    shadow: tokens.glass.shadow.elevated,
  },
  light: {
    variant: 'light',
    label: 'Light Glass',
    description: 'Frosted porcelain white glass for daylight Windows 11 wallpapers.',
    background: tokens.glass.background.light,
    backdropFilter: `blur(${tokens.glass.blur.light}) saturate(180%)`,
    borderColor: tokens.glass.border.light,
    textColor: '#0F172A',
    mutedColor: '#475569',
    insetHighlight: tokens.glass.highlight.lightTopRim,
    shadow: tokens.glass.shadow.ambient,
  },
};

export function buildGlassSurfaceStyle(
  variant: GlassMaterialVariant,
  options?: {
    radius?: GlassRadius;
    elevated?: boolean;
    adaptiveTintHex?: string;
    reflection?: boolean;
  }
): MotionStyle & React.CSSProperties {
  const radiusMap: Record<GlassRadius, number> = {
    sm: 10,
    md: 16,
    lg: 22,
    xl: 28,
    pill: 9999,
  };
  return LiquidGlassEngine.resolve({
    preset: variant,
    borderRadius: radiusMap[options?.radius ?? 'md'],
    shadowIntensity: options?.elevated ? 0.52 : 0.28,
    ...(options?.adaptiveTintHex ? { tint: options.adaptiveTintHex } : {}),
  }).containerStyle;
}
