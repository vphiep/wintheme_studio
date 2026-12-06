import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSecondaryActivities,
  createInitialIslandMachine,
  islandStateReducer,
  resolveVisualSilhouette,
} from './IslandStateMachine.ts';
import type { MediaSessionInfo } from '../../types/liquidGlass.ts';

function sampleMedia(overrides: Partial<MediaSessionInfo> = {}): MediaSessionInfo {
  return {
    has_session: true,
    is_playing: true,
    is_paused: false,
    title: 'Sample Track',
    artist: 'Artist',
    album: 'Album',
    progress_seconds: 12,
    duration_seconds: 210,
    position_seconds: 12,
    duration_precise_seconds: 210,
    playback_rate: 1,
    active_session_id: 'spotify-1',
    sessions: [
      {
        session_id: 'spotify-1',
        source_app_id: 'Spotify',
        source_app_name: 'Spotify',
        title: 'Sample Track',
        artist: 'Artist',
        album: 'Album',
        is_playing: true,
      },
    ],
    ...overrides,
  };
}

test('resolveVisualSilhouette handles notch, dynamic_island, and adaptive modes', () => {
  assert.equal(resolveVisualSilhouette('notch', 'IDLE'), 'notch');
  assert.equal(resolveVisualSilhouette('notch', 'MEDIA_EXPANDED'), 'notch');
  assert.equal(resolveVisualSilhouette('notch', 'LIGHTING_STUDIO'), 'notch');

  assert.equal(resolveVisualSilhouette('dynamic_island', 'IDLE'), 'dynamic_island');
  assert.equal(resolveVisualSilhouette('dynamic_island', 'QUICK_SETTINGS'), 'dynamic_island');

  assert.equal(resolveVisualSilhouette('adaptive', 'IDLE'), 'notch');
  assert.equal(resolveVisualSilhouette('adaptive', 'HOVER'), 'notch');
  assert.equal(resolveVisualSilhouette('adaptive', 'QUICK_SETTINGS'), 'notch');
  assert.equal(resolveVisualSilhouette('adaptive', 'MEDIA_COMPACT'), 'dynamic_island');
  assert.equal(resolveVisualSilhouette('adaptive', 'MOVIE_PLAYBACK'), 'dynamic_island');
  assert.equal(resolveVisualSilhouette('adaptive', 'LIVESTREAM'), 'dynamic_island');
  assert.equal(resolveVisualSilhouette('adaptive', 'NOTIFICATION'), 'dynamic_island');
  assert.equal(resolveVisualSilhouette('adaptive', 'LIGHTING_STUDIO'), 'dynamic_island');
});

test('hover expansion respects enableHoverExpansion flag', () => {
  const initial = createInitialIslandMachine({ appearance_mode: 'notch' });
  const blockedHover = islandStateReducer(initial, {
    type: 'POINTER_ENTER',
    enableHoverExpansion: false,
  });
  assert.equal(blockedHover.activityState, 'IDLE');

  const hovered = islandStateReducer(initial, {
    type: 'POINTER_ENTER',
    enableHoverExpansion: true,
  });
  assert.equal(hovered.activityState, 'HOVER');

  const left = islandStateReducer(hovered, { type: 'POINTER_LEAVE' });
  assert.equal(left.activityState, 'IDLE');
});

test('user-locked panels do not get interrupted by incoming notifications and restore cleanly', () => {
  const initial = createInitialIslandMachine({ appearance_mode: 'adaptive' });
  const quick = islandStateReducer(initial, { type: 'CLICK_IDLE' });
  assert.equal(quick.activityState, 'QUICK_SETTINGS');

  const notifWhileLocked = islandStateReducer(quick, {
    type: 'NOTIFICATION_ARRIVED',
    notification: {
      id: 'n1',
      title: 'Alert',
      body: 'Saved snapshot',
      app_name: 'WinTheme Studio',
      severity: 'info',
      timestamp: '2026-12-06T12:00:00Z',
    },
  });
  assert.equal(notifWhileLocked.activityState, 'QUICK_SETTINGS');
  assert.equal(notifWhileLocked.hasActiveNotification, true);

  const afterCloseQuick = islandStateReducer(notifWhileLocked, {
    type: 'CLOSE_QUICK_SETTINGS',
  });
  assert.equal(afterCloseQuick.activityState, 'NOTIFICATION');

  const dismissed = islandStateReducer(afterCloseQuick, {
    type: 'DISMISS_NOTIFICATION',
  });
  assert.equal(dismissed.activityState, 'IDLE');
});

test('SYNC_BACKEND_STATE maps music, video, livestream and respects autoActivitySwitching', () => {
  const initial = createInitialIslandMachine({ appearance_mode: 'adaptive' });

  const movie = islandStateReducer(initial, {
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media: sampleMedia({ title: '4K Trailer' }),
    contentType: 'video',
    hasNotification: false,
    notificationQueueCount: 0,
    autoActivitySwitching: true,
  });
  assert.equal(movie.activityState, 'MOVIE_PLAYBACK');

  const live = islandStateReducer(initial, {
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media: sampleMedia({ title: 'Live Esports' }),
    contentType: 'livestream',
    hasNotification: false,
    notificationQueueCount: 0,
    autoActivitySwitching: true,
  });
  assert.equal(live.activityState, 'LIVESTREAM');

  const disabledAuto = islandStateReducer(initial, {
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media: sampleMedia(),
    contentType: 'music',
    hasNotification: false,
    notificationQueueCount: 0,
    autoActivitySwitching: false,
  });
  assert.equal(disabledAuto.activityState, 'IDLE');
});

test('multi-activity secondary pills and lighting studio mode transition cleanly', () => {
  const media = sampleMedia({
    sessions: [
      {
        session_id: 'spotify-1',
        source_app_id: 'Spotify',
        source_app_name: 'Spotify',
        title: 'Main Track',
        artist: 'Artist',
        album: 'Album',
        is_playing: true,
      },
      {
        session_id: 'yt-2',
        source_app_id: 'msedge',
        source_app_name: 'Edge',
        title: 'Ambient Mix',
        artist: 'YT',
        album: '',
        is_playing: false,
      },
    ],
  });

  const secondary = buildSecondaryActivities(media, 2, true, 1);
  assert.equal(secondary.length, 4);
  assert.deepEqual(
    secondary.map((s) => s.kind),
    ['media', 'notification', 'shelf', 'lighting']
  );

  const initial = createInitialIslandMachine({ appearance_mode: 'adaptive' });
  const multi = islandStateReducer(initial, {
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media,
    contentType: 'music',
    hasNotification: false,
    notificationQueueCount: 1,
    autoActivitySwitching: true,
  });
  assert.equal(multi.activityState, 'MULTI_ACTIVITY');

  const studio = islandStateReducer(multi, { type: 'OPEN_LIGHTING_STUDIO' });
  assert.equal(studio.activityState, 'LIGHTING_STUDIO');
  assert.equal(studio.lightingStudioActive, true);

  const escaped = islandStateReducer(studio, { type: 'ESCAPE' });
  assert.equal(escaped.activityState, 'MULTI_ACTIVITY');
  assert.equal(escaped.lightingStudioActive, false);
});
