import assert from 'node:assert/strict';
import test from 'node:test';
import { IslandController } from './IslandController.ts';
import { resolveIslandActivity, DEFAULT_PINNED_MEDIA } from '../activity/islandActivityCoordinator.ts';
import { buildSecondaryActivities } from '../IslandStateMachine.ts';
import type { IslandNotification, MediaSessionInfo } from '../../../types/liquidGlass.ts';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function gsmtcMedia(overrides: Partial<MediaSessionInfo> = {}): MediaSessionInfo {
  return {
    has_session: true,
    is_playing: true,
    is_paused: false,
    active_session_id: 'Spotify.exe#0',
    source_app_id: 'Spotify.exe',
    source_app_name: 'Spotify',
    playback_type_hint: 'music',
    can_play_pause: true,
    can_skip_next: true,
    can_skip_previous: false,
    title: 'Real GSMTC Track',
    artist: 'Real Artist',
    album: 'Real Album',
    progress_seconds: 42,
    duration_seconds: 180,
    position_seconds: 42,
    duration_precise_seconds: 180,
    playback_rate: 1,
    sessions: [
      {
        session_id: 'Spotify.exe#0',
        source_app_id: 'Spotify.exe',
        source_app_name: 'Spotify',
        title: 'Real GSMTC Track',
        artist: 'Real Artist',
        album: 'Real Album',
        is_playing: true,
        playback_type_hint: 'music',
        has_artwork: false,
      },
    ],
    ...overrides,
  };
}

function notif(id: string, severity = 'info', app = 'WinTheme Studio'): IslandNotification {
  return {
    id,
    title: `Title ${id}`,
    body: `Body ${id}`,
    app_name: app,
    severity,
    timestamp: new Date().toISOString(),
  };
}

test('real-timer E2E: 120ms hover, 400ms leave collapse, and click-during-collapse cancellation', async () => {
  const c = new IslandController({ appearance_mode: 'adaptive', enable_hover_expansion: true });

  // 1. Hover enters -> waits ~120ms before activating
  c.dispatch({ type: 'POINTER_ENTER' });
  await sleep(60);
  assert.equal(c.state.presentation, 'MINIMAL');
  await sleep(90); // total ~150ms > 120ms
  assert.equal(c.state.presentation, 'EXPANDED', 'hover opens the island like a click');
  assert.equal(c.state.interaction.hovered, true);

  // 2. Pointer leaves -> waits 400ms before collapsing
  c.dispatch({ type: 'POINTER_LEAVE' });
  await sleep(180);
  assert.equal(c.state.presentation, 'EXPANDED');

  // 3. Click during pending collapse -> cancels collapse and opens EXPANDED
  c.dispatch({ type: 'CLICK' });
  assert.equal(c.state.presentation, 'EXPANDED');
  assert.equal(c.state.interaction.collapsePending, false);
  await sleep(300); // well past the original 400ms mark
  assert.equal(c.state.presentation, 'EXPANDED');

  // 4. Collapse explicitly and verify hover->leave full 400ms collapse
  c.dispatch({ type: 'COLLAPSE', suppressHoverMs: 0 });
  assert.equal(c.state.presentation, 'MINIMAL');
  c.dispatch({ type: 'POINTER_ENTER' });
  await sleep(150);
  assert.equal(c.state.presentation, 'EXPANDED');
  c.dispatch({ type: 'POINTER_LEAVE' });
  await sleep(450);
  assert.equal(c.state.presentation, 'MINIMAL');
  c.dispose();
});

test('real-timer E2E: notification expiration never restores expired activity and keeps GSMTC media alive', async () => {
  const c = new IslandController({ notification_duration_ms: 140 });
  const media = gsmtcMedia();

  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media,
    contentType: 'music',
    hasUpcomingQueue: false,
  });

  // Verify no fake queue metadata is invented when no queue exists
  const coord = resolveIslandActivity({
    notificationActive: false,
    timer: null,
    timerOnIsland: true,
    media,
    pinned: DEFAULT_PINNED_MEDIA,
  });
  assert.equal(coord.primary, 'media');
  assert.deepEqual(buildSecondaryActivities(media, 0, false, 0), []);
  assert.equal(c.getPrimaryActivity()?.type, 'MEDIA');

  // Push transient notification (auto-expires at 140ms)
  c.dispatch({ type: 'PUSH_NOTIFICATION', notification: notif('e2e-1'), ttlMs: 140 });
  assert.equal(c.getPrimaryActivity()?.type, 'NOTIFICATION');
  assert.equal(c.state.activities['media:active']?.status, 'SUSPENDED');

  // Wait past expiry
  await sleep(200);
  assert.equal(c.state.activities['notif:wintheme studio:normal']?.status, 'EXPIRED');
  assert.equal(c.getPrimaryActivity()?.type, 'MEDIA');
  assert.equal(c.state.presentation, 'COMPACT');

  // Media termination returns cleanly to MINIMAL
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media: { ...media, has_session: false, is_playing: false },
    contentType: 'unknown',
    hasUpcomingQueue: false,
  });
  assert.equal(c.getPrimaryActivity(), null);
  assert.equal(c.state.presentation, 'MINIMAL');
  c.dispose();
});
