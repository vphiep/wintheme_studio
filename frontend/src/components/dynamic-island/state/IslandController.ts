import {
  ACTIVITY_PRIORITY,
  expireActivities,
  isActivityProtectedPanel,
  isUserInteracting,
  registerOrUpdateActivity,
  removeActivity,
  resolvePriority,
  transitionActivityStatus,
  type ActivityRegistryState,
} from './ActivityManager.ts';
import {
  isTerminalActivityStatus,
  type ActivityRegistrationInput,
  type IslandActivity,
  type IslandControllerEvent,
  type IslandControllerSnapshot,
  type IslandPolicyConfig,
  type MediaActivityPayload,
  type NotificationActivityPayload,
  type PresentationState,
} from './islandTypes.ts';
import type {
  DynamicIslandConfig,
  DynamicIslandMode,
  IslandNotification,
  MediaSessionInfo,
} from '../../../types/liquidGlass.ts';
import type { MediaContentType } from '../../../media/MediaTypeClassifier.ts';

export const DEFAULT_HOVER_ACTIVATION_DELAY_MS = 120;
export const MOUSE_LEAVE_COLLAPSE_DELAY_MS = 400;
export const DEFAULT_AUTO_COLLAPSE_MS = 3500;
export const DEFAULT_NOTIFICATION_DURATION_MS = 4500;
export const POST_COLLAPSE_HOVER_SUPPRESS_MS = 800;

export const DEFAULT_ISLAND_POLICY: IslandPolicyConfig = {
  hoverActivationDelayMs: DEFAULT_HOVER_ACTIVATION_DELAY_MS,
  mouseLeaveCollapseDelayMs: MOUSE_LEAVE_COLLAPSE_DELAY_MS,
  autoCollapseMs: DEFAULT_AUTO_COLLAPSE_MS,
  notificationDurationMs: DEFAULT_NOTIFICATION_DURATION_MS,
  enableHoverExpansion: true,
  autoActivitySwitching: true,
  criticalOverridesInteraction: true,
  defaultExpandedView: 'widgets',
};

export function policyFromConfig(
  config?: Partial<DynamicIslandConfig> | null
): IslandPolicyConfig {
  const hoverMs =
    typeof config?.hover_delay_ms === 'number' && Number.isFinite(config.hover_delay_ms)
      ? Math.max(40, Math.min(2000, config.hover_delay_ms))
      : DEFAULT_HOVER_ACTIVATION_DELAY_MS;
  const autoCollapseMs =
    typeof config?.auto_collapse_seconds === 'number' &&
    Number.isFinite(config.auto_collapse_seconds) &&
    config.auto_collapse_seconds > 0
      ? Math.max(1500, config.auto_collapse_seconds * 1000)
      : DEFAULT_AUTO_COLLAPSE_MS;
  const notifMs =
    typeof config?.notification_duration_ms === 'number' &&
    Number.isFinite(config.notification_duration_ms)
      ? Math.max(1200, config.notification_duration_ms)
      : DEFAULT_NOTIFICATION_DURATION_MS;

  return {
    hoverActivationDelayMs: hoverMs,
    mouseLeaveCollapseDelayMs: MOUSE_LEAVE_COLLAPSE_DELAY_MS,
    autoCollapseMs,
    notificationDurationMs: notifMs,
    enableHoverExpansion: config?.enable_hover_expansion !== false,
    autoActivitySwitching: config?.auto_activity_switching !== false,
    criticalOverridesInteraction: true,
    defaultExpandedView: 'widgets',
  };
}

export function createInitialIslandControllerState(
  config?: Partial<DynamicIslandConfig> | null,
  _now = Date.now()
): IslandControllerSnapshot {
  return {
    appearanceMode: config?.appearance_mode ?? 'adaptive',
    presentation: 'MINIMAL',
    restingPresentation: 'MINIMAL',
    interaction: {
      hovered: false,
      pressed: false,
      focusWithin: false,
      dragging: false,
      activeControl: false,
      pinned: false,
      expansionReason: 'none',
      hoverPending: false,
      collapsePending: false,
      suppressHoverUntilMs: 0,
    },
    policy: policyFromConfig(config),
    activities: {},
    activityOrder: [],
    overlayStack: [],
    primaryActivityId: null,
    secondaryActivityIds: [],
    deferredNotificationIds: [],
    activeExpandedView: 'widgets',
    backendMode: 'compact',
    dismissedBackendNotifIds: [],
    pendingBackendCollapseUntilMs: 0,
    lastTransitionReason: 'Initialized',
    epoch: 0,
    interactionEpoch: 0,
  };
}

function getRegistry(s: IslandControllerSnapshot): ActivityRegistryState {
  return { activities: s.activities, order: s.activityOrder };
}

/** Determines the natural resting presentation (MINIMAL vs COMPACT) for a resolved primary activity. */
function resolveRestingPresentation(
  primary: IslandActivity | null,
  autoActivitySwitching: boolean
): PresentationState {
  if (!primary || isTerminalActivityStatus(primary.status)) return 'MINIMAL';
  if (primary.type === 'MEDIA') {
    const p = primary.payload as MediaActivityPayload;
    if (!p.media.has_session) return 'MINIMAL';
    if (!autoActivitySwitching && !p.pinnedSession) return 'MINIMAL';
    return 'COMPACT';
  }
  if (primary.type === 'SYSTEM_TASK' || primary.type === 'DOWNLOAD' || primary.type === 'CLIPBOARD') {
    return 'COMPACT';
  }
  if (primary.type === 'NOTIFICATION') {
    return 'EXPANDED';
  }
  if (primary.type === 'QUICK_CONTROLS' || primary.type === 'LIGHTING') {
    return 'EXPANDED';
  }
  if (primary.type === 'CUSTOM' && primary.userInitiated) {
    return 'MINIMAL';
  }
  return primary.preferredPresentation ?? 'COMPACT';
}

function defaultExpandedViewForActivity(
  primary: IslandActivity | null,
  defaultView: string
): string {
  if (!primary) return defaultView === 'quick' ? 'widgets' : defaultView;
  switch (primary.type) {
    case 'MEDIA':
      return 'media';
    case 'NOTIFICATION':
      return 'notifications';
    case 'SYSTEM_TASK':
      return 'utilities';
    case 'CLIPBOARD':
      return 'clipboard';
    case 'LIGHTING':
      return 'lighting';
    case 'QUICK_CONTROLS':
      return 'quick';
    case 'DOWNLOAD': {
      const customView = (primary.payload as { view?: string }).view;
      return customView || 'queue';
    }
    case 'CUSTOM': {
      const view = (primary.payload as { view?: string }).view;
      if (view && view !== 'quick') return view;
      return view || defaultView;
    }
    default:
      return defaultView === 'quick' ? 'widgets' : defaultView;
  }
}

function canHoverExpand(activity: IslandActivity | null): boolean {
  if (activity?.type === 'MEDIA') {
    return !(activity.payload as MediaActivityPayload).pinnedUnavailable;
  }
  return true;
}

/**
 * Applies Priority Resolution, Overlay Suspension, and Non-destructive Restoration cleanly.
 */
function reconcileActivities(
  state: IslandControllerSnapshot,
  now: number,
  reasonPrefix?: string
): IslandControllerSnapshot {
  const expired = expireActivities(getRegistry(state), now);
  let registry = expired.registry;
  const expiredSet = new Set(expired.expiredIds);

  // Purge terminal IDs from overlay stack so completed/expired/dismissed activities are NEVER restored.
  let overlayStack = state.overlayStack.filter((id) => {
    const act = registry.activities[id];
    return Boolean(act && !isTerminalActivityStatus(act.status) && !expiredSet.has(id));
  });

  const prevPrimaryId =
    state.primaryActivityId &&
    registry.activities[state.primaryActivityId] &&
    !isTerminalActivityStatus(registry.activities[state.primaryActivityId].status)
      ? state.primaryActivityId
      : null;

  const resolution = resolvePriority(
    registry,
    state.interaction,
    state.presentation,
    state.policy,
    prevPrimaryId,
    overlayStack,
    now
  );

  const nextPrimary = resolution.primary;
  const nextPrimaryId = nextPrimary?.id ?? null;

  // Handle overlay suspension when a higher-priority activity temporarily replaces an active one.
  // An unpinned idle CUSTOM hub overlaid by a normal notification is dismissed cleanly instead of
  // popping the Expanded Island back open after the notification finishes.
  if (prevPrimaryId && nextPrimaryId && prevPrimaryId !== nextPrimaryId) {
    const prevAct = registry.activities[prevPrimaryId];
    if (prevAct && !isTerminalActivityStatus(prevAct.status)) {
      const nonCriticalNotifReplacingIdleHub =
        nextPrimary?.type === 'NOTIFICATION' &&
        nextPrimary.urgency !== 'critical' &&
        prevAct.type === 'CUSTOM' &&
        !state.interaction.pinned;
      if (nonCriticalNotifReplacingIdleHub) {
        registry = transitionActivityStatus(registry, prevPrimaryId, 'DISMISSED', now);
        overlayStack = overlayStack.filter((id) => id !== prevPrimaryId);
      } else {
        registry = transitionActivityStatus(registry, prevPrimaryId, 'SUSPENDED', now);
        if (!overlayStack.includes(prevPrimaryId)) {
          overlayStack = [...overlayStack, prevPrimaryId];
        }
      }
    }
  }

  // Promote the chosen primary to ACTIVE and remove it from overlayStack.
  if (nextPrimaryId) {
    registry = transitionActivityStatus(registry, nextPrimaryId, 'ACTIVE', now);
    overlayStack = overlayStack.filter((id) => id !== nextPrimaryId);
  }

  let effectiveNextPrimary = nextPrimaryId ? registry.activities[nextPrimaryId] ?? null : null;
  let restingPresentation = resolveRestingPresentation(
    effectiveNextPrimary,
    state.policy.autoActivitySwitching
  );

  let nextPresentation = state.presentation;
  let nextReason = state.interaction.expansionReason;
  let nextExpandedView = state.activeExpandedView;

  // Determine presentation updates deterministically without destroying user interaction locks:
  if (effectiveNextPrimary?.type === 'NOTIFICATION' && effectiveNextPrimary.id !== prevPrimaryId) {
    // Notification overlay arrived and won priority -> show expanded notification card,
    // remembering if the user had clicked something open underneath via suspended activity.
    nextPresentation = 'EXPANDED';
  } else if (effectiveNextPrimary?.type === 'QUICK_CONTROLS') {
    nextPresentation = 'EXPANDED';
    nextExpandedView = 'quick';
  } else if (effectiveNextPrimary?.type === 'LIGHTING') {
    nextPresentation = 'EXPANDED';
    nextExpandedView = 'lighting';
  } else if (effectiveNextPrimary?.type === 'CUSTOM' && effectiveNextPrimary.userInitiated) {
    nextPresentation = 'EXPANDED';
    nextExpandedView = defaultExpandedViewForActivity(
      effectiveNextPrimary,
      state.policy.defaultExpandedView
    );
  } else if (state.primaryActivityId !== nextPrimaryId) {
    // Primary changed (e.g., an overlay was dismissed/expired and we restored a previous activity).
    const prevAct = state.primaryActivityId ? registry.activities[state.primaryActivityId] : null;
    const prevWasOverlay =
      state.primaryActivityId !== null &&
      (!prevAct ||
        isTerminalActivityStatus(prevAct.status) ||
        prevAct.type === 'NOTIFICATION');

    if (prevWasOverlay) {
      const prevWasNotification = prevAct?.type === 'NOTIFICATION';
      const allowRestoreExpanded =
        state.interaction.pinned ||
        (effectiveNextPrimary?.preferredPresentation === 'EXPANDED' &&
          (!prevWasNotification || effectiveNextPrimary.type === 'CUSTOM'));

      if (allowRestoreExpanded && effectiveNextPrimary) {
        nextPresentation = 'EXPANDED';
        nextExpandedView = defaultExpandedViewForActivity(
          effectiveNextPrimary,
          state.policy.defaultExpandedView
        );
        nextReason = 'click';
      } else {
        // Returning from a finished/dismissed notification must settle back to closed resting state
        // (MINIMAL / COMPACT) instead of reopening into the Expanded Media card.
        if (
          prevWasNotification &&
          effectiveNextPrimary?.type === 'MEDIA' &&
          effectiveNextPrimary.preferredPresentation === 'EXPANDED'
        ) {
          const resetMedia: IslandActivity = {
            ...effectiveNextPrimary,
            priority: naturalMediaPriority(effectiveNextPrimary),
            preferredPresentation: 'COMPACT',
            updatedAtMs: now,
          };
          registry = {
            ...registry,
            activities: {
              ...registry.activities,
              [effectiveNextPrimary.id]: resetMedia,
            },
          };
          effectiveNextPrimary = resetMedia;
          restingPresentation = resolveRestingPresentation(
            effectiveNextPrimary,
            state.policy.autoActivitySwitching
          );
        }
        nextPresentation = restingPresentation;
        nextReason = 'none';
        if (nextPresentation === 'MINIMAL' && state.interaction.hovered && state.policy.enableHoverExpansion) {
          nextPresentation = 'COMPACT';
          nextReason = 'hover';
        }
      }
    } else if (state.presentation !== 'EXPANDED') {
      if (effectiveNextPrimary?.type === 'MEDIA' && state.policy.autoActivitySwitching) {
        const p = effectiveNextPrimary.payload as MediaActivityPayload;
        if (p.media.is_playing && (p.contentType === 'video' || p.contentType === 'livestream')) {
          nextPresentation = 'EXPANDED';
          nextReason = 'activity';
        } else {
          nextPresentation = restingPresentation;
        }
      } else {
        nextPresentation =
          state.interaction.hovered && state.policy.enableHoverExpansion && restingPresentation === 'MINIMAL'
            ? 'COMPACT'
            : restingPresentation;
      }
    }
  } else if (state.presentation !== 'EXPANDED') {
    // Same primary, non-expanded: keep hover-peek COMPACT if hovered on MINIMAL, else match resting.
    if (
      state.interaction.hovered &&
      state.policy.enableHoverExpansion &&
      restingPresentation === 'MINIMAL'
    ) {
      nextPresentation = 'COMPACT';
    } else if (state.interaction.expansionReason !== 'hover') {
      nextPresentation = restingPresentation;
    }
  }

  return {
    ...state,
    activities: registry.activities,
    activityOrder: registry.order,
    overlayStack,
    primaryActivityId: nextPrimaryId,
    secondaryActivityIds: resolution.secondary.map((a) => a.id),
    deferredNotificationIds: resolution.deferredNotificationIds,
    restingPresentation,
    presentation: nextPresentation,
    activeExpandedView: nextExpandedView,
    interaction: {
      ...state.interaction,
      expansionReason: nextReason,
    },
    lastTransitionReason: reasonPrefix ? `${reasonPrefix}: ${resolution.reason}` : resolution.reason,
  };
}

function mapMediaSessionToActivity(
  media: MediaSessionInfo,
  contentType: MediaContentType,
  pinnedSession: boolean,
  pinnedUnavailable: boolean,
  hasUpcomingQueue: boolean
): ActivityRegistrationInput<MediaActivityPayload> {
  const priority = pinnedSession
    ? ACTIVITY_PRIORITY.MEDIA_PINNED
    : media.is_playing
    ? ACTIVITY_PRIORITY.MEDIA_PLAYING
    : ACTIVITY_PRIORITY.MEDIA_PAUSED;

  return {
    id: 'media:active',
    type: 'MEDIA',
    priority,
    payload: {
      media,
      contentType,
      pinnedSession,
      pinnedUnavailable,
      hasUpcomingQueue,
    },
    urgency: media.is_playing ? 'normal' : 'passive',
    preferCompactIndicator: false,
    userInitiated: false,
    preferredPresentation:
      contentType === 'video' || contentType === 'livestream' ? 'EXPANDED' : 'COMPACT',
  };
}

function urgencyFromSeverity(severity?: string): 'passive' | 'normal' | 'high' | 'critical' {
  const s = (severity ?? 'info').toLowerCase();
  if (s === 'critical' || s === 'urgent') return 'critical';
  if (s === 'error' || s === 'warning') return 'high';
  return 'normal';
}

function deriveBackendMode(s: IslandControllerSnapshot): DynamicIslandMode {
  const primary = s.primaryActivityId ? s.activities[s.primaryActivityId] : null;
  if (primary?.type === 'NOTIFICATION' && s.presentation === 'EXPANDED') {
    return 'notification';
  }
  if (s.presentation === 'EXPANDED') {
    if (primary?.type === 'MEDIA') return 'media';
    return 'expanded';
  }
  return 'compact';
}

/** Derives natural priority for a Media activity from its pinned/playback payload. */
function naturalMediaPriority(act: IslandActivity): number {
  const mp = act.payload as MediaActivityPayload | undefined;
  if (mp?.pinnedSession) return ACTIVITY_PRIORITY.MEDIA_PINNED;
  return mp?.media?.is_playing
    ? ACTIVITY_PRIORITY.MEDIA_PLAYING
    : ACTIVITY_PRIORITY.MEDIA_PAUSED;
}

/**
 * Pure reducer transitions for Dynamic Island state. Can be executed directly without DOM.
 * All presentation, interaction, activity lifecycle, priority, and overlay transitions
 * flow through this single reducer.
 */
export function reduceIslandController(
  state: IslandControllerSnapshot,
  event: IslandControllerEvent,
  now = Date.now()
): IslandControllerSnapshot {
  const bumpEpoch = (
    next: IslandControllerSnapshot,
    bumpInteraction = true
  ): IslandControllerSnapshot => ({
    ...next,
    epoch: state.epoch + 1,
    interactionEpoch: bumpInteraction ? state.interactionEpoch + 1 : state.interactionEpoch,
  });

  switch (event.type) {
    case 'SET_APPEARANCE_MODE': {
      return bumpEpoch({
        ...state,
        appearanceMode: event.mode,
        lastTransitionReason: `Appearance switched to ${event.mode}`,
      });
    }

    case 'UPDATE_POLICY': {
      return bumpEpoch({
        ...state,
        policy: { ...state.policy, ...event.patch },
        lastTransitionReason: 'Updated island policy',
      });
    }

    case 'POINTER_ENTER': {
      const hoverEnabled = event.enableHoverExpansion ?? state.policy.enableHoverExpansion;
      // Cancel any pending collapse immediately when pointer enters Island or expanded content.
      const baseInteraction = {
        ...state.interaction,
        collapsePending: false,
      };

      // If already expanded or already hovered, keep hovered immediately and prevent collapse.
      if (state.presentation === 'EXPANDED' || state.interaction.hovered) {
        if (
          state.interaction.hovered &&
          !state.interaction.collapsePending &&
          !state.interaction.hoverPending
        ) {
          return state;
        }
        return bumpEpoch({
          ...state,
          interaction: {
            ...baseInteraction,
            hovered: true,
            hoverPending: false,
          },
          lastTransitionReason: 'Pointer entered active/expanded island (collapse cancelled)',
        });
      }

      if (!hoverEnabled || now < state.interaction.suppressHoverUntilMs) {
        if (!state.interaction.collapsePending && !state.interaction.hoverPending) {
          return state;
        }
        return bumpEpoch({
          ...state,
          interaction: {
            ...baseInteraction,
            hoverPending: false,
          },
          lastTransitionReason: 'Pointer enter (hover expansion suppressed/disabled)',
        });
      }

      if (state.interaction.hoverPending && !state.interaction.collapsePending) {
        return state;
      }

      // Schedule the ~120ms hover activation delay rather than jumping immediately.
      return bumpEpoch({
        ...state,
        interaction: {
          ...baseInteraction,
          hoverPending: true,
        },
        lastTransitionReason: 'Pointer enter (armed hover activation delay)',
      });
    }

    case 'HOVER_ACTIVATE_TIMER_FIRED': {
      if (!state.interaction.hoverPending) return state;
      if (!state.policy.enableHoverExpansion || now < state.interaction.suppressHoverUntilMs) {
        return bumpEpoch({
          ...state,
          interaction: { ...state.interaction, hoverPending: false },
          lastTransitionReason: 'Hover activation aborted (disabled/suppressed)',
        });
      }

      const primary = state.primaryActivityId ? state.activities[state.primaryActivityId] : null;
      let nextPresentation = state.presentation;
      let nextReason = state.interaction.expansionReason;
      let nextView = state.activeExpandedView;

      // Hovering opens the island just like a click does (same view), and leaving collapses it
      // again (expansionReason 'hover'). A pin whose app is gone has nothing to open.
      if (
        (state.presentation === 'MINIMAL' || state.presentation === 'COMPACT') &&
        canHoverExpand(primary)
      ) {
        nextPresentation = 'EXPANDED';
        nextReason = 'hover';
        nextView = defaultExpandedViewForActivity(primary, state.policy.defaultExpandedView);
      }

      return bumpEpoch({
        ...state,
        presentation: nextPresentation,
        activeExpandedView: nextView,
        interaction: {
          ...state.interaction,
          hovered: true,
          hoverPending: false,
          collapsePending: false,
          expansionReason: nextReason,
        },
        lastTransitionReason: `Hover activated (${state.presentation} -> ${nextPresentation})`,
      });
    }

    case 'POINTER_LEAVE': {
      // Rapid pointer movement: cancel any pending 120ms hover activation immediately.
      const cancelHover = {
        ...state.interaction,
        hoverPending: false,
      };

      const primary = state.primaryActivityId ? state.activities[state.primaryActivityId] : null;
      const canScheduleCollapse =
        state.interaction.hovered ||
        state.interaction.hoverPending ||
        state.presentation !== state.restingPresentation ||
        (state.presentation === 'EXPANDED' && !state.interaction.pinned && primary?.type !== 'NOTIFICATION');

      if (!canScheduleCollapse) {
        if (!state.interaction.hoverPending && !state.interaction.collapsePending) {
          return state;
        }
        return bumpEpoch({
          ...state,
          interaction: cancelHover,
          lastTransitionReason: 'Pointer left resting island',
        });
      }

      if (state.interaction.collapsePending && !state.interaction.hoverPending) {
        return state;
      }

      return bumpEpoch({
        ...state,
        interaction: {
          ...cancelHover,
          collapsePending: true,
        },
        lastTransitionReason: 'Pointer leave (armed 400ms collapse delay)',
      });
    }

    case 'COLLAPSE_TIMER_FIRED': {
      if (!state.interaction.collapsePending) return state;

      // Never collapse while pinned or actively interacting.
      const primary = state.primaryActivityId ? state.activities[state.primaryActivityId] : null;
      const busy =
        state.interaction.pinned ||
        state.interaction.pressed ||
        state.interaction.focusWithin ||
        state.interaction.dragging ||
        state.interaction.activeControl;

      if (busy) {
        return bumpEpoch({
          ...state,
          interaction: {
            ...state.interaction,
            hovered: false,
            collapsePending: false,
          },
          lastTransitionReason: 'Collapse timer deferred (pinned or interacting)',
        });
      }

      // Mouse-leave collapse (400ms) collapses hover-activated states and unpinned click-expanded
      // views once the pointer leaves and no active control/text-input interaction is holding it open.
      if (
        state.interaction.expansionReason === 'hover' ||
        (state.interaction.expansionReason === 'click' && primary?.type !== 'NOTIFICATION')
      ) {
        return reduceIslandController(state, { type: 'COLLAPSE', suppressHoverMs: 0 }, now);
      }

      return bumpEpoch({
        ...state,
        interaction: {
          ...state.interaction,
          hovered: false,
          collapsePending: false,
        },
        lastTransitionReason: 'Pointer left island (hover cleared)',
      });
    }

    case 'IDLE_COLLAPSE_TIMER_FIRED': {
      const primary = state.primaryActivityId ? state.activities[state.primaryActivityId] : null;
      if (
        state.presentation !== 'EXPANDED' ||
        state.interaction.pinned ||
        state.interaction.hovered ||
        state.interaction.pressed ||
        state.interaction.focusWithin ||
        state.interaction.dragging ||
        state.interaction.activeControl ||
        isActivityProtectedPanel(primary)
      ) {
        return state;
      }
      if (primary?.type === 'MEDIA' && (primary.payload as MediaActivityPayload).media.is_playing) {
        return state;
      }
      return reduceIslandController(state, { type: 'COLLAPSE', suppressHoverMs: 0 }, now);
    }

    case 'POINTER_DOWN': {
      // Pressing cancels any pending collapse immediately.
      if (state.interaction.pressed && !state.interaction.collapsePending) {
        return state;
      }
      return bumpEpoch({
        ...state,
        interaction: {
          ...state.interaction,
          pressed: true,
          collapsePending: false,
        },
        lastTransitionReason: 'Pointer down (cancelled pending collapse)',
      });
    }

    case 'POINTER_UP': {
      if (!state.interaction.pressed) return state;
      return bumpEpoch({
        ...state,
        interaction: {
          ...state.interaction,
          pressed: false,
        },
        lastTransitionReason: 'Pointer up',
      });
    }

    case 'CLICK': {
      // Clicking during a pending collapse MUST cancel that collapse!
      // Clicking MINIMAL or COMPACT opens EXPANDED representing the active/highest-priority Activity.
      // Clicking an already EXPANDED Island MUST NOT unexpectedly close it.
      const primary = state.primaryActivityId ? state.activities[state.primaryActivityId] : null;
      const requestedView = event.targetView;
      const resolvedView =
        requestedView && requestedView !== 'quick'
          ? requestedView
          : state.presentation === 'EXPANDED'
          ? state.activeExpandedView
          : defaultExpandedViewForActivity(primary, state.policy.defaultExpandedView);

      let nextState: IslandControllerSnapshot = {
        ...state,
        presentation: 'EXPANDED',
        activeExpandedView: resolvedView,
        pendingBackendCollapseUntilMs: 0,
        interaction: {
          ...state.interaction,
          hoverPending: false,
          collapsePending: false,
          expansionReason: 'click',
        },
      };

      // If primary exists, mark its preferredPresentation as EXPANDED when user explicitly clicked to open it
      if (primary && !isTerminalActivityStatus(primary.status)) {
        nextState = {
          ...nextState,
          activities: {
            ...nextState.activities,
            [primary.id]: {
              ...primary,
              preferredPresentation: 'EXPANDED',
              updatedAtMs: now,
            },
          },
        };
      }

      return bumpEpoch({
        ...nextState,
        backendMode: deriveBackendMode(nextState),
        lastTransitionReason:
          state.presentation === 'EXPANDED'
            ? 'Click on already expanded island kept open'
            : `Click expanded island (${resolvedView})`,
      });
    }

    case 'FOCUS_WITHIN_CHANGE': {
      const nextCollapsePending = event.active ? false : state.interaction.collapsePending;
      if (
        state.interaction.focusWithin === event.active &&
        state.interaction.collapsePending === nextCollapsePending
      ) {
        return state;
      }
      return bumpEpoch({
        ...state,
        interaction: {
          ...state.interaction,
          focusWithin: event.active,
          collapsePending: nextCollapsePending,
        },
        lastTransitionReason: `Focus within: ${event.active}`,
      });
    }

    case 'DRAGGING_CHANGE': {
      const nextCollapsePending = event.active ? false : state.interaction.collapsePending;
      if (
        state.interaction.dragging === event.active &&
        state.interaction.collapsePending === nextCollapsePending
      ) {
        return state;
      }
      return bumpEpoch({
        ...state,
        interaction: {
          ...state.interaction,
          dragging: event.active,
          collapsePending: nextCollapsePending,
        },
        lastTransitionReason: `Dragging: ${event.active}`,
      });
    }

    case 'ACTIVE_CONTROL_CHANGE': {
      const nextCollapsePending = event.active ? false : state.interaction.collapsePending;
      if (
        state.interaction.activeControl === event.active &&
        state.interaction.collapsePending === nextCollapsePending
      ) {
        return state;
      }
      return bumpEpoch({
        ...state,
        interaction: {
          ...state.interaction,
          activeControl: event.active,
          collapsePending: nextCollapsePending,
        },
        lastTransitionReason: `Active control: ${event.active}`,
      });
    }

    case 'SET_PINNED': {
      return bumpEpoch({
        ...state,
        interaction: {
          ...state.interaction,
          pinned: event.pinned,
          collapsePending: event.pinned ? false : state.interaction.collapsePending,
        },
        lastTransitionReason: event.pinned ? 'Island pinned' : 'Island unpinned',
      });
    }

    case 'TOGGLE_PINNED': {
      const nextPinned = !state.interaction.pinned;
      return reduceIslandController(state, { type: 'SET_PINNED', pinned: nextPinned }, now);
    }

    case 'SELECT_EXPANDED_VIEW': {
      const isQuick = event.view === 'quick';
      if (isQuick) {
        return reduceIslandController(
          state,
          { type: 'OPEN_QUICK_CONTROLS', section: 'quick' },
          now
        );
      }
      if (event.view === 'lighting') {
        return reduceIslandController(state, { type: 'OPEN_LIGHTING_STUDIO' }, now);
      }

      // Close temporary Quick Controls / Lighting user panels when switching to another Expanded view
      let reg = getRegistry(state);
      if (reg.activities['quick-controls:active'] && !isTerminalActivityStatus(reg.activities['quick-controls:active'].status)) {
        reg = transitionActivityStatus(reg, 'quick-controls:active', 'DISMISSED', now);
      }
      if (reg.activities['lighting:active'] && !isTerminalActivityStatus(reg.activities['lighting:active'].status)) {
        reg = transitionActivityStatus(reg, 'lighting:active', 'DISMISSED', now);
      }

      if (event.view === 'media' && reg.activities['media:active'] && !isTerminalActivityStatus(reg.activities['media:active'].status)) {
        // Switching back to the Media page must dismiss the Custom hub overlay (USER_PANEL priority 80)
        // and elevate media:active above passive background tasks (e.g. timer/clipboard) so the
        // player reliably takes focus even when playback is paused.
        if (reg.activities['custom:hub'] && !isTerminalActivityStatus(reg.activities['custom:hub'].status)) {
          reg = transitionActivityStatus(reg, 'custom:hub', 'DISMISSED', now);
        }
        const mediaAct = reg.activities['media:active'];
        reg = {
          ...reg,
          activities: {
            ...reg.activities,
            'media:active': {
              ...mediaAct,
              priority: Math.max(mediaAct.priority, ACTIVITY_PRIORITY.USER_PANEL),
              preferredPresentation: 'EXPANDED',
              updatedAtMs: now,
            },
          },
        };
      } else {
        const mediaAct = reg.activities['media:active'];
        if (mediaAct && !isTerminalActivityStatus(mediaAct.status) && mediaAct.preferredPresentation === 'EXPANDED') {
          reg = {
            ...reg,
            activities: {
              ...reg.activities,
              'media:active': {
                ...mediaAct,
                priority: naturalMediaPriority(mediaAct),
                preferredPresentation: 'COMPACT',
                updatedAtMs: now,
              },
            },
          };
        }
        const registered = registerOrUpdateActivity(
          reg,
          {
            id: 'custom:hub',
            type: 'CUSTOM',
            priority: ACTIVITY_PRIORITY.USER_HUB,
            payload: { view: event.view },
            userInitiated: true,
            preferredPresentation: 'EXPANDED',
          },
          now
        );
        reg = registered.registry;
      }

      const reconciled = reconcileActivities(
        {
          ...state,
          activities: reg.activities,
          activityOrder: reg.order,
          presentation: 'EXPANDED',
          activeExpandedView: event.view,
          pendingBackendCollapseUntilMs: 0,
          interaction: {
            ...state.interaction,
            collapsePending: false,
            expansionReason: 'click',
          },
        },
        now,
        `Selected expanded view (${event.view})`
      );
      return bumpEpoch({ ...reconciled, backendMode: deriveBackendMode(reconciled) });
    }

    case 'OPEN_QUICK_CONTROLS': {
      const registered = registerOrUpdateActivity(
        getRegistry(state),
        {
          id: 'quick-controls:active',
          type: 'QUICK_CONTROLS',
          priority: ACTIVITY_PRIORITY.USER_PANEL,
          payload: { section: event.section ?? 'quick' },
          userInitiated: true,
          preferredPresentation: 'EXPANDED',
        },
        now
      );
      const reconciled = reconcileActivities(
        {
          ...state,
          activities: registered.registry.activities,
          activityOrder: registered.registry.order,
          presentation: 'EXPANDED',
          activeExpandedView: 'quick',
          pendingBackendCollapseUntilMs: 0,
          interaction: {
            ...state.interaction,
            collapsePending: false,
            expansionReason: 'click',
          },
        },
        now,
        'Opened Quick Controls view'
      );
      return bumpEpoch({ ...reconciled, backendMode: deriveBackendMode(reconciled) });
    }

    case 'CLOSE_QUICK_CONTROLS': {
      const existing = state.activities['quick-controls:active'];
      if (!existing || isTerminalActivityStatus(existing.status)) {
        return state;
      }
      const nextReg = transitionActivityStatus(
        getRegistry(state),
        'quick-controls:active',
        'DISMISSED',
        now
      );
      const reconciled = reconcileActivities(
        {
          ...state,
          activities: nextReg.activities,
          activityOrder: nextReg.order,
          interaction: {
            ...state.interaction,
            expansionReason: 'none',
          },
        },
        now,
        'Closed Quick Controls'
      );
      // Force restore to resting or restored activity's preferredPresentation
      const restoredPrimary = reconciled.primaryActivityId
        ? reconciled.activities[reconciled.primaryActivityId]
        : null;
      const finalPresentation =
        restoredPrimary?.preferredPresentation === 'EXPANDED'
          ? 'EXPANDED'
          : reconciled.restingPresentation;
      const finalState: IslandControllerSnapshot = {
        ...reconciled,
        presentation: finalPresentation,
        interaction: {
          ...reconciled.interaction,
          expansionReason: finalPresentation === 'EXPANDED' ? 'click' : 'none',
        },
      };
      return bumpEpoch({ ...finalState, backendMode: deriveBackendMode(finalState) });
    }

    case 'OPEN_LIGHTING_STUDIO': {
      const registered = registerOrUpdateActivity(
        getRegistry(state),
        {
          id: 'lighting:active',
          type: 'LIGHTING',
          priority: ACTIVITY_PRIORITY.USER_PANEL,
          payload: {},
          userInitiated: true,
          preferredPresentation: 'EXPANDED',
        },
        now
      );
      const reconciled = reconcileActivities(
        {
          ...state,
          activities: registered.registry.activities,
          activityOrder: registered.registry.order,
          presentation: 'EXPANDED',
          activeExpandedView: 'lighting',
          pendingBackendCollapseUntilMs: 0,
          interaction: {
            ...state.interaction,
            collapsePending: false,
            expansionReason: 'click',
          },
        },
        now,
        'Opened Lighting Studio'
      );
      return bumpEpoch({ ...reconciled, backendMode: deriveBackendMode(reconciled) });
    }

    case 'CLOSE_LIGHTING_STUDIO': {
      const existing = state.activities['lighting:active'];
      if (!existing || isTerminalActivityStatus(existing.status)) return state;
      const nextReg = transitionActivityStatus(
        getRegistry(state),
        'lighting:active',
        'DISMISSED',
        now
      );
      const reconciled = reconcileActivities(
        {
          ...state,
          activities: nextReg.activities,
          activityOrder: nextReg.order,
          interaction: {
            ...state.interaction,
            expansionReason: 'none',
          },
        },
        now,
        'Closed Lighting Studio'
      );
      const restoredPrimary = reconciled.primaryActivityId
        ? reconciled.activities[reconciled.primaryActivityId]
        : null;
      const finalPresentation =
        restoredPrimary?.preferredPresentation === 'EXPANDED'
          ? 'EXPANDED'
          : reconciled.restingPresentation;
      const finalState: IslandControllerSnapshot = {
        ...reconciled,
        presentation: finalPresentation,
        interaction: {
          ...reconciled.interaction,
          expansionReason: finalPresentation === 'EXPANDED' ? 'click' : 'none',
        },
      };
      return bumpEpoch({ ...finalState, backendMode: deriveBackendMode(finalState) });
    }

    case 'COLLAPSE': {
      let reg = getRegistry(state);
      // Dismiss transient user-initiated panels on explicit collapse so resting state returns cleanly
      for (const transientId of ['quick-controls:active', 'lighting:active', 'custom:hub']) {
        const act = reg.activities[transientId];
        if (act && !isTerminalActivityStatus(act.status)) {
          reg = transitionActivityStatus(reg, transientId, 'DISMISSED', now);
        }
      }
      // Reset media preferredPresentation & natural priority back to COMPACT when collapsed
      const mediaAct = reg.activities['media:active'];
      if (mediaAct && !isTerminalActivityStatus(mediaAct.status)) {
        reg = {
          ...reg,
          activities: {
            ...reg.activities,
            'media:active': {
              ...mediaAct,
              priority: naturalMediaPriority(mediaAct),
              preferredPresentation: 'COMPACT',
            },
          },
        };
      }

      const suppressMs = event.suppressHoverMs ?? POST_COLLAPSE_HOVER_SUPPRESS_MS;
      const expectBackendCompactAck =
        state.presentation === 'EXPANDED' &&
        (state.backendMode === 'expanded' || state.backendMode === 'interactive');
      const base = reconcileActivities(
        {
          ...state,
          activities: reg.activities,
          activityOrder: reg.order,
          overlayStack: [],
          pendingBackendCollapseUntilMs: expectBackendCompactAck ? now + 1000 : 0,
          interaction: {
            ...state.interaction,
            hovered: false,
            pressed: false,
            focusWithin: false,
            activeControl: false,
            hoverPending: false,
            collapsePending: false,
            pinned: false,
            expansionReason: 'none',
            suppressHoverUntilMs: suppressMs > 0 ? now + suppressMs : state.interaction.suppressHoverUntilMs,
          },
        },
        now,
        'Collapsed island'
      );
      const finalState: IslandControllerSnapshot = {
        ...base,
        presentation: base.restingPresentation,
      };
      return bumpEpoch({ ...finalState, backendMode: deriveBackendMode(finalState) });
    }

    case 'ESCAPE': {
      const primary = state.primaryActivityId ? state.activities[state.primaryActivityId] : null;
      if (primary?.type === 'QUICK_CONTROLS') {
        return reduceIslandController(state, { type: 'CLOSE_QUICK_CONTROLS' }, now);
      }
      if (primary?.type === 'LIGHTING') {
        return reduceIslandController(state, { type: 'CLOSE_LIGHTING_STUDIO' }, now);
      }
      if (primary?.type === 'NOTIFICATION') {
        return reduceIslandController(state, { type: 'DISMISS_NOTIFICATION', id: null }, now);
      }
      if (state.presentation !== state.restingPresentation || state.interaction.pinned) {
        return reduceIslandController(state, { type: 'COLLAPSE' }, now);
      }
      return state;
    }

    case 'OUTSIDE_CLICK': {
      // Pinned island must remain open on passive outside clicks.
      if (state.interaction.pinned) {
        return state;
      }
      if (state.presentation === state.restingPresentation) {
        return state;
      }
      return reduceIslandController(state, { type: 'COLLAPSE' }, now);
    }

    case 'WINDOW_BLUR': {
      if (event.pointerStillInside) {
        return bumpEpoch({
          ...state,
          interaction: {
            ...state.interaction,
            pressed: false,
            focusWithin: false,
            activeControl: false,
          },
          lastTransitionReason: 'Window blur (pointer still inside)',
        });
      }
      const next: IslandControllerSnapshot = {
        ...state,
        interaction: {
          ...state.interaction,
          hovered: false,
          pressed: false,
          focusWithin: false,
          activeControl: false,
          hoverPending: false,
          collapsePending: false,
        },
      };
      const blurPrimary = next.primaryActivityId ? next.activities[next.primaryActivityId] : null;
      if (
        !next.interaction.pinned &&
        (next.interaction.expansionReason === 'hover' ||
          (next.interaction.expansionReason === 'click' && blurPrimary?.type !== 'NOTIFICATION'))
      ) {
        return reduceIslandController(next, { type: 'COLLAPSE', suppressHoverMs: 0 }, now);
      }
      return bumpEpoch({ ...next, lastTransitionReason: 'Window blur cleared transient interaction' });
    }

    case 'DOCUMENT_HIDDEN': {
      const next: IslandControllerSnapshot = {
        ...state,
        interaction: {
          ...state.interaction,
          hovered: false,
          pressed: false,
          focusWithin: false,
          activeControl: false,
          hoverPending: false,
          collapsePending: false,
        },
      };
      const hiddenPrimary = next.primaryActivityId ? next.activities[next.primaryActivityId] : null;
      if (
        !next.interaction.pinned &&
        (next.interaction.expansionReason === 'hover' ||
          (next.interaction.expansionReason === 'click' && hiddenPrimary?.type !== 'NOTIFICATION'))
      ) {
        return reduceIslandController(next, { type: 'COLLAPSE', suppressHoverMs: 0 }, now);
      }
      return bumpEpoch({ ...next, lastTransitionReason: 'Document hidden' });
    }

    case 'REGISTER_ACTIVITY': {
      const registered = registerOrUpdateActivity(getRegistry(state), event.activity, now);
      const reconciled = reconcileActivities(
        {
          ...state,
          activities: registered.registry.activities,
          activityOrder: registered.registry.order,
        },
        now,
        `Registered ${event.activity.type}`
      );
      return bumpEpoch({ ...reconciled, backendMode: deriveBackendMode(reconciled) });
    }

    case 'COMPLETE_ACTIVITY': {
      const existing = state.activities[event.id];
      if (!existing || isTerminalActivityStatus(existing.status)) return state;
      const nextReg = transitionActivityStatus(getRegistry(state), event.id, 'COMPLETED', now);
      const reconciled = reconcileActivities(
        {
          ...state,
          activities: nextReg.activities,
          activityOrder: nextReg.order,
        },
        now,
        `Completed ${event.id}`
      );
      return bumpEpoch({ ...reconciled, backendMode: deriveBackendMode(reconciled) });
    }

    case 'DISMISS_ACTIVITY': {
      const existing = state.activities[event.id];
      if (!existing || isTerminalActivityStatus(existing.status)) return state;
      const nextReg = transitionActivityStatus(getRegistry(state), event.id, 'DISMISSED', now);
      const reconciled = reconcileActivities(
        {
          ...state,
          activities: nextReg.activities,
          activityOrder: nextReg.order,
        },
        now,
        `Dismissed ${event.id}`
      );
      return bumpEpoch({ ...reconciled, backendMode: deriveBackendMode(reconciled) });
    }

    case 'PUSH_NOTIFICATION': {
      const urgency = event.urgency ?? urgencyFromSeverity(event.notification.severity);
      const groupKey =
        event.groupKey ??
        `${(event.notification.app_name || 'system').trim().toLowerCase()}:${urgency}`;
      const ttlMs = event.ttlMs ?? state.policy.notificationDurationMs;
      const item = {
        id: event.notification.id,
        title: event.notification.title,
        body: event.notification.body,
        appName: event.notification.app_name,
        severity: event.notification.severity,
        timestamp: event.notification.timestamp,
      };
      const payload: NotificationActivityPayload = {
        latest: item,
        items: [item],
        count: 1,
        groupKey,
      };
      const registered = registerOrUpdateActivity(
        getRegistry(state),
        {
          id: `notif:${groupKey}`,
          type: 'NOTIFICATION',
          payload,
          urgency,
          groupKey,
          ttlMs,
          preferredPresentation: 'EXPANDED',
        },
        now
      );
      const reconciled = reconcileActivities(
        {
          ...state,
          activities: registered.registry.activities,
          activityOrder: registered.registry.order,
        },
        now,
        `Notification pushed (${urgency})`
      );
      return bumpEpoch({ ...reconciled, backendMode: deriveBackendMode(reconciled) });
    }

    case 'DISMISS_NOTIFICATION': {
      let reg = getRegistry(state);
      const dismissedSet = new Set(state.dismissedBackendNotifIds ?? []);

      if (event.id) {
        // Match either exact activity ID, or individual item inside a grouped notification.
        const direct = reg.activities[event.id];
        if (direct && direct.type === 'NOTIFICATION') {
          const p = direct.payload as NotificationActivityPayload;
          for (const item of p.items) dismissedSet.add(item.id);
          reg = transitionActivityStatus(reg, event.id, 'DISMISSED', now);
        } else {
          dismissedSet.add(event.id);
          for (const act of Object.values(reg.activities)) {
            if (act.type !== 'NOTIFICATION' || isTerminalActivityStatus(act.status)) continue;
            const p = act.payload as NotificationActivityPayload;
            if (p.latest.id === event.id || p.items.some((i) => i.id === event.id)) {
              const remaining = p.items.filter((i) => i.id !== event.id);
              if (remaining.length > 0) {
                const nextLatest = remaining[remaining.length - 1];
                reg = {
                  ...reg,
                  activities: {
                    ...reg.activities,
                    [act.id]: {
                      ...act,
                      groupCount: remaining.length,
                      payload: {
                        ...p,
                        latest: nextLatest,
                        items: remaining,
                        count: remaining.length,
                      },
                      updatedAtMs: now,
                    },
                  },
                };
              } else {
                reg = transitionActivityStatus(reg, act.id, 'DISMISSED', now);
              }
            }
          }
        }
      } else {
        // Dismiss primary notification (or highest-priority active/pending notification).
        const primary = state.primaryActivityId ? reg.activities[state.primaryActivityId] : null;
        if (primary && primary.type === 'NOTIFICATION') {
          const p = primary.payload as NotificationActivityPayload;
          for (const item of p.items) dismissedSet.add(item.id);
          reg = transitionActivityStatus(reg, primary.id, 'DISMISSED', now);
        } else {
          const anyNotif = Object.values(reg.activities)
            .filter((a) => a.type === 'NOTIFICATION' && !isTerminalActivityStatus(a.status))
            .sort((a, b) => b.priority - a.priority || b.updatedAtMs - a.updatedAtMs)[0];
          if (anyNotif) {
            const p = anyNotif.payload as NotificationActivityPayload;
            for (const item of p.items) dismissedSet.add(item.id);
            reg = transitionActivityStatus(reg, anyNotif.id, 'DISMISSED', now);
          }
        }
      }

      const reconciled = reconcileActivities(
        {
          ...state,
          activities: reg.activities,
          activityOrder: reg.order,
          dismissedBackendNotifIds: Array.from(dismissedSet).slice(-32),
        },
        now,
        'Notification dismissed'
      );
      return bumpEpoch({ ...reconciled, backendMode: deriveBackendMode(reconciled) });
    }

    case 'EXPIRATION_TICK': {
      const reconciled = reconcileActivities(state, now, 'Expiration tick');
      return bumpEpoch({ ...reconciled, backendMode: deriveBackendMode(reconciled) });
    }

    case 'ACTIVATE_SECONDARY': {
      const act = state.activities[event.id];
      if (!act || isTerminalActivityStatus(act.status)) return state;
      const view = defaultExpandedViewForActivity(act, state.policy.defaultExpandedView);
      const nextReg: ActivityRegistryState = {
        ...getRegistry(state),
        activities: {
          ...state.activities,
          [act.id]: {
            ...act,
            priority: Math.max(act.priority, ACTIVITY_PRIORITY.USER_PANEL),
            userInitiated: act.type === 'CUSTOM' || act.type === 'LIGHTING' || act.type === 'QUICK_CONTROLS',
            preferredPresentation: 'EXPANDED',
            updatedAtMs: now,
          },
        },
      };
      const reconciled = reconcileActivities(
        {
          ...state,
          activities: nextReg.activities,
          activityOrder: nextReg.order,
          presentation: 'EXPANDED',
          activeExpandedView: view,
          interaction: {
            ...state.interaction,
            collapsePending: false,
            expansionReason: 'click',
          },
        },
        now,
        `Activated secondary (${act.id})`
      );
      return bumpEpoch({ ...reconciled, backendMode: deriveBackendMode(reconciled) });
    }

    case 'SYNC_BACKEND_STATE': {
      const nextPolicy = event.config ? policyFromConfig(event.config) : state.policy;
      const nextAppearance = event.config?.appearance_mode ?? state.appearanceMode;
      let reg = getRegistry(state);

      // 1) Media activity sync (preserve active media even when suspended by an overlay)
      if (event.media.has_session) {
        const prevMedia = reg.activities['media:active'];
        const prevPreferred =
          prevMedia && !isTerminalActivityStatus(prevMedia.status)
            ? prevMedia.preferredPresentation
            : undefined;
        const input = mapMediaSessionToActivity(
          event.media,
          event.contentType,
          Boolean(event.pinnedSession),
          Boolean(event.pinnedUnavailable),
          Boolean(event.hasUpcomingQueue)
        );
        if (prevPreferred === 'EXPANDED') {
          input.preferredPresentation = 'EXPANDED';
          if (state.activeExpandedView === 'media' && prevMedia) {
            input.priority = Math.max(input.priority ?? 0, prevMedia.priority);
          }
        }
        reg = registerOrUpdateActivity(reg, input, now).registry;
      } else if (reg.activities['media:active'] && !isTerminalActivityStatus(reg.activities['media:active'].status)) {
        reg = removeActivity(reg, 'media:active');
      }

      // 2) Timer activity sync -> SYSTEM_TASK
      if (event.timerOnIsland !== false && event.timer) {
        const isAlert = event.timer.status === 'COMPLETED';
        reg = registerOrUpdateActivity(
          reg,
          {
            id: 'system-task:timer',
            type: 'SYSTEM_TASK',
            priority: isAlert ? ACTIVITY_PRIORITY.TIMER_ALERT : ACTIVITY_PRIORITY.SYSTEM_TASK,
            urgency: isAlert ? 'high' : 'normal',
            payload: {
              taskKind: event.timer.kind,
              label: event.timer.kind === 'countdown' ? 'Timer' : 'Stopwatch',
              timer: event.timer,
            },
            preferredPresentation: 'COMPACT',
          },
          now
        ).registry;
      } else if (reg.activities['system-task:timer']) {
        reg = removeActivity(reg, 'system-task:timer');
      }

      // 3) Notification sync from backend (without overwriting dismissed/expired or grouping)
      const incomingNotifs: IslandNotification[] = [];
      if (event.activeNotification) incomingNotifs.push(event.activeNotification);
      if (event.notificationQueue) {
        for (const qn of event.notificationQueue) {
          if (!incomingNotifs.some((x) => x.id === qn.id)) incomingNotifs.push(qn);
        }
      }

      // Prune pending-dismiss IDs once backend sync no longer includes them; skip any ID still awaiting IPC confirmation.
      const incomingNotifIds = new Set(incomingNotifs.map((n) => n.id));
      const pendingDismissIds = (state.dismissedBackendNotifIds ?? []).filter((id) =>
        incomingNotifIds.has(id)
      );
      const pendingDismissSet = new Set(pendingDismissIds);
      const visibleIncomingNotifs = incomingNotifs.filter((n) => !pendingDismissSet.has(n.id));
      const visibleIncomingIds = new Set(visibleIncomingNotifs.map((n) => n.id));

      // Remove backend notification activities whose backend notification is no longer present
      for (const act of Object.values(reg.activities)) {
        if (act.type === 'NOTIFICATION' && act.id.startsWith('notif-backend:')) {
          const p = act.payload as NotificationActivityPayload;
          if (!visibleIncomingIds.has(p.latest.id) && !isTerminalActivityStatus(act.status)) {
            reg = transitionActivityStatus(reg, act.id, 'DISMISSED', now);
          }
        }
      }

      for (const n of visibleIncomingNotifs) {
        const urgency = urgencyFromSeverity(n.severity);
        const appIdentity = (n.application_id || n.app_name || 'system').trim().toLowerCase();
        const groupKey = `${appIdentity}:${urgency}`;
        const actId = `notif-backend:${groupKey}`;
        const existing = reg.activities[actId];
        const existingItemIncluded =
          existing &&
          !isTerminalActivityStatus(existing.status) &&
          (existing.payload as NotificationActivityPayload).items.some((i) => i.id === n.id);
        if (existingItemIncluded) continue;

        const item = {
          id: n.id,
          title: n.title,
          body: n.body,
          appName: n.app_name,
          severity: n.severity,
          timestamp: n.timestamp,
        };
        reg = registerOrUpdateActivity(
          reg,
          {
            id: actId,
            type: 'NOTIFICATION',
            urgency,
            groupKey,
            ttlMs: nextPolicy.notificationDurationMs,
            preferredPresentation: 'EXPANDED',
            payload: {
              latest: item,
              items: [item],
              count: 1,
              groupKey,
            },
          },
          now
        ).registry;
      }

      // 4) Explicit backend mode synchronization when backend explicitly changed mode (e.g. tray/hotkey/preview)
      let nextPresentation = state.presentation;
      let nextExpandedView = state.activeExpandedView;
      let nextReason = state.interaction.expansionReason;

      const suppressStaleExpanded = (state.pendingBackendCollapseUntilMs ?? 0) > now;
      const isIncomingExpandedMode =
        event.backendMode === 'expanded' || event.backendMode === 'interactive';
      const nextPendingCollapseUntilMs = isIncomingExpandedMode
        ? suppressStaleExpanded
          ? state.pendingBackendCollapseUntilMs ?? 0
          : 0
        : 0;
      const effectiveBackendMode =
        suppressStaleExpanded && isIncomingExpandedMode ? state.backendMode : event.backendMode;

      const backendModeChanged = effectiveBackendMode !== state.backendMode;
      if (backendModeChanged) {
        if (effectiveBackendMode === 'expanded' || effectiveBackendMode === 'interactive') {
          nextPresentation = 'EXPANDED';
          // Preserve 'hover' reason if already hover-expanded so leaving still collapses naturally.
          if (!(state.presentation === 'EXPANDED' && state.interaction.expansionReason === 'hover')) {
            nextReason = 'click';
          }
          if (nextExpandedView === 'quick') nextExpandedView = nextPolicy.defaultExpandedView;
        } else if (effectiveBackendMode === 'system_status') {
          nextPresentation = 'COMPACT';
        } else if (effectiveBackendMode === 'compact') {
          // Only collapse frontend EXPANDED if not pinned and not actively interacting
          const primary = state.primaryActivityId ? reg.activities[state.primaryActivityId] : null;
          if (!state.interaction.pinned && !isUserInteracting(state.interaction, primary, state.presentation)) {
            nextPresentation = 'MINIMAL';
            nextReason = 'none';
          }
        }
      }

      const reconciled = reconcileActivities(
        {
          ...state,
          appearanceMode: nextAppearance,
          policy: nextPolicy,
          activities: reg.activities,
          activityOrder: reg.order,
          presentation: nextPresentation,
          activeExpandedView: nextExpandedView,
          backendMode: effectiveBackendMode,
          dismissedBackendNotifIds: pendingDismissIds,
          pendingBackendCollapseUntilMs: nextPendingCollapseUntilMs,
          interaction: {
            ...state.interaction,
            expansionReason: nextReason,
          },
        },
        now,
        'Synced backend state'
      );
      const interactionChanged =
        reconciled.presentation !== state.presentation ||
        reconciled.primaryActivityId !== state.primaryActivityId ||
        reconciled.interaction.expansionReason !== state.interaction.expansionReason;
      return bumpEpoch(reconciled, interactionChanged);
    }
  }
}

export interface IslandTimerScheduler {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const defaultScheduler: IslandTimerScheduler = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Central Island Controller coordinating Presentation, Activity Lifecycle, Interaction State,
 * Priority Resolution, and all hover/collapse/expiration timers in a single deterministic owner.
 */
export class IslandController {
  private snapshot: IslandControllerSnapshot;
  private readonly scheduler: IslandTimerScheduler;
  private readonly listeners = new Set<(snap: IslandControllerSnapshot) => void>();

  private hoverActivateHandle: unknown = null;
  private hoverTimerInteractionEpoch: number | null = null;
  private hoverTimerDelayMs = 0;
  private collapseHandle: unknown = null;
  private collapseTimerInteractionEpoch: number | null = null;
  private collapseTimerDelayMs = 0;
  private idleCollapseHandle: unknown = null;
  private idleTimerInteractionEpoch: number | null = null;
  private idleTimerDelayMs = 0;
  private expirationHandle: unknown = null;
  private expirationGeneration = 0;
  private disposed = false;

  constructor(
    config?: Partial<DynamicIslandConfig> | null,
    scheduler: IslandTimerScheduler = defaultScheduler
  ) {
    this.scheduler = scheduler;
    this.snapshot = createInitialIslandControllerState(config, scheduler.now());
  }

  get state(): IslandControllerSnapshot {
    return this.snapshot;
  }

  get epoch(): number {
    return this.snapshot.epoch;
  }

  get interactionEpoch(): number {
    return this.snapshot.interactionEpoch;
  }

  subscribe(listener: (snap: IslandControllerSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispatch(event: IslandControllerEvent): IslandControllerSnapshot {
    if (this.disposed) return this.snapshot;
    const now = this.scheduler.now();
    const prev = this.snapshot;
    const next = reduceIslandController(prev, event, now);
    if (next !== prev) {
      this.snapshot = next;
      this.reconcileTimers(now);
      for (const fn of [...this.listeners]) {
        fn(next);
      }
    } else {
      this.reconcileTimers(now);
    }
    return this.snapshot;
  }

  /**
   * Returns true if an async callback started at `capturedEpoch` is still valid.
   * Obsolete async cursor/IPC checks MUST call this before dispatching any side-effect.
   */
  isEpochCurrent(capturedEpoch: number): boolean {
    return this.snapshot.epoch === capturedEpoch;
  }

  /**
   * Returns true if no user/interaction/visibility/presentation transition has occurred since
   * `capturedInteractionEpoch`. Unlike `isEpochCurrent`, passive backend media/telemetry ticks
   * do not invalidate pending pointer verification callbacks.
   */
  isInteractionEpochCurrent(capturedInteractionEpoch: number): boolean {
    return this.snapshot.interactionEpoch === capturedInteractionEpoch;
  }

  getPrimaryActivity(): IslandActivity | null {
    const id = this.snapshot.primaryActivityId;
    return id ? this.snapshot.activities[id] ?? null : null;
  }

  getSecondaryActivities(): IslandActivity[] {
    return this.snapshot.secondaryActivityIds
      .map((id) => this.snapshot.activities[id])
      .filter((a): a is IslandActivity => Boolean(a && !isTerminalActivityStatus(a.status)));
  }

  dispose(): void {
    this.disposed = true;
    this.expirationGeneration += 1;
    this.clearHoverActivateTimer();
    this.clearCollapseTimer();
    this.clearIdleCollapseTimer();
    this.clearExpirationTimer();
    this.listeners.clear();
  }

  private clearHoverActivateTimer() {
    if (this.hoverActivateHandle !== null) {
      this.scheduler.clearTimeout(this.hoverActivateHandle);
      this.hoverActivateHandle = null;
    }
    this.hoverTimerInteractionEpoch = null;
  }

  private clearCollapseTimer() {
    if (this.collapseHandle !== null) {
      this.scheduler.clearTimeout(this.collapseHandle);
      this.collapseHandle = null;
    }
    this.collapseTimerInteractionEpoch = null;
  }

  private clearIdleCollapseTimer() {
    if (this.idleCollapseHandle !== null) {
      this.scheduler.clearTimeout(this.idleCollapseHandle);
      this.idleCollapseHandle = null;
    }
    this.idleTimerInteractionEpoch = null;
  }

  private clearExpirationTimer() {
    if (this.expirationHandle !== null) {
      this.scheduler.clearTimeout(this.expirationHandle);
      this.expirationHandle = null;
    }
  }

  private reconcileTimers(now: number) {
    const s = this.snapshot;
    const expectedInteractionEpoch = s.interactionEpoch;

    // 1) Hover activation timer (~120 ms). Preserved across passive backend ticks so media/telemetry
    // updates never restart or delay hover activation mid-flight.
    if (!s.interaction.hoverPending) {
      this.clearHoverActivateTimer();
    } else if (
      this.hoverActivateHandle === null ||
      this.hoverTimerInteractionEpoch !== expectedInteractionEpoch ||
      this.hoverTimerDelayMs !== s.policy.hoverActivationDelayMs
    ) {
      this.clearHoverActivateTimer();
      this.hoverTimerInteractionEpoch = expectedInteractionEpoch;
      this.hoverTimerDelayMs = s.policy.hoverActivationDelayMs;
      this.hoverActivateHandle = this.scheduler.setTimeout(() => {
        this.hoverActivateHandle = null;
        this.hoverTimerInteractionEpoch = null;
        if (
          !this.disposed &&
          this.snapshot.interactionEpoch === expectedInteractionEpoch &&
          this.snapshot.interaction.hoverPending
        ) {
          this.dispatch({ type: 'HOVER_ACTIVATE_TIMER_FIRED' });
        }
      }, s.policy.hoverActivationDelayMs);
    }

    // 2) Mouse-leave collapse timer (400 ms). Preserved across passive backend ticks so active media
    // position updates cannot continuously reset or starve mouse-leave collapse.
    if (!s.interaction.collapsePending) {
      this.clearCollapseTimer();
    } else if (
      this.collapseHandle === null ||
      this.collapseTimerInteractionEpoch !== expectedInteractionEpoch ||
      this.collapseTimerDelayMs !== s.policy.mouseLeaveCollapseDelayMs
    ) {
      this.clearCollapseTimer();
      this.collapseTimerInteractionEpoch = expectedInteractionEpoch;
      this.collapseTimerDelayMs = s.policy.mouseLeaveCollapseDelayMs;
      this.collapseHandle = this.scheduler.setTimeout(() => {
        this.collapseHandle = null;
        this.collapseTimerInteractionEpoch = null;
        if (
          !this.disposed &&
          this.snapshot.interactionEpoch === expectedInteractionEpoch &&
          this.snapshot.interaction.collapsePending
        ) {
          this.dispatch({ type: 'COLLAPSE_TIMER_FIRED' });
        }
      }, s.policy.mouseLeaveCollapseDelayMs);
    }

    // 3) Idle auto-collapse timer for click-expanded non-pinned, non-interacting states
    const primary = this.getPrimaryActivity();
    const playingMedia =
      primary?.type === 'MEDIA' && (primary.payload as MediaActivityPayload).media.is_playing;
    const shouldArmIdleCollapse =
      s.presentation === 'EXPANDED' &&
      !s.interaction.pinned &&
      !s.interaction.hovered &&
      !s.interaction.pressed &&
      !s.interaction.focusWithin &&
      !s.interaction.dragging &&
      !s.interaction.activeControl &&
      !s.interaction.collapsePending &&
      !isActivityProtectedPanel(primary) &&
      primary?.type !== 'NOTIFICATION' &&
      !playingMedia &&
      s.policy.autoCollapseMs > 0;

    if (!shouldArmIdleCollapse) {
      this.clearIdleCollapseTimer();
    } else if (
      this.idleCollapseHandle === null ||
      this.idleTimerInteractionEpoch !== expectedInteractionEpoch ||
      this.idleTimerDelayMs !== s.policy.autoCollapseMs
    ) {
      this.clearIdleCollapseTimer();
      this.idleTimerInteractionEpoch = expectedInteractionEpoch;
      this.idleTimerDelayMs = s.policy.autoCollapseMs;
      this.idleCollapseHandle = this.scheduler.setTimeout(() => {
        this.idleCollapseHandle = null;
        this.idleTimerInteractionEpoch = null;
        if (!this.disposed && this.snapshot.interactionEpoch === expectedInteractionEpoch) {
          this.dispatch({ type: 'IDLE_COLLAPSE_TIMER_FIRED' });
        }
      }, s.policy.autoCollapseMs);
    }

    // 4) Single earliest activity expiration timer (no polling!)
    this.clearExpirationTimer();
    const expGen = ++this.expirationGeneration;
    let earliestDeadline: number | null = null;
    for (const id of s.activityOrder) {
      const act = s.activities[id];
      if (!act || isTerminalActivityStatus(act.status) || act.expiresAtMs === null) continue;
      if (earliestDeadline === null || act.expiresAtMs < earliestDeadline) {
        earliestDeadline = act.expiresAtMs;
      }
    }
    if (earliestDeadline !== null) {
      const delay = Math.max(0, earliestDeadline - now);
      this.expirationHandle = this.scheduler.setTimeout(() => {
        this.expirationHandle = null;
        if (!this.disposed && this.expirationGeneration === expGen) {
          this.dispatch({ type: 'EXPIRATION_TICK' });
        }
      }, delay);
    }
  }
}

export function resolveVisualSilhouetteForController(
  snapshot: Pick<
    IslandControllerSnapshot,
    'appearanceMode' | 'presentation' | 'primaryActivityId' | 'activities' | 'activeExpandedView'
  >
): 'notch' | 'dynamic_island' {
  if (snapshot.appearanceMode === 'notch') return 'notch';
  if (snapshot.appearanceMode === 'dynamic_island') return 'dynamic_island';

  const primary = snapshot.primaryActivityId
    ? snapshot.activities[snapshot.primaryActivityId]
    : null;
  if (!primary || isTerminalActivityStatus(primary.status)) {
    return 'notch';
  }
  if (primary.type === 'QUICK_CONTROLS') {
    return 'notch';
  }
  if (primary.type === 'CUSTOM' && snapshot.activeExpandedView === 'widgets') {
    return 'notch';
  }
  return 'dynamic_island';
}

