import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ChevronLeft, ChevronRight, MicVocal, Minimize2, Music2, Sparkles } from 'lucide-react';
import { I18nProvider, useI18n } from '../../localization';
import { tauriClient } from '../../services/tauriClient';
import type {
  DynamicIslandState,
  LightingStudioConfig,
  LiquidGlassWorkspace,
  MediaSessionInfo,
  SystemTelemetry,
} from '../../types/liquidGlass';
import { useSyncedLyrics } from '../../media/lyrics/useSyncedLyrics';
import { MUSIC_VIEW_STORAGE_KEY } from '../../media/musicViewStorage';
import { MEDIA_PROVIDER_LABEL, detectMediaProvider } from '../dynamic-island/activity/islandActivityCoordinator';
import { FullscreenLighting, LIGHTING_LEVELS, type LightingLevel } from './FullscreenLighting';
import {
  FULL_BLEED_VIEWS,
  FULLSCREEN_VIEWS,
  FullscreenViewBody,
  LyricsColumn,
  isFullscreenView,
  rgba,
  type FullscreenView,
  type PlayerControls,
  type Rgb,
} from './fullscreenViews';

/** "Pin full screen": the now-playing track over the whole monitor. Esc returns to the island. */
export function MediaFullscreenRoot() {
  return (
    <I18nProvider>
      <MediaFullscreen />
    </I18nProvider>
  );
}

const FALLBACK_ACCENT: Rgb = [244, 114, 182];
const LIGHTING_LEVEL_KEY = 'wintheme.fullscreenPlayer.lighting.v1';
const IDLE_HIDE_MS = 3200;
const EMPTY_MEDIA: MediaSessionInfo = {
  has_session: false,
  is_playing: false,
  title: '',
  artist: '',
  album: '',
  progress_seconds: 0,
  duration_seconds: 0,
};

/** Average colour of the artwork, lifted so it reads as an accent on a dark backdrop. */
function useArtworkAccent(src: string | undefined): Rgb {
  const [accent, setAccent] = useState<Rgb>(FALLBACK_ACCENT);
  useEffect(() => {
    if (!src) {
      setAccent(FALLBACK_ACCENT);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const c = document.createElement('canvas');
      c.width = c.height = 16;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 16, 16);
      const data = ctx.getImageData(0, 0, 16, 16).data;
      let r = 0;
      let g = 0;
      let b = 0;
      let w = 0;
      for (let i = 0; i < data.length; i += 4) {
        const max = Math.max(data[i], data[i + 1], data[i + 2]);
        const min = Math.min(data[i], data[i + 1], data[i + 2]);
        // Weight saturated pixels so a grey border doesn't wash the accent out.
        const weight = 1 + (max - min) / 32;
        r += data[i] * weight;
        g += data[i + 1] * weight;
        b += data[i + 2] * weight;
        w += weight;
      }
      const lift = (v: number) => Math.round(Math.min(255, 70 + (v / w) * 0.85));
      setAccent([lift(r), lift(g), lift(b)]);
    };
    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [src]);
  return accent;
}

/** Opens in the view the island is showing right now (its last music view, else the default). */
function initialView(config: DynamicIslandState['config'] | undefined): FullscreenView {
  const saved = window.localStorage.getItem(MUSIC_VIEW_STORAGE_KEY);
  if (isFullscreenView(saved)) return saved;
  const pref = config?.default_media_presentation;
  return isFullscreenView(pref) ? pref : 'artwork_hero';
}

function MediaFullscreen() {
  const { t } = useI18n();
  const reducedMotion = Boolean(useReducedMotion());
  const [island, setIsland] = useState<DynamicIslandState | null>(null);
  const [view, setView] = useState<FullscreenView | null>(null);
  const [closing, setClosing] = useState(false);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [idle, setIdle] = useState(false);
  const [volume, setVolume] = useState<number | null>(null);
  const [liveVolume, setLiveVolume] = useState<number | null>(null);
  const [lighting, setLighting] = useState<LightingStudioConfig | null>(null);
  // Hidden by the app (stepped aside for a fullscreen game). A hidden window still reports
  // `document.visibilityState === 'visible'`, so the page is told explicitly and stops all
  // rendering until it is brought back.
  const [suspended, setSuspended] = useState(false);
  const [lightingLevel, setLightingLevel] = useState<LightingLevel>(() => {
    const saved = window.localStorage.getItem(LIGHTING_LEVEL_KEY) as LightingLevel | null;
    if (saved && LIGHTING_LEVELS.includes(saved)) return saved;
    // Motion-sensitive users start without the moving light; it is one click away.
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'off' : 'soft';
  });
  useEffect(() => {
    window.localStorage.setItem(LIGHTING_LEVEL_KEY, lightingLevel);
  }, [lightingLevel]);
  const cycleLighting = useCallback(
    () => setLightingLevel((l) => LIGHTING_LEVELS[(LIGHTING_LEVELS.indexOf(l) + 1) % LIGHTING_LEVELS.length]),
    []
  );
  const idleTimer = useRef<number | null>(null);
  const volumeTimer = useRef<number | null>(null);

  const media: MediaSessionInfo | null = island?.media ?? null;
  const accent = useArtworkAccent(media?.artwork_data_url);
  const activeView: FullscreenView = view ?? 'artwork_hero';
  const showsLyrics = activeView === 'lyrics_card' || lyricsOpen;
  const lyrics = useSyncedLyrics(media ?? EMPTY_MEDIA, showsLyrics && Boolean(media?.has_session));

  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    void tauriClient.getIslandState().then((s) => {
      setIsland(s);
      setView((v) => v ?? initialView(s.config));
    });
    const un = listen<DynamicIslandState>('island:state-changed', (e) => setIsland(e.payload));
    // Lighting Studio settings (mode, colours, reactivity) — the same ones the island uses.
    void tauriClient
      .getLiquidGlassWorkspace()
      .then((ws) => setLighting(ws.lighting))
      .catch(() => undefined);
    const unW = listen<LiquidGlassWorkspace>('workspace:changed', (e) => {
      if (e.payload?.lighting) setLighting(e.payload.lighting);
    });
    const unS = listen<boolean>('media-fullscreen:changed', (e) => setSuspended(!e.payload));
    // Volume lives in the telemetry stream, not in every island-state push.
    const unT = listen<SystemTelemetry>('system:telemetry', (e) => setLiveVolume(e.payload.volume_percent));
    return () => {
      void un.then((f) => f());
      void unT.then((f) => f());
      void unW.then((f) => f());
      void unS.then((f) => f());
    };
  }, []);

  const shownVolume = volume ?? liveVolume ?? island?.telemetry.volume_percent ?? 0;

  const close = useCallback(() => {
    if (closing) return;
    setClosing(true);
    // Let the exit play, then drop the window (the island comes back on its own).
    window.setTimeout(() => void tauriClient.setMediaFullscreen(false), reducedMotion ? 60 : 380);
  }, [closing, reducedMotion]);

  const changeVolume = useCallback((percent: number) => {
    setVolume(percent);
    if (volumeTimer.current !== null) window.clearTimeout(volumeTimer.current);
    volumeTimer.current = window.setTimeout(() => {
      void tauriClient.setSystemVolume(percent).then((tel) => {
        setLiveVolume(tel.volume_percent);
        setVolume(null);
      });
    }, 90);
  }, []);

  // Pointer idle → chrome and cursor fade out (it is a "now playing" screen, not a form).
  const wake = useCallback(() => {
    setIdle(false);
    if (idleTimer.current !== null) window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setIdle(true), IDLE_HIDE_MS);
  }, []);
  useEffect(() => {
    wake();
    return () => {
      if (idleTimer.current !== null) window.clearTimeout(idleTimer.current);
    };
  }, [wake]);

  const controls: PlayerControls | null = useMemo(() => {
    if (!media?.has_session) return null;
    return {
      media,
      accent,
      volume: shownVolume,
      onAction: (action) => void tauriClient.controlMediaSession(action).then(setIsland),
      onSeek: (pos) => tauriClient.seekMediaSession(pos).then((s) => (setIsland(s), true)),
      onShuffle: () =>
        void tauriClient.setMediaShuffleRepeat(media.shuffle_active ? 'shuffle_off' : 'shuffle_on').then(setIsland),
      onRepeat: () => {
        const next =
          !media.repeat_mode || media.repeat_mode === 'none'
            ? 'repeat_list'
            : media.repeat_mode === 'list'
            ? 'repeat_track'
            : 'repeat_none';
        void tauriClient.setMediaShuffleRepeat(next).then(setIsland);
      },
      onVolume: changeVolume,
      onActivity: wake,
    };
  }, [media, accent, shownVolume, changeVolume, wake]);

  const stepView = useCallback((dir: 1 | -1) => {
    setView((v) => {
      const n = FULLSCREEN_VIEWS.length;
      const i = FULLSCREEN_VIEWS.findIndex((x) => x.id === (v ?? 'artwork_hero'));
      return FULLSCREEN_VIEWS[(i + dir + n) % n].id;
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      wake();
      if (e.key === 'Escape' || e.key === 'F11') {
        e.preventDefault();
        close();
      } else if (e.key === 'm' || e.key === 'M' || e.key === ']') {
        stepView(1);
      } else if (e.key === '[') {
        stepView(-1);
      } else if (e.key >= '1' && e.key <= String(FULLSCREEN_VIEWS.length)) {
        setView(FULLSCREEN_VIEWS[Number(e.key) - 1].id);
      } else if (e.key === 'v' || e.key === 'V') {
        cycleLighting();
      } else if (!controls) {
        return;
      } else if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        controls.onAction('toggle');
      } else if (e.key === 'l' && activeView !== 'lyrics_card') {
        setLyricsOpen((v) => !v);
      } else if (controls.media.can_seek && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const m = controls.media;
        const pos = (m.position_seconds ?? m.progress_seconds) + (e.key === 'ArrowLeft' ? -5 : 5);
        void controls.onSeek?.(Math.max(0, pos));
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        changeVolume(Math.min(100, Math.max(0, shownVolume + (e.key === 'ArrowUp' ? 5 : -5))));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const provider = media ? detectMediaProvider(media) : 'unknown';
  const sourceName =
    provider !== 'unknown' ? MEDIA_PROVIDER_LABEL[provider] : media?.source_app_name || MEDIA_PROVIDER_LABEL.unknown;
  const fullBleed = FULL_BLEED_VIEWS.includes(activeView);
  const split = lyricsOpen && activeView !== 'lyrics_card' && !fullBleed;
  const spring = reducedMotion ? { duration: 0.01 } : { type: 'spring' as const, stiffness: 240, damping: 30 };
  const chromeFade = { opacity: idle ? 0 : 1, transition: { duration: idle ? 0.8 : 0.2 } };
  const pillBtn =
    'flex h-10 items-center justify-center gap-2 rounded-full px-4 text-[13px] font-medium text-white/85 transition hover:bg-white/14 hover:text-white active:scale-95 disabled:opacity-30';

  return (
    <motion.div
      data-media-fullscreen
      data-fs-view={view ?? ''}
      onPointerMove={wake}
      onPointerDown={wake}
      initial={{ opacity: 0 }}
      animate={{ opacity: closing ? 0 : 1 }}
      transition={{ duration: reducedMotion ? 0.01 : closing ? 0.34 : 0.42, ease: [0.22, 1, 0.36, 1] }}
      className="fixed inset-0 overflow-hidden bg-[#07070a] text-white select-none"
      style={{ cursor: idle ? 'none' : 'default' }}
    >
      <style>{'@keyframes fs-spin { to { transform: rotate(360deg); } }'}</style>

      {/* Backdrop: the artwork, blown up and blurred, under a vignette. */}
      <AnimatePresence>
        {media?.artwork_data_url && (
          <motion.img
            key={media.artwork_data_url.slice(-48)}
            src={media.artwork_data_url}
            alt=""
            aria-hidden
            initial={{ opacity: 0 }}
            animate={{ opacity: activeView === 'lyrics_card' ? 0.42 : 0.55 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.2 }}
            className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover"
            style={{ filter: 'blur(90px) saturate(1.5)' }}
          />
        )}
      </AnimatePresence>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: `radial-gradient(120% 90% at 30% 40%, transparent 0%, rgba(5,5,8,0.55) 55%, rgba(5,5,8,0.92) 100%), radial-gradient(60% 50% at 75% 70%, ${rgba(accent, 0.14)}, transparent 70%)`,
        }}
      />

      {lighting && controls && !suspended && (
        <FullscreenLighting
          lighting={lighting}
          accent={accent}
          hasArtwork={Boolean(media?.artwork_data_url)}
          view={activeView}
          level={lightingLevel}
          isPlaying={Boolean(media?.is_playing)}
        />
      )}

      {/* Top bar: source · lighting · lyrics · back to island */}
      <motion.header
        animate={chromeFade}
        className="absolute inset-x-0 top-0 z-10 grid grid-cols-[1fr_auto_1fr] items-center px-10 pt-8"
      >
        <span className="flex items-center gap-2.5 text-[13px] font-medium text-white/70">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10">
            <Music2 className="h-3.5 w-3.5" />
          </span>
          {t('dynamic-island:fullscreenPlayer.nowPlaying')}
          {media?.has_session && <span className="text-white/40">· {sourceName}</span>}
        </span>

        <span />

        <span className="flex items-center justify-end gap-2">
          <button
            type="button"
            data-fs-lighting-toggle={lightingLevel}
            onClick={cycleLighting}
            disabled={!lighting}
            title={t('dynamic-island:fullscreenPlayer.lightingHint')}
            className={`${pillBtn} ${lightingLevel === 'off' ? 'bg-white/8 text-white/60' : 'bg-white/16 text-white'}`}
          >
            <Sparkles className="h-4 w-4" style={lightingLevel === 'off' ? undefined : { color: rgba(accent, 1) }} />
            {t(`dynamic-island:fullscreenPlayer.lighting_${lightingLevel}`)}
          </button>
          {activeView !== 'lyrics_card' && (
            <button
              type="button"
              data-fs-lyrics
              aria-pressed={lyricsOpen}
              onClick={() => setLyricsOpen((v) => !v)}
              disabled={!controls}
              className={`${pillBtn} ${lyricsOpen ? 'bg-white/18 text-white' : 'bg-white/8'}`}
            >
              <MicVocal className="h-4 w-4" />
              {t('dynamic-island:fullscreenPlayer.lyrics')}
            </button>
          )}
          <button
            type="button"
            data-fs-close
            onClick={close}
            title={t('dynamic-island:fullscreenPlayer.escHint')}
            className={`${pillBtn} bg-white/8`}
          >
            <Minimize2 className="h-4 w-4" />
            {t('dynamic-island:fullscreenPlayer.backToIsland')}
          </button>
        </span>
      </motion.header>

      {/* Stepped aside: drop the views too (radial rays, spinning record, timelines). */}
      {suspended ? null : !controls ? (
        <div className="relative flex h-full flex-col items-center justify-center gap-3 text-white/60">
          <Music2 className="h-12 w-12 opacity-50" />
          <p className="text-lg">{t('dynamic-island:fullscreenPlayer.nothingPlaying')}</p>
        </div>
      ) : (
        <main
          className={
            fullBleed
              ? 'absolute inset-0'
              : `relative mx-auto flex h-full w-full max-w-[1480px] items-center px-16 pb-28 pt-24 ${
                  split ? 'justify-between gap-16' : 'justify-center'
                }`
          }
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`${activeView}-${split ? 'split' : 'solo'}`}
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.97, filter: 'blur(8px)' }}
              animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 1.02, filter: 'blur(8px)' }}
              transition={{ duration: reducedMotion ? 0.01 : 0.28, ease: [0.22, 1, 0.36, 1] }}
              className={
                fullBleed
                  ? 'absolute inset-0'
                  : `flex h-full min-w-0 items-center ${split ? 'w-[min(44vw,620px)] shrink-0' : 'w-full justify-center'}`
              }
            >
              {view && (
                <FullscreenViewBody
                  view={activeView}
                  c={controls}
                  lyrics={lyrics}
                  split={split}
                  lyricsOpen={lyricsOpen}
                  reducedMotion={reducedMotion}
                />
              )}
            </motion.div>
          </AnimatePresence>

          <AnimatePresence>
            {split && (
              <motion.section
                key="lyrics"
                data-fs-lyrics-panel
                initial={{ opacity: 0, x: 40 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 40 }}
                transition={spring}
                className="h-[70vh] min-w-0 flex-1"
              >
                <LyricsColumn lyrics={lyrics} accent={accent} />
              </motion.section>
            )}
          </AnimatePresence>
        </main>
      )}

      {/* View dock: every presentation with its name, big targets, ‹ › to step, 1–5 / M keys. */}
      <motion.nav
        data-fs-views
        aria-label={t('dynamic-island:fullscreenPlayer.view')}
        animate={chromeFade}
        className="absolute bottom-6 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-[22px] border border-white/12 bg-black/35 p-1.5 shadow-[0_20px_60px_-20px_rgba(0,0,0,0.8)] backdrop-blur-2xl"
        onWheel={(e) => stepView(e.deltaY > 0 ? 1 : -1)}
        title={t('dynamic-island:fullscreenPlayer.keysHint')}
      >
        <button
          type="button"
          data-fs-view-prev
          aria-label={t('dynamic-island:fullscreenPlayer.prevView')}
          onClick={() => stepView(-1)}
          className="flex h-12 w-9 items-center justify-center rounded-2xl text-white/60 transition hover:bg-white/10 hover:text-white"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        {FULLSCREEN_VIEWS.map(({ id, icon: Icon }, i) => {
          const active = id === activeView;
          return (
            <button
              key={id}
              type="button"
              data-fs-view-option={id}
              aria-pressed={active}
              onClick={() => setView(id)}
              className={`relative flex h-12 items-center gap-2.5 rounded-2xl px-4 text-[13px] font-medium transition ${
                active ? 'text-white' : 'text-white/60 hover:bg-white/8 hover:text-white/90'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="fs-view-active"
                  transition={spring}
                  className="absolute inset-0 rounded-2xl bg-white/16 ring-1 ring-white/20"
                />
              )}
              <Icon className="relative h-[18px] w-[18px]" style={active ? { color: rgba(accent, 1) } : undefined} />
              <span className="relative whitespace-nowrap">{t(`dynamic-island:behavior.presentations.${id}`)}</span>
              <kbd className="relative rounded-md bg-white/10 px-1.5 text-[10px] font-semibold text-white/45">{i + 1}</kbd>
            </button>
          );
        })}
        <button
          type="button"
          data-fs-view-next
          aria-label={t('dynamic-island:fullscreenPlayer.nextView')}
          onClick={() => stepView(1)}
          className="flex h-12 w-9 items-center justify-center rounded-2xl text-white/60 transition hover:bg-white/10 hover:text-white"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </motion.nav>
    </motion.div>
  );
}
