import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyVariantToGlassSettings,
  buildIslandPath,
  lightDirectionFromAngle,
  materialConfigFromSettings,
  normalizeIslandGlassSettings,
  resolveIslandSurfacePolarity,
  resolveLiquidGlassOptics,
  squircleBezelSlope,
} from './LiquidGlassOptics.ts';

const cfg = materialConfigFromSettings(undefined, '#38BDF8');

test('light angle 0 points up, 90 points right', () => {
  const up = lightDirectionFromAngle(0);
  assert.ok(Math.abs(up.x) < 1e-9 && Math.abs(up.y + 1) < 1e-9);
  const right = lightDirectionFromAngle(90);
  assert.ok(Math.abs(right.x - 1) < 1e-9 && Math.abs(right.y) < 1e-9);
});

test('settings are clamped and defaulted', () => {
  const s = normalizeIslandGlassSettings({ thickness: 4, blur: -3, light_angle: 999 });
  assert.equal(s.thickness, 1);
  assert.equal(s.blur, 0);
  assert.equal(s.light_angle, 180);
  assert.equal(s.adaptive_backdrop, true);
});

test('dark backdrop boosts rim lighting so the glass does not vanish', () => {
  const black = resolveLiquidGlassOptics(cfg, { isLightSurface: false, backdrop: { luminance: 0, color: '#000000', contrast: 0 } });
  const white = resolveLiquidGlassOptics(cfg, { isLightSurface: false, backdrop: { luminance: 1, color: '#FFFFFF', contrast: 0 } });
  assert.ok(black.edge.litAlpha > white.edge.litAlpha);
  // Material identity: a bright backdrop (a browser or Explorer under the island) must not make
  // the glass denser. Legibility comes from the adaptive label colours, not from more paint.
  assert.equal(white.body.alpha, black.body.alpha);
});

test('light-facing rim is brighter than the far rim, and highlights stay near neutral', () => {
  const o = resolveLiquidGlassOptics(cfg, { isLightSurface: false });
  assert.ok(o.edge.litAlpha > o.edge.farAlpha);
  assert.ok(o.edge.farAlpha > o.edge.falloffAlpha);
  const [r, g, b] = o.edge.color.match(/\d+/g)!.map(Number);
  assert.ok(Math.min(r, g, b) > 220, 'specular highlight must not turn into a colored border');
});

test('backdrop blur only applies where content behind is actually visible', () => {
  assert.equal(resolveLiquidGlassOptics(cfg, { isLightSurface: false, canSampleBackdrop: false }).backdropFilter, 'none');
  assert.match(resolveLiquidGlassOptics(cfg, { isLightSurface: false, canSampleBackdrop: true }).backdropFilter, /blur\(18px\)/);
});

test('low quality disables expensive optical passes', () => {
  const o = resolveLiquidGlassOptics(cfg, { isLightSurface: false, quality: 'low' });
  assert.equal(o.refraction.enabled, false);
  assert.equal(o.dispersion.enabled, false);
  assert.equal(o.innerShadow.blur, 0);
});

test('island path is a closed continuous contour and clamps radius to a pill', () => {
  const p = buildIslandPath(200, 40, 999);
  assert.ok(p.startsWith('M 20.00 0'));
  assert.ok(p.endsWith('Z'));
});

test('desktop overlay polarity prioritizes material preset and backdrop luminance over Windows light mode', () => {
  assert.equal(
    resolveIslandSurfacePolarity({
      variant: 'dark',
      tone: 'light',
      silhouette: 'notch',
      isDesktopOverlay: true,
      backdrop: { luminance: 0.9, color: '#FFFFFF', contrast: 0 },
      adaptiveBackdrop: true,
    }),
    'dark'
  );
  assert.equal(
    resolveIslandSurfacePolarity({
      variant: 'light',
      tone: 'dark',
      silhouette: 'notch',
      isDesktopOverlay: true,
      backdrop: { luminance: 0.1, color: '#000000', contrast: 0 },
      adaptiveBackdrop: true,
    }),
    'light'
  );
  // Notch stays dark obsidian on desktop overlay even with bright adjacent strip unless Light Glass is chosen.
  assert.equal(
    resolveIslandSurfacePolarity({
      variant: 'regular',
      tone: 'light',
      silhouette: 'notch',
      isDesktopOverlay: true,
      backdrop: { luminance: 0.8, color: '#E2E8F0', contrast: 0 },
      adaptiveBackdrop: true,
    }),
    'dark'
  );
  // Dynamic Island adapts to sampled desktop luminance when adaptive_backdrop is enabled.
  assert.equal(
    resolveIslandSurfacePolarity({
      variant: 'regular',
      tone: 'adaptive',
      silhouette: 'dynamic_island',
      isDesktopOverlay: true,
      backdrop: { luminance: 0.8, color: '#E2E8F0', contrast: 0 },
      adaptiveBackdrop: true,
    }),
    'light'
  );
  assert.equal(
    resolveIslandSurfacePolarity({
      variant: 'regular',
      tone: 'light',
      silhouette: 'dynamic_island',
      isDesktopOverlay: true,
      backdrop: { luminance: 0.2, color: '#0F172A', contrast: 0 },
      adaptiveBackdrop: true,
    }),
    'dark'
  );
});

test('idle glass without media/studio stays neutral or follows desktop backdrop instead of forcing cyan', () => {
  const idleNoBackdrop = resolveLiquidGlassOptics(cfg, {
    isLightSurface: false,
    hasAmbientSource: false,
    canSampleBackdrop: false,
  });
  const [r, g, b] = idleNoBackdrop.body.tintColor.match(/\d+/g)!.map(Number);
  assert.ok(Math.abs(b - r) <= 45, 'neutral smoked obsidian tint without cyan cast');
  assert.ok(idleNoBackdrop.body.tintAlpha <= 0.06, 'very restrained idle tint alpha');

  const idleWarmBackdrop = resolveLiquidGlassOptics(cfg, {
    isLightSurface: false,
    hasAmbientSource: false,
    canSampleBackdrop: false,
    backdrop: { luminance: 0.25, color: '#B45309', contrast: 0.2 },
  });
  const [wr, , wb] = idleWarmBackdrop.body.tintColor.match(/\d+/g)!.map(Number);
  assert.ok(wr > wb, 'idle tint follows warm desktop backdrop rather than cyan');
});

test('Apple Liquid Glass body stays translucent on visible backdrops and enables perimeter lensRim', () => {
  const legacyCfg = materialConfigFromSettings({ opacity: 0.78 }, '#38BDF8');
  const stage = resolveLiquidGlassOptics(legacyCfg, {
    isLightSurface: false,
    canSampleBackdrop: true,
    silhouette: 'dynamic_island',
  });
  assert.ok(stage.body.alpha < 0.45, `expected translucent body alpha, got ${stage.body.alpha}`);
  assert.equal(stage.lensRim.enabled, true);
  assert.ok(stage.lensRim.blurPx < stage.backdrop.blurPx, 'lens rim stays sharper than interior blur');
  assert.ok(stage.lensRim.saturation > stage.backdrop.saturation, 'lens rim boosts color saturation');

  const spatialOverlay = resolveLiquidGlassOptics(cfg, {
    isLightSurface: false,
    canSampleBackdrop: false,
    backdrop: {
      luminance: 0.3,
      color: '#334155',
      contrast: 0.4,
      paletteGrid: ['#0f172a', '#1e293b', '#ea580c', '#f97316', '#0f172a', '#334155', '#fb923c', '#f59e0b'],
    },
  });
  assert.equal(spatialOverlay.lensRim.enabled, true);
  assert.ok(spatialOverlay.body.alpha < 0.45);
});

test('glass material presets differentiate translucency and thickness', () => {
  const base = normalizeIslandGlassSettings();
  const ultra = applyVariantToGlassSettings(base, 'ultra-thin');
  const thick = applyVariantToGlassSettings(base, 'thick');
  assert.ok(ultra.opacity < base.opacity);
  assert.ok(thick.opacity > base.opacity);
  assert.ok(thick.blur > ultra.blur);
});

test('live lens: transmissive like Liquid Glass, lightly frosted, dims bright scenes', () => {
  const heavy = materialConfigFromSettings({ opacity: 0.78 }, '#38BDF8', 'dark');
  const env = (luminance: number) => ({
    isLightSurface: false,
    liveLens: true,
    silhouette: 'dynamic_island' as const,
    backdrop: { luminance, color: '#808080', contrast: 0.2 },
  });
  const painted = resolveLiquidGlassOptics(heavy, { isLightSurface: false, canSampleBackdrop: true });
  const onWhite = resolveLiquidGlassOptics(heavy, env(0.95));
  const onDark = resolveLiquidGlassOptics(heavy, env(0.05));
  assert.ok(onWhite.body.alpha <= 0.36, `body stays see-through (${onWhite.body.alpha})`);
  assert.ok(onWhite.body.alpha < painted.body.alpha);
  assert.ok(onWhite.backdrop.enabled && onWhite.backdrop.blurPx >= 3 && onWhite.backdrop.blurPx <= 12);
  // Regression: the glass went darker as soon as a bright app was behind it (brightness fell
  // from 0.97 to 0.69). The dimming is part of the material and stays the same.
  assert.equal(onWhite.backdrop.brightness, onDark.backdrop.brightness, 'same dimming over bright and dark apps');
  assert.ok(onWhite.backdrop.brightness >= 0.9, `glass stays clear (${onWhite.backdrop.brightness})`);
  assert.ok(onWhite.refraction.scale > painted.refraction.scale, 'real content gets full rim lensing');
  assert.equal(normalizeIslandGlassSettings({}).backdrop_lensing, true);
});

test('squircle bezel profile keeps inner labels flat and bends steeply at the rim', () => {
  assert.equal(squircleBezelSlope(20, 20), 0);
  assert.ok(squircleBezelSlope(13, 20) < 0.05, 'inner shoulder stays optically flat for legible labels');
  assert.ok(squircleBezelSlope(2, 20) > 0.45);
  assert.equal(squircleBezelSlope(0, 20), 1);
});

test('Apple Clear Liquid Glass variant minimizes paint veil and maximizes rim refraction', () => {
  const base = normalizeIslandGlassSettings();
  const clear = applyVariantToGlassSettings(base, 'clear');
  assert.ok(clear.opacity < base.opacity * 0.5);
  assert.ok(clear.blur < base.blur);
  assert.ok(clear.refraction > base.refraction);
  const clearCfg = materialConfigFromSettings(base, '#38BDF8', 'clear');
  const regCfg = materialConfigFromSettings(base, '#38BDF8', 'regular');
  const clearOptics = resolveLiquidGlassOptics(clearCfg, {
    isLightSurface: false,
    canSampleBackdrop: true,
    variant: 'clear',
  });
  const regOptics = resolveLiquidGlassOptics(regCfg, {
    isLightSurface: false,
    canSampleBackdrop: true,
    variant: 'regular',
  });
  assert.ok(clearOptics.body.alpha < regOptics.body.alpha);
  assert.equal(clearOptics.outerShadow.alpha, 0, 'outer shadow stays disabled');
});

test('neutral Liquid Glass base avoids cyan/blue cast in dark and light surfaces', () => {
  const defaults = normalizeIslandGlassSettings();
  assert.ok(defaults.ambient_tint >= 0.25 && defaults.ambient_tint <= 0.4, `calibrated ambient_tint=${defaults.ambient_tint}`);

  for (const isLightSurface of [false, true]) {
    const neutralCfg = materialConfigFromSettings(defaults, '');
    const optics = resolveLiquidGlassOptics(neutralCfg, {
      isLightSurface,
      hasAmbientSource: false,
      canSampleBackdrop: true,
    });
    const [br, bg, bb] = optics.body.baseColor.match(/\d+/g)!.map(Number);
    const [lr, lg, lb] = optics.body.litColor.match(/\d+/g)!.map(Number);
    const [sr, sg, sb] = optics.specular.color.match(/\d+/g)!.map(Number);

    assert.ok(Math.abs(bb - br) <= 10 && Math.abs(bg - br) <= 10, `neutral baseColor expected: ${optics.body.baseColor}`);
    assert.ok(Math.abs(lb - lr) <= 10 && Math.abs(lg - lr) <= 10, `neutral litColor expected: ${optics.body.litColor}`);
    assert.ok(Math.abs(sb - sr) <= 6 && Math.abs(sg - sr) <= 6, `neutral white/silver specular expected: ${optics.specular.color}`);
    assert.ok(optics.backdrop.saturation <= 155, `moderate saturation prevents neon cast: ${optics.backdrop.saturation}`);
  }
});
