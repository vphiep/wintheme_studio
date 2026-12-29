import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COSMIC_ARTWORK_ASPECT,
  COSMIC_ARTWORK_HEIGHT,
  COSMIC_ARTWORK_WIDTH,
  COSMIC_BUBBLE_SPECS,
  DEFAULT_COSMIC_ANIMATION_MODE,
  computeCosmic3DCamera,
  computeCosmic3DCompositionTarget,
  computeCosmic3DFluidViewport,
  computeCosmicFluidViewport,
  createCosmic3DCameraSpring,
  normalizeCosmicAnimationMode,
  resolveAspectLockedCosmicViewport,
  resolveCosmic3DQualityConfig,
  resolveCosmicFluidMotionProfile,
  stepCosmic3DCameraSpring,
} from './cosmicFluidModel.ts';
import {
  buildSubdividedGrid,
  computeCosmic3DTriangleCount,
  computeImageDerivedDepthBuffer,
} from './cosmicFluid3dRenderer.ts';
import {
  getIslandTheme,
  getProfileMaterialCapabilities,
  resolveIslandControlTokens,
} from '../islandThemes.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = join(HERE, '..', '..', '..');

test('computeCosmicFluidViewport frames the warm molten river in compact pill and smoothly opens in expanded view', () => {
  const compact = computeCosmicFluidViewport(264, 40);
  const mediaPill = computeCosmicFluidViewport(360, 52);
  const notification = computeCosmicFluidViewport(420, 88);
  const expanded = computeCosmicFluidViewport(476, 316);

  assert.equal(COSMIC_ARTWORK_WIDTH, 1024);
  assert.equal(COSMIC_ARTWORK_HEIGHT, 576);

  for (const vp of [compact, mediaPill, notification, expanded]) {
    assert.ok(vp.uMin >= 0 && vp.uMin + vp.uSpan <= 1, 'horizontal bounds within [0, 1]');
    assert.ok(vp.vMin >= 0 && vp.vMin + vp.vSpan <= 1, 'vertical bounds within [0, 1]');
    assert.ok(vp.uSpan >= 0.92, 'preserves full left-to-right diagonal river composition');
    const centerV = vp.vMin + vp.vSpan * 0.5;
    assert.ok(centerV >= 0.45 && centerV <= 0.54, `focal centerV=${centerV} stays locked on warm river`);
  }

  // Smooth monotonic reveal from compact -> notification -> expanded
  assert.ok(compact.expandFactor < 0.15, `compact expandFactor=${compact.expandFactor}`);
  assert.ok(notification.expandFactor > compact.expandFactor);
  assert.ok(expanded.expandFactor > 0.92, `expanded expandFactor=${expanded.expandFactor}`);
  assert.ok(expanded.vSpan > compact.vSpan + 0.30, 'expanded state reveals surrounding cosmic sky & teal ocean');

  // Portrait expanded card (e.g. Artwork Hero 308x458) narrows uSpan to avoid horizontal squishing
  // while keeping the warm central river + right champagne-gold surge + teal ocean framed cleanly.
  const portraitHero = computeCosmicFluidViewport(308, 458);
  assert.ok(portraitHero.uMin >= 0 && portraitHero.uMin + portraitHero.uSpan <= 1);
  assert.ok(portraitHero.vMin >= 0 && portraitHero.vMin + portraitHero.vSpan <= 1);
  assert.ok(portraitHero.uSpan >= 0.48 && portraitHero.uSpan <= 0.60, `portrait uSpan=${portraitHero.uSpan}`);
  assert.ok(portraitHero.vSpan >= 0.94, `portrait vSpan=${portraitHero.vSpan}`);

  // Guard against degenerate or NaN geometry
  const safe = computeCosmicFluidViewport(Number.NaN, 0);
  assert.ok(Number.isFinite(safe.uMin) && Number.isFinite(safe.vSpan));
});

test('resolveCosmicFluidMotionProfile pauses when hidden/offscreen, respects reduced motion and Low Power, and scales smoothly by state', () => {
  const hidden = resolveCosmicFluidMotionProfile({
    visualState: 'expanded',
    performanceQuality: 'ultra',
    reducedMotion: false,
    hidden: true,
    documentHidden: false,
    offscreen: false,
    isPlaying: true,
    audioReactivityEnabled: true,
  });
  assert.equal(hidden.active, false);
  assert.equal(hidden.targetFps, 0);

  const tabHidden = resolveCosmicFluidMotionProfile({
    visualState: 'media',
    performanceQuality: 'high',
    reducedMotion: false,
    hidden: false,
    documentHidden: true,
    offscreen: false,
    isPlaying: true,
    audioReactivityEnabled: true,
  });
  assert.equal(tabHidden.active, false);
  assert.equal(tabHidden.targetFps, 0);

  const offscreen = resolveCosmicFluidMotionProfile({
    visualState: 'hover',
    performanceQuality: 'high',
    reducedMotion: false,
    hidden: false,
    documentHidden: false,
    offscreen: true,
    isPlaying: false,
    audioReactivityEnabled: false,
  });
  assert.equal(offscreen.active, false);

  const reduced = resolveCosmicFluidMotionProfile({
    visualState: 'expanded',
    performanceQuality: 'high',
    reducedMotion: true,
    hidden: false,
    documentHidden: false,
    offscreen: false,
    isPlaying: true,
    audioReactivityEnabled: true,
  });
  assert.equal(reduced.active, false);
  assert.equal(reduced.staticOnly, true);
  assert.equal(reduced.targetFps, 0);

  const lowPower = resolveCosmicFluidMotionProfile({
    visualState: 'expanded',
    performanceQuality: 'low',
    reducedMotion: false,
    hidden: false,
    documentHidden: false,
    offscreen: false,
    isPlaying: false,
    audioReactivityEnabled: false,
  });
  assert.equal(lowPower.active, true);
  assert.ok(lowPower.targetFps <= 24);
  assert.equal(lowPower.dprCap, 1.0);
  assert.equal(lowPower.shaderQuality, 0.0);

  const idle = resolveCosmicFluidMotionProfile({
    visualState: 'idle',
    performanceQuality: 'high',
    reducedMotion: false,
    hidden: false,
    documentHidden: false,
    offscreen: false,
    isPlaying: false,
    audioReactivityEnabled: false,
  });
  const hover = resolveCosmicFluidMotionProfile({
    visualState: 'hover',
    performanceQuality: 'high',
    reducedMotion: false,
    hidden: false,
    documentHidden: false,
    offscreen: false,
    isPlaying: false,
    audioReactivityEnabled: false,
  });
  const expanded = resolveCosmicFluidMotionProfile({
    visualState: 'expanded',
    performanceQuality: 'high',
    reducedMotion: false,
    hidden: false,
    documentHidden: false,
    offscreen: false,
    isPlaying: false,
    audioReactivityEnabled: false,
  });
  const notif = resolveCosmicFluidMotionProfile({
    visualState: 'notification',
    performanceQuality: 'high',
    reducedMotion: false,
    hidden: false,
    documentHidden: false,
    offscreen: false,
    isPlaying: false,
    audioReactivityEnabled: false,
  });

  assert.equal(idle.targetFps, 30);
  assert.ok(idle.flowSpeed < hover.flowSpeed && hover.flowSpeed < expanded.flowSpeed);
  assert.ok(idle.particleMix < hover.particleMix && hover.particleMix < expanded.particleMix);
  assert.ok(notif.scrimStrength >= 0.32, 'notification mode strengthens center legibility scrim');

  // Subtle restrained audio reactivity boosts flow & core gently without over-distortion
  const mediaQuiet = resolveCosmicFluidMotionProfile({
    visualState: 'media',
    performanceQuality: 'high',
    reducedMotion: false,
    hidden: false,
    documentHidden: false,
    offscreen: false,
    isPlaying: true,
    audioReactivityEnabled: true,
    audioBass: 0,
    audioAmplitude: 0,
    audioBeat: 0,
  });
  const mediaPeak = resolveCosmicFluidMotionProfile({
    visualState: 'media',
    performanceQuality: 'high',
    reducedMotion: false,
    hidden: false,
    documentHidden: false,
    offscreen: false,
    isPlaying: true,
    audioReactivityEnabled: true,
    audioBass: 1,
    audioAmplitude: 1,
    audioBeat: 1,
  });
  assert.ok(mediaPeak.flowSpeed > mediaQuiet.flowSpeed && mediaPeak.flowSpeed <= 1.35);
  assert.ok(mediaPeak.corePulse > mediaQuiet.corePulse && mediaPeak.corePulse <= 1.3);
});

test('COSMIC_BUBBLE_SPECS contains valid non-synchronized reference-zone spheres', () => {
  assert.equal(COSMIC_BUBBLE_SPECS.length, 14);
  const ids = new Set<string>();
  const phases = new Set<number>();
  for (const b of COSMIC_BUBBLE_SPECS) {
    assert.ok(!ids.has(b.id), `duplicate bubble id ${b.id}`);
    ids.add(b.id);
    phases.add(b.phase);
    assert.ok(b.x > 0 && b.x < 1 && b.y > 0 && b.y < 1);
    assert.ok(b.radius > 0 && b.radius < 0.05);
    assert.ok(b.depth > 0 && b.depth <= 1);
    for (const c of b.rgb) assert.ok(c >= 0 && c <= 1);
  }
  assert.equal(phases.size, COSMIC_BUBBLE_SPECS.length);
});

test('cosmic-fluid profile integrates cleanly with predefined artwork asset, single WebGL context budget, and zero user upload', () => {
  // Static predefined asset exists
  assert.ok(
    existsSync(join(SRC_ROOT, 'assets', 'cosmic-fluid-artwork.jpg')),
    'bundled predefined cosmic-fluid-artwork.jpg must exist'
  );

  // Registered profile properties
  const theme = getIslandTheme('cosmic-fluid');
  assert.equal(theme.artworkTheme, 'cosmic-fluid');
  assert.equal(theme.surfaceStyle, 'glass');
  assert.equal(theme.polarity, 'dark');
  assert.equal(theme.usesLiveLens, false, 'keeps WebGL context count <= 1 by avoiding redundant desktop capture lens');
  assert.equal(theme.suppressAmbientWash, true, 'preserves authentic artwork color identity');

  const caps = getProfileMaterialCapabilities('cosmic-fluid');
  assert.equal(caps.supportsRefraction, true);
  assert.equal(caps.supportsBlur, false, 'avoids blurring out the living artwork');
  assert.ok(caps.simpleKeys.includes('refraction'));
  assert.ok(caps.simpleKeys.includes('specular_intensity'));
  assert.ok(caps.simpleKeys.includes('edge_lighting_intensity'));

  const ctrl = resolveIslandControlTokens('cosmic-fluid');
  assert.equal(ctrl.themeId, 'cosmic-fluid');
  assert.equal(ctrl.polarity, 'dark');

  // Component invariants: single predefined asset import, no <input type="file">, full WebGL cleanup
  const layerSrc = readFileSync(join(HERE, 'CosmicFluidArtworkLayer.tsx'), 'utf8');
  assert.match(layerSrc, /cosmic-fluid-artwork\.jpg/);
  assert.doesNotMatch(layerSrc, /type=["']file["']|FileReader|createObjectURL/i);
  assert.match(layerSrc, /gl\.deleteTexture/);
  assert.match(layerSrc, /gl\.deleteProgram/);
  assert.match(layerSrc, /drawCanvas2DFallback/);
  // Regression guard: `scheduleLoop` must be initialized BEFORE calling `loadSharedCosmicArtwork`
  // so cached synchronous remounts (e.g. Appearance -> Media page navigation) never throw a TDZ error.
  const schedIdx = layerSrc.indexOf('const scheduleLoop =');
  const loadCallIdx = layerSrc.indexOf('const cancelArtworkLoad = loadSharedCosmicArtwork(');
  assert.ok(schedIdx > 0 && loadCallIdx > schedIdx, 'scheduleLoop must be declared before loadSharedCosmicArtwork call');

  // Dual-mode single-context & inactive resource cleanup invariants
  assert.match(layerSrc, /createCosmicFluid3D/);
  assert.match(layerSrc, /disposeCosmicFluid3D/);
  assert.match(layerSrc, /renderCosmicFluid3D/);
});

test('Cosmic Fluid 3D mode model: defaults to 2.5d, scales mesh density by quality, adapts camera, and springs back to neutral', () => {
  assert.equal(DEFAULT_COSMIC_ANIMATION_MODE, '2.5d');
  assert.equal(normalizeCosmicAnimationMode(undefined), '2.5d');
  assert.equal(normalizeCosmicAnimationMode(null), '2.5d');
  assert.equal(normalizeCosmicAnimationMode('unknown'), '2.5d');
  assert.equal(normalizeCosmicAnimationMode('2.5d'), '2.5d');
  assert.equal(normalizeCosmicAnimationMode('3d-fluid'), '3d-fluid');

  // Quality tier scaling (Low < Balanced < High)
  const qLow = resolveCosmic3DQualityConfig('low');
  const qBal = resolveCosmic3DQualityConfig('balanced');
  const qHigh = resolveCosmic3DQualityConfig('high');
  const trisLow = computeCosmic3DTriangleCount(qLow);
  const trisBal = computeCosmic3DTriangleCount(qBal);
  const trisHigh = computeCosmic3DTriangleCount(qHigh);
  assert.ok(trisLow > 4000 && trisLow < trisBal && trisBal < trisHigh, `tris ${trisLow} < ${trisBal} < ${trisHigh}`);
  assert.ok(qLow.dustCount < qBal.dustCount && qBal.dustCount < qHigh.dustCount);
  assert.ok(qLow.sphereCount < qBal.sphereCount && qBal.sphereCount < qHigh.sphereCount);

  // Subdivided 3D grid mesh topology validity
  const grid = buildSubdividedGrid(qHigh.meshCols, qHigh.meshRows);
  assert.equal(grid.vertexCount, (qHigh.meshCols + 1) * (qHigh.meshRows + 1));
  assert.equal(grid.triangleCount, qHigh.meshCols * qHigh.meshRows * 2);
  assert.equal(grid.indices.length, grid.triangleCount * 3);
  for (let i = 0; i < grid.indices.length; i++) {
    assert.ok(grid.indices[i] < grid.vertexCount, 'index within vertex bounds');
  }

  // Image-derived depth map extracts conservative spatial hierarchy directly from artwork pixels:
  // deep midnight navy < glacial cyan basin < molten amber/gold core (with zero invented silhouettes!)
  const dw = 32;
  const dh = 18;
  const rgba = new Uint8Array(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      const idx = (y * dw + x) * 4;
      if (y < 6) {
        // Upper dark midnight-navy sky
        rgba[idx] = 14; rgba[idx + 1] = 24; rgba[idx + 2] = 52; rgba[idx + 3] = 255;
      } else if (y < 12) {
        // Central incandescent molten gold-orange core
        rgba[idx] = 252; rgba[idx + 1] = 204; rgba[idx + 2] = 96; rgba[idx + 3] = 255;
      } else {
        // Lower-right glacial cyan-teal ocean basin
        rgba[idx] = 48; rgba[idx + 1] = 178; rgba[idx + 2] = 216; rgba[idx + 3] = 255;
      }
    }
  }
  const dMap = computeImageDerivedDepthBuffer(rgba, dw, dh);
  const sampleBand = (row: number) => {
    const off = (row * dw + 16) * 4;
    return { elev: dMap.data[off] / 255, mob: dMap.data[off + 1] / 255, warm: dMap.data[off + 3] / 255 };
  };
  const sky = sampleBand(2);
  const molten = sampleBand(9);
  const cyan = sampleBand(15);
  assert.ok(sky.elev < cyan.elev && cyan.elev < molten.elev, `elev hierarchy: sky=${sky.elev} < cyan=${cyan.elev} < molten=${molten.elev}`);
  assert.ok(sky.mob < cyan.mob && cyan.mob <= molten.mob + 0.05, `mobility hierarchy: sky=${sky.mob} < cyan=${cyan.mob}, molten=${molten.mob}`);
  assert.ok(molten.warm > 0.7 && cyan.warm < 0.25, `warm specular mask separates molten (${molten.warm}) from cyan (${cyan.warm})`);

  // Perspective camera preserves neutral lookAt=(0,0) for 1:1 Stage A reproduction across all layouts
  const camCompact = computeCosmic3DCamera(384, 56);
  const camExpanded = computeCosmic3DCamera(520, 228);
  const camPortrait = computeCosmic3DCamera(308, 458);
  assert.equal(camCompact.lookX, 0);
  assert.equal(camExpanded.lookX, 0);
  assert.equal(camPortrait.lookX, 0);
  assert.ok(camCompact.fovDeg <= camExpanded.fovDeg && camExpanded.fovDeg <= 34);
  const camSafe = computeCosmic3DCamera(Number.NaN, 0);
  assert.ok(Number.isFinite(camSafe.fovDeg) && Number.isFinite(camSafe.cameraZ));

  // Interruptible critically damped 3D camera spring engages subtly & returns cleanly to neutral
  const spring = createCosmic3DCameraSpring();
  for (let i = 0; i < 45; i++) {
    stepCosmic3DCameraSpring(spring, 0.92, 0.20, true, 1 / 60);
  }
  assert.ok(spring.yaw > 0.03 && spring.yaw < 0.11, `subtle bounded yaw=${spring.yaw}`);
  assert.ok(spring.pitch > 0.015 && spring.pitch < 0.08, `subtle bounded pitch=${spring.pitch}`);
  // Mouse leaves -> smoothly settles back to neutral (0, 0)
  for (let i = 0; i < 90; i++) {
    stepCosmic3DCameraSpring(spring, 0.5, 0.5, false, 1 / 60);
  }
  assert.ok(Math.abs(spring.yaw) < 0.004 && Math.abs(spring.pitch) < 0.004, 'returns to neutral viewing angle');
  assert.ok(Math.abs(spring.shiftX) < 0.004 && Math.abs(spring.shiftY) < 0.004, 'returns to neutral shift');
});

test('3D Fluid adaptive composition enforces exact 1:1 aspect ratio across every Island state and mid-transition frames', () => {
  const states: Array<{ label: string; w: number; h: number; state?: 'idle' | 'hover' | 'media' | 'expanded' | 'notification' }> = [
    { label: 'compact-default', w: 264, h: 42, state: 'idle' },
    { label: 'compact-40', w: 264, h: 40, state: 'idle' },
    { label: 'compact-hover', w: 356, h: 44, state: 'hover' },
    { label: 'compact-media', w: 384, h: 56, state: 'media' },
    { label: 'minimal-notch-strip', w: 440, h: 34, state: 'idle' },
    { label: 'notification-banner', w: 444, h: 92, state: 'notification' },
    { label: 'media-expanded', w: 436, h: 186, state: 'media' },
    { label: 'lyrics-card', w: 486, h: 296, state: 'media' },
    { label: 'wide-lyrics', w: 640, h: 212, state: 'media' },
    { label: 'wide-media', w: 720, h: 236, state: 'media' },
    { label: 'expanded-default', w: 476, h: 316, state: 'expanded' },
    { label: 'utilities-hub', w: 404, h: 336, state: 'expanded' },
    { label: 'portrait-hero', w: 308, h: 458, state: 'media' },
  ];

  for (const s of states) {
    const vp = computeCosmic3DFluidViewport(s.w, s.h, s.state);
    assert.ok(vp.uMin >= 0 && vp.uMin + vp.uSpan <= 1.0001, `${s.label} u bounds valid`);
    assert.ok(vp.vMin >= 0 && vp.vMin + vp.vSpan <= 1.0001, `${s.label} v bounds valid`);
    const cropAspect = (vp.uSpan / vp.vSpan) * COSMIC_ARTWORK_ASPECT;
    const containerAspect = s.w / s.h;
    const distortion = Math.abs(cropAspect / containerAspect - 1);
    assert.ok(
      distortion < 1e-4,
      `${s.label}: expected zero aspect distortion, got cropAspect=${cropAspect.toFixed(4)} vs container=${containerAspect.toFixed(4)}`
    );

    // Camera caps both vertical FOV (<= 34 deg) and horizontal FOV (<= 56.1 deg) to prevent pill-end fisheye
    const cam = computeCosmic3DCamera(s.w, s.h);
    const hFovDeg = (2 * Math.atan(Math.tan((cam.fovDeg * Math.PI) / 360) * containerAspect) * 180) / Math.PI;
    assert.ok(cam.fovDeg <= 34.05, `${s.label} vFov=${cam.fovDeg}`);
    assert.ok(hFovDeg <= 56.1, `${s.label} hFov=${hFovDeg}`);
  }

  // Expanded preserves full vertical region structure (upper + central + lower)
  const expanded = computeCosmic3DFluidViewport(476, 316, 'expanded');
  assert.ok(expanded.vSpan >= 0.98, `expanded reveals full top-to-bottom artwork (vSpan=${expanded.vSpan})`);

  // Compact uses a proportional crop rather than squeezing the full 16:9 image vertically
  const compact = computeCosmic3DFluidViewport(264, 42, 'idle');
  assert.ok(compact.vSpan < 0.32 && compact.vSpan > 0.24, `compact proportional vSpan=${compact.vSpan}`);

  // State-aware motion scale restrains minimal/ultra-short pills cleanly relative to expanded
  const minimal = computeCosmic3DFluidViewport(440, 34, 'idle');
  assert.ok(
    expanded.motionScale > compact.motionScale && compact.motionScale > minimal.motionScale,
    `motionScale hierarchy: expanded=${expanded.motionScale} > compact=${compact.motionScale} > minimal=${minimal.motionScale}`
  );

  // Mid-transition spring trajectory from Expanded (476x316) -> Compact (264x42) stays strictly aspect-locked
  let curCenterU = expanded.centerU;
  let curCenterV = expanded.centerV;
  for (let step = 0; step <= 20; step++) {
    const t = step / 20;
    const w = 476 + (264 - 476) * t;
    const h = 316 + (42 - 316) * t;
    const target = computeCosmic3DCompositionTarget(w, h, t > 0.5 ? 'idle' : 'expanded');
    curCenterU += (target.centerU - curCenterU) * 0.2;
    curCenterV += (target.centerV - curCenterV) * 0.2;
    const frameVp = resolveAspectLockedCosmicViewport(w, h, curCenterU, curCenterV, 1.0);
    const cropAspect = (frameVp.uSpan / frameVp.vSpan) * COSMIC_ARTWORK_ASPECT;
    assert.ok(Math.abs(cropAspect / (w / h) - 1) < 1e-4, `transition step ${step} maintains 1:1 aspect`);
  }
});

test('image-derived depth & mobility extraction activates upper and lower dark fluid regions with internal ridge variation', () => {
  // Synthetic 3-region fluid canvas mimicking Cosmic Fluid:
  // Region A (upper dark navy troughs + blue ridges), Region B (warm center), Region C (lower dark navy/teal ridges)
  const dw = 64;
  const dh = 36;
  const rgba = new Uint8Array(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      const idx = (y * dw + x) * 4;
      const ridge = Math.sin((x / dw) * Math.PI * 6) > 0;
      if (y < 12) {
        // Region A: dark navy valley vs brighter indigo-blue painted wave ridge
        rgba[idx] = ridge ? 42 : 12;
        rgba[idx + 1] = ridge ? 64 : 20;
        rgba[idx + 2] = ridge ? 116 : 46;
        rgba[idx + 3] = 255;
      } else if (y < 24) {
        // Region B: central warm molten gold-orange river
        rgba[idx] = 248;
        rgba[idx + 1] = 176;
        rgba[idx + 2] = 68;
        rgba[idx + 3] = 255;
      } else {
        // Region C: lower dark navy trough vs dark teal-blue fluid ridge
        rgba[idx] = ridge ? 24 : 10;
        rgba[idx + 1] = ridge ? 78 : 22;
        rgba[idx + 2] = ridge ? 112 : 42;
        rgba[idx + 3] = 255;
      }
    }
  }

  const dMap = computeImageDerivedDepthBuffer(rgba, dw, dh);
  const regionStats = (y0: number, y1: number) => {
    let minE = 1;
    let maxE = 0;
    let sumMob = 0;
    let count = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = 4; x < dw - 4; x++) {
        const off = (y * dw + x) * 4;
        const e = dMap.data[off] / 255;
        const m = dMap.data[off + 1] / 255;
        minE = Math.min(minE, e);
        maxE = Math.max(maxE, e);
        sumMob += m;
        count++;
      }
    }
    return { elevSpan: maxE - minE, meanMob: sumMob / count };
  };

  const regionA = regionStats(2, 10);
  const regionB = regionStats(14, 22);
  const regionC = regionStats(26, 34);

  // Upper & lower dark fluid regions must NEVER collapse to near-static 0.10 mobility
  assert.ok(regionA.meanMob >= 0.56, `Region A upper dark meanMob=${regionA.meanMob} must stay active`);
  assert.ok(regionC.meanMob >= 0.56, `Region C lower dark meanMob=${regionC.meanMob} must stay active`);
  assert.ok(regionB.meanMob >= regionA.meanMob && regionB.meanMob >= regionC.meanMob, 'Central warm core remains lively focal point');

  // Dark fluid ridges must produce real elevation variation inside both upper & lower dark regions
  assert.ok(regionA.elevSpan >= 0.05, `Region A upper dark internal ridge relief=${regionA.elevSpan}`);
  assert.ok(regionC.elevSpan >= 0.05, `Region C lower dark internal ridge relief=${regionC.elevSpan}`);
});

test('Cosmic Fluid 3D runtime state integration: continuous phase across transitions, compact artwork passthrough, and full animationMode propagation', () => {
  const rendererSrc = readFileSync(join(HERE, 'cosmicFluid3dRenderer.ts'), 'utf8');
  const layerSrc = readFileSync(join(HERE, 'CosmicFluidArtworkLayer.tsx'), 'utf8');
  const islandSrc = readFileSync(join(SRC_ROOT, 'components', 'dynamic-island', 'DynamicIsland.tsx'), 'utf8');
  const hudSrc = readFileSync(join(SRC_ROOT, 'components', 'dynamic-island', 'notch', 'IslandSystemHud.tsx'), 'utf8');
  const entranceSrc = readFileSync(join(SRC_ROOT, 'components', 'dynamic-island', 'EntranceAnimationPanel.tsx'), 'utf8');
  const interactionSrc = readFileSync(join(SRC_ROOT, 'components', 'dynamic-island', 'IslandInteractionPanel.tsx'), 'utf8');

  // 1. Shader must NEVER re-multiply flow-integrated uTime by uFlowSpeed (prevents phase rewind on Expand <-> Compact <-> Notification)
  assert.doesNotMatch(
    rendererSrc,
    /float\s+t\s*=\s*uTime\s*\*\s*max\(/,
    '3D fluid shaders must consume flow-integrated uTime directly without double-multiplying uFlowSpeed'
  );
  // Safe minimum floor in computeZUnit preserves visible 3D curvature in ultra-wide Compact/Notch pills while keeping Expanded unchanged
  assert.match(
    rendererSrc,
    /containerCap\s*=\s*max\(min\(uHalfExtents\.x,\s*uHalfExtents\.y\)\s*\*\s*1\.48,\s*artWorldH\s*\*\s*0\.24\)/
  );

  // 2. Artwork layer uses unscaled layout size & bypasses idle FPS throttle during live spring resizes + uses threshold 0 for thin pills
  assert.match(layerSrc, /container\.clientWidth/);
  assert.match(layerSrc, /const isResizing =/);
  assert.match(layerSrc, /threshold:\s*0\b/);

  // 3. Paused Music Player Compact preserves 'media' visual state rather than collapsing to 'idle'
  assert.match(
    islandSrc,
    /effectiveMode === 'media' \|\| state\.media\.is_playing \|\| state\.media\.has_session/
  );

  // 4. Compact status toasts & volume/brightness OSD let enclosed Cosmic Fluid artwork shine through without blur(18px) occlusion
  assert.match(hudSrc, /isCompactArtworkPassthrough/);
  assert.match(hudSrc, /data-island-hud-artwork-passthrough/);

  // 5. All secondary DynamicIslandGlass preview mounts propagate cosmicAnimationMode from config
  const entranceGlassCount = (entranceSrc.match(/<DynamicIslandGlass\b/g) ?? []).length;
  const entranceModeCount = (entranceSrc.match(/cosmicAnimationMode=\{config\.cosmic_animation_mode\}/g) ?? []).length;
  assert.ok(entranceGlassCount >= 2 && entranceModeCount === entranceGlassCount, 'EntranceAnimationPanel propagates cosmicAnimationMode');

  const interactionGlassCount = (interactionSrc.match(/<DynamicIslandGlass\b/g) ?? []).length;
  const interactionModeCount = (interactionSrc.match(/cosmicAnimationMode=\{config\.cosmic_animation_mode\}/g) ?? []).length;
  assert.ok(interactionGlassCount >= 2 && interactionModeCount === interactionGlassCount, 'IslandInteractionPanel propagates cosmicAnimationMode');
});
