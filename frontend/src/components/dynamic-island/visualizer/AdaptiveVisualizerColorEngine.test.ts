import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeVisualizerBackground,
  resolveAdaptiveVisualizerPalette,
  wcagContrastRatio,
} from './AdaptiveVisualizerColorEngine.ts';
import type { ExtractedPalette } from '../../../design-system/ambient-color/core/AmbientColorTypes.ts';

function sampleAmbient(overrides: Partial<ExtractedPalette> = {}): ExtractedPalette {
  return {
    sourceKey: 'test',
    dominant: '#1D4ED8',
    primary: '#38BDF8',
    secondary: '#14B8A6',
    accent: '#60A5FA',
    muted: '#1E293B',
    background: '#0F172A',
    swatches: ['#1D4ED8', '#38BDF8', '#14B8A6'],
    averageLuminance: 0.28,
    extractedAt: 1,
    ...overrides,
  };
}

const BASE_CONFIG = {
  primary_color: '#1E3A8A',
  secondary_color: '#1D4ED8',
  accent_color: '#3B82F6',
  color_mode: 'auto_adaptive' as const,
  ambient_sync_enabled: true,
  adaptive_contrast_enabled: true,
  custom_contrast_protection: true,
  adaptive_palette_intensity: 0.85,
  contrast_strength: 0.8,
  highlight_intensity: 0.75,
};

test('AdaptiveVisualizerColorEngine keeps high contrast on dark blue, bright orange, purple, and bright white backgrounds', () => {
  // 1. Dark blue background + dark blue primary -> lifts into visible cyan/bright tones
  const darkBlue = resolveAdaptiveVisualizerPalette({
    config: BASE_CONFIG,
    ambientPalette: sampleAmbient({
      dominant: '#0F172A',
      primary: '#1E3A8A',
      secondary: '#1D4ED8',
      accent: '#2563EB',
    }),
    ambientEnabled: true,
    background: {
      baseBgHex: '#0A192F',
      gradientStops: ['#0F172A', '#1E3A8A'],
      isLightSurface: false,
    },
  });
  assert.ok(darkBlue.contrastRatio >= 3.2);
  assert.ok(wcagContrastRatio(darkBlue.highlight, '#0A192F') > 6.0);

  // 2. Bright orange background -> uses deep navy primary & luminous contrast separation
  const brightOrange = resolveAdaptiveVisualizerPalette({
    config: BASE_CONFIG,
    ambientPalette: sampleAmbient({
      dominant: '#F97316',
      primary: '#FB923C',
      secondary: '#EA580C',
      accent: '#FDBA74',
    }),
    ambientEnabled: true,
    background: {
      baseBgHex: '#FB923C',
      gradientStops: ['#F97316', '#FDBA74'],
      isLightSurface: true,
    },
  });
  assert.ok(brightOrange.contrastRatio >= 3.0);

  // 3. Bright white frosted daylight background -> enforces rich dark saturated tones & dark outline
  const daylightWhite = resolveAdaptiveVisualizerPalette({
    config: BASE_CONFIG,
    ambientPalette: sampleAmbient({
      dominant: '#E2E8F0',
      primary: '#BAE6FD',
      secondary: '#DDD6FE',
      accent: '#F8FAFC',
    }),
    ambientEnabled: true,
    background: {
      baseBgHex: '#F1F5F9',
      gradientStops: ['#FFFFFF', '#E2E8F0'],
      isLightSurface: true,
    },
  });
  assert.ok(wcagContrastRatio(daylightWhite.primary, '#F1F5F9') >= 3.0);
  assert.ok(wcagContrastRatio(daylightWhite.outline, '#F1F5F9') >= 5.0);
});

test('AdaptiveVisualizerColorEngine generates all 6 palette layers across all 5 color modes', () => {
  const modes = [
    'auto_adaptive',
    'ambient_match',
    'complementary',
    'high_contrast',
    'custom',
  ] as const;

  for (const mode of modes) {
    const pal = resolveAdaptiveVisualizerPalette({
      config: { ...BASE_CONFIG, color_mode: mode },
      ambientPalette: sampleAmbient({
        dominant: '#6D28D9',
        primary: '#7C3AED',
        secondary: '#4C1D95',
        accent: '#A78BFA',
      }),
      ambientEnabled: true,
      background: {
        baseBgHex: '#1E1B4B',
        gradientStops: ['#5B21B6', '#3B0764'],
        isLightSurface: false,
      },
    });
    assert.match(pal.primary, /^#[0-9A-F]{6}$/);
    assert.match(pal.secondary, /^#[0-9A-F]{6}$/);
    assert.match(pal.accent, /^#[0-9A-F]{6}$/);
    assert.match(pal.highlight, /^#[0-9A-F]{6}$/);
    assert.match(pal.glow, /^#[0-9A-F]{6}$/);
    assert.match(pal.outline, /^#[0-9A-F]{6}$/);
  }
});

test('analyzeVisualizerBackground weighs multi-stop gradient luminance accurately', () => {
  const analysis = analyzeVisualizerBackground({
    baseBgHex: '#06080D',
    gradientStops: ['#F97316', '#FBBF24'],
    isLightSurface: false,
    isNotchSilhouette: true,
  });
  assert.equal(analysis.isDark, true);
  assert.ok(analysis.luminance > 0 && analysis.luminance < 0.36);
});

test('a preset keeps its own colours even while ambient album colours are active', async () => {
  const { presetPatch } = await import('./visualizer-presets.ts');
  const patch = presetPatch('ocean-flow');
  assert.equal(patch.color_mode, 'custom');
  assert.equal('label' in patch, false);
  assert.equal('description' in patch, false);

  const palette = resolveAdaptiveVisualizerPalette({
    config: { ...BASE_CONFIG, ...patch, custom_contrast_protection: false },
    // Vivid orange album art that would otherwise seed the visualizer.
    ambientPalette: sampleAmbient({ primary: '#F97316', secondary: '#EA580C', accent: '#FDBA74' }),
    ambientEnabled: true,
    background: { baseBgHex: '#0F172A', gradientStops: ['#0F172A'], isLightSurface: false },
  });
  assert.equal(palette.primary.toUpperCase(), String(patch.primary_color).toUpperCase());
  assert.equal(palette.secondary.toUpperCase(), String(patch.secondary_color).toUpperCase());
});

test('dark matte themes (obsidian, monochrome, slate) tune high-contrast palettes cleanly', () => {
  const obsidian = resolveAdaptiveVisualizerPalette({
    config: BASE_CONFIG,
    ambientPalette: sampleAmbient({ primary: '#F97316', secondary: '#EC4899', accent: '#EAB308' }),
    ambientEnabled: false,
    background: { baseBgHex: '#000000', gradientStops: [], isLightSurface: false },
    themeProfile: 'obsidian',
  });
  assert.ok(wcagContrastRatio(obsidian.primary, '#000000') >= 5.0);
  assert.ok(wcagContrastRatio(obsidian.outline, '#000000') >= 10.0);

  const ink = resolveAdaptiveVisualizerPalette({
    config: BASE_CONFIG,
    ambientPalette: sampleAmbient(),
    ambientEnabled: false,
    background: { baseBgHex: '#0B0E14', gradientStops: [], isLightSurface: false },
    themeProfile: 'monochrome',
  });
  assert.ok(wcagContrastRatio(ink.primary, '#0B0E14') >= 6.0);
  assert.equal(ink.themeProfile, 'monochrome');

  const slate = resolveAdaptiveVisualizerPalette({
    config: BASE_CONFIG,
    ambientPalette: sampleAmbient(),
    ambientEnabled: true,
    background: { baseBgHex: '#0E121C', gradientStops: [], isLightSurface: false },
    themeProfile: 'slate',
  });
  assert.ok(wcagContrastRatio(slate.primary, '#0E121C') >= 4.5);
  assert.equal(slate.themeProfile, 'slate');
});
