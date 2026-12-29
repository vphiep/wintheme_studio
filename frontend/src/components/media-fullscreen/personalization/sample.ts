import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../../localization';
import type { SyncedLyricsState } from '../../../media/lyrics/useSyncedLyrics';
import { playbackTimelineStore } from '../../../media/playbackTimelineStore';
import type { MediaSessionInfo } from '../../../types/liquidGlass';

/*
 * Stand-ins for the Studio's preview, marked as sample data there: a song while nothing is
 * playing, and lyrics while the song has none. They never reach the media session.
 */

const LINE_S = 3.6;
const LINES = 60;
const START_S = 24;

const COVER = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640"><defs>
<linearGradient id="s" x1="0" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="#1b2a6b"/><stop offset=".55" stop-color="#6a4bc4"/><stop offset="1" stop-color="#f08a7b"/></linearGradient>
<radialGradient id="g" cx=".68" cy=".3" r=".42"><stop offset="0" stop-color="#ffe3b0"/><stop offset=".35" stop-color="#ffb38a" stop-opacity=".85"/><stop offset="1" stop-color="#ffb38a" stop-opacity="0"/></radialGradient></defs>
<rect width="640" height="640" fill="url(#s)"/><rect width="640" height="640" fill="url(#g)"/>
<path d="M0 430C130 360 220 470 340 410S560 330 640 390V640H0Z" fill="#241a5a" opacity=".55"/><path d="M0 510C150 450 260 560 400 500S580 450 640 480V640H0Z" fill="#120d38" opacity=".75"/></svg>`
)}`;

export interface Samples {
  /** Set while nothing is playing. */
  media: MediaSessionInfo | null;
  /** Set while there is nothing real to show. */
  lyrics: SyncedLyricsState | null;
}

export function useSamples({ media: needMedia, lyrics: needLyrics }: { media: boolean; lyrics: boolean }): Samples {
  const { t } = useI18n();
  const began = useRef(0);
  const [index, setIndex] = useState(0);

  const position = useRef<() => number>(() => 0);
  position.current = () => (needMedia ? START_S + (performance.now() - began.current) / 1000 : playbackTimelineStore.getEstimatedPosition());

  // Lines that start where the song is now, so they move along with it.
  const [base, setBase] = useState(0);
  const on = needMedia || needLyrics;
  useEffect(() => {
    if (!on) return;
    began.current = performance.now();
    setBase(position.current() - LINE_S);
    setIndex(1);
  }, [on, needMedia]);
  useEffect(() => {
    if (!on) return;
    const id = window.setInterval(() => {
      const at = Math.floor((position.current() - base) / LINE_S);
      if (at < 0 || at >= LINES - 1) setBase(position.current() - LINE_S);
      setIndex(at < 0 || at >= LINES - 1 ? 1 : at);
    }, 200);
    return () => window.clearInterval(id);
  }, [on, base]);

  const texts = t('player-studio:sample.lines').split('|');
  const joined = texts.join('|');
  const synced = useMemo(
    () => {
      const words = joined.split('|');
      return Array.from({ length: LINES }, (_, i) => ({ time: base + i * LINE_S, text: words[i % words.length] }));
    },
    [base, joined]
  );

  const title = t('player-studio:sample.title');
  const artist = t('player-studio:sample.artist');
  const album = t('player-studio:sample.album');
  // Built anew with every line: everything that shows the time starts from the same second again.
  const media = useMemo<MediaSessionInfo | null>(
    () =>
      needMedia
        ? {
            has_session: true,
            is_playing: true,
            title,
            artist,
            album,
            source_app_name: t('player-studio:sample.source'),
            artwork_data_url: COVER,
            position_seconds: position.current(),
            progress_seconds: position.current(),
            duration_seconds: 236,
            duration_precise_seconds: 236,
            timeline_available: true,
            playback_rate: 1,
            can_seek: true,
            can_shuffle: true,
            can_repeat: true,
            can_skip_next: true,
            can_skip_previous: true,
            shuffle_active: true,
            repeat_mode: 'none',
          }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [needMedia, index, title, artist, album]
  );
  const lyrics = useMemo<SyncedLyricsState | null>(
    () => (needLyrics ? { status: 'ready', result: { synced, plain: null, instrumental: false }, activeIndex: index } : null),
    [needLyrics, synced, index]
  );
  return { media, lyrics };
}
