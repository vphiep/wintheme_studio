import * as THREE from 'three';
import type { LightingStudioConfig } from '../../../types/liquidGlass';
import type { AdaptiveVisualizerPalette } from './AdaptiveVisualizerColorEngine';
import {
  AURORA_FRAGMENT_SHADER,
  AURORA_VERTEX_SHADER,
  DUO_FRAGMENT_SHADER,
  ORB_FRAGMENT_SHADER,
  ORB_VERTEX_SHADER,
  PARTICLE_FRAGMENT_SHADER,
  PARTICLE_VERTEX_SHADER,
  SILK_WAVE_FRAGMENT_SHADER,
  WAVE_FRAGMENT_SHADER,
  WAVE_VERTEX_SHADER,
} from './visualizer-shaders';

export interface PaletteColorSlots {
  primary: THREE.Color;
  secondary: THREE.Color;
  accent: THREE.Color;
  highlight: THREE.Color;
  glow: THREE.Color;
  outline: THREE.Color;
}

export function createDefaultAdaptivePalette(cfg: LightingStudioConfig): AdaptiveVisualizerPalette {
  return {
    primary: cfg.primary_color,
    secondary: cfg.secondary_color,
    accent: cfg.accent_color,
    highlight: '#F8FAFC',
    glow: cfg.accent_color,
    outline: '#E2E8F0',
    backgroundLuminance: 0.08,
    contrastRatio: 5.0,
  };
}

function createSharedAudioColorUniforms(
  cfg: LightingStudioConfig,
  palette: AdaptiveVisualizerPalette,
  waveformRef: Float32Array,
  spectrumRef: Float32Array
) {
  return {
    uWaveform: { value: waveformRef },
    uSpectrum: { value: spectrumRef },
    uTime: { value: 0 },
    uSubBass: { value: 0 },
    uBass: { value: 0 },
    uMid: { value: 0 },
    uHighMid: { value: 0 },
    uTreble: { value: 0 },
    uAmplitude: { value: 0 },
    uPeak: { value: 0 },
    uBeat: { value: 0 },
    uTransient: { value: 0 },
    uEnergy: { value: 0 },
    uDistortion: { value: cfg.distortion },
    uGlow: { value: cfg.glow_intensity },
    uHighlightIntensity: { value: cfg.highlight_intensity ?? 0.75 },
    uContrastStrength: { value: cfg.contrast_strength ?? 0.78 },
    uPrimary: { value: new THREE.Color(palette.primary) },
    uSecondary: { value: new THREE.Color(palette.secondary) },
    uAccent: { value: new THREE.Color(palette.accent) },
    uHighlight: { value: new THREE.Color(palette.highlight) },
    uGlowColor: { value: new THREE.Color(palette.glow) },
    uOutline: { value: new THREE.Color(palette.outline) },
  };
}

export function createOrbMaterial(
  cfg: LightingStudioConfig,
  palette: AdaptiveVisualizerPalette,
  waveformRef: Float32Array,
  spectrumRef: Float32Array
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: palette.backgroundLuminance >= 0.48 ? THREE.NormalBlending : THREE.AdditiveBlending,
    uniforms: createSharedAudioColorUniforms(cfg, palette, waveformRef, spectrumRef),
    vertexShader: ORB_VERTEX_SHADER,
    fragmentShader: ORB_FRAGMENT_SHADER,
  });
}

export function createWaveMaterial(
  cfg: LightingStudioConfig,
  palette: AdaptiveVisualizerPalette,
  layerOffset: number,
  waveformRef: Float32Array,
  spectrumRef: Float32Array
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: palette.backgroundLuminance >= 0.48 ? THREE.NormalBlending : THREE.AdditiveBlending,
    uniforms: {
      ...createSharedAudioColorUniforms(cfg, palette, waveformRef, spectrumRef),
      uLayerOffset: { value: layerOffset },
    },
    vertexShader: WAVE_VERTEX_SHADER,
    fragmentShader: WAVE_FRAGMENT_SHADER,
  });
}

export function createParticleMaterial(
  cfg: LightingStudioConfig,
  palette: AdaptiveVisualizerPalette,
  pixelRatio: number,
  waveformRef: Float32Array,
  spectrumRef: Float32Array
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: palette.backgroundLuminance >= 0.48 ? THREE.NormalBlending : THREE.AdditiveBlending,
    uniforms: {
      ...createSharedAudioColorUniforms(cfg, palette, waveformRef, spectrumRef),
      uDepth: { value: cfg.depth_3d },
      uPixelRatio: { value: pixelRatio },
      uViewHeight: { value: 300 },
    },
    vertexShader: PARTICLE_VERTEX_SHADER,
    fragmentShader: PARTICLE_FRAGMENT_SHADER,
  });
}

export function createAuroraMaterial(
  cfg: LightingStudioConfig,
  palette: AdaptiveVisualizerPalette,
  waveformRef: Float32Array,
  spectrumRef: Float32Array
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      ...createSharedAudioColorUniforms(cfg, palette, waveformRef, spectrumRef),
      uAspect: { value: 2.2 },
    },
    vertexShader: AURORA_VERTEX_SHADER,
    fragmentShader: AURORA_FRAGMENT_SHADER,
  });
}

export function createDuoMaterial(
  cfg: LightingStudioConfig,
  palette: AdaptiveVisualizerPalette,
  waveformRef: Float32Array,
  spectrumRef: Float32Array
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      ...createSharedAudioColorUniforms(cfg, palette, waveformRef, spectrumRef),
      uPause: { value: 1 },
      uAspect: { value: 2.2 },
    },
    vertexShader: AURORA_VERTEX_SHADER,
    fragmentShader: DUO_FRAGMENT_SHADER,
  });
}

export function resolveSilkWavePaletteMix(profile?: AdaptiveVisualizerPalette['themeProfile']): number {
  if (profile === 'monochrome' || profile === 'obsidian') return 0.9;
  if (profile === 'slate') return 0.78;
  return 0.45;
}

export function createSilkWaveMaterial(
  cfg: LightingStudioConfig,
  palette: AdaptiveVisualizerPalette,
  waveformRef: Float32Array,
  spectrumRef: Float32Array
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      ...createSharedAudioColorUniforms(cfg, palette, waveformRef, spectrumRef),
      uAspect: { value: 2.2 },
      uFlow: { value: 0 },
      uPaletteMix: { value: resolveSilkWavePaletteMix(palette.themeProfile) },
      uIsLight: { value: palette.backgroundLuminance >= 0.48 ? 1.0 : 0.0 },
    },
    // The only object in the scene, drawn over a cleared target: writing colour + alpha
    // straight through matches the non-premultiplied canvas and avoids dark fringes.
    blending: THREE.NoBlending,
    vertexShader: AURORA_VERTEX_SHADER,
    fragmentShader: SILK_WAVE_FRAGMENT_SHADER,
  });
}
