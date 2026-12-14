import test from 'node:test';
import assert from 'node:assert/strict';
import type { UnifiedNotification } from '../../../types/liquidGlass.ts';
import {
  describeListenerStatus,
  filterVisibleCenterNotifications,
  groupNotificationsByApp,
} from './notificationCenterHelpers.ts';

function sampleNotif(overrides: Partial<UnifiedNotification> & { id: string }): UnifiedNotification {
  return {
    source: 'windows',
    application: {
      id: 'aumid:discord',
      name: 'Discord',
    },
    title: 'Ping',
    body: 'Hello',
    severity: 'info',
    actions: [{ id: 'dismiss', label: 'Dismiss', kind: 'dismiss' }],
    lifecycle: 'active',
    readState: 'unread',
    receivedAt: '2026-12-13T10:00:00Z',
    updatedAt: '2026-12-13T10:00:00Z',
    groupKey: 'aumid:discord',
    canDismissNative: true,
    ...overrides,
  };
}

test('groupNotificationsByApp groups by canonical identity and separates same-name apps with distinct IDs', () => {
  const n1 = sampleNotif({
    id: 'win:1',
    groupKey: 'exe:c:/apps/notes-a/notes.exe',
    application: { id: 'exe:c:/apps/notes-a/notes.exe', name: 'Notes' },
    updatedAt: '2026-12-13T10:01:00Z',
  });
  const n2 = sampleNotif({
    id: 'win:2',
    groupKey: 'exe:c:/apps/notes-b/notes.exe',
    application: { id: 'exe:c:/apps/notes-b/notes.exe', name: 'Notes' },
    updatedAt: '2026-12-13T10:03:00Z',
  });
  const n3 = sampleNotif({
    id: 'win:3',
    groupKey: 'exe:c:/apps/notes-b/notes.exe',
    application: { id: 'exe:c:/apps/notes-b/notes.exe', name: 'Notes' },
    readState: 'read',
    updatedAt: '2026-12-13T10:02:00Z',
  });

  const groups = groupNotificationsByApp([n1, n2, n3]);
  assert.equal(groups.length, 2);
  // Most recently updated group first
  assert.equal(groups[0].groupKey, 'exe:c:/apps/notes-b/notes.exe');
  assert.equal(groups[0].items.length, 2);
  assert.equal(groups[0].unreadCount, 1);
  assert.equal(groups[0].latest.id, 'win:2');
  assert.equal(groups[1].groupKey, 'exe:c:/apps/notes-a/notes.exe');
});

test('filterVisibleCenterNotifications excludes dismissed notifications and respects unreadOnly', () => {
  const active = sampleNotif({ id: '1', lifecycle: 'active', readState: 'unread' });
  const dismissed = sampleNotif({ id: '2', lifecycle: 'dismissed', readState: 'read' });
  const removedUnread = sampleNotif({ id: '3', lifecycle: 'removed', readState: 'unread' });
  const activeRead = sampleNotif({ id: '4', lifecycle: 'active', readState: 'read' });

  const visibleAll = filterVisibleCenterNotifications([active, dismissed, removedUnread, activeRead], false);
  assert.deepEqual(
    visibleAll.map((n) => n.id),
    ['1', '3', '4'],
  );

  const visibleUnread = filterVisibleCenterNotifications([active, dismissed, removedUnread, activeRead], true);
  assert.deepEqual(
    visibleUnread.map((n) => n.id),
    ['1', '3'],
  );
});

test('describeListenerStatus never marks unpackaged or unpermitted states as connected', () => {
  assert.equal(
    describeListenerStatus({
      state: 'package_identity_required',
      hasPackageIdentity: false,
      permissionGranted: false,
    }).isConnected,
    false,
  );
  assert.equal(
    describeListenerStatus({
      state: 'permission_denied',
      hasPackageIdentity: true,
      permissionGranted: false,
    }).isConnected,
    false,
  );
  assert.equal(
    describeListenerStatus({
      state: 'listening',
      hasPackageIdentity: true,
      permissionGranted: true,
    }).isConnected,
    true,
  );
});
