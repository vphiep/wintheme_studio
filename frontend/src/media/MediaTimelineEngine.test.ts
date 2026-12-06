import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MediaTimelineEngine,
  mediaSessionToPlaybackState,
} from './MediaTimelineEngine.ts';
import type { MediaSessionInfo } from '../types/liquidGlass.ts';

function makeMedia(overrides: Partial<MediaSessionInfo> = {}): MediaSessionInfo {
  return {
    has_session: true,
    is_playing: true,
    is_paused: false,
    track_id: 'track-1',
    title: 'Solaris',
    artist: 'Midnight Telemetry',
    album: 'Glass',
    artwork_data_url: undefined,
    progress_seconds: 10,
    duration_seconds: 200,
    position_seconds: 10.0,
    duration_precise_seconds: 200.0,
    playback_rate: 1.0,
    timestamp_ms: 1000,
    ...overrides,
  };
}

test('MediaTimelineEngine interpolates smoothly across 60Hz, 120Hz, and 144Hz frames', () => {
  const engine = new MediaTimelineEngine();
  engine.syncFromNative(mediaSessionToPlaybackState(makeMedia(), 1000), 1000);

  // 60Hz (+16.67ms), 120Hz (+8.33ms), 144Hz (+6.94ms), and +2.5s elapsed
  const frame60 = engine.getEstimatedPosition(1016.67);
  const frame120 = engine.getEstimatedPosition(1008.33);
  const frame144 = engine.getEstimatedPosition(1006.94);
  const later = engine.getEstimatedPosition(3500);

  assert.ok(Math.abs(frame60 - 10.01667) < 0.001);
  assert.ok(Math.abs(frame120 - 10.00833) < 0.001);
  assert.ok(Math.abs(frame144 - 10.00694) < 0.001);
  assert.ok(Math.abs(later - 12.5) < 0.001);
  assert.ok(later > frame60 && frame60 > frame120 && frame120 > frame144);
});

test('MediaTimelineEngine supports custom playbackRate and pauses accurately', () => {
  const engine = new MediaTimelineEngine();
  engine.syncFromNative(
    mediaSessionToPlaybackState(makeMedia({ position_seconds: 20, playback_rate: 1.5 }), 1000),
    1000
  );

  // +4 seconds at 1.5x = +6s -> 26s
  assert.ok(Math.abs(engine.getEstimatedPosition(5000) - 26.0) < 0.001);

  // Pause at 26s -> stays frozen regardless of elapsed time
  engine.syncFromNative(
    mediaSessionToPlaybackState(
      makeMedia({ is_playing: false, is_paused: true, position_seconds: 26, playback_rate: 1.5 }),
      5000
    ),
    5000
  );
  assert.equal(engine.getEstimatedPosition(15_000), 26);
});

test('MediaTimelineEngine handles drift smoothing, backwards jitter guard, and large seeks', () => {
  const engine = new MediaTimelineEngine();
  engine.syncFromNative(mediaSessionToPlaybackState(makeMedia({ position_seconds: 10 }), 1000), 1000);

  // At t=3000ms estimated = 12.0s. Small drift (12.2s, +0.2s) is ignored -> stays smooth.
  engine.syncFromNative(mediaSessionToPlaybackState(makeMedia({ position_seconds: 12.2 }), 3000), 3000);
  assert.ok(Math.abs(engine.getEstimatedPosition(3000) - 12.0) < 0.001);

  // Slight backward jitter (-0.8s -> 11.2s at t=3000) is ignored so progress never jerks backward
  engine.syncFromNative(mediaSessionToPlaybackState(makeMedia({ position_seconds: 11.2 }), 3000), 3000);
  assert.ok(Math.abs(engine.getEstimatedPosition(3000) - 12.0) < 0.001);

  // Moderate forward drift (+1.0s -> 13.0s at t=3000) blends 35% (12.0 + 0.35 = 12.35s)
  engine.syncFromNative(mediaSessionToPlaybackState(makeMedia({ position_seconds: 13.0 }), 3000), 3000);
  assert.ok(Math.abs(engine.getEstimatedPosition(3000) - 12.35) < 0.001);

  // Confirmed seek updates anchor directly and clamps cleanly to duration
  engine.confirmSeek(195, 4000);
  assert.equal(engine.getEstimatedPosition(4000), 195);
  assert.equal(engine.getEstimatedPosition(20_000), 200);
});

test('MediaTimelineEngine resets on track change and detects live streams cleanly', () => {
  const engine = new MediaTimelineEngine();
  engine.syncFromNative(mediaSessionToPlaybackState(makeMedia({ track_id: 'a', position_seconds: 50 }), 0), 0);
  engine.syncFromNative(
    mediaSessionToPlaybackState(
      makeMedia({ track_id: 'b', position_seconds: 0, duration_seconds: 0, duration_precise_seconds: 0 }),
      1000
    ),
    1000
  );

  const snap = engine.getSnapshot(3500);
  assert.equal(snap.isLiveStream, true);
  assert.equal(snap.ratio, 1);
  assert.equal(snap.remainingSeconds, 0);
  assert.ok(Math.abs(snap.positionSeconds - 2.5) < 0.001);
});
