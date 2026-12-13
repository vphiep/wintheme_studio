import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FULLSCREEN_VISUALIZER_MODES,
  isFullscreenVisualizerMode,
  readFullscreenVizMode,
} from './fullscreenVisualizerPresets.ts';

test('fullscreen visualizer presets include dedicated 4-edge modes and studio_sync fallback', () => {
  assert.ok(FULLSCREEN_VISUALIZER_MODES.includes('edge_plasma'));
  assert.ok(FULLSCREEN_VISUALIZER_MODES.includes('edge_spectrum'));
  assert.ok(FULLSCREEN_VISUALIZER_MODES.includes('edge_particles'));
  assert.ok(FULLSCREEN_VISUALIZER_MODES.includes('stage_vortex'));
  assert.ok(FULLSCREEN_VISUALIZER_MODES.includes('studio_sync'));
  assert.equal(isFullscreenVisualizerMode('edge_plasma'), true);
  assert.equal(isFullscreenVisualizerMode('invalid_mode'), false);
});

test('readFullscreenVizMode defaults safely to a 4-edge mode when storage is absent', () => {
  assert.equal(readFullscreenVizMode(), 'edge_plasma');
});
