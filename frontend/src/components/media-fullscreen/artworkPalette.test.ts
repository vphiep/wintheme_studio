import test from 'node:test';
import assert from 'node:assert/strict';
import { luminous, luminousPalette, paletteFromPixels } from './artworkPalette.ts';

const pixels = (...blocks: Array<[number, [number, number, number]]>) =>
  blocks.flatMap(([count, rgb]) => Array.from({ length: count }, () => [...rgb, 255]).flat());
const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 12);

test('finds the distinct colours of a cover, small vivid accents included', () => {
  const p = paletteFromPixels(pixels([500, [20, 110, 180]], [320, [200, 30, 40]], [150, [230, 225, 215]], [54, [250, 180, 20]]));
  for (const want of [[20, 110, 180], [200, 30, 40], [250, 180, 20]]) {
    assert.ok(p.some((c) => near(c, want)), `${want} missing in ${JSON.stringify(p)}`);
  }
});

test('single-colour and black covers still give four usable colours', () => {
  assert.equal(paletteFromPixels(pixels([64, [90, 40, 160]])).length, 4);
  assert.ok(paletteFromPixels(pixels([64, [0, 0, 0]])).flat().every(Number.isFinite));
});

test('luminous lifts dark colours and keeps greys grey', () => {
  const [r, g, b] = luminous([40, 10, 10]);
  assert.ok(r >= 200 && r > g && g === b);
  const [mr, , mb] = luminous([120, 100, 85]);
  assert.ok(mr - mb > 90, 'muted colours become a clear tint');
  const grey = luminous([30, 30, 30]);
  assert.ok(grey[0] === grey[1] && grey[1] === grey[2]);
  const mixed = luminousPalette([[200, 30, 40], [128, 128, 128], [20, 20, 20], [240, 240, 240]]);
  assert.ok(mixed[1][0] > mixed[1][1], 'greys take a hint of the vivid colour');
});
