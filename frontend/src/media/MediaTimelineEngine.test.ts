import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MediaTimelineEngine,
  mediaSessionToPlaybackState,
} from './MediaTimelineEngine.ts';
import {
  acceptNewestIslandState,
  CentralizedPlaybackTimeline,
  playbackTimelineStore,
} from './playbackTimelineStore.ts';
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

test('MediaTimelineEngine rejects out-of-order snapshot_seq, switches sessions, and respects timeline_available=false', () => {
  const engine = new MediaTimelineEngine();

  // Newer packet seq=10 arrives first at 49s
  engine.syncFromNative(
    mediaSessionToPlaybackState(
      makeMedia({ active_session_id: 'Brave#0', position_seconds: 49, snapshot_seq: 10 }),
      5000
    ),
    5000
  );
  // Stale async response seq=8 with old 16s arrives late -> MUST NOT rewind!
  const appliedStale = engine.syncFromNative(
    mediaSessionToPlaybackState(
      makeMedia({ active_session_id: 'Brave#0', position_seconds: 16, snapshot_seq: 8 }),
      5100
    ),
    5100
  );
  assert.equal(appliedStale, false);
  assert.ok(Math.abs(engine.getEstimatedPosition(5100) - 49.1) < 0.001);

  // Switch active session (same title, different app) -> resets immediately
  engine.syncFromNative(
    mediaSessionToPlaybackState(
      makeMedia({ active_session_id: 'Spotify#1', position_seconds: 5, snapshot_seq: 11 }),
      6000
    ),
    6000
  );
  assert.ok(Math.abs(engine.getEstimatedPosition(6000) - 5.0) < 0.001);

  // Unavailable timeline never fabricates elapsed time
  engine.syncFromNative(
    mediaSessionToPlaybackState(
      makeMedia({
        active_session_id: 'Brave#1',
        track_id: 'live',
        timeline_available: false,
        duration_seconds: 0,
        duration_precise_seconds: 0,
        position_seconds: 0,
        snapshot_seq: 12,
      }),
      7000
    ),
    7000
  );
  const unavailSnap = engine.getSnapshot(25_000);
  assert.equal(unavailSnap.timelineAvailable, false);
  assert.equal(unavailSnap.isLiveStream, true);
  assert.equal(unavailSnap.positionSeconds, 0);
});

test('CentralizedPlaybackTimeline keeps all UI subscribers synchronized across mounts and ignores stale packets', () => {
  const central = new CentralizedPlaybackTimeline();
  central.syncFromBackend(
    makeMedia({
      active_session_id: 'Brave#0',
      track_id: 'AcMongDep',
      position_seconds: 16,
      duration_seconds: 301,
      duration_precise_seconds: 301,
      snapshot_seq: 4,
    }),
    10_000
  );

  // 33 seconds later (t=43_000ms), another UI consumer mounts (e.g. Dynamic Island Expanded / Media Hub).
  // Even if stale React props with same snapshot_seq=4 re-trigger syncFromBackend, central clock stays at 49s!
  central.syncFromBackend(
    makeMedia({
      active_session_id: 'Brave#0',
      track_id: 'AcMongDep',
      position_seconds: 16,
      duration_seconds: 301,
      duration_precise_seconds: 301,
      snapshot_seq: 4,
    }),
    43_000
  );

  let latestA = 0;
  let latestB = 0;
  const unsubA = central.subscribe((snap) => {
    latestA = snap.positionSeconds;
  });
  const unsubB = central.subscribe((snap) => {
    latestB = snap.positionSeconds;
  });

  // Both subscribers read exact same continuous clock (16 + 33 = 49s)
  assert.ok(Math.abs(central.getEstimatedPosition(43_000) - 49.0) < 0.001);
  assert.ok(latestA >= 0 && latestB >= 0 && Math.abs(latestA - latestB) < 0.05);

  // Confirm seek updates all subscribers simultaneously
  central.confirmSeek(125, 43_500);
  assert.ok(Math.abs(latestA - 125.0) < 0.001);
  assert.ok(Math.abs(latestB - 125.0) < 0.001);

  unsubA();
  unsubB();
  playbackTimelineStore.reset();
  const s1 = { media: makeMedia({ position_seconds: 30, snapshot_seq: 2 }) };
  const s0 = { media: makeMedia({ position_seconds: 10, snapshot_seq: 1 }) };
  assert.equal(acceptNewestIslandState(s1, s0), s1);
  playbackTimelineStore.reset();
});
