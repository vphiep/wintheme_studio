import { useCallback, useEffect, useState } from 'react';
import type { MediaSessionInfo } from '../types/liquidGlass';

/**
 * Local "favourite" list for the island heart button. Windows media controls have no
 * like/favourite API, so likes are kept on this PC (per artist + title) instead of resetting
 * every track / restart.
 */
const LIKED_KEY = 'wintheme.media.liked.v1';
const MAX_LIKED = 500;

function trackKey(media: Pick<MediaSessionInfo, 'title' | 'artist'>): string | null {
  const title = media.title?.trim().toLowerCase();
  if (!title) return null;
  return `${(media.artist ?? '').trim().toLowerCase()}::${title}`;
}

function loadLiked(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(LIKED_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function useLikedTrack(media: Pick<MediaSessionInfo, 'title' | 'artist'>) {
  const key = trackKey(media);
  const [liked, setLikedState] = useState(() => (key ? loadLiked().includes(key) : false));

  useEffect(() => {
    setLikedState(key ? loadLiked().includes(key) : false);
    const onStorage = (e: StorageEvent) => {
      if (e.key === LIKED_KEY) setLikedState(key ? loadLiked().includes(key) : false);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key]);

  const toggleLiked = useCallback(() => {
    if (!key) return;
    const current = loadLiked();
    const next = !current.includes(key);
    const list = current.filter((k) => k !== key);
    if (next) list.unshift(key);
    try {
      window.localStorage.setItem(LIKED_KEY, JSON.stringify(list.slice(0, MAX_LIKED)));
    } catch {
      // ignore quota errors
    }
    setLikedState(next);
  }, [key]);

  return { liked, toggleLiked };
}
