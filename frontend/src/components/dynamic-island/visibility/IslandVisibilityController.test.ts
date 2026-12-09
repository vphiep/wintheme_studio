import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IslandVisibilityController,
  VISIBILITY_ANIMATION_GUARD_MS,
  type IslandVisibilityEffects,
  type IslandVisibilityState,
} from './IslandVisibilityController.ts';

/** Manual clock: timers only fire on `advance`. */
function harness(native: boolean) {
  let now = 0;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const log: string[] = [];
  const effects: IslandVisibilityEffects = {
    playExit: () => log.push('exit'),
    hideWindow: async (ms) => {
      log.push(`hide:${ms}`);
      return native;
    },
    requestNativeRestore: async () => {
      log.push('native-restore');
      return true;
    },
    playRestore: (reason) => log.push(`restore:${reason}`),
    setTimeout: (fn, ms) => {
      timers.set(++id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (h) => void timers.delete(h as number),
  };
  const c = new IslandVisibilityController(effects);
  const states: IslandVisibilityState[] = [];
  c.subscribe((s) => states.push(s));
  const advance = async (ms: number) => {
    now += ms;
    for (const [k, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
      if (t.at <= now && timers.has(k)) {
        timers.delete(k);
        t.fn();
      }
    }
    await Promise.resolve();
  };
  return { c, log, states, advance, pending: () => timers.size };
}

const flush = () => new Promise((r) => setImmediate(r));

test('full cycle with the native deadline: one restore, no local timer', async () => {
  const h = harness(true);
  h.c.setHovered(true);
  assert.equal(h.c.dismiss(15_000), true);
  assert.equal(h.c.dismiss(15_000), false, 'second click while dismissing is ignored');
  h.c.exitFinished();
  await flush();
  assert.equal(h.c.state, 'TEMPORARILY_HIDDEN');
  assert.equal(h.pending(), 0, 'native side owns the only deadline');
  // Native deadline fires (island:temp-restore with reason timeout).
  assert.equal(h.c.restore('timeout', { fromNative: true }), true);
  assert.equal(h.c.restore('timeout', { fromNative: true }), false, 'no duplicate restore');
  h.c.restoreFinished();
  assert.equal(h.c.state, 'VISIBLE');
  assert.deepEqual(h.log, ['exit', 'hide:15000', 'restore:timeout']);
  assert.deepEqual(h.states, ['HOVERED', 'DISMISSING', 'TEMPORARILY_HIDDEN', 'RESTORING', 'VISIBLE']);
});

test('manual restore cancels the native deadline exactly once', async () => {
  const h = harness(true);
  h.c.dismiss(15_000);
  h.c.exitFinished();
  await flush();
  h.c.restore('manual');
  assert.deepEqual(h.log, ['exit', 'hide:15000', 'native-restore', 'restore:manual']);
});

test('without a native scheduler the controller keeps the single local deadline', async () => {
  const h = harness(false);
  h.c.dismiss(5_000);
  h.c.exitFinished();
  await flush();
  assert.equal(h.pending(), 1);
  await h.advance(4_999);
  assert.equal(h.c.state, 'TEMPORARILY_HIDDEN');
  await h.advance(1);
  assert.equal(h.c.state, 'RESTORING');
  assert.equal(h.pending(), 1, 'only the restore-animation guard remains');
});

test('manual restore before a local deadline cancels it (no second restore later)', async () => {
  const h = harness(false);
  h.c.dismiss(5_000);
  h.c.exitFinished();
  await flush();
  h.c.restore('manual');
  h.c.restoreFinished();
  await h.advance(10_000);
  assert.equal(h.log.filter((l) => l.startsWith('restore')).length, 1);
  assert.equal(h.c.state, 'VISIBLE');
});

test('animation guards never leave the island stuck', async () => {
  const h = harness(true);
  h.c.dismiss(15_000);
  await h.advance(VISIBILITY_ANIMATION_GUARD_MS);
  await flush();
  assert.equal(h.c.state, 'TEMPORARILY_HIDDEN', 'exit that never reported completion still hides');
  h.c.restore('timeout', { fromNative: true });
  await h.advance(VISIBILITY_ANIMATION_GUARD_MS);
  assert.equal(h.c.state, 'VISIBLE');
});

test('restore while still dismissing aborts the hide', async () => {
  const h = harness(true);
  h.c.dismiss(15_000);
  h.c.restore('activity');
  h.c.exitFinished(); // late exit completion must not hide the window
  await flush();
  assert.equal(h.c.state, 'RESTORING');
  assert.ok(!h.log.some((l) => l.startsWith('hide')));
});

test('reset forgets a dismiss without restoring (window closed by the app)', async () => {
  const h = harness(false);
  h.c.dismiss(5_000);
  h.c.exitFinished();
  await flush();
  h.c.reset();
  assert.equal(h.c.state, 'VISIBLE');
  await h.advance(10_000);
  assert.ok(!h.log.some((l) => l.startsWith('restore')));
  assert.equal(h.c.dismiss(5_000), true, 'can be dismissed again');
});
