import assert from 'node:assert/strict';
import test from 'node:test';
import { buildNotchPaths, NOTCH_EAR_PX } from './notch/notchGeometry.ts';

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
