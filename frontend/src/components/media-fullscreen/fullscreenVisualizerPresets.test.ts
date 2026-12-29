import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  FULLSCREEN_VISUALIZER_MODES,
  SILK_STYLES,
  backdropDim,
  isFullscreenVisualizerMode,
  parseFullscreenVizMode,
  parseSilkStyle,
  readFullscreenVizMode,
} from './fullscreenVisualizerPresets.ts';
import { SILK_LOOKS } from './silkLooks.ts';

test('fullscreen visualizer keeps the island studio mode next to its own scenes', () => {
  assert.deepEqual(FULLSCREEN_VISUALIZER_MODES, ['silk', 'satin', 'nebula', 'hole', 'horizon', 'warp', 'aura', 'studio_sync']);
  assert.equal(isFullscreenVisualizerMode('nebula'), true);
  assert.equal(isFullscreenVisualizerMode('invalid_mode'), false);
});

test('a mode saved by the first version maps to its replacement', () => {
  assert.equal(parseFullscreenVizMode('edge_plasma'), 'aura');
  assert.equal(parseFullscreenVizMode('edge_spectrum'), 'horizon');
  assert.equal(parseFullscreenVizMode('edge_particles'), 'nebula');
  assert.equal(parseFullscreenVizMode('stage_vortex'), 'warp');
  assert.equal(parseFullscreenVizMode('studio_sync'), 'studio_sync');
});

test('the room is dark around silk and hole and untouched behind the island studio', () => {
  assert.ok(backdropDim('hole', true) > 0.9 && backdropDim('hole', false) > 0.9);
  assert.ok(backdropDim('satin', true) > 0.75 && backdropDim('satin', true) < backdropDim('hole', true));
  assert.ok(backdropDim('silk', true) < backdropDim('silk', false));
  assert.equal(backdropDim('studio_sync', false), 0);
});

test('unknown or missing choices use the default scene', () => {
  assert.equal(parseFullscreenVizMode(null), 'silk');
  assert.equal(parseFullscreenVizMode('toString'), 'silk');
  assert.equal(readFullscreenVizMode(), 'silk');
});

test('a saved silk style is kept, anything else falls back to the first one', () => {
  for (const style of SILK_STYLES) assert.equal(parseSilkStyle(style), style);
  for (const saved of [null, '', 'satin', 'toString']) assert.equal(parseSilkStyle(saved), SILK_STYLES[0]);
});

test('every silk style has a look and a name in both languages', () => {
  assert.deepEqual(Object.keys(SILK_LOOKS).sort(), [...SILK_STYLES].sort());
  for (const lang of ['vi-VN', 'en-US']) {
    const file = new URL(`../../localization/locales/${lang}/dynamic-island.json`, import.meta.url);
    const names = JSON.parse(readFileSync(file, 'utf8')).fullscreenPlayer.silkStyles;
    assert.deepEqual(Object.keys(names).sort(), [...SILK_STYLES].sort());
    assert.equal(new Set(Object.values(names)).size, SILK_STYLES.length);
  }
});
