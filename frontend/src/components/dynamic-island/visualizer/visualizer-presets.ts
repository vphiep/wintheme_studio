import type { AnimationQuality, LightingPresetId, LightingStudioConfig } from '../../../types/liquidGlass';

export interface QualityProfileSpec {
  id: AnimationQuality;
  label: string;
  orbDetail: number;
  waveSegments: number;
  particleCount: number;
  maxPixelRatio: number;
}

export const QUALITY_PROFILES: Record<AnimationQuality, QualityProfileSpec> = {
  low: {
    id: 'low',
    label: 'Low',
    orbDetail: 8,
    waveSegments: 64,
    particleCount: 140,
    maxPixelRatio: 1.0,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    orbDetail: 14,
    waveSegments: 96,
    particleCount: 280,
    maxPixelRatio: 1.5,
  },
  high: {
    id: 'high',
    label: 'High',
    orbDetail: 24,
    waveSegments: 160,
    particleCount: 520,
    maxPixelRatio: 2.0,
  },
  ultra: {
    id: 'ultra',
    label: 'Ultra',
    orbDetail: 32,
    waveSegments: 220,
    particleCount: 880,
    maxPixelRatio: 2.0,
  },
};

export function recommendQualityProfile(): AnimationQuality {
  if (typeof navigator === 'undefined') return 'balanced';
  const cores = navigator.hardwareConcurrency ?? 4;
  const mem = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
  if (cores >= 12 && mem >= 16) return 'ultra';
  if (cores >= 8 && mem >= 8) return 'high';
  if (cores >= 4) return 'balanced';
  return 'low';
}

export const LIGHTING_PALETTES = [
  { id: 'cyan-teal', label: 'Cyan & Teal', primary: '#38BDF8', secondary: '#14B8A6', accent: '#60A5FA' },
  { id: 'aurora', label: 'Aurora Prism', primary: '#2DD4BF', secondary: '#818CF8', accent: '#38BDF8' },
  { id: 'ocean', label: 'Deep Ocean', primary: '#0EA5E9', secondary: '#2563EB', accent: '#22D3EE' },
  { id: 'velvet', label: 'Blue & Purple', primary: '#60A5FA', secondary: '#A78BFA', accent: '#38BDF8' },
  { id: 'pearl', label: 'Minimal Pearl', primary: '#E2E8F0', secondary: '#94A3B8', accent: '#BAE6FD' },
];

export const LIGHTING_PRESETS: Record<
  Exclude<LightingPresetId, 'custom'>,
  Partial<LightingStudioConfig> & { label: string; description: string }
> = {
  'liquid-energy': {
    label: 'Liquid Energy',
    description: 'Organic 3D Fresnel energy orb with balanced cyan-teal bass response.',
    preset: 'liquid-energy',
    mode: 'orb',
    palette_id: 'cyan-teal',
    primary_color: '#38BDF8',
    secondary_color: '#14B8A6',
    accent_color: '#60A5FA',
    distortion: 0.58,
    glow_intensity: 0.76,
    depth_3d: 0.75,
    particle_density: 0.7,
    audio_reactivity_enabled: true,
  },
  'ocean-flow': {
    label: 'Ocean Flow',
    description: 'Layered translucent light ribbons sculpted by midrange frequencies.',
    preset: 'ocean-flow',
    mode: 'wave',
    palette_id: 'ocean',
    primary_color: '#0EA5E9',
    secondary_color: '#2563EB',
    accent_color: '#22D3EE',
    distortion: 0.5,
    glow_intensity: 0.68,
    depth_3d: 0.8,
    particle_density: 0.65,
    audio_reactivity_enabled: true,
  },
  aurora: {
    label: 'Aurora',
    description: 'Drifting GPU particle currents shimmering on treble transients.',
    preset: 'aurora',
    mode: 'particles',
    palette_id: 'aurora',
    primary_color: '#2DD4BF',
    secondary_color: '#818CF8',
    accent_color: '#38BDF8',
    distortion: 0.62,
    glow_intensity: 0.82,
    depth_3d: 0.85,
    particle_density: 0.85,
    audio_reactivity_enabled: true,
  },
  'minimal-glass': {
    label: 'Minimal Glass',
    description: 'Subtle 3D perspective spectrum bars with understated pearl illumination.',
    preset: 'minimal-glass',
    mode: 'spectrum',
    palette_id: 'pearl',
    primary_color: '#E2E8F0',
    secondary_color: '#94A3B8',
    accent_color: '#BAE6FD',
    distortion: 0.25,
    glow_intensity: 0.42,
    depth_3d: 0.55,
    particle_density: 0.4,
    audio_reactivity_enabled: true,
  },
};

export type LightingPresetKey = Exclude<LightingPresetId, 'custom'>;

/**
 * The lighting patch for applying a preset.
 *
 * A preset is an explicit colour choice, so it switches `color_mode` to `'custom'`: in the
 * adaptive modes the visualizer seeds its colours from the album-art ambient palette and the
 * preset's colours would never show. Users get adaptive colours back by picking another colour
 * mode or re-enabling "sync with ambient" in the Studio. `label`/`description` are display-only.
 */
export function presetPatch(id: LightingPresetKey): Partial<LightingStudioConfig> {
  const { label: _label, description: _description, ...fields } = LIGHTING_PRESETS[id];
  return { ...fields, preset: id, color_mode: 'custom' };
}
