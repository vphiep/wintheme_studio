import type { AmbientColorPresetSpec } from '../core/AmbientColorTypes.ts';

/**
 * Inspired by Apple Music artwork-driven backgrounds: rich saturated color washes,
 * smooth multi-stop organic gradients, and lush 1100ms album transitions.
 */
export const APPLE_MUSIC_AMBIENT_PRESET: AmbientColorPresetSpec = {
  id: 'apple-music-ambient',
  label: 'Apple Music Ambient',
  description: 'Deep album artwork color washes with rich gradient depth and smooth fades.',
  patch: {
    preset: 'apple-music-ambient',
    ambientIntensity: 0.45,
    blurPercentage: 76,
    gradientIntensity: 0.5,
    saturation: 1.12,
    transitionDurationMs: 1100,
    audioReactiveIntensity: 0.55,
    brightnessBoost: 1.04,
  },
};
