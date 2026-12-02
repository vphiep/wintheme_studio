import type React from 'react';
import type { MotionStyle } from 'framer-motion';
import { tokens, type GlassRadius } from './tokens';
import type { GlassMaterialVariant } from '../types/liquidGlass';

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
    description: 'Default Apple-inspired Liquid Glass card surface with crisp contrast.',
    background: tokens.glass.background.regular,
    backdropFilter: `blur(${tokens.glass.blur.regular}) saturate(180%)`,
    borderColor: tokens.glass.border.dark,
    textColor: '#F8FAFC',
    mutedColor: '#94A3B8',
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
  const mat = GLASS_MATERIALS[variant];
  const radius = tokens.glass.radius[options?.radius ?? 'md'];
  const tintOverlay = options?.adaptiveTintHex
    ? `linear-gradient(160deg, ${options.adaptiveTintHex}14 0%, transparent 58%)`
    : undefined;
  const reflectionLayer = options?.reflection ? tokens.glass.highlight.reflection : undefined;
  const bgImages = [reflectionLayer, tintOverlay].filter(Boolean).join(', ');

  return {
    backgroundColor: mat.background,
    backgroundImage: bgImages || undefined,
    backdropFilter: mat.backdropFilter,
    WebkitBackdropFilter: mat.backdropFilter,
    borderColor: mat.borderColor,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderRadius: radius,
    color: mat.textColor,
    boxShadow: `${options?.elevated ? tokens.glass.shadow.elevated : mat.shadow}, ${mat.insetHighlight}`,
  };
}
