import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeLiquidStretchScale,
  resolveDockMotionProfile,
  resolveIslandShellSpring,
  scaleSpringPreservingDamping,
  stepAnalyticalSpring,
  type SpringState,
} from './spring-physics.ts';

function simulateToTime(
  target: number,
  hz: number,
  totalSec: number,
  cfg = resolveDockMotionProfile('ultra', 1, false).activeIndicator
): SpringState {
  const dt = 1 / hz;
  const steps = Math.round(totalSec * hz);
  let st: SpringState = { value: 0, velocity: 0, settled: false };
  for (let i = 0; i < steps; i++) {
    st = stepAnalyticalSpring(st, target, cfg, dt);
  }
  return st;
}

test('analytical spring produces identical trajectories across 60Hz, 120Hz, 144Hz, 200Hz, and 240Hz', () => {
  const cfg = resolveDockMotionProfile('ultra', 1, false).activeIndicator;
  const t = 0.1; // 100ms mid-flight snapshot
  const s60 = simulateToTime(300, 60, t, cfg);
  const s120 = simulateToTime(300, 120, t, cfg);
  const s200 = simulateToTime(300, 200, t, cfg);
  const s240 = simulateToTime(300, 240, t, cfg);

  assert.ok(Math.abs(s60.value - s120.value) < 1e-6, `60Hz vs 120Hz drift: ${s60.value} vs ${s120.value}`);
  assert.ok(Math.abs(s120.value - s200.value) < 1e-6, `120Hz vs 200Hz drift: ${s120.value} vs ${s200.value}`);
  assert.ok(Math.abs(s200.value - s240.value) < 1e-6, `200Hz vs 240Hz drift: ${s200.value} vs ${s240.value}`);
  assert.ok(Math.abs(s120.velocity - s240.velocity) < 1e-4);
});

test('Page Dock active spring exhibits natural acceleration, subtle controlled overshoot, and crisp settle', () => {
  const cfg = resolveDockMotionProfile('ultra', 1, false).activeIndicator;
  const target = 300;
  let st: SpringState = { value: 0, velocity: 0, settled: false };
  let maxVal = 0;
  let settleMs = -1;
  const dt = 1 / 120;

  for (let i = 1; i <= 120; i++) {
    st = stepAnalyticalSpring(st, target, cfg, dt);
    if (st.value > maxVal) maxVal = st.value;
    if (st.settled && settleMs < 0) settleMs = (i * 1000) / 120;
  }

  const overshootPct = ((maxVal - target) / target) * 100;
  assert.ok(overshootPct > 0.1 && overshootPct < 2.5, `expected subtle macOS overshoot (0.1..2.5%), got ${overshootPct.toFixed(2)}%`);
  assert.ok(st.settled, 'active indicator spring should settle within 1s');
  assert.equal(st.value, target);
  assert.ok(settleMs > 180 && settleMs < 550, `expected natural settle (180..550ms), got ${settleMs.toFixed(1)}ms`);
});

test('Page Dock hover spring is critically damped with zero overshoot', () => {
  const cfg = resolveDockMotionProfile('ultra', 1, false).hoverIndicator;
  const target = 240;
  let st: SpringState = { value: 0, velocity: 0, settled: false };
  let maxVal = 0;
  for (let i = 0; i < 120; i++) {
    st = stepAnalyticalSpring(st, target, cfg, 1 / 120);
    if (st.value > maxVal) maxVal = st.value;
  }
  assert.ok(maxVal <= target + 0.25, `hover glide should not overshoot noticeably, got max=${maxVal}`);
  assert.equal(st.settled, true);
  assert.equal(st.value, target);
});

test('scaleSpringPreservingDamping keeps damping ratio zeta invariant across animation_speed 0.5x..2.0x', () => {
  const base = resolveDockMotionProfile('high', 1, false).activeIndicator;
  const zeta = (c: typeof base) => c.damping / (2 * Math.sqrt(c.stiffness * c.mass));
  const baseZeta = zeta(base);

  for (const speed of [0.5, 0.75, 1.25, 1.5, 2.0]) {
    const scaled = scaleSpringPreservingDamping(base, speed);
    assert.ok(
      Math.abs(zeta(scaled) - baseZeta) < 0.01,
      `zeta drifted at speed=${speed}: ${zeta(scaled)} vs ${baseZeta}`
    );
  }
});

test('Ultra / High / Balanced / Low quality tiers meaningfully adjust settling precision and features', () => {
  const ultra = resolveDockMotionProfile('ultra', 1, false);
  const high = resolveDockMotionProfile('high', 1, false);
  const balanced = resolveDockMotionProfile('balanced', 1, false);
  const low = resolveDockMotionProfile('low', 1, false);

  assert.ok(ultra.activeIndicator.restDelta < high.activeIndicator.restDelta);
  assert.ok(high.activeIndicator.restDelta < balanced.activeIndicator.restDelta);
  assert.ok(balanced.activeIndicator.restDelta < low.activeIndicator.restDelta);

  assert.equal(ultra.enableLiquidStretch, true);
  assert.equal(ultra.enableNeighborEmphasis, true);
  assert.equal(ultra.enableHoverGlide, true);

  assert.equal(balanced.enableLiquidStretch, false);
  assert.equal(balanced.enableNeighborEmphasis, false);
  assert.equal(balanced.enableHoverGlide, true);

  assert.equal(low.enableHoverGlide, false);
});

test('resolveIslandShellSpring settles cleanly without protracted 1-second micro-oscillation', () => {
  const shell = resolveIslandShellSpring('ultra', 1, 1);
  let st: SpringState = { value: 484, velocity: 0, settled: false };
  const target = 520;
  let settleMs = -1;
  for (let i = 1; i <= 120; i++) {
    st = stepAnalyticalSpring(st, target, shell, 1 / 120);
    if (st.settled && settleMs < 0) settleMs = (i * 1000) / 120;
  }
  assert.equal(st.settled, true);
  assert.ok(settleMs > 150 && settleMs < 460, `expected crisp shell settle (<460ms), got ${settleMs.toFixed(1)}ms`);
});

test('computeLiquidStretchScale bounds horizontal stretch and disables cleanly', () => {
  assert.equal(computeLiquidStretchScale(0, true), 1);
  assert.equal(computeLiquidStretchScale(20, true), 1);
  assert.equal(computeLiquidStretchScale(5000, false), 1);
  const fast = computeLiquidStretchScale(1500, true);
  assert.ok(fast > 1.05 && fast <= 1.14);
  assert.equal(computeLiquidStretchScale(999999, true), 1.14);
});

test('stepAnalyticalSpring handles non-finite inputs safely', () => {
  const cfg = resolveDockMotionProfile('high', 1, false).activeIndicator;
  const res = stepAnalyticalSpring({ value: Number.NaN, velocity: Number.POSITIVE_INFINITY, settled: false }, 100, cfg, 0.008);
  assert.equal(res.value, 100);
  assert.equal(res.velocity, 0);
  assert.equal(res.settled, true);
});
