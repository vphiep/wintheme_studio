import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GLASS_FAMILY_OPTICS,
  backdropSampleFromFrame,
  cloneLensParams,
  lensVeilAmount,
  glassFamilyFor,
  lensShapeDistance,
  lensShapeFor,
  resolveLensForeground,
  resolveLensParams,
  roundBoxDistance,
  stepLensParams,
} from './liquidGlassLens.ts';
import { materialConfigFromSettings } from './LiquidGlassOptics.ts';

const cfg = materialConfigFromSettings(null, '#38BDF8', 'regular');

test('rounded box distance: negative inside, zero on the edge, positive outside', () => {
  const box = { cx: 50, cy: 20, hx: 50, hy: 20, r: 20 };
  assert.ok(roundBoxDistance(50, 20, box) < 0);
  assert.ok(Math.abs(roundBoxDistance(50, 0, box)) < 1e-9);
  assert.ok(Math.abs(roundBoxDistance(100, 20, box)) < 1e-9);
  assert.ok(roundBoxDistance(110, 20, box) > 0);
  // A pill's corner is round: the box's corner point lies outside it.
  assert.ok(roundBoxDistance(0, 0, box) > 0);
});

test('floating island: the outline is the full pill', () => {
  const s = lensShapeFor(360, 36, 18, 0);
  assert.equal(s.attach, 0);
  assert.ok(Math.abs(lensShapeDistance(180, 0, s)) < 1e-9);
  assert.ok(Math.abs(lensShapeDistance(180, 36, s)) < 1e-9);
  assert.ok(lensShapeDistance(180, 18, s) < -17);
});

test('attached notch: no rim along the top edge, rim at the bottom', () => {
  const s = lensShapeFor(360, 36, 12, 1);
  // Top centre is deep inside (the box runs up past the screen edge).
  assert.ok(lensShapeDistance(180, 0, s) < -30);
  assert.ok(Math.abs(lensShapeDistance(180, 36, s)) < 1e-9);
  // Well below the top, beside the body, is outside.
  assert.ok(lensShapeDistance(4, 30, s) > 0);
});

test('attached notch: the ears melt into the top edge as concave fillets', () => {
  const s = lensShapeFor(360, 36, 12, 1);
  // Just beside the body at the very top lies inside the fillet; lower down it does not.
  assert.ok(lensShapeDistance(16, 0.5, s) < 0);
  assert.ok(lensShapeDistance(16, 30, s) > 0);
});

test('lens params: the bevel never folds (the pull stays inside it)', () => {
  const strong = materialConfigFromSettings({ refraction: 1, thickness: 1 }, '#000000', 'regular');
  const p = resolveLensParams(strong, { isLightSurface: false, pressed: true }, 200);
  assert.ok(p.pullPx > 0);
  assert.ok(p.pullPx < p.bevelPx);
});

test('lens params: the bevel stays a rim on a small pill', () => {
  const p = resolveLensParams(cfg, { isLightSurface: false }, 36);
  assert.ok(p.bevelPx <= 36 * 0.25);
  assert.ok(p.bevelPx >= 3);
});

test('lens params (adaptive veil opted in): veiled only as the backdrop needs', () => {
  const dark = resolveLensParams(cfg, { isLightSurface: false, adaptation: 1 }, 60);
  const light = resolveLensParams(cfg, { isLightSurface: true, adaptation: 1 }, 60);
  // Mostly clear over a backdrop that already contrasts with the labels...
  assert.ok(dark.veilBase < 0.2);
  assert.ok(light.veilBase < 0.25);
  // ...a light veil more over one that does not, never a grey slab.
  assert.ok(dark.veilMax >= 0.15 && dark.veilMax <= 0.4);
  assert.equal(dark.veilMode, 1);
  assert.equal(light.veilMode, -1);
  assert.ok(dark.veil.every((c) => c < 0.1));
  assert.ok(light.veil.every((c) => c > 0.9));
});

test('lens params: reduced transparency gives a near-opaque, unbent surface', () => {
  const p = resolveLensParams(cfg, { isLightSurface: false, reducedTransparency: true }, 60);
  assert.ok(p.veilBase >= 0.9);
  assert.equal(p.pullPx, 0);
  assert.equal(p.dispersion, 0);
});

test('lens params: ambient colour washes the glass lightly', () => {
  const neutral = resolveLensParams(cfg, { isLightSurface: false }, 60);
  const red = resolveLensParams(cfg, { isLightSurface: false, ambientHex: '#FF0000' }, 60);
  assert.equal(neutral.ambientMix, 0);
  assert.deepEqual(red.ambient, [1, 0, 0]);
  assert.ok(red.ambientMix > 0 && red.ambientMix <= 0.12);
});

test('lens params: the light direction is a unit vector', () => {
  const p = resolveLensParams(cfg, { isLightSurface: false }, 60);
  assert.ok(Math.abs(Math.hypot(p.light[0], p.light[1]) - 1) < 1e-9);
});

test('lens params: Clear Liquid Glass keeps crystal center with ~35% adaptive contrast veil', () => {
  const clearCfg = materialConfigFromSettings(null, '#38BDF8', 'clear');
  const reg = resolveLensParams(cfg, { isLightSurface: false, surfaceVariant: 'regular', adaptation: 1 }, 60);
  const clear = resolveLensParams(clearCfg, { isLightSurface: false, surfaceVariant: 'clear', adaptation: 1 }, 60);
  assert.ok(clear.veilBase < reg.veilBase);
  assert.ok(clear.blurPx < reg.blurPx);
  assert.ok(clear.veilMax >= 0.3 && clear.veilMax <= 0.4, `expected ~35% veil cap, got ${clear.veilMax}`);
});

test('material families: dark / light / clear variants are Clear glass, thick is Frosted', () => {
  assert.equal(glassFamilyFor('dark'), 'clear');
  assert.equal(glassFamilyFor('light'), 'clear');
  assert.equal(glassFamilyFor('clear'), 'clear');
  assert.equal(glassFamilyFor('regular'), 'regular');
  assert.equal(glassFamilyFor('thick'), 'frosted');
  // A frosted theme stays frosted whatever the variant.
  assert.equal(glassFamilyFor('dark', 'frosted'), 'frosted');
});

test('material families: transmission, diffusion and bend are distinct, not one blur slider', () => {
  const base = materialConfigFromSettings(null, '#38BDF8');
  const at = (family: 'clear' | 'regular' | 'frosted') =>
    resolveLensParams(base, { isLightSurface: false, family }, 120);
  const clear = at('clear');
  const regular = at('regular');
  const frosted = at('frosted');
  // Clear lets the most through: no diffuse scatter, the sharpest face, the least veil.
  assert.equal(clear.scatter, 0);
  assert.ok(clear.blurPx < regular.blurPx && regular.blurPx < frosted.blurPx);
  assert.ok(clear.veilBase < regular.veilBase && regular.veilBase < frosted.veilBase);
  // Frosted diffuses light (scatter + grain) and bends the scene the least.
  assert.ok(frosted.scatter > regular.scatter && regular.scatter > 0);
  assert.ok(frosted.grain > regular.grain);
  assert.ok(frosted.pullPx / frosted.bevelPx < clear.pullPx / clear.bevelPx);
  // No family paints a fixed coat: the veil over a contrasting backdrop stays light.
  for (const p of [clear, regular, frosted]) assert.ok(p.veilBase <= 0.15, `${p.family} ${p.veilBase}`);
  // Every family takes on some of the backdrop's own colour, Frosted the most.
  assert.ok(frosted.envTint > clear.envTint && clear.envTint > 0);
  // The family's character comes from its optics table.
  assert.equal(GLASS_FAMILY_OPTICS.frosted.saturation, frosted.saturation);
});

test('lens params: lower transmission adds veil and scatter; adaptation scales the veil', () => {
  const base = materialConfigFromSettings(null, '#38BDF8');
  const full = resolveLensParams(base, { isLightSurface: false, family: 'regular' }, 80);
  const half = resolveLensParams(base, { isLightSurface: false, family: 'regular', transmission: 0.5 }, 80);
  assert.ok(half.veilBase > full.veilBase);
  assert.ok(half.scatter > full.scatter);
  const off = resolveLensParams(base, { isLightSurface: false, family: 'regular', adaptation: 0 }, 80);
  assert.equal(off.veilMax, 0);
});

// Regression: the island glass turned darker as soon as another app was open. The veil followed
// the brightness behind the glass, so a bright title bar / browser tab strip under the island
// dimmed the same material by ~35 % that a dark wallpaper left clear.
test('material identity: the same material is veiled the same over the desktop and over apps', () => {
  const base = materialConfigFromSettings(null, '#38BDF8');
  for (const family of ['clear', 'regular', 'frosted'] as const) {
    for (const isLightSurface of [false, true]) {
      const p = resolveLensParams(base, { isLightSurface, family }, 44);
      assert.equal(p.veilMax, 0, `${family} light=${isLightSurface}`);
      const wallpaper = lensVeilAmount(p, 0.18); // dark desktop wallpaper
      const browser = lensVeilAmount(p, 0.97); // white browser tab strip
      const explorer = lensVeilAmount(p, 0.9); // File Explorer title bar
      const darkApp = lensVeilAmount(p, 0.08); // dark-mode app
      assert.equal(browser, wallpaper);
      assert.equal(explorer, wallpaper);
      assert.equal(darkApp, wallpaper);
      // ...and the material stays clear: never a dark or white slab.
      assert.ok(wallpaper <= 0.12, `${family} veil ${wallpaper}`);
    }
  }
});

test('material identity: the backdrop-driven veil exists only when explicitly opted in', () => {
  const base = materialConfigFromSettings(null, '#38BDF8');
  const p = resolveLensParams(base, { isLightSurface: false, family: 'clear', adaptation: 1 }, 44);
  assert.ok(lensVeilAmount(p, 0.97) > lensVeilAmount(p, 0.18) + 0.3);
});

test('backdropSampleFromFrame measures lightness and mean colour for behind-glass typography', () => {
  const solid = (r: number, g: number, b: number) => {
    const px = new Uint8Array(32 * 32 * 4);
    for (let i = 0; i < px.length; i += 4) {
      px[i] = r;
      px[i + 1] = g;
      px[i + 2] = b;
      px[i + 3] = 255;
    }
    return backdropSampleFromFrame(px, 32, 32);
  };
  const white = solid(245, 247, 250);
  const dark = solid(24, 28, 36);
  assert.ok(white.lightness > 0.95);
  assert.equal(white.color, '#F5F7FA');
  assert.ok(dark.lightness < 0.15);
  assert.equal(dark.color, '#181C24');
});

test('resolveLensForeground preserves hysteresis while flipping cleanly across desktop vs bright app', () => {
  const onDesktop = resolveLensForeground({
    family: 'clear',
    isLightSurface: false,
    veilAlpha: 0.02,
    backgroundLuminance: 0.18,
    backgroundColor: '#1E293B',
  });
  assert.equal(onDesktop.appearanceInfo.foregroundScheme, 'light-content');

  const onBrowser = resolveLensForeground({
    family: 'clear',
    isLightSurface: false,
    veilAlpha: 0.02,
    backgroundLuminance: 0.96,
    backgroundColor: '#F8FAFC',
    previousScheme: 'light-content',
  });
  assert.equal(onBrowser.appearanceInfo.foregroundScheme, 'dark-content');
  assert.ok(onBrowser.appearanceInfo.primaryContrast >= 4.5);
});

test('resolveLensForeground flips Frosted WebGL2 glass to dark-content over bright white apps', () => {
  const onDark = resolveLensForeground({
    family: 'frosted',
    isLightSurface: false,
    veilAlpha: 0.08,
    backgroundLuminance: 0.14,
    backgroundColor: '#182030',
  });
  assert.equal(onDark.appearanceInfo.foregroundScheme, 'light-content');
  assert.ok(onDark.appearanceInfo.primaryContrast >= 4.5);

  const onWhiteApp = resolveLensForeground({
    family: 'frosted',
    isLightSurface: false,
    veilAlpha: 0.08,
    backgroundLuminance: 0.96,
    backgroundColor: '#F8FAFC',
    previousScheme: 'light-content',
  });
  assert.equal(
    onWhiteApp.appearanceInfo.foregroundScheme,
    'dark-content',
    'Frosted WebGL2 glass has no 52% dark coat and must switch to dark ink over bright apps'
  );
  assert.ok(onWhiteApp.appearanceInfo.primaryContrast >= 4.5);
});

test('stepLensParams interpolates smoothly across 120Hz frames and settles identically in-place', () => {
  const idle = resolveLensParams(cfg, { isLightSurface: false, hovered: false }, 42);
  const hovered = resolveLensParams(cfg, { isLightSurface: false, hovered: true, ambientHex: '#FF4080' }, 186);

  const buf = cloneLensParams(idle);
  const first = stepLensParams(buf, hovered, 1 / 120, buf);
  assert.equal(first.params, buf, 'must reuse target buffer for zero per-frame allocations');
  assert.equal(first.settled, false);
  assert.ok(buf.brightness > idle.brightness && buf.brightness < hovered.brightness);
  assert.ok(buf.bevelPx > idle.bevelPx && buf.bevelPx < hovered.bevelPx);
  assert.ok(Math.abs(Math.hypot(buf.light[0], buf.light[1]) - 1) < 1e-6);

  let settled = false;
  for (let i = 0; i < 90; i++) {
    settled = stepLensParams(buf, hovered, 1 / 120, buf).settled;
    if (settled) break;
  }
  assert.equal(settled, true, 'optical interpolation must settle within 750ms');
  assert.equal(buf.brightness, hovered.brightness);
  assert.equal(buf.bevelPx, hovered.bevelPx);
  assert.deepEqual(buf.ambient, hovered.ambient);
});
