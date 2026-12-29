import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import {
  FramePacer,
  MOTION_GRID_MS,
  glideTiming,
  nextDrawTick,
  nextGridWait,
  onFrameStart,
  snapToGrid,
  spinTiming,
  startFrame,
} from './framePacing.ts';

const steps = (s: string) => Number(/^steps\((\d+)\)$/.exec(s)?.[1]);

test('a small icon turns in few steps, a large disc in many, never above 60 per second', () => {
  assert.equal(steps(spinTiming(14, 8)), 80);
  assert.equal(steps(spinTiming(30, 6)), 90);
  assert.equal(steps(spinTiming(300, 9)), 540);
  assert.equal(steps(spinTiming(0, 0)), 1);
});

test('every step lasts a whole number of half grid ticks', () => {
  for (const [d, s] of [[14, 8], [24, 7], [30, 6], [20, 6], [300, 9]]) {
    const halfTicks = (s * 1000) / steps(spinTiming(d, s)) / (MOTION_GRID_MS / 2);
    assert.ok(Math.abs(halfTicks - Math.round(halfTicks)) < 1e-6, `${d}px ${s}s: ${halfTicks}`);
  }
});

test('gliding text takes one step per grid tick at the requested speed', () => {
  const glide = glideTiming(240, 30);
  assert.equal(steps(glide.easing), 240);
  assert.ok(Math.abs(glide.durationMs - 8000) < 1e-6);
  assert.equal(steps(glideTiming(0, 30).easing), 1);
});

test('waits end on the grid and are never shorter than about a tick', () => {
  for (const now of [0, 1, 16, 20, 33, 100.5]) {
    const lead = 6;
    const at = now + nextGridWait(now) - lead;
    assert.ok(Math.abs(at / MOTION_GRID_MS - Math.round(at / MOTION_GRID_MS)) < 1e-6);
    assert.ok(at - now >= MOTION_GRID_MS / 2);
  }
  assert.equal(snapToGrid(MOTION_GRID_MS * 7 + 9), MOTION_GRID_MS * 7);
});

let frames: ((now: number) => void)[] = [];
const g = globalThis as unknown as Record<string, unknown>;
beforeEach(() => {
  frames = [];
  g.requestAnimationFrame = (cb: (now: number) => void) => frames.push(cb);
  g.cancelAnimationFrame = (id: number) => {
    frames[id - 1] = () => undefined;
  };
});
afterEach(() => {
  delete g.requestAnimationFrame;
  delete g.cancelAnimationFrame;
});

test('short waits go straight to the next display frame', () => {
  const pacer = new FramePacer();
  let ran = 0;
  pacer.request(() => (ran += 1), 5);
  assert.equal(frames.length, 1);
  assert.equal(pacer.pending, true);
  frames[0](1);
  assert.equal(ran, 1);
  assert.equal(pacer.pending, false);
});

test('long waits sleep first, and cancel stops both stages', async () => {
  const pacer = new FramePacer();
  let ran = 0;
  pacer.request(() => (ran += 1), 26);
  assert.equal(frames.length, 0);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(frames.length, 1);
  pacer.cancel();
  frames[0](1);
  assert.equal(ran, 0);
  pacer.request(() => (ran += 1), 26);
  pacer.cancel();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(frames.length, 1);
  assert.equal(pacer.pending, false);
});

/** Plays a display refreshing every `refreshMs` for a second; returns the frames a loop drew. */
function drawnFrames(refreshMs: number, periodMs: number, phase: number): number[] {
  const drawn: number[] = [];
  const pacer = new FramePacer();
  const timers: { at: number; run: () => void }[] = [];
  const realTimeout = globalThis.setTimeout;
  let clock = phase;
  g.setTimeout = (run: () => void, ms: number) => timers.push({ at: clock + ms, run });
  try {
    const draw = (now: number) => {
      drawn.push(now);
      pacer.requestTick(draw, now, periodMs);
    };
    pacer.request(draw);
    for (; clock < phase + 1000; clock += refreshMs) {
      timers.splice(0).forEach((t) => (t.at <= clock ? t.run() : timers.push(t)));
      frames.splice(0).forEach((cb) => cb(clock));
    }
  } finally {
    g.setTimeout = realTimeout;
  }
  return drawn;
}

test('a drawing loop keeps its rate on slow and fast displays', () => {
  for (const [refresh, period, expected] of [
    [1000 / 60, 1000 / 60, 60],
    [1000 / 59.94, 1000 / 60, 60],
    [1000 / 60, 1000 / 30, 30],
    [1000 / 144, 1000 / 60, 60],
    [5, 1000 / 60, 60],
    [5, 1000 / 30, 30],
  ]) {
    for (const phase of [0.3, 7, 16.5]) {
      const n = drawnFrames(refresh, period, phase).length;
      assert.ok(Math.abs(n - expected) <= 2, `${refresh} ms refresh, ${period} ms loop: ${n}`);
    }
  }
});

test('a slower loop only draws on frames the faster one draws on', () => {
  const fast = new Set(drawnFrames(5, 1000 / 60, 0).slice(1));
  const slow = drawnFrames(5, 1000 / 30, 0).slice(1);
  assert.ok(slow.length > 25);
  assert.equal(slow.filter((t) => !fast.has(t)).length, 0);
  assert.ok(Math.abs(nextDrawTick(10, 1000 / 30).at - 1000 / 30) < 1e-6);
});

test('frame-start hooks run once per display frame', () => {
  let calls = 0;
  const stop = onFrameStart(() => calls++);
  startFrame(100);
  startFrame(100);
  startFrame(105);
  assert.equal(calls, 2);
  stop();
  startFrame(110);
  assert.equal(calls, 2);
});

test('taking back an old hook keeps the same function registered again', () => {
  let calls = 0;
  const pull = () => void calls++;
  const first = onFrameStart(pull);
  const second = onFrameStart(pull);
  first();
  startFrame(200);
  assert.equal(calls, 1);
  second();
});
