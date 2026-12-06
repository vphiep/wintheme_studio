import type { AmbientColorPresetSpec } from '../core/AmbientColorTypes.ts';

/**
 * Balanced Liquid Glass adaptation: restrained translucent aura preserving specular
 * glass rims, optical depth, and crisp dark/light typography.
 */
export const LIQUID_GLASS_AMBIENT_PRESET: AmbientColorPresetSpec = {
  id: 'liquid-glass-ambient',
  label: 'Liquid Glass Ambient',
  description: 'Balanced translucent aura engineered for Liquid Glass edge highlights and clarity.',
  patch: {
    preset: 'liquid-glass-ambient',
    ambientIntensity: 0.74,
    blurPercentage: 76,
    gradientIntensity: 0.7,
    saturation: 1.1,
    transitionDurationMs: 1100,
    audioReactiveIntensity: 0.65,
    brightnessBoost: 1.0,
  },
};

export const MINIMAL_AMBIENT_PRESET: AmbientColorPresetSpec = {
  id: 'minimal-ambient',
  label: 'Minimal Ambient',
  description: 'Ultra-subtle ambient tint for distraction-free focus over any wallpaper.',
  patch: {
    preset: 'minimal-ambient',
    ambientIntensity: 0.42,
    blurPercentage: 76,
    gradientIntensity: 0.45,
    saturation: 0.92,
    transitionDurationMs: 1100,
    audioReactiveIntensity: 0.3,
    brightnessBoost: 0.96,
  },
};
