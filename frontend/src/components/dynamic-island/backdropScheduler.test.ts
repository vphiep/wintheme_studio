import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKDROP_SAMPLE_MIN_MS,
  FALLBACK_ACTIVE_MS,
  FALLBACK_IDLE_MS,
  FALLBACK_IDLE_STEP_MS,
  LatestFrameQueue,
  shouldPublishBackdropSample,
  stepFallbackCadence,
} from './backdropScheduler.ts';

test('LatestFrameQueue enforces strict depth <= 1 and latest-frame-wins ordering', () => {
  const q = new LatestFrameQueue<{ id: number }>();
  assert.equal(q.size, 0);
  assert.equal(q.take(), null);

  assert.equal(q.push({ id: 1 }), false);
  assert.equal(q.size, 1);

  // Newer frames supersede older unconsumed frames instead of queuing behind them.
  assert.equal(q.push({ id: 2 }), true);
  assert.equal(q.size, 1);
  assert.equal(q.push({ id: 3 }), true);
  assert.equal(q.size, 1);

  const taken = q.take();
  assert.deepEqual(taken, { id: 3 });
  assert.equal(q.size, 0);
  assert.equal(q.take(), null);
  assert.equal(q.receivedCount, 3);
  assert.equal(q.droppedCount, 2);
  assert.equal(q.consumedCount, 1);
});

test('LatestFrameQueue clear discards buffered pixels on unmount/hide/context-loss', () => {
  const q = new LatestFrameQueue<{ pixels: Uint8Array }>();
  q.push({ pixels: new Uint8Array([1, 2, 3, 4]) });
  assert.equal(q.size, 1);
  q.clear();
  assert.equal(q.size, 0);
  assert.equal(q.take(), null);
});

test('LatestFrameQueue maintains strictly monotonic delivery under rapid window drag bursts', () => {
  const q = new LatestFrameQueue<number>();
  let lastSeen = 0;

  for (let i = 1; i <= 300; i++) {
    q.push(i);
    assert.ok(q.size <= 1, 'queue must never exceed 1 slot');
    // Simulate rAF draining every 3rd burst frame
    if (i % 3 === 0) {
      const f = q.take();
      assert.ok(f !== null && f > lastSeen, 'delivered frames must be strictly newer');
      assert.equal(f, i, 'consumer must always receive the newest frame');
      lastSeen = f;
    }
  }

  assert.equal(q.size, 0);
  assert.equal(q.receivedCount, 300);
  assert.equal(q.consumedCount, 100);
  assert.equal(q.droppedCount, 200);
  assert.equal(q.consumedCount + q.droppedCount, q.receivedCount);
});

test('stepFallbackCadence eliminates double-wait delay during active motion and backs off at rest', () => {
  // Active motion: elapsed capture/IPC time is subtracted from active cadence
  const fast = stepFallbackCadence(FALLBACK_IDLE_MS, 6, true);
  assert.equal(fast.nextIntervalMs, FALLBACK_ACTIVE_MS);
  assert.equal(fast.delayMs, Math.max(0, FALLBACK_ACTIVE_MS - 6));

  // If capture took longer than the active budget, pull immediately (0 ms dead wait)
  const overrun = stepFallbackCadence(FALLBACK_ACTIVE_MS, FALLBACK_ACTIVE_MS + 10, true);
  assert.equal(overrun.nextIntervalMs, FALLBACK_ACTIVE_MS);
  assert.equal(overrun.delayMs, 0);

  // Defensive against NaN / negative elapsed
  const badElapsed = stepFallbackCadence(FALLBACK_ACTIVE_MS, Number.NaN, true);
  assert.equal(badElapsed.delayMs, FALLBACK_ACTIVE_MS);

  // Static desktop: ramps smoothly up to FALLBACK_IDLE_MS
  let interval = FALLBACK_ACTIVE_MS;
  for (let i = 0; i < 12; i++) {
    const step = stepFallbackCadence(interval, 4, false);
    assert.ok(step.nextIntervalMs >= interval);
    assert.ok(step.nextIntervalMs <= FALLBACK_IDLE_MS);
    if (interval + FALLBACK_IDLE_STEP_MS <= FALLBACK_IDLE_MS) {
      assert.equal(step.nextIntervalMs, interval + FALLBACK_IDLE_STEP_MS);
    }
    interval = step.nextIntervalMs;
  }
  assert.equal(interval, FALLBACK_IDLE_MS);

  // First changed frame snaps immediately back to active cadence
  const wake = stepFallbackCadence(interval, 2, true);
  assert.equal(wake.nextIntervalMs, FALLBACK_ACTIVE_MS);
  assert.equal(wake.delayMs, FALLBACK_ACTIVE_MS - 2);
});

test('shouldPublishBackdropSample suppresses drag chatter while keeping polarity transitions responsive', () => {
  // First sample always publishes immediately
  assert.equal(shouldPublishBackdropSample(null, 0.15, 0), true);

  const darkPrev = { luminance: 0.15, color: '#141822', atMs: 100 };
  // Inside throttle window: never publish
  assert.equal(
    shouldPublishBackdropSample(darkPrev, 0.85, 100 + BACKDROP_SAMPLE_MIN_MS - 1),
    false
  );
  // Deep dark region: minor fluctuations (< 0.08) do not trigger React re-renders
  assert.equal(
    shouldPublishBackdropSample(darkPrev, 0.2, 100 + BACKDROP_SAMPLE_MIN_MS + 10),
    false
  );
  // Deep dark -> real brightness shift (>= 0.08): publishes
  assert.equal(
    shouldPublishBackdropSample(darkPrev, 0.25, 100 + BACKDROP_SAMPLE_MIN_MS + 10),
    true
  );

  // Polarity transition band (0.32..0.68): tighter 0.03 threshold preserves Adaptive Typography responsiveness
  const midPrev = { luminance: 0.48, color: '#7a7a7a', atMs: 500 };
  assert.equal(
    shouldPublishBackdropSample(midPrev, 0.5, 500 + BACKDROP_SAMPLE_MIN_MS),
    false
  );
  assert.equal(
    shouldPublishBackdropSample(midPrev, 0.515, 500 + BACKDROP_SAMPLE_MIN_MS),
    true
  );
});
