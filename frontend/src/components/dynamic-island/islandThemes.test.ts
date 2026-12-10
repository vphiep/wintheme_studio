import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ISLAND_THEME_IDS,
  ISLAND_THEMES,
  getIslandTheme,
  normalizeIslandThemeId,
  resolveAccessoryThemeOverrides,
} from './islandThemes.ts';
import {
  materialConfigFromSettings,
  resolveLiquidGlassOptics,
} from '../../design-system/liquid-glass/LiquidGlassOptics.ts';

test('normalizes legacy or missing theme ids to liquid-glass', () => {
  assert.equal(normalizeIslandThemeId(undefined), 'liquid-glass');
  assert.equal(normalizeIslandThemeId(null), 'liquid-glass');
  assert.equal(normalizeIslandThemeId('unknown-theme'), 'liquid-glass');
  assert.equal(normalizeIslandThemeId('obsidian-matte'), 'obsidian-matte');
});

test('all listed theme ids have full definitions and preview backdrops', () => {
  assert.equal(ISLAND_THEME_IDS.length, 6);
  for (const id of ISLAND_THEME_IDS) {
    const def = getIslandTheme(id);
    assert.equal(def.id, id);
    assert.ok(def.previewBackdrop.length > 0);
  }
});

test('obsidian-matte produces pure solid #000000 notch optics with zero lensing or tint wash', () => {
  const theme = getIslandTheme('obsidian-matte');
  assert.equal(theme.surfaceStyle, 'matte');
  assert.equal(theme.usesLiveLens, false);
  assert.equal(theme.suppressAmbientWash, true);
  assert.deepEqual(theme.solidColor, [0, 0, 0]);
  assert.equal(theme.solidAlpha, 1);

  const optics = resolveLiquidGlassOptics(materialConfigFromSettings(undefined, '#EC4899'), {
    isLightSurface: true,
    backdrop: { luminance: 0.9, color: '#FCE7F3', contrast: 0.8 },
    surfaceStyle: theme.surfaceStyle,
    solidColor: theme.solidColor,
    solidAlpha: theme.solidAlpha,
    edgeAlphaScale: theme.edgeAlphaScale,
    specularAlphaScale: theme.specularAlphaScale,
  });

  assert.equal(optics.backdropFilter, 'none');
  assert.equal(optics.backdrop.enabled, false);
  assert.equal(optics.body.baseColor, 'rgb(0, 0, 0)');
  assert.equal(optics.body.litColor, 'rgb(3, 3, 3)');
  assert.equal(optics.body.shadeColor, 'rgb(0, 0, 0)');
  assert.equal(optics.body.alpha, 1);
  assert.equal(optics.body.tintAlpha, 0);
  assert.equal(optics.refraction.enabled, false);
  assert.equal(optics.dispersion.enabled, false);

  const accessory = resolveAccessoryThemeOverrides('obsidian-matte');
  assert.equal(accessory.isMatte, true);
  assert.equal(accessory.toneOverride, 'dark');
  assert.equal(accessory.style?.background, '#000000');
  assert.equal(accessory.style?.backdropFilter, 'none');
});
