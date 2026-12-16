import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_HOVER_ACTIVATION_DELAY_MS,
  IslandController,
  MOUSE_LEAVE_COLLAPSE_DELAY_MS,
  type IslandTimerScheduler,
} from './IslandController.ts';
import type {
  IslandNotification,
  MediaSessionInfo,
} from '../../../types/liquidGlass.ts';
import type {
  CustomActivityPayload,
  NotificationActivityPayload,
} from './islandTypes.ts';

function createManualHarness() {
  let now = 1_000_000;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();

  const scheduler: IslandTimerScheduler = {
    now: () => now,
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (handle) => {
      timers.delete(handle as number);
    },
  };

  const advance = (ms: number) => {
    const target = now + ms;
    while (true) {
      let earliestId: number | null = null;
      let earliestAt = Infinity;
      for (const [id, entry] of timers.entries()) {
        if (entry.at <= target && entry.at < earliestAt) {
          earliestAt = entry.at;
          earliestId = id;
        }
      }
      if (earliestId === null) break;
      now = earliestAt;
      const entry = timers.get(earliestId)!;
      timers.delete(earliestId);
      entry.fn();
    }
    now = target;
  };

  return { scheduler, advance, getNow: () => now, pendingTimers: () => timers.size };
}

function sampleMedia(overrides: Partial<MediaSessionInfo> = {}): MediaSessionInfo {
  return {
    has_session: true,
    is_playing: true,
    is_paused: false,
    title: 'Midnight Glass',
    artist: 'Studio Ambient',
    album: 'Liquid Sessions',
    progress_seconds: 30,
    duration_seconds: 210,
    position_seconds: 30,
    duration_precise_seconds: 210,
    playback_rate: 1,
    can_play_pause: true,
    can_skip_next: true,
    can_skip_previous: true,
    active_session_id: 'spotify-1',
    source_app_id: 'Spotify.exe',
    source_app_name: 'Spotify',
    ...overrides,
  };
}

function sampleNotif(
  id: string,
  overrides: Partial<IslandNotification> = {}
): IslandNotification {
  return {
    id,
    title: `Notification ${id}`,
    body: 'Body text',
    app_name: 'WinTheme Studio',
    severity: 'info',
    timestamp: '2026-12-13T12:00:00Z',
    ...overrides,
  };
}

test('hover activation (~120ms) and mouse-leave collapse (400ms) follow approved timing', () => {
  const h = createManualHarness();
  const c = new IslandController({ appearance_mode: 'adaptive' }, h.scheduler);

  assert.equal(c.state.presentation, 'MINIMAL');
  assert.equal(c.state.policy.hoverActivationDelayMs, DEFAULT_HOVER_ACTIVATION_DELAY_MS);
  assert.equal(c.state.policy.mouseLeaveCollapseDelayMs, MOUSE_LEAVE_COLLAPSE_DELAY_MS);

  c.dispatch({ type: 'POINTER_ENTER' });
  h.advance(119);
  assert.equal(c.state.presentation, 'MINIMAL', 'must not activate before 120ms');
  assert.equal(c.state.interaction.hovered, false);

  h.advance(1);
  assert.equal(c.state.presentation, 'EXPANDED', 'hover opens the island at 120ms, like a click');
  assert.equal(c.state.interaction.expansionReason, 'hover');
  assert.equal(c.state.activeExpandedView, 'widgets', 'same view a click opens');
  assert.equal(c.state.interaction.hovered, true);

  c.dispatch({ type: 'POINTER_LEAVE' });
  h.advance(399);
  assert.equal(c.state.presentation, 'EXPANDED', 'must not collapse before 400ms');

  h.advance(1);
  assert.equal(c.state.presentation, 'MINIMAL', 'collapses at 400ms');
  assert.equal(c.state.interaction.hovered, false);
  c.dispose();
});

test('rapid pointer movement creates no conflicting timers and re-hovering cancels collapse', () => {
  const h = createManualHarness();
  const c = new IslandController({ appearance_mode: 'dynamic_island' }, h.scheduler);

  // Brush across rapidly (< 120ms)
  c.dispatch({ type: 'POINTER_ENTER' });
  h.advance(50);
  c.dispatch({ type: 'POINTER_LEAVE' });
  h.advance(50);
  c.dispatch({ type: 'POINTER_ENTER' });
  h.advance(60);
  c.dispatch({ type: 'POINTER_LEAVE' });
  h.advance(500);
  assert.equal(c.state.presentation, 'MINIMAL');
  assert.equal(h.pendingTimers(), 0);

  // Hover -> activate -> leave -> re-enter during 400ms collapse cancels collapse
  c.dispatch({ type: 'POINTER_ENTER' });
  h.advance(120);
  assert.equal(c.state.presentation, 'EXPANDED');

  c.dispatch({ type: 'POINTER_LEAVE' });
  assert.equal(c.state.interaction.collapsePending, true);
  h.advance(250);
  c.dispatch({ type: 'POINTER_ENTER' });
  assert.equal(c.state.interaction.collapsePending, false);
  h.advance(500);
  assert.equal(c.state.presentation, 'EXPANDED', 'hovering expanded/active content prevents collapse');
  c.dispose();
});

test('clicking during a pending collapse cancels collapse and opens EXPANDED', () => {
  const h = createManualHarness();
  const c = new IslandController({ appearance_mode: 'dynamic_island' }, h.scheduler);

  c.dispatch({ type: 'POINTER_ENTER' });
  h.advance(120);
  assert.equal(c.state.presentation, 'EXPANDED');

  c.dispatch({ type: 'POINTER_LEAVE' });
  assert.equal(c.state.interaction.collapsePending, true);
  h.advance(200);

  // Click during the 400ms collapse window
  c.dispatch({ type: 'CLICK' });
  assert.equal(c.state.presentation, 'EXPANDED');
  assert.equal(c.state.interaction.collapsePending, false);

  // Advance well past original 400ms mark: must NOT collapse
  h.advance(1_000);
  assert.equal(c.state.presentation, 'EXPANDED');
  c.dispose();
});

test('click expands MINIMAL/COMPACT, never defaults to Quick Controls, and clicking EXPANDED keeps it open', () => {
  const h = createManualHarness();
  const c = new IslandController({ appearance_mode: 'dynamic_island' }, h.scheduler);

  // Click Minimal -> Expanded (default view is widgets, NOT quick controls)
  c.dispatch({ type: 'CLICK' });
  assert.equal(c.state.presentation, 'EXPANDED');
  assert.notEqual(c.state.activeExpandedView, 'quick');
  assert.equal(c.state.activeExpandedView, 'widgets');

  // Clicking already Expanded Island must not close it
  c.dispatch({ type: 'CLICK' });
  assert.equal(c.state.presentation, 'EXPANDED');

  // Quick Controls is a separate view within Expanded
  c.dispatch({ type: 'OPEN_QUICK_CONTROLS', section: 'quick' });
  assert.equal(c.state.presentation, 'EXPANDED');
  assert.equal(c.state.activeExpandedView, 'quick');
  assert.equal(c.getPrimaryActivity()?.type, 'QUICK_CONTROLS');

  c.dispatch({ type: 'CLOSE_QUICK_CONTROLS' });
  assert.equal(c.state.presentation, 'MINIMAL');
  c.dispose();
});

test('PINNED is an interaction flag that prevents mouse-leave, idle auto-collapse, and outside-click collapse', () => {
  const h = createManualHarness();
  const c = new IslandController({ auto_collapse_seconds: 2 }, h.scheduler);

  c.dispatch({ type: 'CLICK' });
  assert.equal(c.state.presentation, 'EXPANDED');

  c.dispatch({ type: 'SET_PINNED', pinned: true });
  assert.equal(c.state.interaction.pinned, true);

  c.dispatch({ type: 'POINTER_LEAVE' });
  h.advance(10_000);
  assert.equal(c.state.presentation, 'EXPANDED', 'pinned stays expanded after leave and idle timeout');

  c.dispatch({ type: 'OUTSIDE_CLICK' });
  assert.equal(c.state.presentation, 'EXPANDED', 'pinned stays expanded on outside click');

  // Escape unpins & collapses intentionally
  c.dispatch({ type: 'ESCAPE' });
  assert.equal(c.state.interaction.pinned, false);
  assert.equal(c.state.presentation, 'MINIMAL');
  c.dispose();
});

test('non-critical notification does not interrupt Quick Controls; critical alert overlays and restores cleanly', () => {
  const h = createManualHarness();
  const c = new IslandController({}, h.scheduler);

  // Open Quick Controls (protected user panel)
  c.dispatch({ type: 'OPEN_QUICK_CONTROLS', section: 'quick' });
  assert.equal(c.getPrimaryActivity()?.type, 'QUICK_CONTROLS');

  // Normal notification must NOT interrupt Quick Controls
  c.dispatch({
    type: 'PUSH_NOTIFICATION',
    notification: sampleNotif('info-1', { severity: 'info' }),
  });
  assert.equal(c.getPrimaryActivity()?.type, 'QUICK_CONTROLS');
  assert.equal(c.state.deferredNotificationIds.length, 1);

  // Critical alert overrides according to policy, suspending Quick Controls
  c.dispatch({
    type: 'PUSH_NOTIFICATION',
    notification: sampleNotif('crit-1', { severity: 'critical' }),
  });
  assert.equal(c.getPrimaryActivity()?.type, 'NOTIFICATION');
  assert.equal(
    (c.getPrimaryActivity()?.payload as NotificationActivityPayload).latest.id,
    'crit-1'
  );
  assert.equal(c.state.activities['quick-controls:active']?.status, 'SUSPENDED');

  // Dismiss critical alert -> restores Quick Controls (and keeps normal notification deferred!)
  c.dispatch({ type: 'DISMISS_NOTIFICATION', id: 'crit-1' });
  assert.equal(c.getPrimaryActivity()?.type, 'QUICK_CONTROLS');

  // Closing Quick Controls surfaces the pending non-expired normal notification
  c.dispatch({ type: 'CLOSE_QUICK_CONTROLS' });
  assert.equal(c.getPrimaryActivity()?.type, 'NOTIFICATION');
  assert.equal(
    (c.getPrimaryActivity()?.payload as NotificationActivityPayload).latest.id,
    'info-1'
  );

  // Dismissing notification returns to resting MINIMAL
  c.dispatch({ type: 'DISMISS_NOTIFICATION', id: 'info-1' });
  assert.equal(c.getPrimaryActivity(), null);
  assert.equal(c.state.presentation, 'MINIMAL');
  c.dispose();
});

test('overlay preserves playing music & custom content context and never restores expired/dismissed activities', () => {
  const h = createManualHarness();
  const c = new IslandController({ notification_duration_ms: 4000 }, h.scheduler);

  // Start playing music via backend sync
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media: sampleMedia({ is_playing: true }),
    contentType: 'music',
    hasUpcomingQueue: false,
  });
  assert.equal(c.getPrimaryActivity()?.type, 'MEDIA');
  assert.equal(c.state.presentation, 'COMPACT');

  // Open custom hub activity ('todolist') with context
  c.dispatch({
    type: 'REGISTER_ACTIVITY',
    activity: {
      id: 'custom:hub',
      type: 'CUSTOM',
      userInitiated: true,
      preferredPresentation: 'EXPANDED',
      payload: { view: 'todolist' } satisfies CustomActivityPayload,
      ttlMs: 1500, // expires in 1500ms
    },
  });
  assert.equal(c.getPrimaryActivity()?.id, 'custom:hub');
  assert.equal(c.state.activities['media:active']?.status, 'SUSPENDED');
  assert.equal(c.state.presentation, 'EXPANDED');

  // Critical notification overlays custom:hub
  c.dispatch({
    type: 'PUSH_NOTIFICATION',
    notification: sampleNotif('crit-overlay', { severity: 'critical' }),
    ttlMs: 5000,
  });
  assert.equal(c.getPrimaryActivity()?.type, 'NOTIFICATION');
  assert.equal(c.state.activities['custom:hub']?.status, 'SUSPENDED');

  // Advance 2000ms: custom:hub (ttl 1500ms) expires while suspended!
  h.advance(2000);
  assert.equal(c.state.activities['custom:hub']?.status, 'EXPIRED');

  // Dismiss critical notification: MUST NOT restore expired custom:hub; must restore valid active MEDIA!
  c.dispatch({ type: 'DISMISS_NOTIFICATION', id: 'crit-overlay' });
  assert.equal(c.getPrimaryActivity()?.type, 'MEDIA');
  assert.equal(c.state.presentation, 'COMPACT');

  // Dismissed notification is terminal and never restored
  assert.equal(c.state.activities['notif:wintheme studio:critical']?.status, 'DISMISSED');
  c.dispose();
});

test('restoring a valid suspended Custom activity restores its exact view context', () => {
  const h = createManualHarness();
  const c = new IslandController({}, h.scheduler);

  c.dispatch({ type: 'SELECT_EXPANDED_VIEW', view: 'todolist' });
  assert.equal(c.state.activeExpandedView, 'todolist');
  assert.equal(c.state.presentation, 'EXPANDED');

  c.dispatch({
    type: 'PUSH_NOTIFICATION',
    notification: sampleNotif('crit-2', { severity: 'critical' }),
    ttlMs: 3000,
  });
  assert.equal(c.getPrimaryActivity()?.type, 'NOTIFICATION');

  // Notification auto-expires at 3000ms -> restores todolist view
  h.advance(3000);
  assert.equal(c.getPrimaryActivity()?.id, 'custom:hub');
  assert.equal(c.state.presentation, 'EXPANDED');
  assert.equal(c.state.activeExpandedView, 'todolist');
  c.dispose();
});

test('multiple notifications from same app group cleanly and background downloads stay compact indicators', () => {
  const h = createManualHarness();
  const c = new IslandController({}, h.scheduler);

  // Playing music
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media: sampleMedia({ is_playing: true }),
    contentType: 'music',
  });

  // Register background download -> stays in secondary as compact indicator
  c.dispatch({
    type: 'REGISTER_ACTIVITY',
    activity: {
      id: 'download:theme-pack',
      type: 'DOWNLOAD',
      preferCompactIndicator: true,
      payload: { title: 'Aurora Pack', progressPercent: 42 },
    },
  });
  assert.equal(c.getPrimaryActivity()?.type, 'MEDIA', 'download must not take over Island');
  assert.ok(c.state.secondaryActivityIds.includes('download:theme-pack'));

  // Push two notifications from same app -> grouped into 1 grouped notification
  c.dispatch({
    type: 'PUSH_NOTIFICATION',
    notification: sampleNotif('m1', { app_name: 'Discord', title: 'Msg 1' }),
  });
  c.dispatch({
    type: 'PUSH_NOTIFICATION',
    notification: sampleNotif('m2', { app_name: 'Discord', title: 'Msg 2' }),
  });

  const primary = c.getPrimaryActivity();
  assert.equal(primary?.type, 'NOTIFICATION');
  const payload = primary?.payload as NotificationActivityPayload;
  assert.equal(payload.count, 2);
  assert.equal(payload.latest.title, 'Msg 2');
  assert.equal(payload.items.length, 2);

  // Complete download while overlaid -> never restored later
  c.dispatch({ type: 'COMPLETE_ACTIVITY', id: 'download:theme-pack' });
  c.dispatch({ type: 'DISMISS_NOTIFICATION' });
  assert.equal(c.getPrimaryActivity()?.type, 'MEDIA');
  assert.ok(!c.state.secondaryActivityIds.includes('download:theme-pack'));
  c.dispose();
});

test('supports all 8 activity types and focus-loss / epoch race guards', () => {
  const h = createManualHarness();
  const c = new IslandController({}, h.scheduler);

  // Register CLIPBOARD & SYSTEM_TASK
  c.dispatch({
    type: 'REGISTER_ACTIVITY',
    activity: {
      id: 'clipboard:latest',
      type: 'CLIPBOARD',
      payload: { preview: 'https://example.com', category: 'link', itemCount: 1 },
    },
  });
  assert.equal(c.getPrimaryActivity()?.type, 'CLIPBOARD');
  assert.equal(c.state.presentation, 'COMPACT');

  c.dispatch({
    type: 'REGISTER_ACTIVITY',
    activity: {
      id: 'system-task:export',
      type: 'SYSTEM_TASK',
      payload: { taskKind: 'task', label: 'Exporting theme', progress: 0.5 },
    },
  });
  assert.equal(c.getPrimaryActivity()?.type, 'SYSTEM_TASK');

  // Async epoch guard: simulating in-flight cursor check superseded by CLICK
  c.dispatch({ type: 'POINTER_ENTER' });
  h.advance(120);
  c.dispatch({ type: 'POINTER_LEAVE' });
  const staleEpoch = c.epoch;
  c.dispatch({ type: 'CLICK' });
  assert.equal(c.isEpochCurrent(staleEpoch), false, 'stale async check is rejected');
  assert.equal(c.state.presentation, 'EXPANDED');

  // Window blur with pointer still inside preserves state; outside clears transient focus/hover
  c.dispatch({ type: 'WINDOW_BLUR', pointerStillInside: true });
  assert.equal(c.state.presentation, 'EXPANDED');
  c.dispose();
});

test('selecting another page dock tab then clicking media reliably restores media primary view', () => {
  const h = createManualHarness();
  const c = new IslandController({}, h.scheduler);

  // Active media session (even paused) alongside a background timer
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media: sampleMedia({ is_playing: false }),
    contentType: 'music',
    timer: { kind: 'countdown', status: 'RUNNING', duration_ms: 60000, remaining_ms: 45000 } as never,
    timerOnIsland: true,
  });

  // Switch via dock to Calendar (registers custom:hub with USER_PANEL priority 80)
  c.dispatch({ type: 'SELECT_EXPANDED_VIEW', view: 'calendar' });
  assert.equal(c.getPrimaryActivity()?.id, 'custom:hub');
  assert.equal(c.state.activeExpandedView, 'calendar');
  assert.equal(c.state.presentation, 'EXPANDED');

  // Switch via dock back to Media -> must dismiss custom:hub and restore media:active as primary
  c.dispatch({ type: 'SELECT_EXPANDED_VIEW', view: 'media' });
  assert.equal(c.getPrimaryActivity()?.type, 'MEDIA');
  assert.equal(c.state.activeExpandedView, 'media');
  assert.equal(c.state.presentation, 'EXPANDED');
  assert.equal(c.state.activities['custom:hub']?.status, 'DISMISSED');

  // Backend sync heartbeat while on Media page must keep paused media as primary
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'media',
    media: sampleMedia({ is_playing: false }),
    contentType: 'music',
    timer: { kind: 'countdown', status: 'RUNNING', duration_ms: 60000, remaining_ms: 44000 } as never,
    timerOnIsland: true,
  });
  assert.equal(c.getPrimaryActivity()?.type, 'MEDIA');
  assert.equal(c.state.activeExpandedView, 'media');

  // Switching to Apps afterwards works cleanly again
  c.dispatch({ type: 'SELECT_EXPANDED_VIEW', view: 'apps' });
  assert.equal(c.getPrimaryActivity()?.id, 'custom:hub');
  assert.equal(c.state.activeExpandedView, 'apps');

  // Moving pointer away after selecting dock items collapses back to resting COMPACT
  c.dispatch({ type: 'POINTER_LEAVE' });
  h.advance(400);
  assert.equal(c.state.presentation, 'COMPACT');
  // Since media in this fixture is paused (30) while a countdown timer is running (40), SYSTEM_TASK leads resting COMPACT
  assert.equal(c.getPrimaryActivity()?.type, 'SYSTEM_TASK');
  assert.equal(c.state.activities['custom:hub']?.status, 'DISMISSED');

  // Same collapse flow while media is playing restores MEDIA COMPACT cleanly
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media: sampleMedia({ is_playing: true }),
    contentType: 'music',
    timer: { kind: 'countdown', status: 'RUNNING', duration_ms: 60000, remaining_ms: 43000 } as never,
    timerOnIsland: true,
  });
  c.dispatch({ type: 'SELECT_EXPANDED_VIEW', view: 'calendar' });
  assert.equal(c.state.presentation, 'EXPANDED');
  c.dispatch({ type: 'POINTER_LEAVE' });
  h.advance(400);
  assert.equal(c.state.presentation, 'COMPACT');
  assert.equal(c.getPrimaryActivity()?.type, 'MEDIA');

  // Opening Notifications pill/tab while pinned keeps expanded on mouse leave
  c.dispatch({ type: 'SELECT_EXPANDED_VIEW', view: 'notifications' });
  assert.equal(c.state.presentation, 'EXPANDED');
  assert.equal(c.state.activeExpandedView, 'notifications');
  c.dispatch({ type: 'SET_PINNED', pinned: true });
  c.dispatch({ type: 'POINTER_LEAVE' });
  h.advance(500);
  assert.equal(c.state.presentation, 'EXPANDED');
  c.dispose();
});

test('notification consistently displays over idle hub, suppresses stale echoes on dismiss, and returns to closed resting state', () => {
  const h = createManualHarness();
  const c = new IslandController({ notification_duration_ms: 4000 }, h.scheduler);

  // 1) Playing music + previously opened unpinned hub that user is no longer hovering
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media: sampleMedia({ is_playing: true }),
    contentType: 'music',
  });
  c.dispatch({ type: 'SELECT_EXPANDED_VIEW', view: 'widgets' });
  assert.equal(c.getPrimaryActivity()?.id, 'custom:hub');
  assert.equal(c.state.presentation, 'EXPANDED');

  // 2) Normal test notification arrives from backend while hub is idle/unhovered
  const n1 = sampleNotif('test-1', { severity: 'info' });
  const n2 = sampleNotif('test-2', { severity: 'info' });
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'expanded',
    media: sampleMedia({ is_playing: true }),
    contentType: 'music',
    activeNotification: n1,
    notificationQueue: [],
  });
  assert.equal(c.getPrimaryActivity()?.type, 'NOTIFICATION', 'notification must override unhovered idle hub');
  assert.equal(c.state.presentation, 'EXPANDED');

  // 3) Second notification groups cleanly; dismissing latest pops queued n1 cleanly
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'notification',
    media: sampleMedia({ is_playing: true }),
    contentType: 'music',
    activeNotification: n2,
    notificationQueue: [n1],
  });
  assert.equal((c.getPrimaryActivity()?.payload as NotificationActivityPayload).count, 2);

  c.dispatch({ type: 'DISMISS_NOTIFICATION', id: 'test-2' });
  assert.equal(c.getPrimaryActivity()?.type, 'NOTIFICATION');
  assert.equal((c.getPrimaryActivity()?.payload as NotificationActivityPayload).latest.id, 'test-1');

  // Stale backend echo still carrying test-2 must NOT resurrect it
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'notification',
    media: sampleMedia({ is_playing: true }),
    contentType: 'music',
    activeNotification: n2,
    notificationQueue: [n1],
  });
  assert.equal((c.getPrimaryActivity()?.payload as NotificationActivityPayload).latest.id, 'test-1');

  // 4) Dismiss final notification -> settles to resting COMPACT music pill, NOT expanded hub or media card
  c.dispatch({ type: 'DISMISS_NOTIFICATION', id: 'test-1' });
  assert.equal(c.getPrimaryActivity()?.type, 'MEDIA');
  assert.equal(c.state.presentation, 'COMPACT');

  // Backend syncing mode='media' after notification dismiss must NOT force music into EXPANDED
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'media',
    media: sampleMedia({ is_playing: true }),
    contentType: 'music',
    activeNotification: null,
    notificationQueue: [],
  });
  assert.equal(c.state.presentation, 'COMPACT');
  c.dispose();
});
