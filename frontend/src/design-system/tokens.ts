/**
 * Centralized Liquid Glass & Motion Design Tokens.
 * Every glass surface and animated component consumes these tokens.
 */
export const tokens = {
  glass: {
    background: {
      ultraThin: 'rgba(255, 255, 255, 0.04)',
      thin: 'rgba(255, 255, 255, 0.07)',
      regular: 'rgba(18, 24, 36, 0.62)',
      thick: 'rgba(14, 19, 30, 0.80)',
      dark: 'rgba(10, 13, 20, 0.78)',
      light: 'rgba(244, 248, 255, 0.74)',
    },
    blur: {
      ultraThin: '14px',
      thin: '20px',
      regular: '26px',
      thick: '36px',
      dark: '28px',
      light: '28px',
    },
    opacity: {
      ultraThin: 0.45,
      thin: 0.62,
      regular: 0.74,
      thick: 0.88,
      dark: 0.82,
      light: 0.78,
    },
    border: {
      dark: 'rgba(255, 255, 255, 0.14)',
      subtle: 'rgba(255, 255, 255, 0.09)',
      light: 'rgba(15, 23, 42, 0.12)',
      specular: 'rgba(255, 255, 255, 0.24)',
    },
    shadow: {
      ambient: '0 12px 36px -8px rgba(0, 0, 0, 0.52)',
      elevated: '0 24px 60px -12px rgba(0, 0, 0, 0.68)',
      island: '0 18px 46px -8px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(255, 255, 255, 0.14)',
    },
    highlight: {
      topRim: 'inset 0 1px 0 0 rgba(255, 255, 255, 0.22)',
      lightTopRim: 'inset 0 1px 0 0 rgba(255, 255, 255, 0.75)',
      reflection:
        'linear-gradient(135deg, rgba(255, 255, 255, 0.12) 0%, rgba(255, 255, 255, 0.02) 42%, transparent 72%)',
    },
    radius: {
      sm: '10px',
      md: '16px',
      lg: '22px',
      xl: '28px',
      pill: '9999px',
    },
  },
  motion: {
    duration: {
      instant: 0.12,
      fast: 0.18,
      normal: 0.28,
      slow: 0.42,
    },
    easing: {
      standard: [0.22, 1, 0.36, 1] as const,
      decelerate: [0, 0, 0.2, 1] as const,
      accelerate: [0.4, 0, 1, 1] as const,
    },
    spring: {
      snappy: { type: 'spring' as const, stiffness: 460, damping: 34, mass: 0.85 },
      fluid: { type: 'spring' as const, stiffness: 340, damping: 28, mass: 0.95 },
      island: { type: 'spring' as const, stiffness: 380, damping: 30, mass: 0.9 },
      gentle: { type: 'spring' as const, stiffness: 240, damping: 26, mass: 1 },
    },
  },
} as const;

export type GlassRadius = keyof typeof tokens.glass.radius;
