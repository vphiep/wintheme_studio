import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FULLSCREEN_VISUALIZER_MODES,
  backdropDim,
  isFullscreenVisualizerMode,
  parseFullscreenVizMode,
  readFullscreenVizMode,
} from './fullscreenVisualizerPresets.ts';

test('fullscreen visualizer keeps the island studio mode next to its own scenes', () => {
  assert.deepEqual(FULLSCREEN_VISUALIZER_MODES, ['silk', 'nebula', 'hole', 'horizon', 'warp', 'aura', 'studio_sync']);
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

test('space is dark around the hole and untouched behind the island studio', () => {
  assert.ok(backdropDim('hole', true) > 0.9 && backdropDim('hole', false) > 0.9);
  assert.ok(backdropDim('silk', true) < backdropDim('silk', false));
  assert.equal(backdropDim('studio_sync', false), 0);
});

test('unknown or missing choices use the default scene', () => {
  assert.equal(parseFullscreenVizMode(null), 'silk');
  assert.equal(parseFullscreenVizMode('toString'), 'silk');
  assert.equal(readFullscreenVizMode(), 'silk');
});
