import assert from 'node:assert/strict';
import test from 'node:test';
import { glowColorFromArtwork, musicGlowStrength, musicGlowTarget, stepMusicGlow } from './musicEdgeGlow.ts';
import type { AudioSpectrumFrame } from '../../../types/liquidGlass.ts';

const frame = (over: Partial<AudioSpectrumFrame>): AudioSpectrumFrame => ({
  playing: true,
  amplitude: 0.2,
  peak: 0,
  bass: 0,
  mid: 0,
  treble: 0,
  beat: 0,
  spectrum: [],
  ...over,
});

test('playback, not the audio analysis, decides whether the edge glows', () => {
  assert.equal(musicGlowTarget(frame({ bass: 1 }), false), 0, 'paused media never glows');
  // Quiet passage / visualizer off: no flicker to zero, a slow breathing floor instead.
  for (const f of [undefined, frame({ playing: false, amplitude: 0 })]) {
    for (const t of [0, 650, 1300, 1950]) {
      const v = musicGlowTarget(f, true, t);
      assert.ok(v >= 0.2 && v <= 0.45, `breathing ${v} at ${t}`);
    }
  }
  assert.equal(musicGlowTarget(frame({ bass: 1, beat: 1, amplitude: 1 }), true), 1);
  assert.ok(musicGlowTarget(frame({ bass: 0.8, beat: 0.9 }), true) > musicGlowTarget(frame({}), true));
});

test('beats attack fast and release slowly, whatever the frame rate', () => {
  assert.ok(stepMusicGlow(0, 1, 50) > 0.6);
  assert.ok(stepMusicGlow(1, 0.2, 50) > 0.8);
  const a = stepMusicGlow(stepMusicGlow(0.2, 0.9, 8), 0.9, 8);
  const b = stepMusicGlow(0.2, 0.9, 16);
  assert.ok(Math.abs(a - b) < 1e-9);
});

test('the dark matte themes get the full glow', () => {
  assert.equal(musicGlowStrength('obsidian-matte'), 1);
  assert.equal(musicGlowStrength('minimal-ink'), 1);
  assert.ok(musicGlowStrength('liquid-glass') < 1);
});

test('dark artwork colours are lifted so the glow stays visible', () => {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    return (((n >> 16) & 255) + ((n >> 8) & 255) + (n & 255)) / 765;
  };
  assert.ok(lum(glowColorFromArtwork('#1A0B2E')) > 0.45, 'deep purple becomes a bright purple');
  const blue = glowColorFromArtwork('#41B9EF');
  assert.equal(blue.slice(0, 2), '#4', 'an already bright colour keeps its hue');
  const grey = glowColorFromArtwork('#202020');
  assert.equal(grey.slice(1, 3), grey.slice(3, 5), 'grey stays neutral');
  assert.equal(glowColorFromArtwork('rgb(1,2,3)'), 'rgb(1,2,3)');
});
