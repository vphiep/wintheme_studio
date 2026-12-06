import { useEffect, useRef } from 'react';
import type { MediaSessionInfo } from '../types/liquidGlass';
import {
  MediaTimelineEngine,
  mediaSessionToPlaybackState,
} from './MediaTimelineEngine';

/**
 * Provides an isolated per-player MediaTimelineEngine that automatically syncs
 * with incoming Windows GSMTC / Tauri state updates without triggering 60fps React re-renders.
 */
export function useMediaTimeline(media: MediaSessionInfo): MediaTimelineEngine {
  const engineRef = useRef<MediaTimelineEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new MediaTimelineEngine();
  }

  useEffect(() => {
    engineRef.current?.syncFromNative(
      mediaSessionToPlaybackState(media, performance.now()),
      performance.now()
    );
  }, [
    media.has_session,
    media.is_playing,
    media.is_paused,
    media.track_id,
    media.title,
    media.artist,
    media.position_seconds,
    media.progress_seconds,
    media.duration_precise_seconds,
    media.duration_seconds,
    media.playback_rate,
  ]);

  return engineRef.current;
}
