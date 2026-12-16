import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LIQUID_GLASS_THEME,
  GLASS_MATERIAL_PRESETS,
  LiquidGlassEngine,
  normalizePresetId,
  validateGlassMaterialConfig,
} from './LiquidGlassEngine.ts';

test('defines all 7 required presets with valid material configs', () => {
  const expectedPresets = [
    'ultra_thin',
    'thin',
    'regular',
    'thick',
    'dark',
    'light',
    'adaptive',
  ];

  for (const key of expectedPresets) {
    const preset = GLASS_MATERIAL_PRESETS[key];
    assert.ok(preset, `Preset ${key} should exist`);
    assert.equal(typeof preset.opacity, 'number');
    assert.equal(typeof preset.blur, 'number');
    assert.equal(typeof preset.saturation, 'number');
    assert.equal(typeof preset.brightness, 'number');
    assert.equal(typeof preset.borderOpacity, 'number');
    assert.equal(typeof preset.borderRadius, 'number');
  }
});

test('normalizePresetId normalizes legacy ultra-thin alias', () => {
  assert.equal(normalizePresetId('ultra-thin'), 'ultra_thin');
  assert.equal(normalizePresetId('regular'), 'regular');
});

test('validateGlassMaterialConfig clamps out-of-range inputs cleanly', () => {
  const validated = validateGlassMaterialConfig({
    opacity: 5,
    blur: -10,
    saturation: 999,
    brightness: 0.1,
    borderOpacity: 2,
    borderRadius: -4,
    shadowIntensity: 9,
    highlightIntensity: -1,
    reflectionIntensity: 4,
    depth: 100,
    tint: '#38BDF8',
  });

  assert.equal(validated.opacity, 0.96);
  assert.equal(validated.blur, 0);
  assert.equal(validated.saturation, 260);
  assert.equal(validated.brightness, 0.6);
  assert.equal(validated.borderOpacity, 1);
  assert.equal(validated.borderRadius, 0);
  assert.equal(validated.shadowIntensity, 1);
  assert.equal(validated.highlightIntensity, 0);
  assert.equal(validated.reflectionIntensity, 1);
  assert.equal(validated.depth, 1);
  assert.equal(validated.tint, '#38BDF8');

  const fallbackTint = validateGlassMaterialConfig({ tint: 'not-a-hex' });
  assert.equal(fallbackTint.tint, '#FFFFFF');
});

test('adaptive appearance resolves light and dark contrast appropriately', () => {
  // Bright desktop + light appearance -> dark foreground ink
  const brightLightResolved = LiquidGlassEngine.resolve('adaptive', {
    ...DEFAULT_LIQUID_GLASS_THEME,
    appearance: 'light',
    desktopLuminance: 0.85,
  });
  assert.equal(brightLightResolved.isLightSurface, true);
  assert.equal(brightLightResolved.appearanceInfo.foregroundScheme, 'dark-content');
  assert.ok(brightLightResolved.appearanceInfo.primaryContrast >= 4.5);

  // Dark desktop + dark appearance -> light foreground ink
  const darkResolved = LiquidGlassEngine.resolve('adaptive', {
    ...DEFAULT_LIQUID_GLASS_THEME,
    appearance: 'dark',
    desktopLuminance: 0.15,
  });
  assert.equal(darkResolved.isLightSurface, false);
  assert.equal(darkResolved.appearanceInfo.foregroundScheme, 'light-content');
  assert.equal(darkResolved.textColor, '#F8FAFC');

  // Even when app appearance is 'light', very translucent adaptive glass over a dark (0.15)
  // desktop composites dark and preserves light-content contrast instead of dark-on-dark.
  const clearLightOverDarkDesktop = LiquidGlassEngine.resolve('adaptive', {
    ...DEFAULT_LIQUID_GLASS_THEME,
    appearance: 'light',
    desktopLuminance: 0.15,
  });
  assert.equal(clearLightOverDarkDesktop.isLightSurface, false);
  assert.ok(clearLightOverDarkDesktop.appearanceInfo.primaryContrast >= 4.5);

  // Conversely, in a dark app hosting an explicit bright glass panel, text adapts to dark-content.
  const brightSurfaceInDarkApp = LiquidGlassEngine.resolve(
    {
      preset: 'light',
      opacity: 0.62,
      backgroundLuminance: 0.9,
      backgroundColor: '#F8FAFC',
    },
    {
      ...DEFAULT_LIQUID_GLASS_THEME,
      appearance: 'dark',
    }
  );
  assert.equal(brightSurfaceInDarkApp.isLightSurface, true);
  assert.equal(brightSurfaceInDarkApp.appearanceInfo.foregroundScheme, 'dark-content');
  assert.notEqual(brightSurfaceInDarkApp.textColor, darkResolved.textColor);
});

test('low performance quality disables extra glass layers and caps blur at 14px', () => {
  const lowResolved = LiquidGlassEngine.resolve({
    preset: 'thick',
    blur: 48,
    performanceQuality: 'low',
  });

  assert.equal(lowResolved.renderSpecularLayer, false);
  assert.equal(lowResolved.renderEdgeRing, false);
  assert.ok(lowResolved.effectiveBlurPx <= 14);
});

test('local overrides take precedence over global theme scaling', () => {
  const custom = LiquidGlassEngine.resolve(
    {
      preset: 'thin',
      borderRadius: 28,
      tint: '#8B5CF6',
      opacity: 0.3,
    },
    {
      ...DEFAULT_LIQUID_GLASS_THEME,
      transparency: 0.5,
      glassTint: '#38BDF8',
    }
  );

  assert.equal(custom.config.borderRadius, 28);
  assert.equal(custom.config.tint, '#8B5CF6');
  assert.equal(custom.config.opacity, 0.3);
});
