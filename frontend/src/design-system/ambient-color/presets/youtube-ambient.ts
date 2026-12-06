import type { AmbientColorPresetSpec } from '../core/AmbientColorTypes.ts';

/**
 * Inspired by YouTube Ambient Mode: soft expanded background luminance lift,
 * wide Gaussian feathering (76%), and gentle bloom behind content.
 */
export const YOUTUBE_AMBIENT_PRESET: AmbientColorPresetSpec = {
  id: 'youtube-ambient',
  label: 'YouTube Ambient',
  description: 'Soft atmospheric glow with luminous background lift and wide blur diffusion.',
  patch: {
    preset: 'youtube-ambient',
    ambientIntensity: 0.86,
    blurPercentage: 76,
    gradientIntensity: 0.8,
    saturation: 1.18,
    transitionDurationMs: 1100,
    audioReactiveIntensity: 0.55,
    brightnessBoost: 1.18,
  },
};
