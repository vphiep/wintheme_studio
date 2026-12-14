import {
  isTerminalActivityStatus,
  type ActivityRegistrationInput,
  type ActivityUrgency,
  type InteractionState,
  type IslandActivity,
  type IslandActivityPayload,
  type IslandActivityType,
  type IslandPolicyConfig,
  type NotificationActivityItem,
  type NotificationActivityPayload,
  type PresentationState,
  type PriorityResolutionResult,
} from './islandTypes.ts';

export const ACTIVITY_PRIORITY = {
  CRITICAL_ALERT: 100,
  USER_PANEL: 80,
  TIMER_ALERT: 75,
  NOTIFICATION: 70,
  USER_HUB: 65,
  MEDIA_PINNED: 60,
  MEDIA_PLAYING: 50,
  SYSTEM_TASK: 40,
  CLIPBOARD: 35,
  MEDIA_PAUSED: 30,
  DOWNLOAD: 25,
  CUSTOM_PASSIVE: 10,
} as const;

export function defaultPriorityForActivity(
  type: IslandActivityType,
  urgency: ActivityUrgency = 'normal',
  userInitiated = false
): number {
  if (urgency === 'critical') return ACTIVITY_PRIORITY.CRITICAL_ALERT;
  switch (type) {
    case 'NOTIFICATION':
      return urgency === 'high' ? ACTIVITY_PRIORITY.NOTIFICATION + 4 : ACTIVITY_PRIORITY.NOTIFICATION;
    case 'QUICK_CONTROLS':
    case 'LIGHTING':
      return ACTIVITY_PRIORITY.USER_PANEL;
    case 'CUSTOM':
      return userInitiated ? ACTIVITY_PRIORITY.USER_HUB : ACTIVITY_PRIORITY.CUSTOM_PASSIVE;
    case 'MEDIA':
      return ACTIVITY_PRIORITY.MEDIA_PLAYING;
    case 'SYSTEM_TASK':
      return urgency === 'high' ? ACTIVITY_PRIORITY.TIMER_ALERT : ACTIVITY_PRIORITY.SYSTEM_TASK;
    case 'CLIPBOARD':
      return ACTIVITY_PRIORITY.CLIPBOARD;
    case 'DOWNLOAD':
      return ACTIVITY_PRIORITY.DOWNLOAD;
  }
}

export interface ActivityRegistryState {
  activities: Record<string, IslandActivity>;
  order: string[];
}

export function isActivityProtectedPanel(activity: IslandActivity | null | undefined): boolean {
  if (!activity || isTerminalActivityStatus(activity.status)) return false;
  return (
    activity.userInitiated &&
    (activity.type === 'QUICK_CONTROLS' ||
      activity.type === 'LIGHTING' ||
      activity.type === 'CUSTOM')
  );
}

export function isUserInteracting(
  interaction: InteractionState,
  primary: IslandActivity | null | undefined,
  presentation: PresentationState
): boolean {
  if (
    interaction.pressed ||
    interaction.focusWithin ||
    interaction.dragging ||
    interaction.activeControl
  ) {
    return true;
  }
  if (presentation === 'EXPANDED' && primary && isActivityProtectedPanel(primary)) {
    if (primary.type === 'QUICK_CONTROLS' || primary.type === 'LIGHTING') {
      return true;
    }
    if (interaction.hovered || interaction.pinned) {
      return true;
    }
  }
  return false;
}

function asNotifItem(payload: NotificationActivityPayload): NotificationActivityItem {
  return payload.latest;
}

/**
 * Registers or updates an Activity in the registry.
 * Notifications with matching `groupKey` are coalesced rather than flooding the Island.
 */
export function registerOrUpdateActivity(
  registry: ActivityRegistryState,
  input: ActivityRegistrationInput,
  now: number
): { registry: ActivityRegistryState; id: string } {
  const urgency: ActivityUrgency = input.urgency ?? 'normal';
  const userInitiated = Boolean(input.userInitiated);
  const priority =
    input.priority ?? defaultPriorityForActivity(input.type, urgency, userInitiated);
  const expiresAtMs =
    input.expiresAtMs !== undefined
      ? input.expiresAtMs
      : input.ttlMs != null && input.ttlMs > 0
      ? now + input.ttlMs
      : null;

  // Notification grouping by groupKey among non-terminal notifications
  if (input.type === 'NOTIFICATION' && input.groupKey) {
    const incomingPayload = input.payload as NotificationActivityPayload;
    const existingGroupEntry = Object.values(registry.activities).find(
      (a) =>
        a.type === 'NOTIFICATION' &&
        !isTerminalActivityStatus(a.status) &&
        a.groupKey === input.groupKey
    );

    if (existingGroupEntry) {
      const prevPayload = existingGroupEntry.payload as NotificationActivityPayload;
      const incomingItem = asNotifItem(incomingPayload);
      const alreadyIncluded = prevPayload.items.some((item) => item.id === incomingItem.id);
      const nextItems = alreadyIncluded
        ? prevPayload.items
        : [...prevPayload.items.slice(-9), incomingItem];
      const nextCount = alreadyIncluded ? prevPayload.count : prevPayload.count + 1;

      const updated: IslandActivity<NotificationActivityPayload> = {
        ...existingGroupEntry,
        priority: Math.max(existingGroupEntry.priority, priority),
        urgency: urgency === 'critical' ? 'critical' : existingGroupEntry.urgency,
        status: existingGroupEntry.status === 'SUSPENDED' ? 'ACTIVE' : existingGroupEntry.status,
        groupCount: nextCount,
        payload: {
          latest: incomingItem,
          items: nextItems,
          count: nextCount,
          groupKey: input.groupKey,
        },
        updatedAtMs: now,
        expiresAtMs: expiresAtMs ?? existingGroupEntry.expiresAtMs,
      };
      return {
        id: existingGroupEntry.id,
        registry: {
          activities: { ...registry.activities, [existingGroupEntry.id]: updated },
          order: [...registry.order.filter((id) => id !== existingGroupEntry.id), existingGroupEntry.id],
        },
      };
    }
  }

  const existing = registry.activities[input.id];
  const wasTerminal = existing ? isTerminalActivityStatus(existing.status) : false;

  // If the caller updates the exact same ID while it was already dismissed/expired/completed,
  // only re-activate when payload/update explicitly registers a fresh activation (not a no-op sync).
  const nextStatus =
    existing && !wasTerminal
      ? existing.status
      : input.type === 'NOTIFICATION'
      ? 'PENDING'
      : 'ACTIVE';

  const nextActivity: IslandActivity<IslandActivityPayload> = {
    id: input.id,
    type: input.type,
    priority,
    status: nextStatus,
    payload: input.payload,
    urgency,
    groupKey: input.groupKey,
    groupCount:
      input.type === 'NOTIFICATION'
        ? (input.payload as NotificationActivityPayload).count ?? 1
        : undefined,
    preferCompactIndicator:
      input.preferCompactIndicator ?? (input.type === 'DOWNLOAD'),
    userInitiated,
    preferredPresentation: input.preferredPresentation ?? existing?.preferredPresentation,
    createdAtMs: existing && !wasTerminal ? existing.createdAtMs : now,
    updatedAtMs: now,
    expiresAtMs,
  };

  return {
    id: input.id,
    registry: {
      activities: { ...registry.activities, [input.id]: nextActivity },
      order: [...registry.order.filter((id) => id !== input.id), input.id],
    },
  };
}

export function transitionActivityStatus(
  registry: ActivityRegistryState,
  id: string,
  status: IslandActivity['status'],
  now: number
): ActivityRegistryState {
  const existing = registry.activities[id];
  if (!existing || existing.status === status) return registry;
  return {
    ...registry,
    activities: {
      ...registry.activities,
      [id]: {
        ...existing,
        status,
        updatedAtMs: now,
      },
    },
  };
}

export function removeActivity(registry: ActivityRegistryState, id: string): ActivityRegistryState {
  if (!(id in registry.activities)) return registry;
  const next = { ...registry.activities };
  delete next[id];
  return {
    activities: next,
    order: registry.order.filter((itemId) => itemId !== id),
  };
}

/**
 * Marks any non-terminal activities whose `expiresAtMs <= now` as `'EXPIRED'`.
 * Expired activities are terminal and can never be restored.
 */
export function expireActivities(
  registry: ActivityRegistryState,
  now: number
): { registry: ActivityRegistryState; expiredIds: string[]; nextDeadlineMs: number | null } {
  const expiredIds: string[] = [];
  let nextDeadlineMs: number | null = null;
  let mutated = false;
  const nextActivities: Record<string, IslandActivity> = { ...registry.activities };

  for (const id of registry.order) {
    const act = nextActivities[id];
    if (!act || isTerminalActivityStatus(act.status)) continue;
    if (act.expiresAtMs !== null) {
      if (now >= act.expiresAtMs) {
        nextActivities[id] = {
          ...act,
          status: 'EXPIRED',
          updatedAtMs: now,
        };
        expiredIds.push(id);
        mutated = true;
      } else if (nextDeadlineMs === null || act.expiresAtMs < nextDeadlineMs) {
        nextDeadlineMs = act.expiresAtMs;
      }
    }
  }

  return {
    registry: mutated ? { ...registry, activities: nextActivities } : registry,
    expiredIds,
    nextDeadlineMs,
  };
}

/**
 * Resolves which valid Activity owns the primary surface and which remain as secondary indicators,
 * respecting user interaction protection, critical override policy, overlay suspension, and
 * non-restoration of terminal (completed / expired / dismissed) activities.
 */
export function resolvePriority(
  registry: ActivityRegistryState,
  interaction: InteractionState,
  presentation: PresentationState,
  policy: IslandPolicyConfig,
  currentPrimaryId: string | null,
  overlayStack: string[],
  now: number
): PriorityResolutionResult {
  const validActivities = registry.order
    .map((id) => registry.activities[id])
    .filter((a): a is IslandActivity => {
      if (!a) return false;
      if (isTerminalActivityStatus(a.status)) return false;
      if (a.expiresAtMs !== null && now >= a.expiresAtMs) return false;
      return true;
    });

  if (validActivities.length === 0) {
    return {
      primary: null,
      secondary: [],
      suspendedIds: [],
      deferredNotificationIds: [],
      reason: 'No active activities',
    };
  }

  const currentPrimary =
    currentPrimaryId && validActivities.find((a) => a.id === currentPrimaryId)
      ? validActivities.find((a) => a.id === currentPrimaryId)!
      : null;

  const interactingWithPrimary = isUserInteracting(interaction, currentPrimary, presentation);

  // Separate deferred normal notifications when the user is actively interacting with a panel
  const deferredNotificationIds: string[] = [];
  const eligible: IslandActivity[] = [];

  for (const act of validActivities) {
    if (act.type === 'NOTIFICATION') {
      const isCritical = act.urgency === 'critical' && policy.criticalOverridesInteraction;
      if (!isCritical && interactingWithPrimary && currentPrimary?.id !== act.id) {
        deferredNotificationIds.push(act.id);
        continue;
      }
    }
    eligible.push(act);
  }

  // Among eligible activities, pick the highest priority. Ties break by:
  // 1) non-compact-indicator preferred for primary when competing with passive background indicator
  // 2) userInitiated
  // 3) most recently updated (`updatedAtMs` / order index)
  const orderIndex = new Map<string, number>();
  registry.order.forEach((id, idx) => orderIndex.set(id, idx));

  const sortedPrimaryCandidates = [...eligible].sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (a.preferCompactIndicator !== b.preferCompactIndicator) {
      return a.preferCompactIndicator ? 1 : -1;
    }
    if (a.userInitiated !== b.userInitiated) {
      return a.userInitiated ? -1 : 1;
    }
    if (b.updatedAtMs !== a.updatedAtMs) return b.updatedAtMs - a.updatedAtMs;
    return (orderIndex.get(b.id) ?? 0) - (orderIndex.get(a.id) ?? 0);
  });

  let primary = sortedPrimaryCandidates[0] ?? null;

  // If primary is a background compact-indicator-only activity while another non-compact activity
  // exists, the check above already prefers the non-compact activity when priorities match.
  // If a protected panel is currently primary and user is interacting, don't let a lower-priority
  // or non-critical activity steal it.
  if (
    interactingWithPrimary &&
    currentPrimary &&
    isActivityProtectedPanel(currentPrimary) &&
    primary &&
    primary.id !== currentPrimary.id &&
    !(primary.urgency === 'critical' && policy.criticalOverridesInteraction) &&
    primary.priority <= currentPrimary.priority
  ) {
    primary = currentPrimary;
  }

  // Secondary activities: all valid non-primary activities (including deferred notifications and
  // background downloads) sorted by priority descending.
  const secondary = validActivities
    .filter((a) => !primary || a.id !== primary.id)
    .sort((a, b) => b.priority - a.priority || b.updatedAtMs - a.updatedAtMs);

  const validIdSet = new Set(validActivities.map((a) => a.id));
  const suspendedIds = overlayStack.filter(
    (id) => validIdSet.has(id) && (!primary || id !== primary.id)
  );

  const reason = primary
    ? `Primary=${primary.type}(${primary.id}, p=${primary.priority})`
    : 'No eligible primary activity';

  return {
    primary,
    secondary,
    suspendedIds,
    deferredNotificationIds,
    reason,
  };
}
