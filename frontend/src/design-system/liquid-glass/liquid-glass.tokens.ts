import type { GlassMaterialVariant } from '../../types/liquidGlass';

export interface LiquidGlassVariantTokens {
  id: GlassMaterialVariant;
  label: string;
  blurPx: number;
  saturationPct: number;
  brightness: number;
  baseTintDark: string;
  baseTintLight: string;
  gradientDark: string;
  gradientLight: string;
  borderDark: string;
  borderLight: string;
  innerHighlightDark: string;
  innerHighlightLight: string;
  ambientShadowDark: string;
  ambientShadowLight: string;
}

export const LIQUID_GLASS_VARIANTS: Record<GlassMaterialVariant, LiquidGlassVariantTokens> = {
  clear: {
    id: 'clear',
    label: 'Clear',
    blurPx: 14,
    saturationPct: 172,
    brightness: 1.06,
    baseTintDark: 'rgba(12, 18, 30, 0.08)',
    baseTintLight: 'rgba(255, 255, 255, 0.14)',
    gradientDark:
      'linear-gradient(145deg, rgba(255,255,255,0.16), rgba(255,255,255,0.015) 45%, rgba(255,255,255,0.08))',
    gradientLight:
      'linear-gradient(145deg, rgba(255,255,255,0.38), rgba(255,255,255,0.08) 45%, rgba(255,255,255,0.22))',
    borderDark: 'rgba(255, 255, 255, 0.24)',
    borderLight: 'rgba(255, 255, 255, 0.62)',
    innerHighlightDark: 'inset 0 1px 1px rgba(255,255,255,0.28), inset 0 -1px 1px rgba(255,255,255,0.08)',
    innerHighlightLight: 'inset 0 1px 1px rgba(255,255,255,0.82), inset 0 -1px 1px rgba(255,255,255,0.24)',
    ambientShadowDark: 'none',
    ambientShadowLight: 'none',
  },
  'ultra-thin': {
    id: 'ultra-thin',
    label: 'UltraThin',
    blurPx: 20,
    saturationPct: 165,
    brightness: 1.05,
    baseTintDark: 'rgba(15, 23, 38, 0.14)',
    baseTintLight: 'rgba(255, 255, 255, 0.22)',
    gradientDark:
      'linear-gradient(145deg, rgba(255,255,255,0.14), rgba(255,255,255,0.03) 45%, rgba(255,255,255,0.07))',
    gradientLight:
      'linear-gradient(145deg, rgba(255,255,255,0.44), rgba(255,255,255,0.16) 45%, rgba(255,255,255,0.28))',
    borderDark: 'rgba(255, 255, 255, 0.16)',
    borderLight: 'rgba(255, 255, 255, 0.56)',
    innerHighlightDark: 'inset 0 1px 1px rgba(255,255,255,0.20), inset 0 -1px 1px rgba(255,255,255,0.04)',
    innerHighlightLight: 'inset 0 1px 1px rgba(255,255,255,0.72), inset 0 -1px 1px rgba(255,255,255,0.18)',
    ambientShadowDark: '0 8px 28px rgba(0, 0, 0, 0.16)',
    ambientShadowLight: '0 8px 28px rgba(15, 23, 42, 0.10)',
  },
  thin: {
    id: 'thin',
    label: 'Thin',
    blurPx: 26,
    saturationPct: 175,
    brightness: 1.07,
    baseTintDark: 'rgba(15, 23, 38, 0.20)',
    baseTintLight: 'rgba(255, 255, 255, 0.28)',
    gradientDark:
      'linear-gradient(145deg, rgba(255,255,255,0.16), rgba(255,255,255,0.04) 45%, rgba(255,255,255,0.08))',
    gradientLight:
      'linear-gradient(145deg, rgba(255,255,255,0.50), rgba(255,255,255,0.20) 45%, rgba(255,255,255,0.32))',
    borderDark: 'rgba(255, 255, 255, 0.19)',
    borderLight: 'rgba(255, 255, 255, 0.62)',
    innerHighlightDark: 'inset 0 1px 1px rgba(255,255,255,0.22), inset 0 -1px 1px rgba(255,255,255,0.05)',
    innerHighlightLight: 'inset 0 1px 1px rgba(255,255,255,0.78), inset 0 -1px 1px rgba(255,255,255,0.22)',
    ambientShadowDark: '0 10px 32px rgba(0, 0, 0, 0.20)',
    ambientShadowLight: '0 10px 32px rgba(15, 23, 42, 0.12)',
  },
  regular: {
    id: 'regular',
    label: 'Regular',
    blurPx: 28,
    saturationPct: 184,
    brightness: 1.06,
    baseTintDark: 'rgba(15, 23, 38, 0.24)',
    baseTintLight: 'rgba(248, 250, 252, 0.32)',
    gradientDark:
      'linear-gradient(145deg, rgba(255,255,255,0.18), rgba(255,255,255,0.045) 45%, rgba(255,255,255,0.09))',
    gradientLight:
      'linear-gradient(145deg, rgba(255,255,255,0.56), rgba(255,255,255,0.24) 45%, rgba(255,255,255,0.36))',
    borderDark: 'rgba(255, 255, 255, 0.22)',
    borderLight: 'rgba(255, 255, 255, 0.68)',
    innerHighlightDark: 'inset 0 1px 1px rgba(255,255,255,0.25), inset 0 -1px 1px rgba(255,255,255,0.05)',
    innerHighlightLight: 'inset 0 1px 1px rgba(255,255,255,0.82), inset 0 -1px 1px rgba(255,255,255,0.24)',
    ambientShadowDark: '0 12px 36px rgba(0, 0, 0, 0.20)',
    ambientShadowLight: '0 12px 36px rgba(15, 23, 42, 0.12)',
  },
  frosted: {
    id: 'frosted',
    label: 'Frosted',
    blurPx: 40,
    saturationPct: 168,
    brightness: 1.06,
    baseTintDark: 'rgba(24, 34, 52, 0.34)',
    baseTintLight: 'rgba(248, 250, 252, 0.44)',
    gradientDark:
      'linear-gradient(145deg, rgba(255,255,255,0.16), rgba(255,255,255,0.05) 45%, rgba(255,255,255,0.09))',
    gradientLight:
      'linear-gradient(145deg, rgba(255,255,255,0.60), rgba(255,255,255,0.28) 45%, rgba(255,255,255,0.40))',
    borderDark: 'rgba(255, 255, 255, 0.24)',
    borderLight: 'rgba(255, 255, 255, 0.72)',
    innerHighlightDark: 'inset 0 1px 1px rgba(255,255,255,0.24), inset 0 -1px 1px rgba(255,255,255,0.06)',
    innerHighlightLight: 'inset 0 1px 1px rgba(255,255,255,0.84), inset 0 -1px 1px rgba(255,255,255,0.24)',
    ambientShadowDark: '0 14px 40px rgba(0, 0, 0, 0.24)',
    ambientShadowLight: '0 14px 40px rgba(15, 23, 42, 0.14)',
  },
  tinted: {
    id: 'tinted',
    label: 'Tinted',
    blurPx: 28,
    saturationPct: 192,
    brightness: 1.06,
    baseTintDark: 'rgba(56, 189, 248, 0.20)',
    baseTintLight: 'rgba(56, 189, 248, 0.22)',
    gradientDark:
      'linear-gradient(145deg, rgba(255,255,255,0.20), rgba(56,189,248,0.08) 45%, rgba(255,255,255,0.10))',
    gradientLight:
      'linear-gradient(145deg, rgba(255,255,255,0.52), rgba(56,189,248,0.12) 45%, rgba(255,255,255,0.32))',
    borderDark: 'rgba(255, 255, 255, 0.26)',
    borderLight: 'rgba(255, 255, 255, 0.68)',
    innerHighlightDark: 'inset 0 1px 1px rgba(255,255,255,0.26), inset 0 -1px 1px rgba(255,255,255,0.08)',
    innerHighlightLight: 'inset 0 1px 1px rgba(255,255,255,0.80), inset 0 -1px 1px rgba(255,255,255,0.24)',
    ambientShadowDark: '0 12px 36px rgba(0, 0, 0, 0.22)',
    ambientShadowLight: '0 12px 36px rgba(15, 23, 42, 0.12)',
  },
  thick: {
    id: 'thick',
    label: 'Thick',
    blurPx: 42,
    saturationPct: 190,
    brightness: 1.06,
    baseTintDark: 'rgba(13, 19, 32, 0.48)',
    baseTintLight: 'rgba(248, 250, 252, 0.56)',
    gradientDark:
      'linear-gradient(145deg, rgba(255,255,255,0.20), rgba(255,255,255,0.06) 45%, rgba(255,255,255,0.11))',
    gradientLight:
      'linear-gradient(145deg, rgba(255,255,255,0.64), rgba(255,255,255,0.32) 45%, rgba(255,255,255,0.44))',
    borderDark: 'rgba(255, 255, 255, 0.26)',
    borderLight: 'rgba(255, 255, 255, 0.76)',
    innerHighlightDark: 'inset 0 1px 1px rgba(255,255,255,0.28), inset 0 -1px 1px rgba(255,255,255,0.08)',
    innerHighlightLight: 'inset 0 1px 1px rgba(255,255,255,0.88), inset 0 -1px 1px rgba(255,255,255,0.28)',
    ambientShadowDark: '0 18px 48px rgba(0, 0, 0, 0.34)',
    ambientShadowLight: '0 18px 48px rgba(15, 23, 42, 0.18)',
  },
  dark: {
    id: 'dark',
    label: 'Dark',
    blurPx: 36,
    saturationPct: 185,
    brightness: 1.06,
    baseTintDark: 'rgba(12, 18, 30, 0.32)',
    baseTintLight: 'rgba(15, 23, 38, 0.36)',
    gradientDark:
      'linear-gradient(145deg, rgba(255,255,255,0.18), rgba(255,255,255,0.045) 45%, rgba(255,255,255,0.09))',
    gradientLight:
      'linear-gradient(145deg, rgba(255,255,255,0.18), rgba(255,255,255,0.045) 45%, rgba(255,255,255,0.09))',
    borderDark: 'rgba(255, 255, 255, 0.22)',
    borderLight: 'rgba(255, 255, 255, 0.24)',
    innerHighlightDark: 'inset 0 1px 1px rgba(255,255,255,0.25), inset 0 -1px 1px rgba(255,255,255,0.05)',
    innerHighlightLight: 'inset 0 1px 1px rgba(255,255,255,0.25), inset 0 -1px 1px rgba(255,255,255,0.05)',
    ambientShadowDark: '0 14px 44px rgba(0, 0, 0, 0.28)',
    ambientShadowLight: '0 14px 44px rgba(0, 0, 0, 0.22)',
  },
  light: {
    id: 'light',
    label: 'Light',
    blurPx: 34,
    saturationPct: 180,
    brightness: 1.1,
    baseTintDark: 'rgba(241, 245, 249, 0.30)',
    baseTintLight: 'rgba(255, 255, 255, 0.42)',
    gradientDark:
      'linear-gradient(145deg, rgba(255,255,255,0.52), rgba(255,255,255,0.22) 45%, rgba(255,255,255,0.34))',
    gradientLight:
      'linear-gradient(145deg, rgba(255,255,255,0.62), rgba(255,255,255,0.26) 45%, rgba(255,255,255,0.40))',
    borderDark: 'rgba(255, 255, 255, 0.62)',
    borderLight: 'rgba(255, 255, 255, 0.76)',
    innerHighlightDark: 'inset 0 1px 1px rgba(255,255,255,0.82), inset 0 -1px 1px rgba(255,255,255,0.22)',
    innerHighlightLight: 'inset 0 1px 1px rgba(255,255,255,0.88), inset 0 -1px 1px rgba(255,255,255,0.26)',
    ambientShadowDark: '0 12px 36px rgba(15, 23, 42, 0.18)',
    ambientShadowLight: '0 12px 36px rgba(15, 23, 42, 0.12)',
  },
};
