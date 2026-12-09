import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countdownStatus,
  detectMediaProvider,
  formatCountdown,
  formatElapsed,
  isPinnedSession,
  resolveIslandActivity,
  resolveTimerActivity,
  resolveTimerPanelState,
  DEFAULT_PINNED_MEDIA,
  type ActivityInputs,
  type TimerSnapshotLike,
} from './islandActivityCoordinator.ts';

const T0 = 1_000_000;
const idleTimer: TimerSnapshotLike = {
  presetMin: 5,
  endsAt: null,
  pausedRemainingMs: 5 * 60_000,
  stopwatchStartedAt: null,
  stopwatchAccumulatedMs: 0,
  outcome: null,
  outcomeAt: null,
};

test('provider: native apps by AUMID, browsers only with agreeing context, else unknown', () => {
  assert.equal(detectMediaProvider({ source_app_id: 'Spotify.exe', title: 'x' }), 'spotify');
  assert.equal(detectMediaProvider({ source_app_id: 'AppleInc.AppleMusicWin_nzyj5cx40ttqa!App' }), 'apple_music');
  const ytm = {
    source_app_id: 'Chrome',
    title: 'Song A',
    browser_context: { host: 'music.youtube.com', title: 'Song A', source: 'ext' },
  } as never;
  assert.equal(detectMediaProvider(ytm), 'youtube_music');
  const sc = {
    source_app_id: 'MSEdge',
    title: 'Track',
    browser_context: { page_url: 'https://soundcloud.com/a/b', title: 'Track', source: 'ext' },
  } as never;
  assert.equal(detectMediaProvider(sc), 'soundcloud');
  // Context describes another tab (title disagrees): never assign a false provider.
  const mismatch = {
    source_app_id: 'Chrome',
    title: 'Lecture video',
    browser_context: { host: 'music.youtube.com', title: 'Song A', source: 'ext' },
  } as never;
  assert.equal(detectMediaProvider(mismatch), 'unknown');
  assert.equal(detectMediaProvider({ source_app_id: 'Chrome', title: 'YouTube video' }), 'unknown');
  assert.equal(detectMediaProvider({ source_app_id: 'VLC' }), 'unknown');
  assert.equal(detectMediaProvider(null), 'unknown');
});

test('timer status: running, paused, completed (held), cancelled (brief), idle', () => {
  assert.equal(countdownStatus(idleTimer, T0, 10_000), 'IDLE');
  assert.equal(countdownStatus({ ...idleTimer, endsAt: T0 + 5_000 }, T0, 10_000), 'RUNNING');
  assert.equal(countdownStatus({ ...idleTimer, pausedRemainingMs: 90_000 }, T0, 10_000), 'PAUSED');
  const done = { ...idleTimer, pausedRemainingMs: 0, outcome: 'completed' as const, outcomeAt: T0 };
  assert.equal(countdownStatus(done, T0 + 9_999, 10_000), 'COMPLETED');
  assert.equal(countdownStatus(done, T0 + 10_001, 10_000), 'IDLE');
  const cancelled = { ...idleTimer, outcome: 'cancelled' as const, outcomeAt: T0 };
  assert.equal(countdownStatus(cancelled, T0 + 500, 10_000), 'CANCELLED');
  assert.equal(countdownStatus(cancelled, T0 + 5_000, 10_000), 'IDLE');
  // Deadline passed but the 1 s checker has not run yet: already COMPLETED, never negative.
  const overdue = resolveTimerActivity({ ...idleTimer, endsAt: T0 - 10 }, T0, 10_000);
  assert.equal(overdue?.status, 'COMPLETED');
  assert.equal(overdue?.valueMs, 0);
});

test('timer activity prefers the countdown, falls back to the stopwatch', () => {
  const both = { ...idleTimer, endsAt: T0 + 61_000, stopwatchStartedAt: T0 - 5_000 };
  assert.equal(resolveTimerActivity(both, T0, 10_000)?.kind, 'countdown');
  const sw = resolveTimerActivity({ ...idleTimer, stopwatchStartedAt: T0 - 3_723_000 }, T0, 10_000);
  assert.equal(sw?.kind, 'stopwatch');
  assert.equal(formatElapsed(sw!.valueMs), '01:02:03');
  assert.equal(resolveTimerActivity(idleTimer, T0, 10_000), null);
});

test('formatting: countdown mm:ss rounds up, elapsed hh:mm:ss', () => {
  assert.equal(formatCountdown(61_000), '01:01');
  assert.equal(formatCountdown(60_001), '01:01');
  assert.equal(formatCountdown(0), '00:00');
  assert.equal(formatCountdown(3_600_000 + 5_000), '1:00:05');
  assert.equal(formatElapsed(59_999), '00:00:59');
});

test('panel state is independent from the timer service', () => {
  assert.equal(resolveTimerPanelState({ islandMode: 'expanded', hubTab: 'utilities', timerShownOnIsland: true }), 'EXPANDED');
  assert.equal(resolveTimerPanelState({ islandMode: 'compact', hubTab: 'utilities', timerShownOnIsland: true }), 'COLLAPSED');
  assert.equal(resolveTimerPanelState({ islandMode: 'compact', hubTab: 'widgets', timerShownOnIsland: false }), 'CLOSED');
});

const media = (over: Partial<ActivityInputs['media']> = {}): ActivityInputs['media'] => ({
  has_session: true,
  is_playing: true,
  active_session_id: 'Spotify.exe#0',
  source_app_id: 'Spotify.exe',
  pinned_session_available: null,
  ...over,
});
const running = resolveTimerActivity({ ...idleTimer, endsAt: T0 + 60_000 }, T0, 10_000);
const completed = resolveTimerActivity({ ...idleTimer, endsAt: T0 - 1 }, T0, 10_000);
const pin = {
  session_id: 'Spotify.exe#0',
  source_app_id: 'Spotify.exe',
  provider: 'spotify',
  title: 't',
  artist: 'a',
  pinned_at_ms: 1,
};

test('priority: playing media beats a running timer, which stays as a capsule', () => {
  const r = resolveIslandActivity({
    notificationActive: false,
    timer: running,
    timerOnIsland: true,
    media: media(),
    pinned: DEFAULT_PINNED_MEDIA,
  });
  assert.equal(r.primary, 'media');
  assert.deepEqual(r.secondary, ['timer']);
});

test('priority: running timer beats paused media; media stays as a capsule', () => {
  const r = resolveIslandActivity({
    notificationActive: false,
    timer: running,
    timerOnIsland: true,
    media: media({ is_playing: false }),
    pinned: DEFAULT_PINNED_MEDIA,
  });
  assert.equal(r.primary, 'timer');
  assert.deepEqual(r.secondary, ['media']);
});

test('priority: completed timer alerts over pinned media; always-visible keeps the pin capsule', () => {
  const r = resolveIslandActivity({
    notificationActive: false,
    timer: completed,
    timerOnIsland: true,
    media: media({ pinned_session_available: true }),
    pinned: { ...DEFAULT_PINNED_MEDIA, always_visible: true, pin },
  });
  assert.equal(r.primary, 'timer_alert');
  assert.deepEqual(r.secondary, ['pinned_media']);
});

test('priority: pinned media is primary; a running timer is never dropped', () => {
  const r = resolveIslandActivity({
    notificationActive: false,
    timer: running,
    timerOnIsland: true,
    media: media({ is_playing: false, pinned_session_available: true }),
    pinned: { ...DEFAULT_PINNED_MEDIA, pin },
  });
  assert.equal(r.primary, 'pinned_media');
  assert.deepEqual(r.secondary, ['timer']);
});

test('pinned session gone: unavailable state, never another app', () => {
  const r = resolveIslandActivity({
    notificationActive: false,
    timer: null,
    timerOnIsland: true,
    // Rust fell back to Chrome, but reports the pin as unavailable.
    media: media({ active_session_id: 'Chrome#1', source_app_id: 'Chrome', pinned_session_available: false }),
    pinned: { ...DEFAULT_PINNED_MEDIA, pin },
  });
  assert.equal(r.primary, 'pinned_unavailable');
  // Even if availability is unknown, a different active app is not treated as the pin.
  const r2 = resolveIslandActivity({
    notificationActive: false,
    timer: null,
    timerOnIsland: true,
    media: media({ active_session_id: 'Chrome#1', source_app_id: 'Chrome', pinned_session_available: null }),
    pinned: { ...DEFAULT_PINNED_MEDIA, pin },
  });
  assert.equal(r2.primary, 'pinned_unavailable');
});

test('pin disabled in settings is ignored; timer hidden from island when switched off', () => {
  const r = resolveIslandActivity({
    notificationActive: false,
    timer: running,
    timerOnIsland: false,
    media: media({ has_session: false, is_playing: false }),
    pinned: { ...DEFAULT_PINNED_MEDIA, pin_activity_enabled: false, pin },
  });
  assert.equal(r.primary, 'idle');
  assert.deepEqual(r.secondary, []);
});

test('notification is primary; the timer is kept as a capsule', () => {
  const r = resolveIslandActivity({
    notificationActive: true,
    timer: running,
    timerOnIsland: true,
    media: media(),
    pinned: DEFAULT_PINNED_MEDIA,
  });
  assert.equal(r.primary, 'notification');
  assert.deepEqual(r.secondary, ['timer']);
});

test('pinned-session matching: exact id, else same app', () => {
  assert.equal(isPinnedSession({ has_session: true, active_session_id: 'Spotify.exe#3', source_app_id: 'Spotify.exe' }, pin), true);
  assert.equal(isPinnedSession({ has_session: true, active_session_id: 'Chrome#0', source_app_id: 'Chrome' }, pin), false);
  assert.equal(isPinnedSession({ has_session: false, active_session_id: 'Spotify.exe#0', source_app_id: 'Spotify.exe' }, pin), false);
});
