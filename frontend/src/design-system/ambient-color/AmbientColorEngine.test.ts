import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AMBIENT_COLOR_PRESETS,
  AmbientColorEngine,
  DEFAULT_AMBIENT_COLOR_CONFIG,
  validateAmbientColorConfig,
} from './core/AmbientColorEngine.ts';
import {
  extractPaletteFromSampledPixels,
  PaletteCache,
} from './extraction/PaletteExtractor.ts';
import { sampleImageDataRgba } from './extraction/ImageSampling.ts';
import { interpolatePalette } from './processing/ColorTransition.ts';

test('default AmbientColorConfig uses 1100ms transition and 76% background blur', () => {
  assert.equal(DEFAULT_AMBIENT_COLOR_CONFIG.transitionDurationMs, 1100);
  assert.equal(DEFAULT_AMBIENT_COLOR_CONFIG.blurPercentage, 76);
  assert.equal(DEFAULT_AMBIENT_COLOR_CONFIG.enabled, true);
  assert.equal(DEFAULT_AMBIENT_COLOR_CONFIG.autoExtract, true);
});

test('YouTube Ambient preset triggers an upward brightness change relative to Liquid Glass Ambient', () => {
  const palette = extractPaletteFromSampledPixels(
    [
      { r: 220, g: 85, b: 40, weight: 1.4 },
      { r: 40, g: 130, b: 220, weight: 1.0 },
      { r: 190, g: 50, b: 140, weight: 0.9 },
    ],
    'track-1'
  );

  const liquidGlassVisuals = AmbientColorEngine.resolveVisuals({
    config: validateAmbientColorConfig(
      AMBIENT_COLOR_PRESETS['liquid-glass-ambient'].patch
    ),
    palette,
    isLightSurface: false,
  });

  const youtubeVisuals = AmbientColorEngine.resolveVisuals({
    config: validateAmbientColorConfig(
      AMBIENT_COLOR_PRESETS['youtube-ambient'].patch
    ),
    palette,
    isLightSurface: false,
  });

  assert.ok(
    youtubeVisuals.brightnessFactor > liquidGlassVisuals.brightnessFactor,
    `Expected YouTube brightness (${youtubeVisuals.brightnessFactor}) > Liquid Glass (${liquidGlassVisuals.brightnessFactor})`
  );
  assert.ok(youtubeVisuals.blurPx > 0);
});

test('image sampling ignores transparent pixels and extracts real multi-color artwork palette', () => {
  // 4x1 RGBA buffer: transparent pixel, pure black, sunset orange, deep ocean blue
  const rgba = new Uint8ClampedArray([
    255, 0, 255, 20, // transparent (ignored)
    0, 0, 0, 255, // near black
    240, 110, 40, 255, // sunset orange
    30, 140, 230, 255, // ocean blue
  ]);
  const samples = sampleImageDataRgba(rgba, 1);
  assert.equal(samples.length, 2);

  const palette = extractPaletteFromSampledPixels(samples, 'rgba-track', {
    paletteSize: 4,
    isLightSurface: false,
  });

  assert.equal(palette.swatches.length, 4);
  assert.match(palette.dominant, /^#[0-9A-F]{6}$/);
  assert.match(palette.primary, /^#[0-9A-F]{6}$/);
  assert.match(palette.secondary, /^#[0-9A-F]{6}$/);
  assert.match(palette.accent, /^#[0-9A-F]{6}$/);
  assert.match(palette.muted, /^#[0-9A-F]{6}$/);
  assert.match(palette.background, /^#[0-9A-F]{6}$/);
});

test('100% intensity with peak beat enforces safe contrast headroom without whiteout clipping', () => {
  const brightPalette = extractPaletteFromSampledPixels(
    [{ r: 245, g: 240, b: 180, weight: 1.5 }],
    'bright-art',
    { isLightSurface: false }
  );

  const maxVisuals = AmbientColorEngine.resolveVisuals({
    config: {
      ...DEFAULT_AMBIENT_COLOR_CONFIG,
      ambientIntensity: 1.0,
      gradientIntensity: 1.0,
      audioReactiveIntensity: 1.0,
    },
    palette: brightPalette,
    isLightSurface: false,
    audio: { bass: 1.0, rms: 1.0, treble: 1.0, beat: 1.0, playing: true },
  });

  assert.ok(maxVisuals.opacity <= 0.66);
  assert.ok(maxVisuals.gradientOpacity <= 0.68);
  assert.ok(maxVisuals.glowOpacity <= 0.54);
  assert.ok(maxVisuals.scrimOpacity >= 0.28);
});

test('PaletteCache caches extracted palettes and evicts LRU past capacity', () => {
  const cache = new PaletteCache();
  const sample = extractPaletteFromSampledPixels(
    [{ r: 60, g: 160, b: 220, weight: 1 }],
    'seed'
  );

  for (let i = 0; i < 70; i++) {
    cache.set(`key-${i}`, { ...sample, sourceKey: `key-${i}` });
  }

  assert.equal(cache.size, 64);
  assert.equal(cache.get('key-0'), undefined);
  assert.ok(cache.get('key-69'));
});

test('interpolatePalette transitions smoothly across 1100ms progress without NaN or flashes', () => {
  const from = extractPaletteFromSampledPixels(
    [{ r: 230, g: 70, b: 50, weight: 1 }],
    'track-a'
  );
  const to = extractPaletteFromSampledPixels(
    [{ r: 40, g: 130, b: 240, weight: 1 }],
    'track-b'
  );

  const mid = interpolatePalette(from, to, 0.5);
  assert.notEqual(mid.primary, from.primary);
  assert.notEqual(mid.primary, to.primary);
  assert.match(mid.primary, /^#[0-9A-F]{6}$/);

  const end = interpolatePalette(from, to, 1);
  assert.equal(end.primary, to.primary);
  assert.equal(end.sourceKey, to.sourceKey);
});

test('calibrated default ambient config uses neutral fallback and 25%-45% preset range', () => {
  assert.equal(DEFAULT_AMBIENT_COLOR_CONFIG.preset, 'liquid-glass-ambient');
  assert.equal(DEFAULT_AMBIENT_COLOR_CONFIG.ambientIntensity, 0.35);

  for (const [id, spec] of Object.entries(AMBIENT_COLOR_PRESETS)) {
    const intensity = spec.patch.ambientIntensity ?? 0;
    assert.ok(
      intensity >= 0.25 && intensity <= 0.45,
      `${id} intensity (${intensity}) must stay within calibrated 25%-45% environmental range`
    );
  }

  // Fallback manual colors must stay neutral rather than forcing cyan/blue.
  const hex = DEFAULT_AMBIENT_COLOR_CONFIG.manualColors.primary;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  assert.ok(Math.abs(b - r) <= 12 && Math.abs(g - r) <= 12, `neutral fallback expected, got ${hex}`);

  // Ambient background gradient keeps optical center clear rather than uniform full-surface tint.
  const visuals = AmbientColorEngine.resolveVisuals({
    config: DEFAULT_AMBIENT_COLOR_CONFIG,
    palette: extractPaletteFromSampledPixels([{ r: 56, g: 189, b: 248, weight: 1 }], 'cyan-art'),
    isLightSurface: false,
  });
  assert.match(visuals.ambientBackgroundGradient, /rgba\(0, 0, 0, 0\)/);
  assert.ok(visuals.opacity <= 0.25, `restrained default layer opacity expected, got ${visuals.opacity}`);
});
