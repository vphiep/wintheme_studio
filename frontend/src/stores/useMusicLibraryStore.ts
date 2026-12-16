import { create } from 'zustand';
import { tauriClient } from '../services/tauriClient';
import { newJobId, toImportError } from '../media/musicLibraryHelpers';
import type {
  DetectedResource,
  ImportErrorPayload,
  ImportPreview,
  ImportProgress,
  ImportedPlaylist,
  LibrarySort,
  MusicImportSettings,
  MusicProviderKind,
} from '../types/musicLibrary';

export type ImportStatus = 'idle' | 'detecting' | 'detected' | 'loading' | 'preview' | 'saving' | 'error';

interface ImportFlow {
  status: ImportStatus;
  input: string;
  detected: DetectedResource | null;
  jobId: string | null;
  progress: ImportProgress | null;
  preview: ImportPreview | null;
  error: ImportErrorPayload | null;
  /** Id of the playlist most recently added/updated (for the confirmation toast/highlight). */
  savedPlaylistId: string | null;
}

interface SyncState {
  jobId: string;
  progress: ImportProgress | null;
  error: ImportErrorPayload | null;
}

interface MusicLibraryState {
  flow: ImportFlow;
  playlists: ImportedPlaylist[];
  listLoading: boolean;
  listError: string | null;
  search: string;
  providerFilter: MusicProviderKind | 'all';
  sort: LibrarySort;
  selectedId: string | null;
  settings: MusicImportSettings | null;
  settingsError: string | null;
  spotifyConnecting: boolean;
  sync: Record<string, SyncState>;

  init: () => () => void;
  setInput: (input: string) => void;
  detect: (input: string) => Promise<void>;
  startImport: () => Promise<void>;
  cancelImport: () => Promise<void>;
  confirmImport: () => Promise<void>;
  resetImport: () => void;
  loadPlaylists: () => Promise<void>;
  setSearch: (search: string) => void;
  setProviderFilter: (provider: MusicProviderKind | 'all') => void;
  setSort: (sort: LibrarySort) => void;
  select: (id: string | null) => void;
  deletePlaylist: (id: string) => Promise<void>;
  resyncPlaylist: (playlist: ImportedPlaylist) => Promise<void>;
  cancelResync: (playlistId: string) => Promise<void>;
  loadSettings: () => Promise<void>;
  connectSpotify: () => Promise<void>;
  saveYoutubeKey: (key: string | null) => Promise<boolean>;
  saveSoundcloud: (id: string | null, secret: string | null) => Promise<boolean>;
}

const IDLE_FLOW: ImportFlow = {
  status: 'idle',
  input: '',
  detected: null,
  jobId: null,
  progress: null,
  preview: null,
  error: null,
  savedPlaylistId: null,
};

// Monotonic counters so slow responses for stale input never overwrite newer state.
let detectSeq = 0;
let listSeq = 0;

export const useMusicLibraryStore = create<MusicLibraryState>((set, get) => {
  /** Re-checks the pasted link after sign-in/credential changes (its access state changed). */
  const redetect = () => {
    const { flow } = get();
    if (flow.input.trim() && (flow.status === 'detected' || flow.status === 'error')) {
      void get().detect(flow.input);
    }
  };
  return {
    flow: IDLE_FLOW,
    playlists: [],
    listLoading: false,
    listError: null,
    search: '',
    providerFilter: 'all',
    sort: 'recently_imported',
    selectedId: null,
    settings: null,
    settingsError: null,
    spotifyConnecting: false,
    sync: {},

    init: () => {
      let disposed = false;
      const unlisteners: Array<() => void> = [];
      void tauriClient
        .onMusicImportProgress((progress) => {
          const { flow, sync } = get();
          if (flow.jobId === progress.job_id && flow.status === 'loading') {
            set({ flow: { ...flow, progress } });
            return;
          }
          const entry = Object.entries(sync).find(([, s]) => s.jobId === progress.job_id);
          if (entry) set({ sync: { ...sync, [entry[0]]: { ...entry[1], progress } } });
        })
        .then((fn) => (disposed ? fn() : unlisteners.push(fn)));
      void tauriClient
        .onMusicLibraryChanged(() => void get().loadPlaylists())
        .then((fn) => (disposed ? fn() : unlisteners.push(fn)));
      void get().loadPlaylists();
      void get().loadSettings();
      return () => {
        disposed = true;
        unlisteners.forEach((fn) => fn());
      };
    },

    setInput: (input) => {
      const { flow } = get();
      if (flow.status === 'loading' || flow.status === 'saving') return;
      detectSeq += 1;
      set({
        flow: {
          ...IDLE_FLOW,
          input,
          status: input.trim() ? 'detecting' : 'idle',
        },
      });
    },

    detect: async (input) => {
      const seq = ++detectSeq;
      if (!input.trim()) {
        set({ flow: { ...IDLE_FLOW, input } });
        return;
      }
      try {
        const detected = await tauriClient.musicImportDetect(input);
        if (seq !== detectSeq) return;
        set({ flow: { ...IDLE_FLOW, input, status: 'detected', detected } });
      } catch (err) {
        if (seq !== detectSeq) return;
        set({
          flow: {
            ...IDLE_FLOW,
            input,
            status: 'error',
            error: toImportError(err),
          },
        });
      }
    },

    startImport: async () => {
      const { flow } = get();
      if (!flow.input.trim() || flow.status === 'loading' || flow.status === 'saving') return;
      const jobId = newJobId();
      detectSeq += 1;
      set({
        flow: {
          ...flow,
          status: 'loading',
          jobId,
          progress: null,
          preview: null,
          error: null,
          savedPlaylistId: null,
        },
      });
      try {
        const preview = await tauriClient.musicImportPrepare(jobId, flow.input);
        if (get().flow.jobId !== jobId) {
          // The user cancelled or started over while this was finishing: drop the preview.
          void tauriClient.musicImportCancel(jobId);
          return;
        }
        set({
          flow: { ...get().flow, status: 'preview', preview, progress: null },
        });
      } catch (err) {
        if (get().flow.jobId !== jobId) return;
        const error = toImportError(err);
        set({
          flow:
            error.code === 'cancelled'
              ? {
                  ...get().flow,
                  status: 'detected',
                  jobId: null,
                  progress: null,
                }
              : { ...get().flow, status: 'error', error, progress: null },
        });
      }
    },

    cancelImport: async () => {
      const { flow } = get();
      if (flow.jobId) void tauriClient.musicImportCancel(flow.jobId);
      set({
        flow: {
          ...flow,
          status: flow.detected ? 'detected' : 'idle',
          jobId: null,
          progress: null,
          preview: null,
          error: null,
        },
      });
    },

    confirmImport: async () => {
      const { flow } = get();
      if (flow.status !== 'preview' || !flow.jobId) return;
      const jobId = flow.jobId;
      set({ flow: { ...flow, status: 'saving' } });
      try {
        const saved = await tauriClient.musicImportCommit(jobId);
        set({
          flow: { ...IDLE_FLOW, savedPlaylistId: saved.id },
          selectedId: saved.id,
        });
        await get().loadPlaylists();
      } catch (err) {
        set({
          flow: { ...get().flow, status: 'error', error: toImportError(err) },
        });
      }
    },

    resetImport: () => {
      const { flow } = get();
      if (flow.jobId) void tauriClient.musicImportCancel(flow.jobId);
      detectSeq += 1;
      set({ flow: IDLE_FLOW });
    },

    loadPlaylists: async () => {
      const seq = ++listSeq;
      const { search, providerFilter, sort } = get();
      set({ listLoading: true });
      try {
        const playlists = await tauriClient.musicLibraryList({
          search: search.trim() || null,
          provider: providerFilter === 'all' ? null : providerFilter,
          sort,
        });
        if (seq !== listSeq) return;
        const { selectedId } = get();
        set({
          playlists,
          listLoading: false,
          listError: null,
          selectedId: selectedId && playlists.some((p) => p.id === selectedId) ? selectedId : null,
        });
      } catch (err) {
        if (seq !== listSeq) return;
        set({ listLoading: false, listError: toImportError(err).message });
      }
    },

    setSearch: (search) => {
      set({ search });
    },
    setProviderFilter: (providerFilter) => {
      set({ providerFilter });
      void get().loadPlaylists();
    },
    setSort: (sort) => {
      set({ sort });
      void get().loadPlaylists();
    },
    select: (selectedId) => set({ selectedId }),

    deletePlaylist: async (id) => {
      await tauriClient.musicLibraryDelete(id);
      if (get().selectedId === id) set({ selectedId: null });
      await get().loadPlaylists();
    },

    resyncPlaylist: async (playlist) => {
      if (get().sync[playlist.id]) return;
      const jobId = newJobId();
      set({
        sync: {
          ...get().sync,
          [playlist.id]: { jobId, progress: null, error: null },
        },
      });
      const finish = (error: ImportErrorPayload | null) => {
        const next = { ...get().sync };
        if (error && error.code !== 'cancelled') next[playlist.id] = { jobId, progress: null, error };
        else delete next[playlist.id];
        set({ sync: next });
      };
      try {
        await tauriClient.musicImportPrepare(jobId, playlist.source_url);
        if (get().sync[playlist.id]?.jobId !== jobId) {
          void tauriClient.musicImportCancel(jobId);
          return;
        }
        await tauriClient.musicImportCommit(jobId);
        finish(null);
        await get().loadPlaylists();
      } catch (err) {
        if (get().sync[playlist.id]?.jobId !== jobId) return;
        finish(toImportError(err));
      }
    },

    cancelResync: async (playlistId) => {
      const entry = get().sync[playlistId];
      if (!entry) return;
      if (!entry.error) void tauriClient.musicImportCancel(entry.jobId);
      const next = { ...get().sync };
      delete next[playlistId];
      set({ sync: next });
    },

    loadSettings: async () => {
      try {
        set({
          settings: await tauriClient.musicImportSettings(),
          settingsError: null,
        });
      } catch (err) {
        set({ settingsError: toImportError(err).message });
      }
    },

    connectSpotify: async () => {
      if (get().spotifyConnecting) return;
      set({ spotifyConnecting: true });
      try {
        await tauriClient.connectSpotifyOAuth();
      } catch (err) {
        set({ settingsError: toImportError(err).message });
      } finally {
        set({ spotifyConnecting: false });
        await get().loadSettings();
        redetect();
      }
    },

    saveYoutubeKey: async (key) => {
      try {
        set({
          settings: await tauriClient.musicImportSetYoutubeKey(key),
          settingsError: null,
        });
        redetect();
        return true;
      } catch (err) {
        set({ settingsError: toImportError(err).message });
        return false;
      }
    },

    saveSoundcloud: async (id, secret) => {
      try {
        set({
          settings: await tauriClient.musicImportSetSoundcloudCredentials(id, secret),
          settingsError: null,
        });
        redetect();
        return true;
      } catch (err) {
        set({ settingsError: toImportError(err).message });
        return false;
      }
    },
  };
});
