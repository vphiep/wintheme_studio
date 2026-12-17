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
    ambientIntensity: 0.45,
    blurPercentage: 76,
    gradientIntensity: 0.46,
    saturation: 1.08,
    transitionDurationMs: 1100,
    audioReactiveIntensity: 0.45,
    brightnessBoost: 1.12,
  },
};
