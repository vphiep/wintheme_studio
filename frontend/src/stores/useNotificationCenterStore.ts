import { create } from 'zustand';
import { tauriClient } from '../services/tauriClient';
import type {
  NotificationCenterSnapshot,
  NotificationListenerSnapshot,
  NotificationPreferences,
  UnifiedNotification,
} from '../types/liquidGlass';

const DEFAULT_PREFS: NotificationPreferences = {
  privacyHidePreviews: false,
  retentionMaxRecords: 200,
  retentionMaxDays: 14,
  excludedAppIds: [],
};

const INITIAL_LISTENER: NotificationListenerSnapshot = {
  state: 'uninitialized',
  hasPackageIdentity: false,
  permissionGranted: false,
  receivedCount: 0,
  activeWindowsCount: 0,
  preferences: DEFAULT_PREFS,
};

interface NotificationCenterStoreState {
  initialized: boolean;
  loading: boolean;
  notifications: UnifiedNotification[];
  unreadCount: number;
  listener: NotificationListenerSnapshot;
  error: string | null;
  initialize: () => Promise<void>;
  refresh: () => Promise<void>;
  requestAccess: () => Promise<void>;
  startListener: () => Promise<void>;
  stopListener: () => Promise<void>;
  markRead: (id: string, read?: boolean) => Promise<void>;
  markAllRead: () => Promise<void>;
  dismiss: (id: string, removeFromWindows?: boolean) => Promise<void>;
  clearGroup: (groupKey: string) => Promise<void>;
  clearAll: () => Promise<void>;
  openApp: (id: string) => Promise<void>;
  updatePreferences: (prefs: NotificationPreferences) => Promise<void>;
}

let eventsBound = false;

export const useNotificationCenterStore = create<NotificationCenterStoreState>((set, get) => {
  const applySnapshot = (snap: NotificationCenterSnapshot) => {
    set({
      notifications: snap.notifications,
      unreadCount: snap.unreadCount,
      listener: snap.listener,
      initialized: true,
      loading: false,
      error: null,
    });
  };

  return {
    initialized: false,
    loading: false,
    notifications: [],
    unreadCount: 0,
    listener: INITIAL_LISTENER,
    error: null,

    initialize: async () => {
      if (!eventsBound) {
        eventsBound = true;
        void tauriClient.onNotificationCenterChanged((snap) => {
          applySnapshot(snap);
        });
        void tauriClient.onNotificationListenerStatusChanged((listener) => {
          set({ listener });
        });
      }
      if (get().initialized || get().loading) return;
      await get().refresh();
    },

    refresh: async () => {
      set({ loading: true, error: null });
      try {
        const snap = await tauriClient.getNotificationCenterSnapshot();
        applySnapshot(snap);
      } catch (err) {
        set({
          loading: false,
          initialized: true,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },

    requestAccess: async () => {
      try {
        const listener = await tauriClient.requestNotificationAccess();
        set({ listener, error: null });
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      }
    },

    startListener: async () => {
      try {
        const listener = await tauriClient.startNotificationListener();
        set({ listener, error: null });
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      }
    },

    stopListener: async () => {
      try {
        const listener = await tauriClient.stopNotificationListener();
        set({ listener, error: null });
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      }
    },

    markRead: async (id, read = true) => {
      await tauriClient.markNotificationRead(id, read);
    },

    markAllRead: async () => {
      await tauriClient.markAllNotificationsRead();
    },

    dismiss: async (id, removeFromWindows = true) => {
      await tauriClient.dismissNotificationRecord(id, removeFromWindows);
    },

    clearGroup: async (groupKey) => {
      await tauriClient.clearNotificationGroup(groupKey);
    },

    clearAll: async () => {
      await tauriClient.clearAllNotifications();
    },

    openApp: async (id) => {
      try {
        await tauriClient.openNotificationSource(id);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      }
    },

    updatePreferences: async (prefs) => {
      try {
        const saved = await tauriClient.updateNotificationPreferences(prefs);
        set((state) => ({
          listener: { ...state.listener, preferences: saved },
          error: null,
        }));
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  };
});
