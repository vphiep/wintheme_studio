import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createAudioReactiveState,
  stepAudioReactiveState,
} from './AudioReactiveEngine.ts';
import type { AudioSpectrumFrame } from '../../../types/liquidGlass.ts';

const DEFAULT_CFG = {
  audio_reactivity_enabled: true,
  audio_sensitivity: 1.0,
  bass_sensitivity: 1.2,
  mid_sensitivity: 1.0,
  treble_sensitivity: 1.05,
  noise_threshold: 0.015,
  beat_detection_enabled: true,
  beat_threshold: 1.35,
  attack_speed: 0.65,
  release_speed: 0.25,
  smoothing: 0.25,
};

function makeFrame(overrides: Partial<AudioSpectrumFrame> = {}): AudioSpectrumFrame {
  return {
    playing: true,
    amplitude: 0.55,
    peak: 0.72,
    sub_bass: 0.45,
    bass: 0.62,
    mid: 0.48,
    high_mid: 0.36,
    treble: 0.32,
    beat: 0.0,
    transient: 0.2,
    energy: 0.55,
    spectrum: Array.from({ length: 24 }, (_, i) => (i < 7 ? 0.6 : i < 17 ? 0.45 : 0.3)),
    waveform: Array.from({ length: 32 }, (_, i) => Math.sin((i / 32) * Math.PI * 2) * 0.8),
    ...overrides,
  };
}

test('AudioReactiveEngine gates silence cleanly and decays smoothly on pause', () => {
  const state = createAudioReactiveState();
  const hit = makeFrame({ beat: 0.85, bass: 0.8 });
  stepAudioReactiveState(state, hit, true, DEFAULT_CFG, 1 / 60);
  assert.equal(state.playing, true);
  assert.ok(state.bass > 0.15);
  assert.ok(state.beat >= 0.8);

  // Silence below noise floor
  const quiet = makeFrame({
    playing: false,
    amplitude: 0.004,
    bass: 0.0,
    mid: 0.0,
    treble: 0.0,
    beat: 0.0,
    waveform: new Array(32).fill(0),
  });
  for (let i = 0; i < 60; i++) {
    stepAudioReactiveState(state, quiet, false, DEFAULT_CFG, 1 / 60);
  }
  assert.equal(state.playing, false);
  assert.ok(state.rms < 0.01);
  assert.ok(state.beat < 0.01);
  assert.ok(Math.abs(state.waveform[8]) < 0.05);
});

test('AudioReactiveEngine tracks real signed waveform and frequency bands accurately', () => {
  const state = createAudioReactiveState();
  const customWave = Array.from({ length: 32 }, (_, i) => (i < 16 ? 0.9 : -0.9));
  const trebleSpectrum = Array.from({ length: 24 }, (_, i) => (i >= 18 ? 0.92 : 0.05));
  const trebleFrame = makeFrame({
    sub_bass: 0.05,
    bass: 0.06,
    mid: 0.22,
    high_mid: 0.55,
    treble: 0.88,
    spectrum: trebleSpectrum,
    waveform: customWave,
  });

  for (let i = 0; i < 12; i++) {
    stepAudioReactiveState(state, trebleFrame, true, DEFAULT_CFG, 1 / 60);
  }
  assert.ok(state.treble > state.bass);
  assert.ok(state.waveform[4] > 0.65);
  assert.ok(state.waveform[24] < -0.65);
});

test('AudioReactiveEngine enforces beat cooldown to prevent false rapid triggers', () => {
  const state = createAudioReactiveState();
  // Sustained steady bass without backend beat flag triggers initial onset then enters cooldown
  const steadyBass = makeFrame({ bass: 0.72, sub_bass: 0.68, beat: 0.0 });
  stepAudioReactiveState(state, steadyBass, true, DEFAULT_CFG, 1 / 60);
  const firstBeat = state.beat;
  assert.ok(firstBeat > 0.2);

  // Immediate next frames at 1/60s stay in refractory cooldown / history catches up
  for (let i = 0; i < 5; i++) {
    stepAudioReactiveState(state, steadyBass, true, DEFAULT_CFG, 1 / 60);
  }
  assert.ok(state.beat < firstBeat);
});

test('AudioReactiveEngine follows real audio even when the media session reports paused', () => {
  const state = createAudioReactiveState();
  // e.g. a browser tab or game: sound is playing but GSMTC says nothing is.
  const music = makeFrame({ bass: 0.7, amplitude: 0.5 });
  for (let i = 0; i < 20; i++) {
    stepAudioReactiveState(state, music, false, DEFAULT_CFG, 1 / 60);
  }
  assert.equal(state.playing, true);
  assert.ok(state.bass > 0.3);
  assert.ok(state.rms > 0.2);
});

test('AudioReactiveEngine ignores faint sounds when no media session vouches for playback', () => {
  const faint = makeFrame({ playing: true, amplitude: 0.02, bass: 0.05, beat: 0 });

  const unhinted = createAudioReactiveState();
  const hinted = createAudioReactiveState();
  for (let i = 0; i < 20; i++) {
    stepAudioReactiveState(unhinted, faint, false, DEFAULT_CFG, 1 / 60);
    stepAudioReactiveState(hinted, faint, true, DEFAULT_CFG, 1 / 60);
  }
  assert.equal(unhinted.playing, false);
  assert.ok(unhinted.rms < 0.005);
  assert.ok(hinted.rms > 0.01);
});
