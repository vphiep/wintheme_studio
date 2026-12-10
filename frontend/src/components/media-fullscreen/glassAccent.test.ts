import test from 'node:test';
import assert from 'node:assert/strict';
import { vividAccent } from './glassAccent.ts';

const hsl = ([r, g, b]: [number, number, number]) => {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  const d = max - min;
  return { l, s: d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1)) };
};

test('vividAccent turns a pale, lifted accent into a saturated mid-light colour', () => {
  const pale: [number, number, number] = [196, 205, 228]; // what a light thumbnail yields
  const out = vividAccent(pale);
  const { l, s } = hsl(out);
  assert.ok(Math.abs(l - 0.6) < 0.02, `lightness ${l}`);
  assert.ok(s >= 0.66, `saturation ${s}`);
  // Keeps the hue family: blue stays the strongest channel.
  assert.equal(Math.max(...out), out[2]);
});

test('vividAccent keeps hue for red and green accents', () => {
  const red = vividAccent([240, 120, 120]);
  assert.equal(Math.max(...red), red[0]);
  const green = vividAccent([120, 220, 140]);
  assert.equal(Math.max(...green), green[1]);
});

test('vividAccent gives grey artwork a fixed teal instead of a grey accent', () => {
  assert.deepEqual(vividAccent([128, 128, 128]), [94, 234, 212]);
});

test('vividAccent always returns valid channels', () => {
  for (const c of [[0, 0, 0], [255, 255, 255], [255, 0, 0], [0, 0, 255], [10, 250, 30]] as [number, number, number][]) {
    for (const v of vividAccent(c)) assert.ok(Number.isInteger(v) && v >= 0 && v <= 255, `${c} -> ${v}`);
  }
});
