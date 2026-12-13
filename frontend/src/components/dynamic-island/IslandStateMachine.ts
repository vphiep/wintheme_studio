import type {
  DynamicIslandConfig,
  DynamicIslandMode,
  IslandAppearanceMode,
  IslandNotification,
  MediaSessionInfo,
} from '../../types/liquidGlass.ts';
import type { MediaContentType } from '../../media/MediaTypeClassifier.ts';
import {
  createInitialIslandControllerState,
  reduceIslandController,
} from './state/IslandController.ts';
import type {
  IslandControllerSnapshot,
  MediaActivityPayload,
} from './state/islandTypes.ts';

export type IslandActivityState =
  | 'IDLE'
  | 'HOVER'
  | 'QUICK_SETTINGS'
  | 'MEDIA_COMPACT'
  | 'MEDIA_EXPANDED'
  | 'MOVIE_PLAYBACK'
  | 'LIVESTREAM'
  | 'NOTIFICATION'
  | 'LIGHTING_STUDIO'
  | 'MULTI_ACTIVITY';

export type ResolvedVisualSilhouette = 'notch' | 'dynamic_island';

export interface SecondaryActivityItem {
  id: string;
  kind:
    | 'media'
    | 'notification'
    | 'lighting'
    | 'shelf'
    | 'timer'
    | 'download'
    | 'clipboard'
    | 'system_task'
    | 'custom';
  /** Media capsule of the pinned session (Always Visible pin). */
  pinned?: boolean;
  label: string;
  sublabel?: string;
  sessionId?: string;
  active?: boolean;
  progressPercent?: number;
  count?: number;
}

export interface IslandMachineContext {
  appearanceMode: IslandAppearanceMode;
  activityState: IslandActivityState;
  previousActivityState: IslandActivityState;
  mediaContentType: MediaContentType;
  hasMediaSession: boolean;
  isMediaPlaying: boolean;
  hasActiveNotification: boolean;
  lightingStudioActive: boolean;
  secondaryActivities: SecondaryActivityItem[];
  lastTransitionReason: string;
  /** Underlying unified controller snapshot. */
  controller: IslandControllerSnapshot;
}

export type IslandMachineEvent =
  | { type: 'SET_APPEARANCE_MODE'; mode: IslandAppearanceMode }
  | { type: 'POINTER_ENTER'; enableHoverExpansion: boolean }
  | { type: 'POINTER_LEAVE' }
  | { type: 'CLICK_IDLE' }
  | { type: 'OPEN_QUICK_SETTINGS' }
  | { type: 'CLOSE_QUICK_SETTINGS' }
  | {
      type: 'SYNC_BACKEND_STATE';
      backendMode: DynamicIslandMode;
      media: MediaSessionInfo;
      contentType: MediaContentType;
      hasNotification: boolean;
      notificationQueueCount: number;
      shelfCount?: number;
      autoActivitySwitching: boolean;
    }
  | { type: 'EXPAND_MEDIA' }
  | { type: 'COLLAPSE_MEDIA' }
  | { type: 'NOTIFICATION_ARRIVED'; notification?: IslandNotification | null }
  | { type: 'DISMISS_NOTIFICATION' }
  | { type: 'OPEN_LIGHTING_STUDIO' }
  | { type: 'CLOSE_LIGHTING_STUDIO' }
  | { type: 'ESCAPE' }
  | { type: 'ACTIVATE_SECONDARY'; item: SecondaryActivityItem };

const USER_LOCKED_STATES = new Set<IslandActivityState>([
  'QUICK_SETTINGS',
  'MEDIA_EXPANDED',
  'LIGHTING_STUDIO',
]);

export function isUserLockedActivity(state: IslandActivityState): boolean {
  return USER_LOCKED_STATES.has(state);
}

export function buildSecondaryActivities(
  media: MediaSessionInfo,
  notificationQueueCount: number,
  lightingStudioActive: boolean,
  shelfCount = 0
): SecondaryActivityItem[] {
  const items: SecondaryActivityItem[] = [];
  const sessions = media.sessions ?? [];
  for (const s of sessions) {
    if (s.session_id !== media.active_session_id) {
      items.push({
        id: `session:${s.session_id}`,
        kind: 'media',
        label: s.title,
        sublabel: s.source_app_name,
        sessionId: s.session_id,
        active: s.is_playing,
      });
    }
  }
  if (notificationQueueCount > 0) {
    items.push({
      id: 'notif-queue',
      kind: 'notification',
      label: `+${notificationQueueCount}`,
      active: true,
    });
  }
  if (shelfCount > 0) {
    items.push({
      id: 'shelf-items',
      kind: 'shelf',
      label: `${shelfCount}`,
    });
  }
  if (lightingStudioActive) {
    items.push({
      id: 'lighting-live',
      kind: 'lighting',
      label: 'FFT',
      active: true,
    });
  }
  return items;
}

function projectActivityState(
  c: IslandControllerSnapshot,
  media: MediaSessionInfo,
  _contentType: MediaContentType,
  secondaryCount: number,
  autoActivitySwitching: boolean
): IslandActivityState {
  const primary = c.primaryActivityId ? c.activities[c.primaryActivityId] : null;
  if (primary?.type === 'LIGHTING') return 'LIGHTING_STUDIO';
  if (primary?.type === 'QUICK_CONTROLS') return 'QUICK_SETTINGS';
  if (primary?.type === 'NOTIFICATION') return 'NOTIFICATION';
  if (c.interaction.hovered && (!primary || c.presentation === 'COMPACT') && !media.has_session) {
    return 'HOVER';
  }
  if (c.backendMode === 'system_status') return 'HOVER';
  if (c.backendMode === 'expanded' || c.backendMode === 'interactive') return 'QUICK_SETTINGS';

  if (primary?.type === 'MEDIA') {
    const p = primary.payload as MediaActivityPayload;
    if (c.presentation === 'EXPANDED') {
      if (p.contentType === 'video') return 'MOVIE_PLAYBACK';
      if (p.contentType === 'livestream') return 'LIVESTREAM';
      return 'MEDIA_EXPANDED';
    }
    if (!autoActivitySwitching) return c.interaction.hovered ? 'HOVER' : 'IDLE';
    if (p.media.is_playing) {
      if (p.contentType === 'livestream') return 'LIVESTREAM';
      if (p.contentType === 'video') return 'MOVIE_PLAYBACK';
      return secondaryCount > 0 ? 'MULTI_ACTIVITY' : 'MEDIA_COMPACT';
    }
    if (c.backendMode === 'media') return 'MEDIA_EXPANDED';
  }

  if (c.interaction.hovered) return 'HOVER';
  return secondaryCount > 0 ? 'MULTI_ACTIVITY' : 'IDLE';
}

export function createInitialIslandMachine(
  config: Partial<DynamicIslandConfig> | undefined
): IslandMachineContext {
  const controller = createInitialIslandControllerState(config);
  return {
    appearanceMode: controller.appearanceMode,
    activityState: 'IDLE',
    previousActivityState: 'IDLE',
    mediaContentType: 'unknown',
    hasMediaSession: false,
    isMediaPlaying: false,
    hasActiveNotification: false,
    lightingStudioActive: false,
    secondaryActivities: [],
    lastTransitionReason: controller.lastTransitionReason,
    controller,
  };
}

/**
 * Compatibility adapter over the unified `reduceIslandController` engine.
 * Preserves existing `IslandStateMachine` exports without duplicating state logic.
 */
export function islandStateReducer(
  ctx: IslandMachineContext,
  event: IslandMachineEvent
): IslandMachineContext {
  let c = ctx.controller;
  let secondary = ctx.secondaryActivities;
  let mediaContentType = ctx.mediaContentType;
  let hasMediaSession = ctx.hasMediaSession;
  let isMediaPlaying = ctx.isMediaPlaying;
  let hasActiveNotification = ctx.hasActiveNotification;
  let lightingStudioActive = ctx.lightingStudioActive;

  switch (event.type) {
    case 'SET_APPEARANCE_MODE': {
      c = reduceIslandController(c, { type: 'SET_APPEARANCE_MODE', mode: event.mode });
      break;
    }
    case 'POINTER_ENTER': {
      c = reduceIslandController(c, {
        type: 'POINTER_ENTER',
        enableHoverExpansion: event.enableHoverExpansion,
      });
      if (c.interaction.hoverPending) {
        c = reduceIslandController(c, { type: 'HOVER_ACTIVATE_TIMER_FIRED' });
      }
      break;
    }
    case 'POINTER_LEAVE': {
      c = reduceIslandController(c, { type: 'POINTER_LEAVE' });
      if (c.interaction.collapsePending) {
        c = reduceIslandController(c, { type: 'COLLAPSE_TIMER_FIRED' });
      }
      break;
    }
    case 'CLICK_IDLE':
    case 'OPEN_QUICK_SETTINGS': {
      c = reduceIslandController(c, { type: 'OPEN_QUICK_CONTROLS' });
      break;
    }
    case 'CLOSE_QUICK_SETTINGS': {
      c = reduceIslandController(c, { type: 'CLOSE_QUICK_CONTROLS' });
      break;
    }
    case 'OPEN_LIGHTING_STUDIO': {
      c = reduceIslandController(c, { type: 'OPEN_LIGHTING_STUDIO' });
      lightingStudioActive = true;
      break;
    }
    case 'CLOSE_LIGHTING_STUDIO': {
      c = reduceIslandController(c, { type: 'CLOSE_LIGHTING_STUDIO' });
      lightingStudioActive = false;
      break;
    }
    case 'EXPAND_MEDIA': {
      if (!ctx.hasMediaSession && ctx.activityState === 'IDLE') {
        c = reduceIslandController(c, { type: 'OPEN_QUICK_CONTROLS' });
      } else {
        c = reduceIslandController(c, { type: 'CLICK', targetView: 'media' });
      }
      break;
    }
    case 'COLLAPSE_MEDIA': {
      c = reduceIslandController(c, { type: 'COLLAPSE', suppressHoverMs: 0 });
      break;
    }
    case 'NOTIFICATION_ARRIVED': {
      const notif: IslandNotification = event.notification ?? {
        id: 'notif-compat',
        title: 'Notification',
        body: '',
        app_name: 'System',
        severity: 'info',
        timestamp: new Date().toISOString(),
      };
      c = reduceIslandController(c, { type: 'PUSH_NOTIFICATION', notification: notif });
      hasActiveNotification = true;
      break;
    }
    case 'DISMISS_NOTIFICATION': {
      c = reduceIslandController(c, { type: 'DISMISS_NOTIFICATION', id: null });
      hasActiveNotification = false;
      break;
    }
    case 'ACTIVATE_SECONDARY': {
      if (event.item.kind === 'lighting') {
        return islandStateReducer(ctx, { type: 'OPEN_LIGHTING_STUDIO' });
      }
      if (event.item.kind === 'notification') {
        return {
          ...ctx,
          activityState: 'NOTIFICATION',
          lastTransitionReason: 'Opened queued notification activity',
        };
      }
      c = reduceIslandController(c, { type: 'CLICK', targetView: 'media' });
      break;
    }
    case 'ESCAPE': {
      if (ctx.activityState === 'LIGHTING_STUDIO') {
        lightingStudioActive = false;
      }
      if (ctx.activityState === 'NOTIFICATION') {
        hasActiveNotification = false;
      }
      c = reduceIslandController(c, { type: 'ESCAPE' });
      break;
    }
    case 'SYNC_BACKEND_STATE': {
      secondary = buildSecondaryActivities(
        event.media,
        event.notificationQueueCount,
        ctx.lightingStudioActive,
        event.shelfCount ?? 0
      );
      mediaContentType = event.contentType;
      hasMediaSession = event.media.has_session;
      isMediaPlaying = event.media.is_playing;
      hasActiveNotification = event.hasNotification;

      const synthNotif: IslandNotification | null = event.hasNotification
        ? {
            id: 'notif-backend-sync',
            title: 'Notification',
            body: '',
            app_name: 'System',
            severity: 'info',
            timestamp: new Date().toISOString(),
          }
        : null;

      c = reduceIslandController(c, {
        type: 'SYNC_BACKEND_STATE',
        backendMode: event.backendMode,
        config: { auto_activity_switching: event.autoActivitySwitching },
        media: event.media,
        contentType: event.contentType,
        activeNotification: synthNotif,
      });

      const primaryMedia = c.activities['media:active']?.payload as MediaActivityPayload | undefined;
      const nextActivityState = projectActivityState(
        c,
        primaryMedia?.media ?? event.media,
        event.contentType,
        secondary.length,
        event.autoActivitySwitching
      );

      return {
        ...ctx,
        appearanceMode: c.appearanceMode,
        previousActivityState: ctx.activityState,
        activityState: nextActivityState,
        mediaContentType,
        hasMediaSession,
        isMediaPlaying,
        hasActiveNotification,
        lightingStudioActive,
        secondaryActivities: secondary,
        lastTransitionReason: c.lastTransitionReason,
        controller: c,
      };
    }
  }

  const mediaPayload = c.activities['media:active']?.payload as MediaActivityPayload | undefined;
  const mediaSnapshot: MediaSessionInfo = mediaPayload?.media ?? {
    has_session: hasMediaSession,
    is_playing: isMediaPlaying,
    title: '',
    artist: '',
    album: '',
    progress_seconds: 0,
    duration_seconds: 0,
  };
  const nextActivityState = projectActivityState(
    c,
    mediaSnapshot,
    mediaContentType,
    secondary.length,
    c.policy.autoActivitySwitching
  );

  return {
    ...ctx,
    appearanceMode: c.appearanceMode,
    previousActivityState:
      nextActivityState === ctx.activityState ? ctx.previousActivityState : ctx.activityState,
    activityState: nextActivityState,
    mediaContentType,
    hasMediaSession,
    isMediaPlaying,
    hasActiveNotification,
    lightingStudioActive,
    secondaryActivities: secondary,
    lastTransitionReason: c.lastTransitionReason,
    controller: c,
  };
}

/**
 * Resolves whether the shell draws a MacBook Notch silhouette (flush at display top, rounded bottom)
 * or an iPhone Dynamic Island floating pill (rounded all around with top offset).
 */
export function resolveVisualSilhouette(
  appearanceMode: IslandAppearanceMode,
  activityState: IslandActivityState
): ResolvedVisualSilhouette {
  if (appearanceMode === 'notch') {
    return 'notch';
  }
  if (appearanceMode === 'dynamic_island') {
    return 'dynamic_island';
  }
  if (
    activityState === 'IDLE' ||
    activityState === 'HOVER' ||
    activityState === 'QUICK_SETTINGS'
  ) {
    return 'notch';
  }
  return 'dynamic_island';
}
