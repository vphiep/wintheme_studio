import type {
  NotificationApplication,
  NotificationListenerSnapshot,
  UnifiedNotification,
} from '../../../types/liquidGlass';

export interface NotificationGroup {
  groupKey: string;
  application: NotificationApplication;
  items: UnifiedNotification[];
  latest: UnifiedNotification;
  unreadCount: number;
}

/**
 * Excludes locally dismissed notifications and optionally filters to unread items
 * while keeping historical `removed` Windows toasts inspectable until dismissed/cleared.
 */
export function filterVisibleCenterNotifications(
  notifications: readonly UnifiedNotification[],
  unreadOnly = false,
): UnifiedNotification[] {
  return notifications.filter((n) => {
    if (n.lifecycle === 'dismissed') return false;
    if (unreadOnly && n.readState !== 'unread') return false;
    return true;
  });
}

/**
 * Groups notifications strictly by normalized `groupKey` (derived from `application.id`),
 * falling back to `"unknown:app"` when missing so distinct apps sharing a display name never merge.
 */
export function groupNotificationsByApp(
  notifications: readonly UnifiedNotification[],
): NotificationGroup[] {
  const byKey = new Map<string, UnifiedNotification[]>();
  for (const n of notifications) {
    const key = (n.groupKey || n.application?.id || 'unknown:app').trim() || 'unknown:app';
    const arr = byKey.get(key);
    if (arr) {
      arr.push(n);
    } else {
      byKey.set(key, [n]);
    }
  }

  const groups: NotificationGroup[] = [];
  for (const [groupKey, rawItems] of byKey.entries()) {
    const items = [...rawItems].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt) || b.receivedAt.localeCompare(a.receivedAt),
    );
    const latest = items[0];
    const unreadCount = items.filter(
      (i) =>
        i.readState === 'unread' &&
        i.lifecycle !== 'dismissed' &&
        i.lifecycle !== 'removed',
    ).length;
    groups.push({
      groupKey,
      application: latest.application ?? {
        id: 'unknown:app',
        name: 'Unknown App',
      },
      items,
      latest,
      unreadCount,
    });
  }

  groups.sort(
    (a, b) =>
      b.latest.updatedAt.localeCompare(a.latest.updatedAt) ||
      b.latest.receivedAt.localeCompare(a.latest.receivedAt),
  );
  return groups;
}

export interface ListenerStatusPresentation {
  isConnected: boolean;
  tone: 'emerald' | 'amber' | 'rose' | 'slate';
  badgeKey: string;
}

/**
 * Produces an honest, explicit UI status descriptor for the Windows Notification Listener.
 * Never returns `isConnected = true` unless permission is granted AND state is `listening`.
 */
export function describeListenerStatus(
  listener: Pick<NotificationListenerSnapshot, 'state' | 'permissionGranted' | 'hasPackageIdentity'>,
): ListenerStatusPresentation {
  if (listener.state === 'listening' && listener.permissionGranted) {
    return { isConnected: true, tone: 'emerald', badgeKey: 'listening' };
  }
  if (listener.state === 'package_identity_required' || !listener.hasPackageIdentity) {
    return { isConnected: false, tone: 'amber', badgeKey: 'packageIdentityRequired' };
  }
  if (listener.state === 'permission_required' || listener.state === 'checking_permission') {
    return { isConnected: false, tone: 'amber', badgeKey: 'permissionRequired' };
  }
  if (listener.state === 'permission_denied') {
    return { isConnected: false, tone: 'rose', badgeKey: 'permissionDenied' };
  }
  if (listener.state === 'error') {
    return { isConnected: false, tone: 'rose', badgeKey: 'error' };
  }
  return { isConnected: false, tone: 'slate', badgeKey: 'stopped' };
}
