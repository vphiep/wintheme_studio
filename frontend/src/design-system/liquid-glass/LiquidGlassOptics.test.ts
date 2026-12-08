import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIslandPath,
  lightDirectionFromAngle,
  materialConfigFromSettings,
  normalizeIslandGlassSettings,
  resolveIslandSurfacePolarity,
  resolveLiquidGlassOptics,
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
  // bright backdrop -> denser body for readability
  assert.ok(white.body.alpha > black.body.alpha);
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
