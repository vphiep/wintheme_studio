import type {
  DynamicIslandConfig,
  DynamicIslandMode,
  IslandAppearanceMode,
  IslandNotification,
  MediaSessionInfo,
} from '../../types/liquidGlass.ts';
import type { MediaContentType } from '../../media/MediaTypeClassifier.ts';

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
  kind: 'media' | 'notification' | 'lighting' | 'shelf' | 'timer';
  /** Media capsule of the pinned session (Always Visible pin). */
  pinned?: boolean;
  label: string;
  sublabel?: string;
  sessionId?: string;
  active?: boolean;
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

export function createInitialIslandMachine(
  config: Partial<DynamicIslandConfig> | undefined
): IslandMachineContext {
  return {
    appearanceMode: config?.appearance_mode ?? 'adaptive',
    activityState: 'IDLE',
    previousActivityState: 'IDLE',
    mediaContentType: 'unknown',
    hasMediaSession: false,
    isMediaPlaying: false,
    hasActiveNotification: false,
    lightingStudioActive: false,
    secondaryActivities: [],
    lastTransitionReason: 'Initialized',
  };
}

function resolveBaseMediaState(
  hasMedia: boolean,
  contentType: MediaContentType,
  secondaryCount: number
): IslandActivityState {
  if (!hasMedia) {
    return secondaryCount > 0 ? 'MULTI_ACTIVITY' : 'IDLE';
  }
  if (contentType === 'livestream') {
    return 'LIVESTREAM';
  }
  if (contentType === 'video') {
    return 'MOVIE_PLAYBACK';
  }
  if (secondaryCount > 0) {
    return 'MULTI_ACTIVITY';
  }
  return 'MEDIA_COMPACT';
}

function restoreUnderlyingState(ctx: IslandMachineContext): IslandActivityState {
  if (ctx.hasActiveNotification) return 'NOTIFICATION';
  if (ctx.hasMediaSession) {
    return resolveBaseMediaState(
      true,
      ctx.mediaContentType,
      ctx.secondaryActivities.length
    );
  }
  return ctx.secondaryActivities.length > 0 ? 'MULTI_ACTIVITY' : 'IDLE';
}

/**
 * Pure interaction state machine separating appearanceMode (NOTCH | DYNAMIC_ISLAND | ADAPTIVE)
 * from concurrent activityState (IDLE .. MULTI_ACTIVITY) with explicit priority rules.
 */
export function islandStateReducer(
  ctx: IslandMachineContext,
  event: IslandMachineEvent
): IslandMachineContext {
  switch (event.type) {
    case 'SET_APPEARANCE_MODE': {
      return {
        ...ctx,
        appearanceMode: event.mode,
        lastTransitionReason: `Appearance switched to ${event.mode}`,
      };
    }

    case 'POINTER_ENTER': {
      if (!event.enableHoverExpansion) return ctx;
      if (ctx.activityState === 'IDLE') {
        return {
          ...ctx,
          activityState: 'HOVER',
          previousActivityState: 'IDLE',
          lastTransitionReason: 'Hover entered idle notch/island',
        };
      }
      return ctx;
    }

    case 'POINTER_LEAVE': {
      if (ctx.activityState === 'HOVER') {
        return {
          ...ctx,
          activityState: 'IDLE',
          lastTransitionReason: 'Pointer left hover state',
        };
      }
      return ctx;
    }

    case 'CLICK_IDLE':
    case 'OPEN_QUICK_SETTINGS': {
      const prev =
        ctx.activityState === 'QUICK_SETTINGS'
          ? ctx.previousActivityState
          : ctx.activityState === 'HOVER'
          ? 'IDLE'
          : ctx.activityState;
      return {
        ...ctx,
        previousActivityState: prev,
        activityState: 'QUICK_SETTINGS',
        lastTransitionReason: 'User opened Quick Settings',
      };
    }

    case 'CLOSE_QUICK_SETTINGS': {
      if (ctx.activityState !== 'QUICK_SETTINGS') return ctx;
      return {
        ...ctx,
        activityState: restoreUnderlyingState(ctx),
        lastTransitionReason: 'Closed Quick Settings',
      };
    }

    case 'OPEN_LIGHTING_STUDIO': {
      const prev =
        ctx.activityState === 'LIGHTING_STUDIO'
          ? ctx.previousActivityState
          : ctx.activityState === 'HOVER'
          ? 'IDLE'
          : ctx.activityState;
      return {
        ...ctx,
        previousActivityState: prev,
        activityState: 'LIGHTING_STUDIO',
        lightingStudioActive: true,
        lastTransitionReason: 'User opened Lighting Studio',
      };
    }

    case 'CLOSE_LIGHTING_STUDIO': {
      if (ctx.activityState !== 'LIGHTING_STUDIO') return ctx;
      return {
        ...ctx,
        lightingStudioActive: false,
        activityState: restoreUnderlyingState({ ...ctx, lightingStudioActive: false }),
        lastTransitionReason: 'Closed Lighting Studio',
      };
    }

    case 'EXPAND_MEDIA': {
      if (!ctx.hasMediaSession && ctx.activityState === 'IDLE') {
        return {
          ...ctx,
          previousActivityState: 'IDLE',
          activityState: 'QUICK_SETTINGS',
          lastTransitionReason: 'Idle click opened Quick Settings',
        };
      }
      return {
        ...ctx,
        previousActivityState:
          ctx.activityState === 'MEDIA_EXPANDED'
            ? ctx.previousActivityState
            : ctx.activityState,
        activityState: 'MEDIA_EXPANDED',
        lastTransitionReason: 'Expanded media panel',
      };
    }

    case 'COLLAPSE_MEDIA': {
      if (ctx.activityState === 'MEDIA_EXPANDED') {
        return {
          ...ctx,
          activityState: resolveBaseMediaState(
            ctx.hasMediaSession,
            ctx.mediaContentType,
            ctx.secondaryActivities.length
          ),
          lastTransitionReason: 'Collapsed expanded media panel',
        };
      }
      return {
        ...ctx,
        activityState: ctx.hasMediaSession ? 'MEDIA_COMPACT' : 'IDLE',
        lastTransitionReason: 'Returned to compact/idle',
      };
    }

    case 'NOTIFICATION_ARRIVED': {
      // Do not interrupt active Quick Settings or Lighting Studio interaction.
      if (ctx.activityState === 'QUICK_SETTINGS' || ctx.activityState === 'LIGHTING_STUDIO') {
        return {
          ...ctx,
          hasActiveNotification: true,
          lastTransitionReason: 'Notification queued without interrupting user panel',
        };
      }
      return {
        ...ctx,
        hasActiveNotification: true,
        previousActivityState:
          ctx.activityState === 'NOTIFICATION' ? ctx.previousActivityState : ctx.activityState,
        activityState: 'NOTIFICATION',
        lastTransitionReason: 'Notification expanded Island',
      };
    }

    case 'DISMISS_NOTIFICATION': {
      const updated = { ...ctx, hasActiveNotification: false };
      if (ctx.activityState === 'NOTIFICATION') {
        return {
          ...updated,
          activityState: restoreUnderlyingState(updated),
          lastTransitionReason: 'Notification dismissed/expired',
        };
      }
      return updated;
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
      return {
        ...ctx,
        activityState: 'MEDIA_EXPANDED',
        lastTransitionReason: `Activated secondary activity (${event.item.label})`,
      };
    }

    case 'ESCAPE': {
      if (ctx.activityState === 'QUICK_SETTINGS') {
        return islandStateReducer(ctx, { type: 'CLOSE_QUICK_SETTINGS' });
      }
      if (ctx.activityState === 'LIGHTING_STUDIO') {
        return islandStateReducer(ctx, { type: 'CLOSE_LIGHTING_STUDIO' });
      }
      if (ctx.activityState === 'NOTIFICATION') {
        return islandStateReducer(ctx, { type: 'DISMISS_NOTIFICATION' });
      }
      if (ctx.activityState === 'MEDIA_EXPANDED') {
        return islandStateReducer(ctx, { type: 'COLLAPSE_MEDIA' });
      }
      if (ctx.activityState === 'HOVER') {
        return islandStateReducer(ctx, { type: 'POINTER_LEAVE' });
      }
      return ctx;
    }

    case 'SYNC_BACKEND_STATE': {
      const secondary = buildSecondaryActivities(
        event.media,
        event.notificationQueueCount,
        ctx.lightingStudioActive,
        event.shelfCount ?? 0
      );
      const nextCtx: IslandMachineContext = {
        ...ctx,
        mediaContentType: event.contentType,
        hasMediaSession: event.media.has_session,
        isMediaPlaying: event.media.is_playing,
        hasActiveNotification: event.hasNotification,
        secondaryActivities: secondary,
      };

      // Priority 1: Preserve active user lock cleanly (unless user hit a specific external mode switch or media died during media_expanded).
      if (isUserLockedActivity(ctx.activityState)) {
        if (ctx.activityState === 'MEDIA_EXPANDED' && !event.media.has_session && event.backendMode === 'compact') {
          return {
            ...nextCtx,
            activityState: secondary.length > 0 ? 'MULTI_ACTIVITY' : 'IDLE',
            lastTransitionReason: 'Media session ended; restored idle state',
          };
        }
        return nextCtx;
      }

      // Priority 2: Notifications take temporary precedence.
      if (event.backendMode === 'notification' && event.hasNotification) {
        return {
          ...nextCtx,
          activityState: 'NOTIFICATION',
          lastTransitionReason: 'Backend notification active',
        };
      }

      // Explicit backend mode mappings from Stage / Hub controls
      if (event.backendMode === 'media') {
        if (ctx.activityState === 'MEDIA_COMPACT' && event.media.has_session) {
          return {
            ...nextCtx,
            activityState:
              event.contentType === 'video'
                ? 'MOVIE_PLAYBACK'
                : event.contentType === 'livestream'
                ? 'LIVESTREAM'
                : secondary.length > 0
                ? 'MULTI_ACTIVITY'
                : 'MEDIA_EXPANDED',
          };
        }
        return {
          ...nextCtx,
          activityState: event.media.has_session ? 'MEDIA_EXPANDED' : 'QUICK_SETTINGS',
          lastTransitionReason: 'Synced backend media expanded mode',
        };
      }

      if (event.backendMode === 'expanded' || event.backendMode === 'interactive') {
        return {
          ...nextCtx,
          activityState: 'QUICK_SETTINGS',
          lastTransitionReason: 'Synced backend expanded/hub mode',
        };
      }

      if (event.backendMode === 'system_status') {
        return {
          ...nextCtx,
          activityState: 'HOVER',
          lastTransitionReason: 'Synced system status hover/glance mode',
        };
      }

      // Backend is Compact / idle: apply automatic activity switching if enabled.
      if (!event.autoActivitySwitching) {
        return {
          ...nextCtx,
          activityState: ctx.activityState === 'HOVER' ? 'HOVER' : 'IDLE',
          lastTransitionReason: 'Auto activity switching disabled',
        };
      }

      if (event.media.has_session && event.media.is_playing) {
        const autoTarget = resolveBaseMediaState(true, event.contentType, secondary.length);
        return {
          ...nextCtx,
          activityState: autoTarget,
          lastTransitionReason: `Active ${event.contentType} session mapped to ${autoTarget}`,
        };
      }

      if (ctx.activityState === 'HOVER') {
        return nextCtx;
      }

      return {
        ...nextCtx,
        activityState: secondary.length > 0 ? 'MULTI_ACTIVITY' : 'IDLE',
        lastTransitionReason: 'Returned to calm idle/minimal activity state',
      };
    }
  }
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
  // Adaptive: calm MacBook Notch silhouette in IDLE / HOVER / QUICK_SETTINGS,
  // dynamic floating iPhone pill during active media, movies, livestreams, notifications & studio visualizer.
  if (
    activityState === 'IDLE' ||
    activityState === 'HOVER' ||
    activityState === 'QUICK_SETTINGS'
  ) {
    return 'notch';
  }
  return 'dynamic_island';
}
