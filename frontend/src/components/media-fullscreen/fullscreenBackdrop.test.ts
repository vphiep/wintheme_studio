import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKDROP_BLUR_DEFAULT,
  BACKDROP_BLUR_MAX,
  backdropLook,
  clampBackdropBlur,
  parseBackdrop,
  parseBackdropBlur,
} from './fullscreenBackdrop.ts';

test('the original ambient wash is the default backdrop', () => {
  assert.equal(parseBackdrop(null), 'ambient');
  assert.equal(parseBackdrop('nonsense'), 'ambient');
  assert.equal(parseBackdrop('artwork'), 'artwork');
  assert.equal(parseBackdrop('fluid'), 'fluid');
});

test('ambient keeps the original look whatever the blur setting', () => {
  assert.deepEqual(backdropLook('ambient', 0, false), { opacity: 0.55, scale: 1.25, filter: 'blur(90px) saturate(1.5)' });
  assert.equal(backdropLook('ambient', 40, true).opacity, 0.42);
  // Without WebGL the fluid backdrop shows the same wash.
  assert.deepEqual(backdropLook('fluid', 40, false), backdropLook('ambient', 0, false));
});

test('artwork backdrop follows the blur slider', () => {
  assert.match(backdropLook('artwork', 18, false).filter, /^blur\(18px\) /);
  const sharp = backdropLook('artwork', 0, false);
  assert.ok(!sharp.filter.includes('blur'), sharp.filter);
  assert.equal(sharp.scale, 1);
  assert.ok(backdropLook('artwork', 60, false).scale > backdropLook('artwork', 10, false).scale);
});

test('blur is clamped and parsed safely', () => {
  assert.equal(clampBackdropBlur(-5), 0);
  assert.equal(clampBackdropBlur(500), BACKDROP_BLUR_MAX);
  assert.equal(clampBackdropBlur(Number.NaN), BACKDROP_BLUR_DEFAULT);
  assert.equal(parseBackdropBlur(null), BACKDROP_BLUR_DEFAULT);
  assert.equal(parseBackdropBlur(''), BACKDROP_BLUR_DEFAULT);
  assert.equal(parseBackdropBlur('12.6'), 13);
  assert.equal(parseBackdropBlur('abc'), BACKDROP_BLUR_DEFAULT);
});

test('colour saturation multiplies what each background already does', () => {
  const amount = (filter: string) => Number(/saturate\(([\d.]+)\)/.exec(filter)![1]);
  const own = amount(backdropLook('artwork', 18, false).filter);
  assert.equal(amount(backdropLook('artwork', 18, false, 0).filter), 0);
  assert.equal(amount(backdropLook('artwork', 18, false, 2).filter), own * 2);
  assert.match(backdropLook('artwork', 18, false, 2).filter, /^blur\(18px\) /);
});
