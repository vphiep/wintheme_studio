import test from 'node:test';
import assert from 'node:assert/strict';
import { ResolutionGovernor } from './resolutionGovernor.ts';

const FRAME = 1000 / 60;
const run = (g: ResolutionGovernor, seconds: number, gap: number | ((scale: number) => number)) => {
  for (let t = 0; t < seconds * 1000; ) {
    const ms = typeof gap === 'number' ? gap : gap(g.scale);
    g.watch(ms, FRAME);
    t += ms;
  }
  return g.scale;
};

/** Past the first second: the display's own rhythm (the shortest gap) is known. */
const started = () => {
  const g = new ResolutionGovernor();
  run(g, 1, FRAME);
  return g;
};

test('a short hitch keeps full resolution', () => {
  const g = new ResolutionGovernor();
  run(g, 10, FRAME);
  assert.equal(run(g, 2.5, 30), 1);
  assert.equal(run(g, 60, FRAME), 1);
});

test('changing songs again and again never wears the resolution down', () => {
  const g = new ResolutionGovernor();
  for (let i = 0; i < 20; i++) {
    g.excuse(2500);
    run(g, 4, 32);
    assert.equal(run(g, 5, FRAME), 1);
  }
});

test('lowers for a slow graphics card and recovers when it is free again', () => {
  const g = started();
  const card = (busy: number) => (scale: number) => Math.max(FRAME, busy * scale * scale);
  assert.ok(run(g, 5, card(34)) < 1);
  assert.equal(run(g, 60, FRAME), 1);
});

test('a card that is always too slow settles instead of switching back and forth', () => {
  const g = started();
  let changes = 0;
  let last = g.scale;
  for (let t = 0; t < 600_000; ) {
    const ms = Math.max(FRAME, 34 * g.scale * g.scale);
    g.watch(ms, FRAME);
    t += ms;
    if (g.scale !== last) changes += 1;
    last = g.scale;
  }
  assert.ok(changes >= 1 && changes <= 12, `${changes} changes in ten minutes`);
});

test('goes back to full resolution when lowering it does not help', () => {
  const g = new ResolutionGovernor();
  run(g, 3, FRAME);
  let lowest = 1;
  let lowFor = 0;
  for (let t = 0; t < 60_000; t += 33) {
    g.watch(33, FRAME);
    lowest = Math.min(lowest, g.scale);
    if (g.scale < 1) lowFor += 33;
  }
  assert.equal(g.scale, 1);
  assert.equal(lowest, 0.8);
  assert.ok(lowFor < 5000, `${lowFor} ms at a low resolution`);
});

test('pauses are not slow frames, and a new scene starts sharp', () => {
  const g = started();
  assert.equal(run(g, 60, 400), 1);
  run(g, 5, (scale) => 60 * scale * scale);
  assert.ok(g.scale < 1);
  g.reset();
  assert.equal(g.scale, 1);
});
