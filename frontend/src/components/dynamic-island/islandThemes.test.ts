import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ISLAND_THEME_IDS,
  ISLAND_THEMES,
  formatNotificationCount,
  getIslandTheme,
  getProfileMaterialCapabilities,
  normalizeIslandThemeId,
  resolveAccessoryThemeOverrides,
  resolveIslandControlTokens,
} from './islandThemes.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = join(HERE, '..', '..');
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

test('all 9 listed theme ids have full definitions and preview backdrops', () => {
  assert.equal(ISLAND_THEME_IDS.length, 9);
  assert.ok(ISLAND_THEME_IDS.includes('opaline-milk'));
  assert.ok(ISLAND_THEME_IDS.includes('cosmic-fluid'));
  assert.ok(ISLAND_THEME_IDS.includes('starry-night-3d'));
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

test('opaline-milk registers as translucent Liquid Glass light optical profile with milky diffusion and deep ink across all wallpapers', () => {
  const theme = getIslandTheme('opaline-milk');
  assert.equal(theme.surfaceStyle, 'glass');
  assert.equal(theme.polarity, 'light');
  assert.equal(theme.usesLiveLens, true);
  assert.ok(theme.opticalProfile, 'opaline-milk must define opticalProfile');
  assert.deepEqual(theme.opticalProfile.baseRgb, [246, 244, 239]);
  assert.ok(
    theme.opticalProfile.cssOpacity >= 0.44 && theme.opticalProfile.cssOpacity <= 0.58,
    `opaline cssOpacity=${theme.opticalProfile.cssOpacity} must stay genuinely translucent (not opaque white frost)`
  );
  assert.ok(theme.opticalProfile.cssBlurPx >= 14 && theme.opticalProfile.cssBlurPx <= 24);
  assert.ok(theme.opticalProfile.refractionScale >= 0.85, 'must reveal optical refraction depth');
  assert.ok(theme.edgeAlphaScale >= 1.3 && theme.specularAlphaScale >= 1.25);
  assert.ok(theme.ambientTintBoost >= 0.3 && theme.ambientTintBoost <= 0.5);
  assert.ok(theme.dispersionBoost > 0.15 && theme.dispersionBoost <= 0.35, 'subtle dispersion without rainbow');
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
      baseRgb[0] >= 238 && baseRgb[1] >= 238 && baseRgb[2] >= 235,
      `${wp.name}: expected luminous warm-white opaline glass near #F6F4EF, got ${optics.body.baseColor}`
    );
    assert.ok(
      optics.body.alpha >= 0.42 && optics.body.alpha <= 0.66,
      `${wp.name}: translucent milky opacity (${optics.body.alpha})`
    );
    assert.ok(optics.backdrop.blurPx >= 12 && optics.backdrop.blurPx <= 28, `${wp.name}: moderate diffusion blur`);
    assert.equal(optics.refraction.enabled, true, `${wp.name}: retains optical refraction`);
    assert.ok(optics.outerShadow.alpha > 0, `${wp.name}: soft layered outer shadow`);
    assert.equal(
      optics.appearanceInfo.foregroundScheme,
      'dark-content',
      `${wp.name}: must resolve deep dark ink foreground`
    );

    const effectiveBg = compositeOver(`rgba(246, 244, 239, ${optics.body.alpha})`, parseColorRgb(wp.color));
    const fgRgb = compositeOver(optics.textColor, effectiveBg);
    const ratio = contrastRatio(fgRgb, effectiveBg);
    assert.ok(ratio >= 4.5, `${wp.name}: expected WCAG AA+ dark ink contrast, got ${ratio.toFixed(2)}`);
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

  // Translucent milky-white veil (#F6F4EF) with zero adaptive darkening veilMax.
  assert.ok(opalineLens.veil[0] > 0.94 && opalineLens.veil[1] > 0.93 && opalineLens.veil[2] > 0.91);
  assert.equal(opalineLens.veilMax, 0);
  assert.ok(opalineLens.veilBase >= 0.38 && opalineLens.veilBase <= 0.56, `veilBase=${opalineLens.veilBase}`);
  assert.ok(opalineLens.blurPx >= 5 && opalineLens.blurPx <= 12, `blurPx=${opalineLens.blurPx}`);
  assert.ok(opalineLens.scatter >= 0.14 && opalineLens.scatter <= 0.38, `scatter=${opalineLens.scatter}`);
  assert.ok(opalineLens.pullPx > 0 && opalineLens.pullPx <= regularLens.pullPx);
  assert.ok(opalineLens.rimIntensity > regularLens.rimIntensity, 'stronger Fresnel rim on Opaline Milk');

  // Foreground stays dark-content with WCAG AA+ contrast over both dark and bright desktop backdrops.
  for (const bgLum of [0.05, 0.35, 0.7, 0.96]) {
    const fg = resolveLensForeground({
      family: 'regular',
      isLightSurface: true,
      veilAlpha: opalineLens.veilBase,
      veilColor: '#F6F4EF',
      backgroundLuminance: bgLum,
      backgroundColor: bgLum > 0.5 ? '#FFFFFF' : '#111827',
    });
    assert.equal(fg.appearanceInfo.foregroundScheme, 'dark-content', `bgLum=${bgLum}`);
    assert.ok(
      fg.appearanceInfo.primaryContrast >= 4.5,
      `bgLum=${bgLum}: primaryContrast ${fg.appearanceInfo.primaryContrast}`
    );
  }
});

test('resolveIslandControlTokens derives distinct, contrast-safe tokens and CSS variables for all 7 profiles', () => {
  const requiredCssVars = [
    '--island-ctrl-bg',
    '--island-ctrl-bg-hover',
    '--island-ctrl-bg-active',
    '--island-ctrl-bg-secondary',
    '--island-ctrl-bg-secondary-hover',
    '--island-ctrl-bg-secondary-active',
    '--island-ctrl-border',
    '--island-ctrl-highlight',
    '--island-ctrl-highlight-bg',
    '--island-ctrl-shadow',
    '--island-ctrl-backdrop',
    '--island-ctrl-text',
    '--island-ctrl-icon',
    '--island-ctrl-accent',
    '--island-ctrl-brightness-accent',
    '--island-ctrl-slider-track',
    '--island-ctrl-slider-thumb-bg',
    '--island-ctrl-slider-thumb-border',
    '--island-ctrl-danger',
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
  assert.equal(seenBackgrounds.size, ISLAND_THEME_IDS.length);

  // Opaline Milk specifically uses translucent milky-white glass controls (44% primary, 34% secondary)
  // with restrained deep neutral ink (no neon cyan clash) and an integrated dark-ink badge.
  const opalineCtrl = resolveIslandControlTokens('opaline-milk', { accentHex: '#38BDF8' });
  const opalineCtrlAlpha = parseAlpha(opalineCtrl.controlBackground);
  const opalineSecondaryAlpha = parseAlpha(opalineCtrl.controlSecondaryBackground);
  assert.ok(opalineCtrlAlpha >= 0.38 && opalineCtrlAlpha <= 0.54, `opaline ctrl alpha=${opalineCtrlAlpha}`);
  assert.ok(
    opalineSecondaryAlpha < opalineCtrlAlpha,
    `secondary controls (${opalineSecondaryAlpha}) must be lighter/more subtle than primary (${opalineCtrlAlpha})`
  );
  assert.equal(opalineCtrl.polarity, 'light');
  assert.equal(opalineCtrl.controlIconAccent, opalineCtrl.controlIcon);
  const opalineBadgeRgb = parseColorRgb(opalineCtrl.controlBadgeBackground);
  const opalineBadgeTextRgb = parseColorRgb(opalineCtrl.controlBadgeText);
  assert.ok(opalineBadgeRgb[0] < 48 && opalineBadgeRgb[1] < 48 && opalineBadgeRgb[2] < 48);
  assert.ok(opalineBadgeTextRgb[0] > 235 && opalineBadgeTextRgb[1] > 235 && opalineBadgeTextRgb[2] > 235);

  // Every glass profile differentiates primary vs secondary control intensity.
  for (const id of ISLAND_THEME_IDS) {
    const ctrl = resolveIslandControlTokens(id, { tone: 'dark', accentHex: '#38BDF8' });
    assert.ok(
      parseAlpha(ctrl.controlSecondaryBackground) < parseAlpha(ctrl.controlBackground),
      `${id}: secondary control surface must be more subtle than primary`
    );
    const backingRgb: RgbTuple = ctrl.polarity === 'light' ? [230, 232, 236] : [14, 16, 22];
    const effectiveControlBg = compositeOver(ctrl.controlBackground, backingRgb);
    const brightAccentRgb = parseColorRgb(ctrl.controlBrightnessAccent);
    assert.ok(
      contrastRatio(brightAccentRgb, effectiveControlBg) >= 4.5,
      `${id}: controlBrightnessAccent (${ctrl.controlBrightnessAccent}) contrast too low (${contrastRatio(
        brightAccentRgb,
        effectiveControlBg
      ).toFixed(2)})`
    );
  }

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
  assert.ok(optics.appearanceInfo.primaryContrast >= 4.5);
});

test('getProfileMaterialCapabilities filters meaningful parameters per Surface Profile', () => {
  for (const id of ISLAND_THEME_IDS) {
    const caps = getProfileMaterialCapabilities(id);
    assert.equal(caps.themeId, id);
    assert.ok(caps.simpleKeys.length >= 3);
  }

  // Solid Matte profiles must not expose meaningless refraction, blur, or dispersion sliders.
  for (const matteId of ['obsidian-matte', 'minimal-ink'] as const) {
    const caps = getProfileMaterialCapabilities(matteId);
    assert.equal(caps.supportsRefraction, false);
    assert.equal(caps.supportsBlur, false);
    assert.equal(caps.supportsDispersion, false);
    const allKeys = [...caps.simpleKeys, ...caps.advancedKeys];
    assert.ok(!allKeys.includes('refraction'));
    assert.ok(!allKeys.includes('blur'));
    assert.ok(!allKeys.includes('dispersion'));
  }

  // Opaline Milk exposes transmission/opacity, diffusion/blur, refraction, specular, and edge highlight in simple view.
  const opalineCaps = getProfileMaterialCapabilities('opaline-milk');
  assert.equal(opalineCaps.supportsRefraction, true);
  assert.equal(opalineCaps.supportsDispersion, false);
  assert.ok(opalineCaps.simpleKeys.includes('opacity'));
  assert.ok(opalineCaps.simpleKeys.includes('blur'));
  assert.ok(opalineCaps.simpleKeys.includes('refraction'));
  assert.ok(opalineCaps.simpleKeys.includes('specular_intensity'));
  assert.ok(opalineCaps.simpleKeys.includes('edge_lighting_intensity'));

  // Aurora Prism exposes chromatic dispersion and ambient tint in simple view.
  const auroraCaps = getProfileMaterialCapabilities('aurora-prism');
  assert.equal(auroraCaps.supportsDispersion, true);
  assert.ok(auroraCaps.simpleKeys.includes('dispersion'));
  assert.ok(auroraCaps.simpleKeys.includes('ambient_tint'));
});

test('authoritative appearance propagation reaches overlay, volume/brightness controls, portals, and quick adjust', () => {
  // 1. Native desktop overlay GlassEnvironmentProvider must derive polarity from active Surface Profile (not just config.material).
  const overlaySrc = readFileSync(join(SRC_ROOT, 'components', 'island', 'DynamicIslandOverlay.tsx'), 'utf8');
  assert.match(overlaySrc, /getIslandTheme\(islandState\.config\.theme_id\)/);
  assert.match(overlaySrc, /profile\.polarity !== 'auto'/);

  // 2. DynamicIsland provides a single IslandAppearanceContext wrapping all controls & portals.
  const islandSrc = readFileSync(join(SRC_ROOT, 'components', 'dynamic-island', 'DynamicIsland.tsx'), 'utf8');
  assert.match(islandSrc, /IslandAppearanceContext\.Provider/);
  assert.match(islandSrc, /kind="brightness"/);
  assert.match(islandSrc, /kind="volume"/);

  // 3. Volume & Brightness HUD OSD and floating SideHudPills pull directly from shared control tokens (no hardcoded yellow gradient).
  const hudSrc = readFileSync(
    join(SRC_ROOT, 'components', 'dynamic-island', 'notch', 'IslandSystemHud.tsx'),
    'utf8'
  );
  assert.match(hudSrc, /ctrl\.controlBrightnessTrackGradient/);
  assert.match(hudSrc, /ctrl\.controlBrightnessAccent/);
  assert.match(hudSrc, /ctrl\.controlDangerColor/);
  assert.doesNotMatch(hudSrc, /#FDE68A/);

  const sideHudSrc = readFileSync(
    join(SRC_ROOT, 'components', 'dynamic-island', 'SideHudPill.tsx'),
    'utf8'
  );
  assert.match(sideHudSrc, /useIslandAppearanceContext/);
  assert.match(sideHudSrc, /ctrl\.controlBrightnessTrackGradient/);
  assert.match(sideHudSrc, /ctrl\.controlSliderThumbBackground/);

  // 4. Expanded QuickControlsPanel uses profile-derived slider tracks & thumbs (no invisible hardcoded bg-white thumbs).
  const quickSrc = readFileSync(
    join(SRC_ROOT, 'components', 'dynamic-island', 'notch', 'QuickControlsPanel.tsx'),
    'utf8'
  );
  assert.match(quickSrc, /resolveIslandControlTokens/);
  assert.match(quickSrc, /ctrl\.controlBrightnessTrackGradient/);
  assert.match(quickSrc, /ctrl\.controlSliderThumbBackground/);
  assert.doesNotMatch(quickSrc, /rounded-full border border-glass-border-strong bg-white/);

  // 5. Portalled PinMediaButton menu inherits active Surface Profile via IslandAppearanceContext.
  const pinSrc = readFileSync(
    join(SRC_ROOT, 'components', 'dynamic-island', 'activity', 'PinnedMediaControls.tsx'),
    'utf8'
  );
  assert.match(pinSrc, /useIslandAppearanceContext/);
  assert.match(pinSrc, /resolveAccessoryThemeOverrides/);
  assert.match(pinSrc, /data-island-theme=\{ctrl\.themeId\}/);

  // 6. Material Quick Adjust is exposed in Appearance directly below Surface Profile and syncs with useLiquidGlass().
  const appearanceSrc = readFileSync(join(SRC_ROOT, 'pages', 'AppearancePage.tsx'), 'utf8');
  assert.match(appearanceSrc, /<MaterialAppearanceQuickAdjust/);
  assert.match(appearanceSrc, /preview-hud-volume/);
  assert.match(appearanceSrc, /preview-hud-brightness/);

  const quickAdjustSrc = readFileSync(
    join(SRC_ROOT, 'components', 'dynamic-island', 'MaterialAppearanceQuickAdjust.tsx'),
    'utf8'
  );
  assert.match(quickAdjustSrc, /resolveMaterialQuickAdjustDisplay/);
  assert.match(quickAdjustSrc, /resetGlassTheme\(\)/);
  assert.match(quickAdjustSrc, /clarity:\s*null/);
});
