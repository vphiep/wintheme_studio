import { useEffect, useState } from 'react';
import type { MediaSessionInfo } from '../../types/liquidGlass';
import { useMediaTimeline } from '../useMediaTimeline';
import { fetchLyrics, type LyricsResult } from './lrclib';

export type LyricsStatus = 'idle' | 'loading' | 'ready' | 'missing' | 'error';

export interface SyncedLyricsState {
  status: LyricsStatus;
  result: LyricsResult | null;
  /** Index of the current synced line, -1 before the first line. */
  activeIndex: number;
}

// Small lead so the highlighted line changes as the singer starts it, not after.
const LEAD_SECONDS = 0.25;

export function useSyncedLyrics(media: MediaSessionInfo, enabled: boolean): SyncedLyricsState {
  const engine = useMediaTimeline(media);
  const [status, setStatus] = useState<LyricsStatus>('idle');
  const [result, setResult] = useState<LyricsResult | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);

  const duration = media.duration_precise_seconds ?? media.duration_seconds ?? 0;

  useEffect(() => {
    if (!enabled || !media.has_session || !media.title) {
      setStatus('idle');
      setResult(null);
      return;
    }
    let cancelled = false;
    setStatus('loading');
    setResult(null);
    setActiveIndex(-1);
    fetchLyrics({
      title: media.title,
      artist: media.artist,
      album: media.album || undefined,
      durationSeconds: duration > 0 ? duration : undefined,
    })
      .then((res) => {
        if (cancelled) return;
        setResult(res);
        setStatus(res && (res.synced || res.plain || res.instrumental) ? 'ready' : 'missing');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
    // Re-fetch only when the track identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, media.has_session, media.title, media.artist, media.track_id]);

  // Track the active synced line with a light timer (no per-frame React renders).
  useEffect(() => {
    const lines = result?.synced;
    if (!enabled || !lines || lines.length === 0) return;
    const tick = () => {
      const pos = engine.getSnapshot(performance.now()).positionSeconds + LEAD_SECONDS;
      let lo = 0;
      let hi = lines.length - 1;
      let idx = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (lines[mid].time <= pos) {
          idx = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      setActiveIndex((prev) => (prev === idx ? prev : idx));
    };
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [enabled, result, engine]);

  return { status, result, activeIndex };
}
