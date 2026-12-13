import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { listen } from '@tauri-apps/api/event';
import { isTauriRuntime, tauriClient } from '../services/tauriClient';
import { resolveNextUpTrack } from '../media/queueHelpers';
import type {
  PlaybackQueueSnapshot,
  QueueInsertTarget,
  QueueSection,
  QueueTrack,
  SpotifyAuthStatus,
} from '../types/liquidGlass';

const EVENT_QUEUE_CHANGED = 'media:queue-changed';
const MAX_ARTWORK_CACHE = 64;

const artworkMemoryCache = new Map<string, string | null>();
const inflightArtwork = new Map<string, Promise<string | null>>();

function rememberArtwork(key: string, value: string | null) {
  if (artworkMemoryCache.has(key)) artworkMemoryCache.delete(key);
  artworkMemoryCache.set(key, value);
  while (artworkMemoryCache.size > MAX_ARTWORK_CACHE) {
    const oldest = artworkMemoryCache.keys().next().value;
    if (!oldest) break;
    artworkMemoryCache.delete(oldest);
  }
}

interface QueueStoreState {
  queue: PlaybackQueueSnapshot | null;
  initialized: boolean;
  busy: boolean;
  error: string | null;
  init: () => Promise<void>;
  refresh: () => Promise<void>;
  addPaths: (
    paths: string[],
    target: QueueInsertTarget,
    contextLabel?: string | null,
    allowDuplicates?: boolean
  ) => Promise<void>;
  pickAndAdd: (pickFolder: boolean, target: QueueInsertTarget) => Promise<void>;
  playNow: (trackId: string) => Promise<void>;
  remove: (section: QueueSection, trackId: string) => Promise<void>;
  clear: (includeContext?: boolean) => Promise<void>;
  reorder: (section: QueueSection, fromIndex: number, toIndex: number) => Promise<void>;
  transport: (
    action: 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'shuffle' | 'repeat' | 'seek',
    positionSeconds?: number
  ) => Promise<void>;
  refreshAvailability: () => Promise<void>;
  configureSpotifyClient: (clientId: string) => Promise<void>;
  connectSpotify: () => Promise<void>;
  disconnectSpotify: () => Promise<void>;
  refreshExternalQueue: () => Promise<void>;
  spotifyBusy: boolean;
  clearError: () => void;
}

let listenerPromise: Promise<void> | null = null;

function mergeSpotifyStatus(
  queue: PlaybackQueueSnapshot | null,
  status: SpotifyAuthStatus
): PlaybackQueueSnapshot | null {
  return queue ? { ...queue, spotify_status: status } : queue;
}

export const useQueueStore = create<QueueStoreState>((set, get) => ({
  queue: null,
  initialized: false,
  busy: false,
  spotifyBusy: false,
  error: null,

  clearError: () => set({ error: null }),

  init: async () => {
    if (!listenerPromise) {
      listenerPromise = (async () => {
        if (isTauriRuntime()) {
          await listen<PlaybackQueueSnapshot>(EVENT_QUEUE_CHANGED, (ev) => {
            if (ev.payload) {
              set({ queue: ev.payload, initialized: true });
            }
          }).catch(() => undefined);
        }
      })();
    }
    await listenerPromise;
    if (!get().initialized) {
      await get().refresh();
    }
  },

  refresh: async () => {
    try {
      const snap = await tauriClient.getPlaybackQueue();
      set({ queue: snap, initialized: true });
    } catch {
      set({ initialized: true });
    }
  },

  addPaths: async (paths, target, contextLabel, allowDuplicates = false) => {
    if (paths.length === 0) return;
    set({ busy: true, error: null });
    try {
      const snap = await tauriClient.queueAddPaths(paths, target, contextLabel, allowDuplicates);
      set({ queue: snap, busy: false });
    } catch (err) {
      set({
        busy: false,
        error: err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err),
      });
    }
  },

  pickAndAdd: async (pickFolder, target) => {
    try {
      const paths = await tauriClient.pickAudioTargets(pickFolder);
      if (paths.length > 0) {
        await get().addPaths(paths, target);
      }
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err),
      });
    }
  },

  playNow: async (trackId) => {
    set({ error: null });
    try {
      const snap = await tauriClient.queuePlayNow(trackId);
      set({ queue: snap });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err),
      });
    }
  },

  remove: async (section, trackId) => {
    try {
      const snap = await tauriClient.queueRemove(section, trackId);
      set({ queue: snap });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err),
      });
    }
  },

  clear: async (includeContext = false) => {
    try {
      const snap = await tauriClient.queueClear(includeContext);
      set({ queue: snap });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err),
      });
    }
  },

  reorder: async (section, fromIndex, toIndex) => {
    // Optimistic reorder in memory keeps Drag & Drop silky 60fps while persisting in backend.
    const current = get().queue;
    if (current) {
      const listKey = section === 'queue' ? 'next_in_queue' : 'next_from_context';
      const copy = [...current[listKey]];
      if (
        fromIndex >= 0 &&
        fromIndex < copy.length &&
        toIndex >= 0 &&
        toIndex < copy.length &&
        fromIndex !== toIndex
      ) {
        const [moved] = copy.splice(fromIndex, 1);
        copy.splice(toIndex, 0, moved);
        set({ queue: { ...current, [listKey]: copy } });
      }
    }
    try {
      const snap = await tauriClient.queueReorder(section, fromIndex, toIndex);
      set({ queue: snap });
    } catch {
      await get().refresh();
    }
  },

  transport: async (action, positionSeconds) => {
    try {
      const snap = await tauriClient.queueTransport(action, positionSeconds);
      set({ queue: snap });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err),
      });
    }
  },

  refreshAvailability: async () => {
    try {
      const snap = await tauriClient.queueRefreshAvailability();
      set({ queue: snap });
    } catch {
      // ignore
    }
  },

  configureSpotifyClient: async (clientId) => {
    set({ spotifyBusy: true, error: null });
    try {
      const status = await tauriClient.configureSpotifyClient(clientId);
      set((s) => ({
        spotifyBusy: false,
        queue: mergeSpotifyStatus(s.queue, status),
      }));
    } catch (err) {
      set({
        spotifyBusy: false,
        error: err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err),
      });
    }
  },

  connectSpotify: async () => {
    set({ spotifyBusy: true, error: null });
    try {
      const status = await tauriClient.connectSpotifyOAuth();
      set((s) => ({
        spotifyBusy: false,
        queue: mergeSpotifyStatus(s.queue, status),
      }));
      await get().refreshExternalQueue();
    } catch (err) {
      set({
        spotifyBusy: false,
        error: err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err),
      });
    }
  },

  disconnectSpotify: async () => {
    set({ spotifyBusy: true, error: null });
    try {
      const status = await tauriClient.disconnectSpotifyOAuth();
      set((s) => ({
        spotifyBusy: false,
        queue: mergeSpotifyStatus(s.queue, status),
      }));
      await get().refresh();
    } catch (err) {
      set({
        spotifyBusy: false,
        error: err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err),
      });
    }
  },

  refreshExternalQueue: async () => {
    set({ spotifyBusy: true, error: null });
    try {
      const snap = await tauriClient.refreshExternalQueue();
      set({ queue: snap, spotifyBusy: false });
    } catch (err) {
      set({
        spotifyBusy: false,
        error: err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err),
      });
    }
  },
}));

/** Lightweight selector subscribing only to the immediate Up Next item & upcoming count. */
export function useNextUpTrack(): { nextTrack: QueueTrack | null; totalUpcoming: number } {
  const nextTrack = useQueueStore((s) => resolveNextUpTrack(s.queue));
  const totalUpcoming = useQueueStore((s) => s.queue?.total_upcoming ?? 0);
  const init = useQueueStore((s) => s.init);
  useEffect(() => {
    void init();
  }, [init]);
  return { nextTrack, totalUpcoming };
}

/** Lazy LRU-cached track artwork loader: only fetches thumbnails when mounted & visible. */
export function useQueueArtwork(
  track: Pick<QueueTrack, 'id' | 'artwork_key'> | null | undefined,
  enabled = true
): string | null {
  const cacheKey = track?.artwork_key ?? track?.id ?? null;
  const [src, setSrc] = useState<string | null>(() =>
    cacheKey && artworkMemoryCache.has(cacheKey) ? artworkMemoryCache.get(cacheKey) ?? null : null
  );

  useEffect(() => {
    if (!enabled || !track || !cacheKey) {
      setSrc(null);
      return;
    }
    if (artworkMemoryCache.has(cacheKey)) {
      setSrc(artworkMemoryCache.get(cacheKey) ?? null);
      return;
    }

    let cancelled = false;
    let promise = inflightArtwork.get(cacheKey);
    if (!promise) {
      promise = tauriClient
        .getQueueTrackArtwork(track.id)
        .then((res) => {
          rememberArtwork(cacheKey, res);
          return res;
        })
        .catch(() => null)
        .finally(() => {
          inflightArtwork.delete(cacheKey);
        });
      inflightArtwork.set(cacheKey, promise);
    }

    void promise.then((url) => {
      if (!cancelled) setSrc(url);
    });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, track?.id, enabled]);

  return src;
}
