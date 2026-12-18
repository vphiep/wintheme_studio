import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeBackingBucket,
  createVisualizerMetrics,
  expSmoothAlpha,
  shouldApplyViewportResize,
  VISUALIZER_BACKING_BUCKET,
} from './visualizerResize.ts';
import {
  createAudioReactiveState,
  stepAudioReactiveState,
} from './AudioReactiveEngine.ts';
import type { AudioSpectrumFrame } from '../../../types/liquidGlass.ts';

test('computeBackingBucket allocates once and performs ZERO reallocations across hover/unhover transitions', () => {
  for (const pr of [1, 1.25, 1.5, 2]) {
    // Initial mount in expanded media mode (448x186)
    const init = computeBackingBucket(448, 186, pr, 0, 0);
    assert.equal(init.reallocate, true);
    assert.equal(init.capWidthPx % VISUALIZER_BACKING_BUCKET, 0);
    assert.equal(init.capHeightPx % VISUALIZER_BACKING_BUCKET, 0);
    assert.ok(init.viewportWidthPx <= init.capWidthPx);
    assert.ok(init.viewportHeightPx <= init.capHeightPx);

    let capW = init.capWidthPx;
    let capH = init.capHeightPx;
    let reallocations = 0;

    // Simulate 20 rapid hover/unhover spring cycles (186px <-> 224px at 40 intermediate frames each)
    for (let cycle = 0; cycle < 20; cycle++) {
      for (let step = 0; step <= 40; step++) {
        const t = step / 40;
        const h = cycle % 2 === 0 ? 186 + 38 * t : 224 - 38 * t;
        const plan = computeBackingBucket(448, h, pr, capW, capH);
        if (plan.reallocate) {
          reallocations += 1;
          capW = plan.capWidthPx;
          capH = plan.capHeightPx;
        }
        assert.equal(plan.viewportWidthPx, Math.min(capW, Math.ceil(448 * pr)));
        assert.equal(plan.viewportHeightPx, Math.min(capH, Math.ceil(h * pr)));
      }
    }

    assert.equal(
      reallocations,
      0,
      `dpr=${pr}: hover/unhover height animation must never reallocate WebGL backing buffer`
    );
  }
});

test('computeBackingBucket grows immediately for larger cards and shrinks with hysteresis only when >2x oversized', () => {
  const small = computeBackingBucket(448, 186, 1, 0, 0);
  assert.equal(small.capWidthPx, 512);
  assert.equal(small.capHeightPx, 256);

  // Switch to wide lyrics card (640x250 -> 640x288 hovered): grows once and covers hover too
  const wide = computeBackingBucket(640, 250, 1, small.capWidthPx, small.capHeightPx);
  assert.equal(wide.reallocate, true);
  assert.equal(wide.capWidthPx, 768);
  assert.equal(wide.capHeightPx, 384);
  const wideHovered = computeBackingBucket(640, 288, 1, wide.capWidthPx, wide.capHeightPx);
  assert.equal(wideHovered.reallocate, false);

  // Return to 448x186: 448*2 > 768 -> hysteresis keeps 768 bucket (zero thrashing)
  const back = computeBackingBucket(448, 186, 1, wide.capWidthPx, wide.capHeightPx);
  assert.equal(back.reallocate, false);
  assert.equal(back.capWidthPx, 768);

  // Shrink dramatically (e.g. down to 220x80 from a 1024x512 fullscreen bucket): shrinks cleanly
  const tiny = computeBackingBucket(220, 80, 1, 1024, 512);
  assert.equal(tiny.reallocate, true);
  assert.equal(tiny.capWidthPx, 256);
  assert.equal(tiny.capHeightPx, 128);
});

test('shouldApplyViewportResize filters sub-quarter-pixel noise while honoring genuine size and DPR changes', () => {
  // Always apply before initial allocation
  assert.equal(shouldApplyViewportResize(0, 0, 448, 186, 1, 1, false), true);
  // Ignore invalid sizes
  assert.equal(shouldApplyViewportResize(448, 186, 0, 186, 1, 1, true), false);
  assert.equal(shouldApplyViewportResize(448, 186, Number.NaN, 186, 1, 1, true), false);
  // Ignore tiny sub-0.25px layout jitter once settled
  assert.equal(shouldApplyViewportResize(448, 186, 448.1, 186.15, 1, 1, true), false);
  // Apply genuine height/width steps during spring animation
  assert.equal(shouldApplyViewportResize(448, 186, 448, 186.5, 1, 1, true), true);
  // Apply monitor DPR switch even at same CSS size
  assert.equal(shouldApplyViewportResize(448, 186, 448, 186, 1, 1.5, true), true);
});

test('expSmoothAlpha produces identical trajectories across 24Hz, 60Hz, 120Hz, and 200Hz', () => {
  const simulate = (hz: number, seconds: number, rate: number) => {
    let val = 0;
    const steps = Math.round(hz * seconds);
    const dt = 1 / hz;
    for (let i = 0; i < steps; i++) {
      val += (1 - val) * expSmoothAlpha(rate, dt);
    }
    return val;
  };

  const ref60 = simulate(60, 0.25, 18);
  const at24 = simulate(24, 0.25, 18);
  const at120 = simulate(120, 0.25, 18);
  const at200 = simulate(200, 0.25, 18);

  assert.ok(Math.abs(ref60 - at24) < 1e-6);
  assert.ok(Math.abs(ref60 - at120) < 1e-6);
  assert.ok(Math.abs(ref60 - at200) < 1e-6);
});

test('AudioReactiveEngine maintains refresh-rate-independent envelopes across 60Hz, 120Hz, and 200Hz', () => {
  const cfg = {
    audio_reactivity_enabled: true,
    audio_sensitivity: 1.0,
    bass_sensitivity: 1.15,
    mid_sensitivity: 1.0,
    treble_sensitivity: 1.05,
    noise_threshold: 0.015,
    beat_detection_enabled: true,
    beat_threshold: 1.35,
    attack_speed: 0.55,
    release_speed: 0.22,
    smoothing: 0.35,
  };
  const frame: AudioSpectrumFrame = {
    playing: true,
    amplitude: 0.62,
    peak: 0.8,
    sub_bass: 0.55,
    bass: 0.68,
    mid: 0.5,
    high_mid: 0.4,
    treble: 0.35,
    beat: 0.0,
    transient: 0.25,
    energy: 0.58,
    spectrum: Array.from({ length: 24 }, (_, i) => 0.3 + (i % 5) * 0.1),
    waveform: Array.from({ length: 32 }, (_, i) => Math.sin((i / 32) * Math.PI * 2) * 0.7),
  };

  const runAt = (hz: number) => {
    const state = createAudioReactiveState();
    const steps = Math.round(hz * 0.2); // 200 ms of playback
    for (let i = 0; i < steps; i++) {
      stepAudioReactiveState(state, frame, true, cfg, 1 / hz);
    }
    return state;
  };

  const s60 = runAt(60);
  const s120 = runAt(120);
  const s200 = runAt(200);

  assert.ok(Math.abs(s60.rms - s120.rms) < 1e-3, 'rms must match across 60Hz and 120Hz');
  assert.ok(Math.abs(s60.rms - s200.rms) < 1e-3, 'rms must match across 60Hz and 200Hz');
  assert.ok(Math.abs(s60._bassAvg - s120._bassAvg) < 1e-3, 'bassAvg EMA must be refresh-rate independent');
  assert.ok(Math.abs(s60._bassAvg - s200._bassAvg) < 1e-3, 'bassAvg EMA must match at 200Hz');
  assert.ok(Math.abs(s60._prevEnergy - s200._prevEnergy) < 1e-3, 'prevEnergy EMA must match at 200Hz');
  assert.ok(
    Math.abs(s60.frequencySpectrum[5] - s200.frequencySpectrum[5]) < 1e-3,
    'FFT bar envelopes must match across refresh rates'
  );
});

test('createVisualizerMetrics initializes single-renderer diagnostics cleanly', () => {
  const m = createVisualizerMetrics('duo');
  assert.equal(m.rendererCreations, 1);
  assert.equal(m.backingResizes, 0);
  assert.equal(m.rafLoopsActive, 0);
  assert.equal(m.mode, 'duo');
});
