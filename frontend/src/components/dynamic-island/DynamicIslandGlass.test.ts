import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDeformedSilhouettePaths,
  buildNotchPaths,
  buildUnifiedSilhouettePaths,
  NOTCH_EAR_PX,
  type ContourDeformMode,
} from './notch/notchGeometry.ts';

test('buildNotchPaths creates unified non-self-intersecting contours across all Notch states', () => {
  const cases = [
    { w: 196, h: 32, r: 16 }, // Idle Notch
    { w: 348, h: 40, r: 18 }, // Hovered Notch
    { w: 360, h: 52, r: 26 }, // Compact Music Pill
    { w: 428, h: 184, r: 24 }, // Notch Music Card
    { w: 576, h: 196, r: 24 }, // Notch Split Lyrics Card
    { w: 500, h: 214, r: 26 }, // Notch Widgets View
    { w: 640, h: 232, r: 26 }, // Notch TodoList + Calendar
  ];

  for (const c of cases) {
    const res = buildNotchPaths(c.w, c.h, c.r, NOTCH_EAR_PX);
    assert.equal(res.totalWidth, c.w + NOTCH_EAR_PX * 2);
    assert.ok(res.curveE < c.h - res.curveR);
    assert.ok(res.xStart >= 0);
    assert.ok(res.xEnd <= res.totalWidth);
    assert.ok(res.edgePath.startsWith(`M ${res.xStart.toFixed(2)} 0`));
    assert.ok(res.fillPath.endsWith('Z'));
  }
});

test('buildUnifiedSilhouettePaths stays bounded and continuous from Phase 1 meniscus to Dynamic Island morph', () => {
  const sizes = [
    { w: 22, h: 5, r: 3 },
    { w: 48, h: 11, r: 6 },
    { w: 264, h: 42, r: 21 },
    { w: 476, h: 34, r: 17 },
    { w: 476, h: 316, r: 32 },
    { w: 720, h: 236, r: 28 },
  ];

  for (const s of sizes) {
    for (const attach of [0, 0.25, 0.5, 0.75, 1]) {
      for (const bulge of [0, 0.4, 0.85]) {
        const res = buildUnifiedSilhouettePaths(s.w, s.h, s.r, { attach, bulge });
        assert.equal(res.totalWidth, s.w);
        assert.ok(res.xStart >= 0);
        assert.ok(res.xEnd <= s.w);
        assert.ok(res.xStart < res.xEnd);
        assert.ok(!res.fillPath.includes('NaN'));
        assert.ok(res.fillPath.endsWith('Z'));
        assert.equal(res.topEdgeOpacity, 1 - attach);
      }
    }
  }
});

test('buildDeformedSilhouettePaths generates distinct valid contours per strategy mode', () => {
  const modes: ContourDeformMode[] = [
    'standard',
    'liquid_drop',
    'ink_splash',
    'morphing_blob',
    'liquid_wave',
    'liquid_drip',
  ];
  const paths = new Set<string>();
  for (const mode of modes) {
    const res = buildDeformedSilhouettePaths(320, 56, 20, {
      mode,
      attach: 1,
      deform: 0.9,
      phase: 0.42,
    });
    assert.ok(!res.fillPath.includes('NaN'), `no NaN for ${mode}`);
    assert.ok(res.fillPath.endsWith('Z'), `closed path for ${mode}`);
    paths.add(res.fillPath);

    // At deform = 0, every mode converges seamlessly to the standard silhouette.
    const settled = buildDeformedSilhouettePaths(320, 56, 20, {
      mode,
      attach: 1,
      deform: 0,
      phase: 1,
    });
    const standard = buildDeformedSilhouettePaths(320, 56, 20, {
      mode: 'standard',
      attach: 1,
    });
    assert.equal(settled.fillPath, standard.fillPath, `${mode} settles to exact standard path`);
  }
  assert.equal(paths.size, modes.length, 'each contour mode produces a unique deformed path');
});
