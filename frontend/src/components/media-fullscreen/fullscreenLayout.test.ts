import assert from 'node:assert/strict';
import test from 'node:test';
import { SHOWCASE, lightingStage, showcaseGridTemplate, showcaseLayout } from './fullscreenLayout.ts';

test('showcase only for card views with the lighting visible', () => {
  assert.equal(showcaseLayout('radial_studio', false, true), 'solo');
  assert.equal(showcaseLayout('artwork_hero', false, true), 'solo');
  assert.equal(showcaseLayout('compact_bar', true, true), 'split');
  assert.equal(showcaseLayout('radial_studio', false, false), 'none');
  // These keep their own design: one wide glass card, lyrics card, full-bleed vinyl, bar + light above.
  assert.equal(showcaseLayout('glass_card', false, true), 'none');
  assert.equal(showcaseLayout('lyrics_card', false, true), 'none');
  assert.equal(showcaseLayout('vinyl_deck', true, true), 'none');
  assert.equal(showcaseLayout('compact_bar', false, true), 'none');
});

test('grid template ends with the stage track', () => {
  assert.equal(showcaseGridTemplate('solo'), `${SHOWCASE.solo.columns[0]} ${SHOWCASE.solo.stage}`);
  assert.equal(showcaseGridTemplate('split').split(SHOWCASE.split.stage).length, 2);
});

/** Evaluates the stage calc() for a concrete screen (vw/vh/% resolved, min/clamp supported). */
function resolve(expr: string, w: number, h: number, axis: 'x' | 'y'): number {
  const js = expr
    .replace(/calc\(/g, '(')
    .replace(/clamp\(/g, 'CLAMP(')
    .replace(/min\(/g, 'MIN(')
    .replace(/(\d+(?:\.\d+)?)vw/g, `($1*${w / 100})`)
    .replace(/(\d+(?:\.\d+)?)vh/g, `($1*${h / 100})`)
    .replace(/(\d+(?:\.\d+)?)%/g, `($1*${(axis === 'x' ? w : h) / 100})`)
    .replace(/(\d+(?:\.\d+)?)px/g, '$1');
  const MIN = Math.min;
  const CLAMP = (lo: number, v: number, hi: number) => Math.min(Math.max(lo, v), hi);
  return Function('MIN', 'CLAMP', `return ${js}`)(MIN, CLAMP) as number;
}

test('the solo stage sits right of the card and the composition is centred', () => {
  for (const [w, h] of [
    [2560, 1440],
    [1920, 1080],
    [1366, 768],
  ]) {
    const { box } = lightingStage('radial_studio', false, 'solo');
    const left = resolve(box.left, w, h, 'x');
    const width = resolve(box.width, w, h, 'x');
    const stage = resolve(SHOWCASE.solo.stage, w, h, 'x');
    const card = resolve(SHOWCASE.solo.columns[0], w, h, 'x');
    const gap = resolve(SHOWCASE.solo.gap, w, h, 'x');
    const total = card + gap + stage;
    const cellLeft = (w - total) / 2 + card + gap;
    // The lighting box is centred on the stage cell…
    assert.ok(Math.abs(left + width / 2 - (cellLeft + stage / 2)) < 0.5, `${w}x${h}`);
    // …and the margins left of the card and right of the stage are equal (centred composition).
    const leftMargin = (w - total) / 2;
    assert.ok(leftMargin > 0 && Math.abs(leftMargin - (w - (cellLeft + stage))) < 0.5, `${w}x${h}`);
  }
});

test('glass card keeps the full-screen light behind its glass', () => {
  const s = lightingStage('glass_card', false, 'none');
  assert.deepEqual(s.box, { left: '0%', top: '0%', width: '100%', height: '100%' });
});
