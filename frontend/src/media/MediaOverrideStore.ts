import { create } from 'zustand';
import type { MediaSessionInfo } from '../types/liquidGlass.ts';
import type { MediaContentType } from './MediaTypeClassifier.ts';

export const MEDIA_OVERRIDE_STORAGE_KEY = 'wintheme.mediaOverrides.v1';

export type MediaTypeOverrideMap = Record<string, MediaContentType>;

export function buildMediaOverrideKey(media: MediaSessionInfo): string {
  const host = media.browser_context?.host?.trim().toLowerCase();
  if (host) {
    return `host:${host}`;
  }
  const source = media.source_app_id?.trim().toLowerCase();
  if (source) {
    return `app:${source}`;
  }
  const track = media.track_id?.trim().toLowerCase();
  if (track) {
    return `track:${track}`;
  }
  return `title:${(media.title || 'unknown').trim().toLowerCase()}`;
}

function loadStoredOverrides(): MediaTypeOverrideMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(MEDIA_OVERRIDE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const clean: MediaTypeOverrideMap = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v === 'music' || v === 'video' || v === 'livestream' || v === 'unknown') {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function persistOverrides(map: MediaTypeOverrideMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MEDIA_OVERRIDE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota/sandbox errors.
  }
}

interface MediaOverrideStoreState {
  overrides: MediaTypeOverrideMap;
  setOverride: (key: string, type: MediaContentType | null) => void;
  clearOverrides: () => void;
}

export const useMediaOverrideStore = create<MediaOverrideStoreState>((set, get) => ({
  overrides: loadStoredOverrides(),

  setOverride: (key, type) => {
    const next = { ...get().overrides };
    if (type === null) {
      delete next[key];
    } else {
      next[key] = type;
    }
    persistOverrides(next);
    set({ overrides: next });
  },

  clearOverrides: () => {
    persistOverrides({});
    set({ overrides: {} });
  },
}));
