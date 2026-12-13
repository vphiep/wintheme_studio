import { useContext, useEffect, useRef } from 'react';
import type { MediaSessionInfo } from '../types/liquidGlass';
import {
  CentralizedPlaybackTimeline,
  playbackTimelineStore,
  TimelineIsolationContext,
  type TimelineEngineHandle,
} from './playbackTimelineStore';

/**
 * Connects a playback UI consumer to the window-wide centralized playback timeline engine
 * (zero per-component clocks or isolated progress drift).
 *
 * When rendered inside `<TimelineIsolationContext.Provider value={true}>` (synthetic sample
 * previews in Studio), creates an isolated timeline so mockups do not touch live playback.
 */
export function useMediaTimeline(media: MediaSessionInfo): TimelineEngineHandle {
  const isIsolatedPreview = useContext(TimelineIsolationContext);
  const isolatedRef = useRef<CentralizedPlaybackTimeline | null>(null);

  if (isIsolatedPreview && !isolatedRef.current) {
    isolatedRef.current = new CentralizedPlaybackTimeline();
  }

  const controller = isIsolatedPreview
    ? isolatedRef.current!
    : playbackTimelineStore;

  useEffect(() => {
    controller.syncFromBackend(media, performance.now());
  }, [
    controller,
    media.has_session,
    media.is_playing,
    media.is_paused,
    media.active_session_id,
    media.track_id,
    media.title,
    media.artist,
    media.timeline_available,
    media.position_seconds,
    media.progress_seconds,
    media.duration_precise_seconds,
    media.duration_seconds,
    media.playback_rate,
    media.snapshot_seq,
  ]);

  useEffect(() => {
    if (!isIsolatedPreview) return;
    return () => {
      isolatedRef.current?.reset();
    };
  }, [isIsolatedPreview]);

  return controller;
}
