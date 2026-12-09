import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SMART_POSITIONING,
  MUSIC_SIDE_HUD_EXTRA,
  SMART_COMPACT_SIZE,
  computeSmartFootprint,
  normalizeSmartPositioning,
  parseProcessList,
} from './smartSettings.ts';

test('fills defaults for configs saved before Smart Island existed', () => {
  const s = normalizeSmartPositioning(undefined);
  assert.deepEqual(s, DEFAULT_SMART_POSITIONING);
  assert.equal(s.enabled, true);
  assert.equal(s.debug_diagnostics, false, 'diagnostics are off by default');
  assert.equal(s.collision_fallback, 'reposition');
});

test('clamps out-of-range values and keeps user lists', () => {
  const s = normalizeSmartPositioning({
    safe_spacing_dip: 500,
    debounce_ms: 1,
    restore_delay_ms: Number.NaN,
    protected_regions: [
      { id: 'a', label: 'x', process_name: null, x_start: 0.1, x_end: 0.2, height_dip: 40, enabled: true },
    ],
  });
  assert.equal(s.safe_spacing_dip, 48);
  assert.equal(s.debounce_ms, 50);
  assert.equal(s.restore_delay_ms, 650);
  assert.equal(s.protected_regions.length, 1);
});

test('parses executable lists like the native matcher', () => {
  assert.deepEqual(parseProcessList('Chrome.exe, C:\\Apps\\Code.EXE;  code ,\nfigma'), [
    'chrome',
    'code',
    'figma',
  ]);
  assert.deepEqual(parseProcessList(' , '), []);
});

test('compact island matches the native size and is smaller than the resting pill', () => {
  assert.deepEqual(SMART_COMPACT_SIZE, { width: 196, height: 32 });
  assert.ok(SMART_COMPACT_SIZE.width < 264 && SMART_COMPACT_SIZE.height < 42);
});

const restingMusic = {
  restingWidth: 360,
  restingHeight: 52,
  notch: false,
  sideHudsAtRest: true,
  capsules: true,
  capsuleRailWidth: 96,
  capsuleGap: 10,
};

test('footprint counts the music side HUDs drawn beside the resting island', () => {
  // Regression: the HUDs (2 x 166 + 48 DIP) were left out, so collisions under them went unseen.
  const f = computeSmartFootprint(restingMusic);
  assert.equal(f.width, 360 + MUSIC_SIDE_HUD_EXTRA);
  assert.equal(f.height, 52);
});

test('compact footprint includes the capsules that return beside it', () => {
  // Regression: the native side assumed the bare 196 DIP compact body.
  const f = computeSmartFootprint(restingMusic);
  assert.equal(f.compactWidth, SMART_COMPACT_SIZE.width + 2 * (10 + 96));
  const notch = computeSmartFootprint({ ...restingMusic, notch: true, capsules: false });
  assert.equal(notch.compactWidth, SMART_COMPACT_SIZE.width + 36);
});

test('footprint depends only on the resting state, not on the compact decision', () => {
  // Same input whether or not Smart Island compacted the island: no feedback loop.
  const a = computeSmartFootprint({ ...restingMusic, sideHudsAtRest: false });
  assert.equal(a.width, 360 + 2 * 106);
  assert.deepEqual(computeSmartFootprint({ ...restingMusic, sideHudsAtRest: false }), a);
});
