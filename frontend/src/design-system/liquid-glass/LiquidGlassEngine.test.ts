import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGlassMaterial,
  DEFAULT_LIQUID_GLASS_THEME,
  GLASS_MATERIAL_PRESETS,
  LiquidGlassEngine,
  MATERIAL_FAMILY_PRESETS,
  normalizeLiquidGlassTheme,
  normalizePresetId,
  validateGlassMaterialConfig,
  validateLiquidGlassMaterial,
} from './LiquidGlassEngine.ts';
import { GLASS_MATERIAL_FAMILIES } from './LiquidGlassMaterialModel.ts';
import { lensVeilAmount } from './liquidGlassLens.ts';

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

test('all four foundational material families have distinct validated physical optics', () => {
  assert.deepEqual([...GLASS_MATERIAL_FAMILIES], ['clear', 'regular', 'frosted', 'tinted']);
  const clear = MATERIAL_FAMILY_PRESETS.clear;
  const regular = MATERIAL_FAMILY_PRESETS.regular;
  const frosted = MATERIAL_FAMILY_PRESETS.frosted;
  const tinted = MATERIAL_FAMILY_PRESETS.tinted;

  // Clear has highest transmission & lowest diffusion; Frosted has strongest diffusion & lowest refraction.
  assert.ok(clear.transmission > regular.transmission && regular.transmission > frosted.transmission);
  assert.ok(clear.diffusion < regular.diffusion && regular.diffusion < frosted.diffusion);
  assert.ok(clear.refraction > regular.refraction && regular.refraction > frosted.refraction);
  assert.ok(tinted.tintStrength > regular.tintStrength);

  // Environment veil adaptation is strictly OFF by default across every family.
  for (const fam of GLASS_MATERIAL_FAMILIES) {
    assert.equal(MATERIAL_FAMILY_PRESETS[fam].environmentAdaptation.enabled, false);
    assert.equal(MATERIAL_FAMILY_PRESETS[fam].environmentAdaptation.intensity, 0);
  }

  // Runtime validation clamps out-of-range inputs and keeps tint bounded (never solid paint).
  const clamped = validateLiquidGlassMaterial({
    family: 'tinted',
    transmission: -5,
    refraction: 9,
    diffusion: 3,
    specular: -2,
    tint: 'invalid',
    tintStrength: 0.99,
    depth: 5,
    environmentAdaptation: { enabled: false, intensity: 1 },
  });
  assert.equal(clamped.transmission, 0.08);
  assert.equal(clamped.refraction, 1);
  assert.equal(clamped.diffusion, 1);
  assert.equal(clamped.specular, 0);
  assert.equal(clamped.tint, tinted.tint);
  assert.ok(clamped.tintStrength <= 0.65);
  assert.equal(clamped.environmentAdaptation.intensity, 0);
});

test('shared engine resolves WebGL2, CSS, and overlay fallback from one material with invariant brightness', () => {
  for (const fam of GLASS_MATERIAL_FAMILIES) {
    const mat = createGlassMaterial(fam);
    const glParams = LiquidGlassEngine.resolveWebGLParams(mat, { isLightSurface: false }, 60);

    // No unexpected brightness-dependent darkening across bright vs dark backdrops.
    assert.equal(glParams.veilMax, 0, `${fam}: veilMax must be 0 when environmentAdaptation is off`);
    assert.equal(
      lensVeilAmount(glParams, 0.08),
      lensVeilAmount(glParams, 0.96),
      `${fam}: veil must stay identical over dark desktop and bright browser`
    );

    if (fam === 'tinted') {
      assert.ok(glParams.ambientMix > 0.1 && glParams.ambientMix <= 0.28, 'tinted glass keeps controlled tint');
    }

    // CSS fallback over transparent desktop overlay must not claim backdrop-filter samples desktop.
    const overlayFallback = LiquidGlassEngine.resolve({ family: fam, canSampleBackdrop: false });
    assert.equal(overlayFallback.backend, 'css-fallback');
    assert.equal(overlayFallback.effectiveBlurPx, 0);
    assert.equal(overlayFallback.containerStyle.backdropFilter, 'none');

    // In-app CSS surface uses backdrop-filter calibrated to family diffusion.
    const inAppCss = LiquidGlassEngine.resolve({ family: fam, canSampleBackdrop: true });
    assert.equal(inAppCss.backend, 'css');
    assert.ok(inAppCss.effectiveBlurPx > 0);
  }
});

test('global theme changes propagate across subscribed components while keeping typography independent', () => {
  const customTheme = normalizeLiquidGlassTheme({
    materialFamily: 'tinted',
    glassTint: '#A855F7',
    blurIntensity: 1.3,
    specularIntensity: 1.2,
    depthIntensity: 1.25,
    tintStrength: 0.36,
  });

  // Subscribed component without lockFamily picks up global material family and tint.
  const panelOverDark = LiquidGlassEngine.resolve(
    { preset: 'regular', backgroundLuminance: 0.12, backgroundColor: '#111827' },
    customTheme
  );
  const panelOverBright = LiquidGlassEngine.resolve(
    { preset: 'regular', backgroundLuminance: 0.92, backgroundColor: '#F8FAFC' },
    customTheme
  );

  assert.equal(panelOverDark.family, 'tinted');
  assert.equal(panelOverDark.material.tint, '#A855F7');
  assert.equal(panelOverBright.family, 'tinted');

  // Adaptive Typography switches foreground ink without altering underlying material transmission/tint.
  assert.equal(panelOverDark.appearanceInfo.foregroundScheme, 'light-content');
  assert.equal(panelOverBright.appearanceInfo.foregroundScheme, 'dark-content');
  assert.equal(panelOverDark.material.transmission, panelOverBright.material.transmission);
  assert.equal(panelOverDark.material.tint, panelOverBright.material.tint);

  // Explicit component lockFamily preserves its chosen family when justified.
  const lockedClear = LiquidGlassEngine.resolve(
    { family: 'clear', lockFamily: true },
    customTheme
  );
  assert.equal(lockedClear.family, 'clear');
});

test('explicit component appearance polarity resolves dark-content across all four families', () => {
  const families: GlassMaterialFamily[] = ['clear', 'regular', 'frosted', 'tinted'];
  for (const fam of families) {
    // Even with dark default desktopLuminance (0.24), an explicit component-level light polarity
    // (e.g. Daylight preview stage or Light Island) resolves crisp dark foreground ink.
    const lightSurf = LiquidGlassEngine.resolve(
      { family: fam, appearance: 'light' },
      DEFAULT_LIQUID_GLASS_THEME
    );
    assert.equal(lightSurf.appearanceInfo.foregroundScheme, 'dark-content', `${fam} light scheme`);
    assert.equal(lightSurf.isLightSurface, true, `${fam} isLightSurface`);
    assert.ok(lightSurf.appearanceInfo.primaryContrast >= 4.5, `${fam} light contrast`);

    const darkSurf = LiquidGlassEngine.resolve(
      { family: fam, appearance: 'dark' },
      { ...DEFAULT_LIQUID_GLASS_THEME, desktopLuminance: 0.85 }
    );
    assert.equal(darkSurf.appearanceInfo.foregroundScheme, 'light-content', `${fam} dark scheme`);
    assert.equal(darkSurf.isLightSurface, false, `${fam} dark isLightSurface`);
    assert.ok(darkSurf.appearanceInfo.primaryContrast >= 4.5, `${fam} dark contrast`);
  }
});

test('neutral material families produce neutral glass base without spraying global cyan accent', () => {
  for (const fam of ['clear', 'regular', 'frosted'] as const) {
    const darkSurf = LiquidGlassEngine.resolve(
      { family: fam, appearance: 'dark' },
      { ...DEFAULT_LIQUID_GLASS_THEME, accentColor: '#38BDF8' }
    );
    const bg = String(darkSurf.surfaceStyle.backgroundColor ?? '');
    const [r, g, b] = bg.match(/\d+/g)!.map(Number);
    assert.ok(
      Math.abs(b - r) <= 8 && Math.abs(g - r) <= 8,
      `${fam} dark glass base should be neutral, got ${bg}`
    );
    const bgImg = String(darkSurf.surfaceStyle.backgroundImage ?? '');
    assert.ok(
      !bgImg.includes('rgba(56,189,248'),
      `${fam} neutral family must not inject global cyan accent wash into backgroundImage`
    );
  }

  // Tinted family still retains its intentional controlled chromatic tint.
  const tintedSurf = LiquidGlassEngine.resolve(
    { family: 'tinted', appearance: 'dark' },
    DEFAULT_LIQUID_GLASS_THEME
  );
  assert.ok(tintedSurf.material.tintStrength > MATERIAL_FAMILY_PRESETS.regular.tintStrength);
  const tintedBg = String(tintedSurf.surfaceStyle.backgroundColor ?? '');
  const [tr, , tb] = tintedBg.match(/\d+/g)!.map(Number);
  assert.ok(tb > tr, `tinted family should retain its cool sapphire tint, got ${tintedBg}`);
});
