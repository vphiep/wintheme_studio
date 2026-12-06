export type AmbientModePreset =
  | 'youtube-ambient'
  | 'apple-music-ambient'
  | 'liquid-glass-ambient'
  | 'minimal-ambient'
  | 'custom';

export type AmbientQualityProfile = 'low' | 'balanced' | 'high';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface HslColor {
  h: number; // 0 .. 360
  s: number; // 0 .. 1
  l: number; // 0 .. 1
}

export interface ExtractedPalette {
  sourceKey: string;
  dominant: string;
  primary: string;
  secondary: string;
  accent: string;
  muted: string;
  background: string;
  swatches: string[];
  averageLuminance: number;
  extractedAt: number;
  isFallback?: boolean;
}

export interface AmbientColorConfig {
  enabled: boolean;
  autoExtract: boolean;
  preset: AmbientModePreset;
  paletteSize: number; // 3 .. 5
  ambientIntensity: number; // 0.0 .. 1.0
  blurPercentage: number; // 0 .. 100 (default 76%)
  gradientIntensity: number; // 0.0 .. 1.0
  saturation: number; // 0.5 .. 1.6
  transitionDurationMs: number; // default 1100
  audioReactiveIntensity: number; // 0.0 .. 1.0
  brightnessBoost: number; // e.g. 1.0 default, >1 for YouTube Ambient
  quality: AmbientQualityProfile;
  manualColors: {
    primary: string;
    secondary: string;
    accent: string;
  };
}

export interface AmbientColorPresetSpec {
  id: Exclude<AmbientModePreset, 'custom'>;
  label: string;
  description: string;
  patch: Partial<AmbientColorConfig>;
}

export interface AmbientAudioLevels {
  bass: number;
  rms: number;
  treble: number;
  beat: number;
  playing: boolean;
}

export interface ResolvedAmbientVisuals {
  enabled: boolean;
  isLightSurface: boolean;
  palette: ExtractedPalette;
  blurPx: number;
  opacity: number;
  gradientOpacity: number;
  glowOpacity: number;
  brightnessFactor: number;
  saturationFactor: number;
  scrimOpacity: number;
  ambientBackgroundGradient: string;
  radialSpotlightsGradient: string;
}

export interface SampledPixel {
  r: number;
  g: number;
  b: number;
  weight: number;
}
