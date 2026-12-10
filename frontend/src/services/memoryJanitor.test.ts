import assert from 'node:assert/strict';
import test from 'node:test';
import { createMemoryJanitor, MIN_GAP_MS, SETTLE_DELAY_MS, SWEEP_INTERVAL_MS } from './memoryJanitor.ts';

function fakeHost(withGc = true) {
  let now = 0;
  const calls: unknown[] = [];
  const timers = new Map<number, { at: number; fn: () => void; every?: number }>();
  let nextId = 1;
  const host = {
    gc: withGc ? (o?: unknown) => void calls.push(o) : null,
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => (timers.set(nextId, { at: now + ms, fn }), nextId++),
    clearTimeout: (id: unknown) => void timers.delete(id as number),
    setInterval: (fn: () => void, ms: number) => (timers.set(nextId, { at: now + ms, fn, every: ms }), nextId++),
    clearInterval: (id: unknown) => void timers.delete(id as number),
    whenIdle: (fn: () => void) => fn(),
  };
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, t] = due;
      now = t.at;
      if (t.every) t.at += t.every;
      else timers.delete(id);
      t.fn();
    }
    now = end;
  };
  return { host, calls, advance, timers };
}

test('request debounces and runs one last-resort major GC after the quiet period', () => {
  const { host, calls, advance } = fakeHost();
  const j = createMemoryJanitor(host);
  j.request();
  advance(SETTLE_DELAY_MS - 1);
  j.request(); // a second page switch restarts the quiet period
  advance(SETTLE_DELAY_MS - 1);
  assert.equal(calls.length, 0);
  advance(1);
  assert.deepEqual(calls, [{ type: 'major', execution: 'sync', flavor: 'last-resort' }]);
  j.stop();
});

test('sweeps are rate limited and also run on the background interval', () => {
  const { host, calls, advance } = fakeHost();
  const j = createMemoryJanitor(host);
  advance(MIN_GAP_MS); // past the gap from "never"
  assert.equal(j.sweep(), true);
  assert.equal(j.sweep(), false); // within MIN_GAP_MS
  advance(SWEEP_INTERVAL_MS);
  assert.equal(calls.length, 2);
  j.stop();
  advance(SWEEP_INTERVAL_MS * 3);
  assert.equal(calls.length, 2); // stopped
});

test('without gc() exposed it never schedules anything', () => {
  const { host, timers } = fakeHost(false);
  const j = createMemoryJanitor(host);
  j.request();
  assert.equal(j.sweep(), false);
  assert.equal(timers.size, 0);
});
