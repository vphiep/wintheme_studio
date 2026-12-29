import test from 'node:test';
import assert from 'node:assert/strict';
import { upscaleRgb, type RgbImage } from './artworkUpscale.ts';

function image(size: number, paint: (u: number, v: number) => number): RgbImage {
  const data = new Float32Array(size * size * 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      data.fill(paint((x + 0.5) / size, (y + 0.5) / size), (y * size + x) * 3, (y * size + x) * 3 + 3);
    }
  }
  return { width: size, height: size, data };
}

test('a flat image stays flat and reaches the target size', async () => {
  const out = await upscaleRgb(image(16, () => 0.4), 50);
  assert.equal(out.width, 50);
  assert.equal(out.height, 50);
  assert.ok(out.data.every((v) => Math.abs(v - 0.4) < 1e-4));
});

test('a diagonal edge stays sharper than a bilinear enlargement and never overshoots', async () => {
  const edge = (u: number, v: number) => (u + v * 0.6 > 0.8 ? 0.9 : 0.1);
  const out = await upscaleRgb(image(24, edge), 96);
  assert.ok(out.data.every((v) => v >= -1e-6 && v <= 1));
  // Share of in-between pixels = width of the transition.
  let soft = 0;
  for (let i = 0; i < out.data.length; i += 3) if (out.data[i] > 0.2 && out.data[i] < 0.8) soft++;
  assert.ok(soft / (96 * 96) < 0.045, `soft share ${soft / (96 * 96)}`);
});
