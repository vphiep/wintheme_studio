import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_HOVER_ACTIVATION_DELAY_MS,
  IslandController,
  MOUSE_LEAVE_COLLAPSE_DELAY_MS,
  POST_COLLAPSE_HOVER_SUPPRESS_MS,
  type IslandTimerScheduler,
} from './IslandController.ts';
import { IslandVisibilityController } from '../visibility/IslandVisibilityController.ts';
import {
  resolveIslandShellSpring,
  stepAnalyticalSpring,
  type SpringState,
} from '../../../animations/spring-physics.ts';
import type { IslandNotification, MediaSessionInfo } from '../../../types/liquidGlass.ts';

function createManualHarness(startMs = 1_000_000) {
  let now = startMs;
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
    title: 'Solaris Drift',
    artist: 'Ambient Works',
    album: 'Glass Horizon',
    progress_seconds: 45,
    duration_seconds: 240,
    position_seconds: 45,
    duration_precise_seconds: 240,
    playback_rate: 1,
    can_play_pause: true,
    can_skip_next: true,
    can_skip_previous: true,
    active_session_id: 'Spotify.exe#1',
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
    title: `Alert ${id}`,
    body: 'Body',
    app_name: 'WinTheme Studio',
    severity: 'info',
    timestamp: '2026-12-17T10:00:00Z',
    ...overrides,
  };
}

test('repeated POINTER_ENTER / POINTER_LEAVE no-ops emit zero re-renders and zero epoch bumps', () => {
  const h = createManualHarness();
  const c = new IslandController({ enable_hover_expansion: true }, h.scheduler);
  let notifications = 0;
  c.subscribe(() => {
    notifications += 1;
  });

  // 1) Repeated mousemove during hoverPending must NOT re-render or restart 120ms timer
  c.dispatch({ type: 'POINTER_ENTER' });
  assert.equal(notifications, 1);
  const pendingEpoch = c.epoch;
  const pendingInterEpoch = c.interactionEpoch;

  h.advance(60);
  for (let i = 0; i < 20; i += 1) {
    c.dispatch({ type: 'POINTER_ENTER' });
  }
  assert.equal(notifications, 1, 'mousemove while hoverPending must be a strict no-op');
  assert.equal(c.epoch, pendingEpoch);
  assert.equal(c.interactionEpoch, pendingInterEpoch);

  // Remaining 60ms activates at exact 120ms mark (timer was NOT reset)
  h.advance(60);
  assert.equal(c.state.presentation, 'EXPANDED');
  assert.equal(notifications, 2);

  // 2) Repeated mousemove while already hovered/expanded must be a strict no-op
  const hoveredEpoch = c.epoch;
  for (let i = 0; i < 30; i += 1) {
    c.dispatch({ type: 'POINTER_ENTER' });
  }
  assert.equal(notifications, 2, 'mousemove while hovered must emit zero commits');
  assert.equal(c.epoch, hoveredEpoch);

  // 3) Duplicate POINTER_LEAVE (e.g. wrapper + document.mouseleave) must NOT restart 400ms timer
  c.dispatch({ type: 'POINTER_LEAVE' });
  assert.equal(notifications, 3);
  h.advance(200);
  c.dispatch({ type: 'POINTER_LEAVE' });
  c.dispatch({ type: 'POINTER_LEAVE' });
  assert.equal(notifications, 3, 'duplicate POINTER_LEAVE while collapsePending must be no-op');
  h.advance(200);
  assert.equal(c.state.presentation, 'MINIMAL', 'collapses cleanly at original 400ms deadline');

  // 4) Repeated mousemove during post-collapse suppression or hover-disabled must emit ZERO commits
  c.dispatch({ type: 'CLICK' });
  c.dispatch({ type: 'COLLAPSE' });
  const afterCollapseCount = notifications;
  const afterCollapseEpoch = c.epoch;
  for (let i = 0; i < 50; i += 1) {
    c.dispatch({ type: 'POINTER_ENTER', enableHoverExpansion: true });
    c.dispatch({ type: 'POINTER_ENTER', enableHoverExpansion: false });
  }
  assert.equal(notifications, afterCollapseCount, 'suppressed/disabled mousemove must never re-render');
  assert.equal(c.epoch, afterCollapseEpoch);

  // After suppression window ends, hover works again
  h.advance(POST_COLLAPSE_HOVER_SUPPRESS_MS);
  c.dispatch({ type: 'POINTER_ENTER' });
  h.advance(DEFAULT_HOVER_ACTIVATION_DELAY_MS);
  assert.equal(c.state.presentation, 'EXPANDED');
  c.dispose();
});

test('passive backend media/telemetry ticks never reset hover activation or mouse-leave collapse timers', () => {
  const h = createManualHarness();
  const c = new IslandController({ enable_hover_expansion: true }, h.scheduler);

  // Start real playing GSMTC media session -> resting COMPACT
  const baseMedia = sampleMedia({ is_playing: true, progress_seconds: 10, position_seconds: 10 });
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media: baseMedia,
    contentType: 'music',
  });
  assert.equal(c.state.presentation, 'COMPACT');

  // Hover enters and backend ticks every 40ms during the 120ms hover delay
  c.dispatch({ type: 'POINTER_ENTER' });
  const enterInterEpoch = c.interactionEpoch;
  h.advance(40);
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media: { ...baseMedia, progress_seconds: 11, position_seconds: 11 },
    contentType: 'music',
  });
  assert.equal(
    c.isInteractionEpochCurrent(enterInterEpoch),
    true,
    'passive media tick must not invalidate interactionEpoch'
  );
  h.advance(40);
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media: { ...baseMedia, progress_seconds: 12, position_seconds: 12 },
    contentType: 'music',
  });
  h.advance(40); // Total 120ms
  assert.equal(c.state.presentation, 'EXPANDED', 'hover must activate at 120ms despite frequent sync ticks');
  assert.equal(c.state.interaction.expansionReason, 'hover');

  // Pointer leaves and backend ticks every 100ms during the 400ms collapse delay
  c.dispatch({ type: 'POINTER_LEAVE' });
  const leaveInterEpoch = c.interactionEpoch;
  for (let tick = 1; tick <= 3; tick += 1) {
    h.advance(100);
    c.dispatch({
      type: 'SYNC_BACKEND_STATE',
      backendMode: 'compact',
      media: { ...baseMedia, progress_seconds: 12 + tick, position_seconds: 12 + tick },
      contentType: 'music',
    });
    assert.equal(c.state.presentation, 'EXPANDED', `still expanded at ${tick * 100}ms`);
    assert.equal(c.isInteractionEpochCurrent(leaveInterEpoch), true);
  }
  h.advance(100); // Total 400ms
  assert.equal(
    c.state.presentation,
    'COMPACT',
    'must collapse back to COMPACT media at exact 400ms without starvation'
  );
  assert.equal(c.getPrimaryActivity()?.type, 'MEDIA');
  assert.equal((c.getPrimaryActivity()?.payload as { media: MediaSessionInfo }).media.title, 'Solaris Drift');
  assert.equal((c.getPrimaryActivity()?.payload as { media: MediaSessionInfo }).media.progress_seconds, 15);
  c.dispose();
});

test('stale backend expanded echo after COLLAPSE never re-expands; echo during hover preserves hover reason', () => {
  const h = createManualHarness();
  const c = new IslandController({ enable_hover_expansion: true }, h.scheduler);
  const idleMedia = sampleMedia({ has_session: false, is_playing: false });

  // 1) Hover expand -> if backend ever echoes 'expanded', expansionReason MUST stay 'hover'
  c.dispatch({ type: 'POINTER_ENTER' });
  h.advance(DEFAULT_HOVER_ACTIVATION_DELAY_MS);
  assert.equal(c.state.presentation, 'EXPANDED');
  assert.equal(c.state.interaction.expansionReason, 'hover');

  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'expanded',
    media: idleMedia,
    contentType: 'unknown',
  });
  assert.equal(
    c.state.interaction.expansionReason,
    'hover',
    'backend echo must not overwrite hover expansionReason with click'
  );

  // Leaving still collapses cleanly to MINIMAL
  c.dispatch({ type: 'POINTER_LEAVE' });
  h.advance(MOUSE_LEAVE_COLLAPSE_DELAY_MS);
  assert.equal(c.state.presentation, 'MINIMAL');

  // 2) Click expand -> local COLLAPSE -> stale in-flight 'expanded' echo arrives before 'compact'
  c.dispatch({ type: 'CLICK' });
  assert.equal(c.state.presentation, 'EXPANDED');
  assert.equal(c.state.backendMode, 'expanded');

  c.dispatch({ type: 'COLLAPSE' });
  assert.equal(c.state.presentation, 'MINIMAL');

  // Stale backend echo with mode='expanded' arrives 30ms later
  h.advance(30);
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'expanded',
    media: idleMedia,
    contentType: 'unknown',
  });
  assert.equal(
    c.state.presentation,
    'MINIMAL',
    'stale in-flight expanded echo after COLLAPSE must NOT snap Island back open'
  );

  // Backend settles to 'compact', clearing collapse ack window; subsequent genuine hotkey expand works
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media: idleMedia,
    contentType: 'unknown',
  });
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'expanded',
    media: idleMedia,
    contentType: 'unknown',
  });
  assert.equal(c.state.presentation, 'EXPANDED', 'genuine external expand works after ack');
  c.dispose();
});

test('rapid enter/exit stress test leaves zero stuck states and zero surviving timers', () => {
  const h = createManualHarness();
  const c = new IslandController({ enable_hover_expansion: true }, h.scheduler);

  // 20 rapid boundary crossings alternating short (<120ms) and medium (~160ms) dwells
  for (let i = 0; i < 20; i += 1) {
    c.dispatch({ type: 'POINTER_ENTER' });
    h.advance(i % 3 === 0 ? 150 : 45);
    c.dispatch({ type: 'POINTER_LEAVE' });
    h.advance(i % 2 === 0 ? 80 : 190);
  }

  // Final settle past collapse window
  h.advance(MOUSE_LEAVE_COLLAPSE_DELAY_MS + 100);
  assert.equal(c.state.presentation, 'MINIMAL');
  assert.equal(c.state.interaction.hovered, false);
  assert.equal(c.state.interaction.hoverPending, false);
  assert.equal(c.state.interaction.collapsePending, false);
  assert.equal(h.pendingTimers(), 0, 'zero stale timers may survive rapid enter/exit');
  c.dispose();
});

test('pinned media unavailable refuses hover expansion; pinned available preserves media across hover/unhover', () => {
  const h = createManualHarness();
  const c = new IslandController({ enable_hover_expansion: true }, h.scheduler);

  // Pinned unavailable -> hover must NOT open expanded player
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media: sampleMedia({ has_session: true, is_playing: false }),
    contentType: 'music',
    pinnedSession: true,
    pinnedUnavailable: true,
  });
  assert.equal(c.state.presentation, 'COMPACT');
  c.dispatch({ type: 'POINTER_ENTER' });
  h.advance(DEFAULT_HOVER_ACTIVATION_DELAY_MS);
  assert.equal(c.state.presentation, 'COMPACT', 'pinnedUnavailable must not hover-expand');

  // Pinned available -> hover expands to media, unhover returns to COMPACT preserving session
  c.dispatch({
    type: 'SYNC_BACKEND_STATE',
    backendMode: 'compact',
    media: sampleMedia({ has_session: true, is_playing: true, title: 'Pinned Track' }),
    contentType: 'music',
    pinnedSession: true,
    pinnedUnavailable: false,
  });
  c.dispatch({ type: 'POINTER_LEAVE' });
  h.advance(MOUSE_LEAVE_COLLAPSE_DELAY_MS);
  c.dispatch({ type: 'POINTER_ENTER' });
  h.advance(DEFAULT_HOVER_ACTIVATION_DELAY_MS);
  assert.equal(c.state.presentation, 'EXPANDED');
  assert.equal(c.state.activeExpandedView, 'media');
  c.dispatch({ type: 'POINTER_LEAVE' });
  h.advance(MOUSE_LEAVE_COLLAPSE_DELAY_MS);
  assert.equal(c.state.presentation, 'COMPACT');
  assert.equal(c.getPrimaryActivity()?.type, 'MEDIA');
  c.dispose();
});

test('visibility & activity priority constraints: DOCUMENT_HIDDEN, fullscreen/manual hide, and critical alerts override hover', () => {
  const h = createManualHarness();
  const c = new IslandController({ enable_hover_expansion: true }, h.scheduler);

  // Hover-expanded -> DOCUMENT_HIDDEN collapses cleanly with zero residual hover state
  c.dispatch({ type: 'POINTER_ENTER' });
  h.advance(DEFAULT_HOVER_ACTIVATION_DELAY_MS);
  assert.equal(c.state.presentation, 'EXPANDED');
  c.dispatch({ type: 'DOCUMENT_HIDDEN' });
  assert.equal(c.state.presentation, 'MINIMAL');
  assert.equal(c.state.interaction.hovered, false);
  assert.equal(c.state.interaction.hoverPending, false);
  assert.equal(h.pendingTimers(), 0);

  // Active notification cannot be closed early by hover enter/leave
  c.dispatch({
    type: 'PUSH_NOTIFICATION',
    notification: sampleNotif('n-crit', { severity: 'critical' }),
    ttlMs: 3000,
  });
  assert.equal(c.getPrimaryActivity()?.type, 'NOTIFICATION');
  assert.equal(c.state.presentation, 'EXPANDED');
  c.dispatch({ type: 'POINTER_ENTER' });
  c.dispatch({ type: 'POINTER_LEAVE' });
  h.advance(MOUSE_LEAVE_COLLAPSE_DELAY_MS + 100);
  assert.equal(c.getPrimaryActivity()?.type, 'NOTIFICATION', 'hover leave must not dismiss active notification');
  assert.equal(c.state.presentation, 'EXPANDED');

  // Visibility controller gates hover during manual hide / dismissing / fullscreen suppression
  const vis = new IslandVisibilityController({
    playExit: () => undefined,
    hideWindow: async () => true,
    requestNativeRestore: async () => true,
    playRestore: () => undefined,
    setTimeout: h.scheduler.setTimeout,
    clearTimeout: h.scheduler.clearTimeout,
  });
  assert.equal(vis.state, 'VISIBLE');
  vis.setHovered(true);
  assert.equal(vis.state, 'HOVERED');
  assert.equal(vis.dismiss(15_000), true);
  assert.equal(vis.state, 'DISMISSING');
  vis.setHovered(true);
  assert.equal(vis.state, 'DISMISSING', 'hover must never override DISMISSING state');
  vis.exitFinished();
  assert.equal(vis.state, 'TEMPORARILY_HIDDEN');
  vis.setHovered(true);
  assert.equal(vis.state, 'TEMPORARILY_HIDDEN', 'hover must never override TEMPORARILY_HIDDEN state');
  vis.dispose();
  c.dispose();
});

test('analytical shell spring preserves live velocity and position continuity on mid-flight reversal', () => {
  const spring = resolveIslandShellSpring('high', 1, 1);
  // Start compact (264px), expand toward 520px for 10 frames at 120Hz (8.333ms/frame = 83.3ms)
  let s: SpringState = { value: 264, velocity: 0, settled: false };
  const dt = 1 / 120;
  for (let i = 0; i < 10; i += 1) {
    s = stepAnalyticalSpring(s, 520, spring, dt);
  }
  const midValue = s.value;
  const midVelocity = s.velocity;
  assert.ok(midValue > 280 && midValue < 515, `expected mid-flight width, got ${midValue}`);
  assert.ok(midVelocity > 100, `expected positive expanding velocity, got ${midVelocity}`);

  // Interrupt mid-expansion and retarget back to 264px: first frame must stay continuous (no jump!)
  const firstReverse = stepAnalyticalSpring(s, 264, spring, dt);
  assert.ok(
    Math.abs(firstReverse.value - midValue) < 35,
    `reversal must not snap: jumped from ${midValue} to ${firstReverse.value}`
  );
  assert.ok(
    firstReverse.velocity < midVelocity,
    'acceleration must immediately decelerate outward velocity toward compact target'
  );

  // Advance until settled back to 264px
  let cur = firstReverse;
  for (let i = 0; i < 180 && !cur.settled; i += 1) {
    cur = stepAnalyticalSpring(cur, 264, spring, dt);
  }
  assert.equal(cur.settled, true);
  assert.equal(cur.value, 264);
});

test('controller.dispose() clears all active hover, collapse, idle, and expiration timers with zero leaks', () => {
  const h = createManualHarness();
  const c = new IslandController({ enable_hover_expansion: true }, h.scheduler);
  let calledAfterDispose = false;

  c.dispatch({ type: 'POINTER_ENTER' });
  assert.ok(h.pendingTimers() > 0);
  c.subscribe(() => {
    calledAfterDispose = true;
  });

  c.dispose();
  assert.equal(h.pendingTimers(), 0, 'dispose must clear all scheduled timers');
  h.advance(10_000);
  assert.equal(calledAfterDispose, false, 'no listener may fire after dispose');
});
