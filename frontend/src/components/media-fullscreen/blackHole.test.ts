import assert from 'node:assert/strict';
import test from 'node:test';
import { EYE, REACH, SHADOW, TURN, aimToAngle, aimToColumn, columnToAim, grainTexture, lightPaths } from './blackHole.ts';

const paths = lightPaths(512, 384);
const at = (b: number, angle: number) => {
  const x = Math.min(511, Math.floor(aimToColumn(b) * 512));
  const y = Math.min(383, Math.floor((angle / TURN) * 384));
  const i = (y * 512 + x) * 2;
  return { u: paths.data[i], bend: paths.data[i + 1], b: columnToAim((x + 0.5) / 512), angle: ((y + 0.5) / 384) * TURN };
};

test('columns and aims are each other\'s inverse', () => {
  for (const b of [0.1, 1, 2.5, 2.6, 3, 8, 20]) assert.ok(Math.abs(columnToAim(aimToColumn(b)) - b) < 1e-9);
});

test('rays inside the shadow are swallowed, rays outside escape', () => {
  assert.equal(at(1, TURN).u, 1.5);
  assert.equal(at(SHADOW - 0.02, TURN).u, 1.5);
  assert.ok(at(SHADOW + 0.02, TURN).u < 0);
  assert.ok(at(10, TURN).u < 0);
});

test('far rays bend by twice the horizon radius over their distance', () => {
  // Einstein's 4GM/bc^2, up to a second-order term and the finite distance of the eye.
  const { bend, b } = at(20, 0);
  assert.ok(Math.abs(bend - 2 / b) < 0.03, `bend ${bend} at ${b}`);
});

test('without gravity to speak of a ray is a straight line', () => {
  const { u, b, angle } = at(20, 1.2);
  const from = Math.PI - aimToAngle(b);
  const straight = (Math.sin(from - angle) / Math.sin(aimToAngle(b))) / EYE;
  assert.ok(Math.abs(u - straight) < 0.01, `${u} against ${straight}`);
});

test('closest approach matches the exact solution', () => {
  // b = r^1.5 / sqrt(r - 1): a ray that turns around at r = 3 is aimed at 3.674.
  let peak = 0;
  for (let a = 0; a < TURN; a += TURN / 384) peak = Math.max(peak, at(3 ** 1.5 / Math.SQRT2, a).u);
  assert.ok(Math.abs(1 / peak - 3) < 0.03, `turned at ${1 / peak}`);
  assert.ok(REACH > 3);
});

test('grain fills its range and repeats without a seam', () => {
  let s = 7;
  const w = 64;
  const h = 128;
  const g = grainTexture(w, h, () => ((s = (s * 16807) % 2147483647), s / 2147483647));
  for (let c = 0; c < 4; c++) {
    let min = 255;
    let max = 0;
    let inside = 0;
    let seam = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = g[(y * w + x) * 4 + c];
        min = Math.min(min, v);
        max = Math.max(max, v);
        if (x) inside = Math.max(inside, Math.abs(v - g[(y * w + x - 1) * 4 + c]));
      }
      seam = Math.max(seam, Math.abs(g[y * w * 4 + c] - g[(y * w + w - 1) * 4 + c]));
    }
    assert.equal(min, 0);
    assert.equal(max, 255);
    assert.ok(seam <= inside * 1.3 + 2, `channel ${c}: seam ${seam}, inside ${inside}`);
  }
});
