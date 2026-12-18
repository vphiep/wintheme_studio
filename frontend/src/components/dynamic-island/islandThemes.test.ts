import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ISLAND_THEME_IDS,
  ISLAND_THEMES,
  formatNotificationCount,
  getIslandTheme,
  normalizeIslandThemeId,
  resolveAccessoryThemeOverrides,
  resolveIslandControlTokens,
} from './islandThemes.ts';
import {
  materialConfigFromSettings,
  resolveLiquidGlassOptics,
} from '../../design-system/liquid-glass/LiquidGlassOptics.ts';
import {
  resolveLensForeground,
  resolveLensParams,
} from '../../design-system/liquid-glass/liquidGlassLens.ts';
import {
  contrastRatio,
  parseColorRgb,
  type RgbTuple,
} from '../../design-system/liquid-glass/foregroundContrast.ts';

function parseAlpha(cssColor: string): number {
  const rgba = /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)$/i.exec(cssColor.trim());
  if (rgba) return Math.max(0, Math.min(1, Number.parseFloat(rgba[1])));
  return 1;
}

function compositeOver(fgCss: string, bgRgb: RgbTuple): RgbTuple {
  const fg = parseColorRgb(fgCss);
  const a = parseAlpha(fgCss);
  return [
    Math.round(fg[0] * a + bgRgb[0] * (1 - a)),
    Math.round(fg[1] * a + bgRgb[1] * (1 - a)),
    Math.round(fg[2] * a + bgRgb[2] * (1 - a)),
  ];
}

test('normalizes legacy or missing theme ids to liquid-glass', () => {
  assert.equal(normalizeIslandThemeId(undefined), 'liquid-glass');
  assert.equal(normalizeIslandThemeId(null), 'liquid-glass');
  assert.equal(normalizeIslandThemeId('unknown-theme'), 'liquid-glass');
  assert.equal(normalizeIslandThemeId('obsidian-matte'), 'obsidian-matte');
  assert.equal(normalizeIslandThemeId('opaline-milk'), 'opaline-milk');
});

test('all 7 listed theme ids have full definitions and preview backdrops', () => {
  assert.equal(ISLAND_THEME_IDS.length, 7);
  assert.ok(ISLAND_THEME_IDS.includes('opaline-milk'));
  for (const id of ISLAND_THEME_IDS) {
    const def = getIslandTheme(id);
    assert.equal(def.id, id);
    assert.equal(ISLAND_THEMES[id], def);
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

test('opaline-milk registers as Liquid Glass light optical profile with milky diffusion and deep ink across all wallpapers', () => {
  const theme = getIslandTheme('opaline-milk');
  assert.equal(theme.surfaceStyle, 'glass');
  assert.equal(theme.polarity, 'light');
  assert.equal(theme.usesLiveLens, true);
  assert.ok(theme.opticalProfile, 'opaline-milk must define opticalProfile');
  assert.deepEqual(theme.opticalProfile.baseRgb, [245, 245, 242]);
  assert.ok(theme.opticalProfile.cssOpacity >= 0.78 && theme.opticalProfile.cssOpacity <= 0.9);
  assert.ok(theme.opticalProfile.cssBlurPx >= 30 && theme.opticalProfile.cssBlurPx <= 45);
  assert.ok(theme.opticalProfile.outerShadow.alpha > 0);

  const wallpapers = [
    { name: 'bright white', luminance: 0.98, color: '#FFFFFF', contrast: 0.1 },
    { name: 'dark obsidian', luminance: 0.04, color: '#09090B', contrast: 0.15 },
    { name: 'colorful purple', luminance: 0.2, color: '#6D28D9', contrast: 0.5 },
    { name: 'high contrast', luminance: 0.5, color: '#0F172A', contrast: 0.95 },
    { name: 'photographic warm', luminance: 0.62, color: '#D97706', contrast: 0.72 },
  ];

  const baseCfg = materialConfigFromSettings(undefined, '#38BDF8', 'regular');
  for (const wp of wallpapers) {
    const optics = resolveLiquidGlassOptics(baseCfg, {
      isLightSurface: true,
      backdrop: { luminance: wp.luminance, color: wp.color, contrast: wp.contrast },
      surfaceStyle: theme.surfaceStyle,
      opticalProfile: theme.opticalProfile,
      edgeAlphaScale: theme.edgeAlphaScale,
      specularAlphaScale: theme.specularAlphaScale,
      ambientTintBoost: theme.ambientTintBoost,
      dispersionBoost: theme.dispersionBoost,
    });

    const baseRgb = parseColorRgb(optics.body.baseColor);
    assert.ok(
      baseRgb[0] >= 240 && baseRgb[1] >= 240 && baseRgb[2] >= 238,
      `${wp.name}: expected luminous milky white near #F5F5F2, got ${optics.body.baseColor}`
    );
    assert.ok(optics.body.alpha >= 0.78 && optics.body.alpha <= 0.92, `${wp.name}: milky opacity`);
    assert.ok(optics.backdrop.blurPx >= 30 && optics.backdrop.blurPx <= 45, `${wp.name}: creamy blur`);
    assert.equal(optics.refraction.enabled, true, `${wp.name}: retains subtle optical refraction`);
    assert.ok(optics.outerShadow.alpha > 0, `${wp.name}: soft layered outer shadow`);
    assert.equal(
      optics.appearanceInfo.foregroundScheme,
      'dark-content',
      `${wp.name}: must resolve deep dark ink foreground`
    );

    const effectiveBg = compositeOver(`rgba(245, 245, 242, ${optics.body.alpha})`, parseColorRgb(wp.color));
    const fgRgb = compositeOver(optics.textColor, effectiveBg);
    const ratio = contrastRatio(fgRgb, effectiveBg);
    assert.ok(ratio >= 7.0, `${wp.name}: expected AAA-grade dark ink contrast, got ${ratio.toFixed(2)}`);
  }
});

test('opaline-milk integrates with shared WebGL2 lens params and foreground contrast without black veil', () => {
  const theme = getIslandTheme('opaline-milk');
  const baseCfg = materialConfigFromSettings(undefined, '#38BDF8', 'regular');
  const regularLens = resolveLensParams(baseCfg, { isLightSurface: true }, 64);
  const opalineLens = resolveLensParams(
    baseCfg,
    {
      isLightSurface: true,
      opticalProfile: theme.opticalProfile,
      edgeAlphaScale: theme.edgeAlphaScale,
      specularAlphaScale: theme.specularAlphaScale,
      ambientTintBoost: theme.ambientTintBoost,
      dispersionBoost: theme.dispersionBoost,
    },
    64
  );

  // Milky-white veil (#F5F5F2) with zero adaptive darkening veilMax.
  assert.ok(opalineLens.veil[0] > 0.94 && opalineLens.veil[1] > 0.94 && opalineLens.veil[2] > 0.93);
  assert.equal(opalineLens.veilMax, 0);
  assert.ok(opalineLens.veilBase >= 0.7 && opalineLens.veilBase <= 0.85);
  assert.ok(opalineLens.blurPx >= 12);
  assert.ok(opalineLens.scatter >= 0.45);
  assert.ok(opalineLens.pullPx > 0 && opalineLens.pullPx < regularLens.pullPx);

  // Foreground stays dark-content with strong contrast over both dark and bright desktop backdrops.
  for (const bgLum of [0.05, 0.35, 0.7, 0.96]) {
    const fg = resolveLensForeground({
      family: 'regular',
      isLightSurface: true,
      veilAlpha: opalineLens.veilBase,
      veilColor: '#F5F5F2',
      backgroundLuminance: bgLum,
      backgroundColor: bgLum > 0.5 ? '#FFFFFF' : '#111827',
    });
    assert.equal(fg.appearanceInfo.foregroundScheme, 'dark-content', `bgLum=${bgLum}`);
    assert.ok(
      fg.appearanceInfo.primaryContrast >= 7.0,
      `bgLum=${bgLum}: primaryContrast ${fg.appearanceInfo.primaryContrast}`
    );
  }
});

test('resolveIslandControlTokens derives distinct, contrast-safe tokens and CSS variables for all 7 profiles', () => {
  const requiredCssVars = [
    '--island-ctrl-bg',
    '--island-ctrl-bg-hover',
    '--island-ctrl-bg-active',
    '--island-ctrl-border',
    '--island-ctrl-highlight',
    '--island-ctrl-highlight-bg',
    '--island-ctrl-shadow',
    '--island-ctrl-backdrop',
    '--island-ctrl-text',
    '--island-ctrl-icon',
    '--island-ctrl-accent',
    '--island-ctrl-muted',
    '--island-ctrl-badge-bg',
    '--island-ctrl-badge-border',
    '--island-ctrl-badge-text',
    '--island-ctrl-focus-ring',
    '--island-ctrl-disabled-opacity',
  ];

  const seenBackgrounds = new Set<string>();

  for (const id of ISLAND_THEME_IDS) {
    const ctrl = resolveIslandControlTokens(id, { tone: 'dark', accentHex: '#38BDF8' });
    assert.equal(ctrl.themeId, id);
    seenBackgrounds.add(ctrl.controlBackground);

    for (const varName of requiredCssVars) {
      assert.ok(
        typeof ctrl.cssVars[varName] === 'string' && ctrl.cssVars[varName].length > 0,
        `${id}: missing CSS variable ${varName}`
      );
    }

    assert.ok(ctrl.controlDisabledOpacity > 0.25 && ctrl.controlDisabledOpacity < 0.65);

    const backingRgb: RgbTuple = ctrl.polarity === 'light' ? [230, 232, 236] : [14, 16, 22];
    const effectiveControlBg = compositeOver(ctrl.controlBackground, backingRgb);
    const textRgb = compositeOver(ctrl.controlText, effectiveControlBg);
    const iconRgb = compositeOver(ctrl.controlIcon, effectiveControlBg);
    const accentRgb = compositeOver(ctrl.controlIconAccent, effectiveControlBg);

    assert.ok(
      contrastRatio(textRgb, effectiveControlBg) >= 4.5,
      `${id}: controlText contrast too low (${contrastRatio(textRgb, effectiveControlBg).toFixed(2)})`
    );
    assert.ok(
      contrastRatio(iconRgb, effectiveControlBg) >= 4.5,
      `${id}: controlIcon contrast too low (${contrastRatio(iconRgb, effectiveControlBg).toFixed(2)})`
    );
    assert.ok(
      contrastRatio(accentRgb, effectiveControlBg) >= 4.5,
      `${id}: controlIconAccent contrast too low (${contrastRatio(accentRgb, effectiveControlBg).toFixed(2)})`
    );

    const effectiveBadgeBg = compositeOver(ctrl.controlBadgeBackground, effectiveControlBg);
    const badgeTextRgb = compositeOver(ctrl.controlBadgeText, effectiveBadgeBg);
    assert.ok(
      contrastRatio(badgeTextRgb, effectiveBadgeBg) >= 4.5,
      `${id}: controlBadgeText contrast too low (${contrastRatio(badgeTextRgb, effectiveBadgeBg).toFixed(2)})`
    );

    // Accessory helper stays synchronized with resolveIslandControlTokens.
    const accessory = resolveAccessoryThemeOverrides(id, { tone: 'dark', accentHex: '#38BDF8' });
    assert.equal(accessory.controlTokens.themeId, id);
    assert.equal(accessory.controlTokens.controlBackground, ctrl.controlBackground);
  }

  // Every Surface Profile must produce a visually distinct control surface identity.
  assert.equal(seenBackgrounds.size, 7);

  // Opaline Milk specifically uses a restrained dark-ink badge on its milky-white glass.
  const opalineCtrl = resolveIslandControlTokens('opaline-milk', { accentHex: '#38BDF8' });
  const opalineBadgeRgb = parseColorRgb(opalineCtrl.controlBadgeBackground);
  const opalineBadgeTextRgb = parseColorRgb(opalineCtrl.controlBadgeText);
  assert.ok(opalineBadgeRgb[0] < 48 && opalineBadgeRgb[1] < 48 && opalineBadgeRgb[2] < 48);
  assert.ok(opalineBadgeTextRgb[0] > 235 && opalineBadgeTextRgb[1] > 235 && opalineBadgeTextRgb[2] > 235);

  // Minimal Ink keeps accents monochrome (no color wash).
  const minimalCtrl = resolveIslandControlTokens('minimal-ink', { accentHex: '#38BDF8' });
  assert.equal(minimalCtrl.controlIconAccent, minimalCtrl.controlIcon);
  assert.equal(minimalCtrl.controlBackdropFilter, 'none');
});

test('formatNotificationCount handles zero, single-digit, multi-digit, and overflow counts safely', () => {
  assert.equal(formatNotificationCount(0), '0');
  assert.equal(formatNotificationCount(0, { prefixPlus: true }), '0');
  assert.equal(formatNotificationCount(1), '1');
  assert.equal(formatNotificationCount(3, { prefixPlus: true }), '+3');
  assert.equal(formatNotificationCount(42), '42');
  assert.equal(formatNotificationCount(42, { prefixPlus: true }), '+42');
  assert.equal(formatNotificationCount(99, { prefixPlus: true }), '+99');
  assert.equal(formatNotificationCount(100), '99+');
  assert.equal(formatNotificationCount(1250, { prefixPlus: true }), '99+');
  assert.equal(formatNotificationCount(-5), '0');
  assert.equal(formatNotificationCount(Number.NaN), '0');
});

test('switching from dark profile to opaline-milk over dark colorful wallpaper resolves dark-content immediately', () => {
  const theme = getIslandTheme('opaline-milk');
  const cfg = materialConfigFromSettings(undefined, '#38BDF8', 'regular');
  // Simulate purple-glow dark wallpaper with NO stale previousForegroundScheme after profile switch
  const optics = resolveLiquidGlassOptics(cfg, {
    isLightSurface: theme.polarity === 'light',
    previousForegroundScheme: undefined,
    backdrop: { luminance: 0.18, color: '#4338CA', contrast: 0.45 },
    surfaceStyle: theme.surfaceStyle,
    opticalProfile: theme.opticalProfile,
    edgeAlphaScale: theme.edgeAlphaScale,
    specularAlphaScale: theme.specularAlphaScale,
    ambientTintBoost: theme.ambientTintBoost,
    dispersionBoost: theme.dispersionBoost,
  });
  assert.equal(optics.appearanceInfo.foregroundScheme, 'dark-content');
  assert.ok(optics.appearanceInfo.primaryContrast >= 7.0);
});
