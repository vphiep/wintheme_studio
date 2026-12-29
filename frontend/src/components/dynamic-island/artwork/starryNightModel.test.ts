import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  STARRY_NIGHT_ASPECT,
  STARRY_NIGHT_CELESTIAL_ANCHORS,
  STARRY_NIGHT_HEIGHT,
  STARRY_NIGHT_VISUAL_CALIBRATION,
  STARRY_NIGHT_WIDTH,
  computeStarryNight3DCamera,
  computeStarryNight3DCompositionTarget,
  computeStarryNight3DViewport,
  computeStarryNightTriangleCount,
  createStarryNightCameraSpring,
  resolveAspectLockedStarryNightViewport,
  resolveStarryNightMotionProfile,
  resolveStarryNightQualityConfig,
  stepStarryNightCameraSpring,
} from './starryNightModel.ts';
import {
  buildStarryNightGrid,
  computeStarryNightImageMaps,
} from './starryNight3dRenderer.ts';
import {
  ISLAND_THEME_IDS,
  getIslandTheme,
  getProfileMaterialCapabilities,
  resolveIslandControlTokens,
} from '../islandThemes.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = join(HERE, '..', '..', '..');

test('resolveAspectLockedStarryNightViewport enforces exact 1:1 artwork proportions across every Island state and mid-transition', () => {
  const cases = [
    { name: 'Expanded default', w: 476, h: 316, state: 'expanded' as const },
    { name: 'Expanded wide', w: 520, h: 228, state: 'expanded' as const },
    { name: 'Compact Dynamic Island', w: 264, h: 40, state: 'idle' as const },
    { name: 'Compact Notch', w: 476, h: 34, state: 'idle' as const },
    { name: 'Minimal pill', w: 220, h: 34, state: 'idle' as const },
    { name: 'Notification DI', w: 444, h: 92, state: 'notification' as const },
    { name: 'Music Player Compact', w: 384, h: 56, state: 'media' as const },
    { name: 'Lyrics wide card', w: 640, h: 212, state: 'media' as const },
    { name: 'Portrait Hero', w: 308, h: 458, state: 'media' as const },
  ];

  for (const c of cases) {
    const vp = computeStarryNight3DViewport(c.w, c.h, c.state);
    const cropAspect = (vp.uSpan * STARRY_NIGHT_WIDTH) / (vp.vSpan * STARRY_NIGHT_HEIGHT);
    const containerAspect = c.w / c.h;
    const relErr = Math.abs(cropAspect - containerAspect) / containerAspect;
    assert.ok(
      relErr < 1e-4,
      `${c.name} (${c.w}x${c.h}): non-uniform stretch detected (cropAspect=${cropAspect.toFixed(4)} vs containerAspect=${containerAspect.toFixed(4)})`
    );
    assert.ok(vp.uMin >= 0 && vp.uMin + vp.uSpan <= 1, `${c.name}: u bounds valid`);
    assert.ok(vp.vMin >= 0 && vp.vMin + vp.vSpan <= 1, `${c.name}: v bounds valid`);
  }

  // Mid-transition trajectory (Expanded 476x316 -> Compact 264x40) maintains exact 1:1 ratio every frame
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const w = 476 + (264 - 476) * t;
    const h = 316 + (40 - 316) * t;
    const vp = resolveAspectLockedStarryNightViewport(w, h, 0.5, 0.5 - 0.2 * t, 1.0);
    const cropAspect = (vp.uSpan * STARRY_NIGHT_WIDTH) / (vp.vSpan * STARRY_NIGHT_HEIGHT);
    const relErr = Math.abs(cropAspect - w / h) / (w / h);
    assert.ok(relErr < 1e-4, `mid-transition t=${t}: relErr=${relErr}`);
  }
});

test('adaptive focal composition selects authentic regions per Island presentation', () => {
  const expanded = computeStarryNight3DViewport(476, 316, 'expanded');
  const compact = computeStarryNight3DViewport(264, 40, 'idle');
  const notif = computeStarryNight3DViewport(444, 92, 'notification');
  const portrait = computeStarryNight3DViewport(308, 458, 'media');
  const minimal = computeStarryNight3DCompositionTarget(476, 34, 'idle');

  // Expanded reveals nearly the entire vertical painting (sky + moon + cypress + village)
  assert.ok(expanded.vSpan > 0.78, `expanded vSpan=${expanded.vSpan}`);
  assert.ok(Math.abs(expanded.centerV - 0.5) < 0.03);

  // Compact & Notification focus on the iconic swirling sky & glowing moon/stars band (not stretched or village-clipped)
  assert.ok(compact.centerV >= 0.27 && compact.centerV <= 0.33, `compact centerV=${compact.centerV}`);
  assert.ok(notif.centerV >= 0.27 && notif.centerV <= 0.34, `notif centerV=${notif.centerV}`);
  assert.ok(compact.vSpan < 0.25, 'compact crops vertically instead of squeezing 1.26:1 artwork');

  // Portrait shifts gently left to frame cypress + double spiral + Saint-Rémy church steeple together
  assert.ok(portrait.centerU < 0.47, `portrait centerU=${portrait.centerU}`);
  assert.ok(portrait.vSpan > 0.96, `portrait preserves full sky-to-village height`);

  // Minimal / Notch pill restrains wave amplitude relative to Expanded
  assert.ok(minimal.motionScale < expanded.motionScale);
  assert.ok(minimal.motionScale >= 0.46 && minimal.motionScale <= 0.80);
});

test('camera perspective avoids horizontal fisheye and camera spring stays critically damped', () => {
  const expandedCam = computeStarryNight3DCamera(476, 316);
  const compactCam = computeStarryNight3DCamera(264, 40);
  const notchCam = computeStarryNight3DCamera(476, 34);

  assert.ok(expandedCam.fovDeg <= 34.01);
  assert.ok(compactCam.fovDeg < expandedCam.fovDeg, 'wide pill caps horizontal FOV cleanly');
  assert.ok(notchCam.fovDeg < compactCam.fovDeg);

  const sp = createStarryNightCameraSpring();
  for (let i = 0; i < 90; i++) stepStarryNightCameraSpring(sp, 1, 0, true, 0.016);
  assert.ok(Math.abs(sp.yaw) > 0.05 && Math.abs(sp.yaw) <= 0.10);
  assert.ok(Math.abs(sp.pitch) > 0.04 && Math.abs(sp.pitch) <= 0.08);

  for (let i = 0; i < 150; i++) stepStarryNightCameraSpring(sp, 0.5, 0.5, false, 0.016);
  assert.ok(Math.abs(sp.yaw) < 0.002 && Math.abs(sp.pitch) < 0.002, 'returns calmly to neutral');
});

test('quality tiers, mesh topology, and motion profile respect Low Power, reduced-motion, and hidden states', () => {
  const lowCfg = resolveStarryNightQualityConfig('low');
  const balCfg = resolveStarryNightQualityConfig('balanced');
  const highCfg = resolveStarryNightQualityConfig('high');
  assert.ok(computeStarryNightTriangleCount(lowCfg) < computeStarryNightTriangleCount(balCfg));
  assert.ok(computeStarryNightTriangleCount(balCfg) < computeStarryNightTriangleCount(highCfg));

  const grid = buildStarryNightGrid(12, 8);
  assert.equal(grid.vertexCount, 13 * 9);
  assert.equal(grid.triangleCount, 12 * 8 * 2);
  assert.equal(grid.indices.length, grid.triangleCount * 3);

  const hidden = resolveStarryNightMotionProfile({
    visualState: 'expanded',
    performanceQuality: 'high',
    reducedMotion: false,
    hidden: true,
    documentHidden: false,
    offscreen: false,
    isPlaying: true,
    audioReactivityEnabled: true,
  });
  assert.equal(hidden.active, false);
  assert.equal(hidden.targetFps, 0);

  const reduced = resolveStarryNightMotionProfile({
    visualState: 'expanded',
    performanceQuality: 'high',
    reducedMotion: true,
    hidden: false,
    documentHidden: false,
    offscreen: false,
    isPlaying: false,
    audioReactivityEnabled: false,
  });
  assert.equal(reduced.active, false);
  assert.equal(reduced.staticOnly, true);

  const lowPow = resolveStarryNightMotionProfile({
    visualState: 'expanded',
    performanceQuality: 'low',
    reducedMotion: false,
    hidden: false,
    documentHidden: false,
    offscreen: false,
    isPlaying: false,
    audioReactivityEnabled: false,
  });
  assert.equal(lowPow.active, true);
  assert.equal(lowPow.targetFps, 24);
  assert.equal(lowPow.dprCap, 1.0);
});

test('real bundled Starry Night painting derives faithful regional depth, brushstroke coherence, celestial mask, and mobility hierarchy', () => {
  const assetPath = join(SRC_ROOT, 'assets', 'starry-night-artwork.jpg');
  const W = 256;
  const H = 203;
  const raw = execFileSync('ffmpeg', [
    '-v', 'error',
    '-i', assetPath,
    '-vf', `scale=${W}:${H}:flags=lanczos`,
    '-f', 'rawvideo',
    '-pix_fmt', 'rgba',
    '-',
  ]);
  assert.equal(raw.length, W * H * 4);

  const maps = computeStarryNightImageMaps(raw, W, H);
  assert.equal(maps.depthMobilityData.length, W * H * 4);
  assert.equal(maps.flowDirectionData.length, W * H * 4);

  const avgRegion = (u0: number, u1: number, v0: number, v1: number) => {
    let depth = 0, mob = 0, cel = 0, coh = 0, cnt = 0;
    let dMin = 1, dMax = 0;
    for (let y = Math.floor(v0 * H); y < Math.floor(v1 * H); y++) {
      for (let x = Math.floor(u0 * W); x < Math.floor(u1 * W); x++) {
        const i = (y * W + x) * 4;
        const d = maps.depthMobilityData[i] / 255;
        depth += d;
        if (d < dMin) dMin = d;
        if (d > dMax) dMax = d;
        mob += maps.depthMobilityData[i + 1] / 255;
        cel += maps.depthMobilityData[i + 3] / 255;
        coh += maps.flowDirectionData[i + 2] / 255;
        cnt++;
      }
    }
    return {
      depth: depth / cnt,
      depthSpread: dMax - dMin,
      mob: mob / cnt,
      cel: cel / cnt,
      coh: coh / cnt,
    };
  };

  const centralSwirl = avgRegion(0.36, 0.72, 0.22, 0.50);
  const upperSky = avgRegion(0.30, 0.74, 0.04, 0.22);
  const moonZone = avgRegion(0.84, 0.95, 0.10, 0.25);
  const cypressCore = avgRegion(0.14, 0.28, 0.60, 0.94);
  const villageCore = avgRegion(0.50, 0.92, 0.78, 0.96);

  // Mobility hierarchy: Central Swirl (High) > Upper Sky (Med-High) > Moon/Star Halo (Med) > Cypress (Low) > Village (Very Low)
  assert.ok(centralSwirl.mob > 0.80, `central swirl mobility=${centralSwirl.mob.toFixed(3)}`);
  assert.ok(upperSky.mob > 0.70, `upper sky mobility=${upperSky.mob.toFixed(3)}`);
  assert.ok(moonZone.mob > 0.35 && moonZone.mob < centralSwirl.mob, `moon mobility=${moonZone.mob.toFixed(3)}`);
  assert.ok(cypressCore.mob < 0.32 && cypressCore.mob > villageCore.mob, `cypress=${cypressCore.mob.toFixed(3)} > village=${villageCore.mob.toFixed(3)}`);
  assert.ok(villageCore.mob < 0.14, `village must remain calm & grounded: mob=${villageCore.mob.toFixed(3)}`);

  // Full-surface depth variation across sky, dark cypress, and village
  assert.ok(centralSwirl.depthSpread > 0.25, `sky depth spread=${centralSwirl.depthSpread.toFixed(3)}`);
  assert.ok(cypressCore.depth > 0.52, `cypress foreground elevation=${cypressCore.depth.toFixed(3)}`);
  assert.ok(moonZone.cel > 0.45, `moon celestial mask=${moonZone.cel.toFixed(3)}`);
  assert.ok(villageCore.cel < 0.02, `village must not receive star glow: cel=${villageCore.cel.toFixed(3)}`);
  assert.ok(centralSwirl.coh > 0.40, `strong structure-tensor brushstroke coherence=${centralSwirl.coh.toFixed(3)}`);
  assert.equal(STARRY_NIGHT_CELESTIAL_ANCHORS.length, 12, '1 crescent moon + 11 painted stars');
  assert.ok(Math.abs(STARRY_NIGHT_ASPECT - 1280 / 1014) < 1e-6);
});

test('The Starry Night registers cleanly as an Appearance Mode without modifying Cosmic Fluid or adding uploads', () => {
  assert.ok(ISLAND_THEME_IDS.includes('starry-night-3d'));
  const def = getIslandTheme('starry-night-3d');
  assert.equal(def.artworkTheme, 'starry-night-3d');
  assert.equal(def.surfaceStyle, 'glass');
  assert.equal(def.polarity, 'dark');
  assert.equal(def.usesLiveLens, false);

  const caps = getProfileMaterialCapabilities('starry-night-3d');
  assert.equal(caps.supportsRefraction, true);
  assert.equal(caps.supportsBlur, false);

  const tokens = resolveIslandControlTokens('starry-night-3d');
  assert.equal(tokens.themeId, 'starry-night-3d');
  assert.equal(tokens.polarity, 'dark');

  const glassSrc = readFileSync(join(SRC_ROOT, 'components', 'dynamic-island', 'DynamicIslandGlass.tsx'), 'utf8');
  assert.match(glassSrc, /StarryNightArtworkLayer/);
  assert.match(glassSrc, /artworkTheme === 'starry-night-3d'/);

  const pickerSrc = readFileSync(join(SRC_ROOT, 'components', 'dynamic-island', 'IslandThemePicker.tsx'), 'utf8');
  assert.match(pickerSrc, /starry-night-artwork\.jpg/);
  assert.doesNotMatch(pickerSrc, /type="file"/);

  const enJson = JSON.parse(
    readFileSync(join(SRC_ROOT, 'localization', 'locales', 'en-US', 'dynamic-island.json'), 'utf8')
  );
  assert.equal(enJson.themes.items['starry-night-3d'].title, 'The Starry Night');
  assert.match(enJson.themes.items['starry-night-3d'].description, /Vincent van Gogh/);

  // Dedicated visual calibration stays restrained and isolated to Starry Night (no milky SVG wash)
  assert.ok(STARRY_NIGHT_VISUAL_CALIBRATION.artworkExposure >= 1.05 && STARRY_NIGHT_VISUAL_CALIBRATION.artworkExposure <= 1.35);
  assert.ok(STARRY_NIGHT_VISUAL_CALIBRATION.blueSaturation >= 1.08 && STARRY_NIGHT_VISUAL_CALIBRATION.blueSaturation <= 1.40);
  assert.ok(STARRY_NIGHT_VISUAL_CALIBRATION.glassScrimScale > 0 && STARRY_NIGHT_VISUAL_CALIBRATION.glassScrimScale <= 0.45);
  assert.ok(def.specularAlphaScale <= 0.40, 'prevents milky white SVG veil from washing out the painting');
});
