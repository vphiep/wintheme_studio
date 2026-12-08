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

test('gravity_pull deforms only the lower contour and relaxes exactly into the resting notch', () => {
  const W = 476;
  const H = 34;
  const rest = buildUnifiedSilhouettePaths(W, H, 17, { attach: 1, earPad: NOTCH_EAR_PX });
  const relaxed = buildDeformedSilhouettePaths(W, H, 17, { mode: 'gravity_pull', attach: 1, deform: 0, bulge: 0 });
  assert.equal(relaxed.fillPath, rest.fillPath);

  const pulled = buildDeformedSilhouettePaths(W, H, 17, { mode: 'gravity_pull', attach: 1, deform: 1, bulge: 0.6, phase: 0.4 });
  assert.ok(!pulled.fillPath.includes('NaN'));
  assert.ok(pulled.fillPath.endsWith('Z'));
  // Top boundary is identical (same start point and ear curve).
  const head = (d: string) => d.match(/^M \S+ \S+ C (\S+ ){5}\S+/)![0];
  assert.equal(head(pulled.fillPath), head(rest.fillPath));

  // Sample every on-curve point: deepest at the centre, shoulders much shallower, nothing below H.
  const nums = pulled.fillPath.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
  const pts: [number, number][] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
  const maxY = Math.max(...pts.map((p) => p[1]));
  assert.ok(maxY <= H + 0.01);
  const near = (x: number) => pts.reduce((a, b) => (Math.abs(b[0] - x) < Math.abs(a[0] - x) ? b : a));
  const centre = near(W / 2)[1];
  const shoulder = near(NOTCH_EAR_PX + 30)[1];
  assert.ok(centre > H - 3, `centre ${centre}`);
  assert.ok(shoulder < H * 0.75, `shoulder ${shoulder}`);
});

test('loading_dots: five separate dots that fuse into one pill', () => {
  const opts = (emerge: number, merge: number) =>
    buildDeformedSilhouettePaths(264, 40, 20, { mode: 'loading_dots', attach: 0, phase: emerge, deform: merge, bulge: 0 });
  const count = (d: string) => (d.match(/M /g) ?? []).length;
  const dots = opts(1, 0);
  assert.equal(count(dots.fillPath), 5);
  assert.ok(!dots.fillPath.includes('NaN'));
  const fusing = opts(1, 0.6);
  assert.ok(count(fusing.fillPath) >= 1 && count(fusing.fillPath) <= 5);
  const fused = opts(1, 1);
  assert.equal(count(fused.fillPath), 1);
  assert.ok(!fused.fillPath.includes('NaN'));
  // The fused pill spans the full width and height of the resting box.
  const nums = fused.fillPath.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
  const xs = nums.filter((_, i) => i % 2 === 0);
  const ys = nums.filter((_, i) => i % 2 === 1);
  assert.ok(Math.min(...xs) < 1 && Math.max(...xs) > 263);
  assert.ok(Math.min(...ys) < 1 && Math.max(...ys) > 39);
});
