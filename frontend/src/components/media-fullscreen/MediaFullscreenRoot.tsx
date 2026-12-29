import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Frame, Minimize2, Music2, Settings2 } from 'lucide-react';
import { I18nProvider, useI18n } from '../../localization';
import { tauriClient } from '../../services/tauriClient';
import type {
  DynamicIslandState,
  LightingStudioConfig,
  LiquidGlassWorkspace,
  MediaSessionInfo,
  SystemTelemetry,
} from '../../types/liquidGlass';
import { useHeld } from '../../hooks/useHeld';
import { useSyncedLyrics } from '../../media/lyrics/useSyncedLyrics';
import { acceptNewestIslandState } from '../../media/playbackTimelineStore';
import { paletteFromPixels, type ArtworkPalette } from './artworkPalette';
import { AmbientWash } from './AmbientWash';
import { FluidBackdrop } from './FluidBackdrop';
import { useSharpMedia } from '../../media/sharpArtwork';
import { resolveEffectiveMediaArtwork } from '../../media/mediaSiteBranding';
import { MUSIC_VIEW_STORAGE_KEY } from '../../media/musicViewStorage';
import { MEDIA_PROVIDER_LABEL, detectMediaProvider } from '../dynamic-island/activity/islandActivityCoordinator';
import { FullscreenLighting, LIGHTING_LEVELS, type LightingLevel } from './FullscreenLighting';
import {
  FULLSCREEN_VISUALIZER_MODES,
  FULLSCREEN_VIZ_KEY,
  backdropDim,
  readFullscreenVizMode,
  type FullscreenVisualizerMode,
} from './fullscreenVisualizerPresets';
import { HOLE_COVER_SCALE, SHOWCASE, lightingStage, showcaseGridTemplate, showcaseLayout } from './fullscreenLayout';
import {
  FULL_BLEED_VIEWS,
  FULLSCREEN_VIEWS,
  FullscreenViewBody,
  LyricsColumn,
  OWN_LYRICS_VIEWS,
  isFullscreenView,
  rgba,
  type FullscreenChrome,
  type FullscreenView,
  type PlayerControls,
  type Rgb,
} from './fullscreenViews';
import {
  FULLSCREEN_THEMES,
  FULLSCREEN_THEME_KEY,
  readFullscreenTheme,
  useGlassSkin,
  type FullscreenTheme,
} from './fullscreenTheme';
import {
  FULLSCREEN_BACKDROP_BLUR_KEY,
  FULLSCREEN_BACKDROP_KEY,
  backdropLook,
  backdropShade,
  clampBackdropBlur,
  parseBackdrop,
  parseBackdropBlur,
  type FullscreenBackdrop,
} from './fullscreenBackdrop';
import { FullscreenSettings } from './FullscreenSettings';

/** "Pin full screen": the now-playing track over the whole monitor. Esc returns to the island. */
export function MediaFullscreenRoot() {
  return (
    <I18nProvider>
      <MediaFullscreen />
    </I18nProvider>
  );
}

const FALLBACK_ACCENT: Rgb = [244, 114, 182];
const NO_ARTWORK_COLORS = { accent: FALLBACK_ACCENT, palette: null };
const LIGHTING_LEVEL_KEY = 'wintheme.fullscreenPlayer.lighting.v1';
const IDLE_HIDE_MS = 3200;
/** How long the last song (or its cover) stays while the next one is still arriving. */
const SONG_GAP_MS = 2500;
const EMPTY_MEDIA: MediaSessionInfo = {
  has_session: false,
  is_playing: false,
  title: '',
  artist: '',
  album: '',
  progress_seconds: 0,
  duration_seconds: 0,
};

/** Average colour of the artwork, lifted so it reads as an accent on a dark backdrop, and the
 *  four colours the cover is made of (null without a cover). */
function useArtworkColors(src: string | undefined): { accent: Rgb; palette: ArtworkPalette | null } {
  const [colors, setColors] = useState<{ accent: Rgb; palette: ArtworkPalette | null }>(NO_ARTWORK_COLORS);
  useEffect(() => {
    if (!src) {
      setColors(NO_ARTWORK_COLORS);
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
      c.width = c.height = 40;
      ctx.drawImage(img, 0, 0, 40, 40);
      const palette = paletteFromPixels(ctx.getImageData(0, 0, 40, 40).data);
      setColors({ accent: [lift(r), lift(g), lift(b)], palette });
    };
    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [src]);
  return colors;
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
  const [vizMode, setVizMode] = useState<FullscreenVisualizerMode>(readFullscreenVizMode);
  useEffect(() => {
    window.localStorage.setItem(FULLSCREEN_VIZ_KEY, vizMode);
  }, [vizMode]);
  const cycleVizMode = useCallback(
    () =>
      setVizMode(
        (m) =>
          FULLSCREEN_VISUALIZER_MODES[
            (FULLSCREEN_VISUALIZER_MODES.indexOf(m) + 1) % FULLSCREEN_VISUALIZER_MODES.length
          ]
      ),
    []
  );
  const [theme, setTheme] = useState<FullscreenTheme>(readFullscreenTheme);
  useEffect(() => {
    window.localStorage.setItem(FULLSCREEN_THEME_KEY, theme);
  }, [theme]);
  const cycleTheme = useCallback(
    () => setTheme((v) => FULLSCREEN_THEMES[(FULLSCREEN_THEMES.indexOf(v) + 1) % FULLSCREEN_THEMES.length]),
    []
  );
  const [backdrop, setBackdrop] = useState<FullscreenBackdrop>(() =>
    parseBackdrop(window.localStorage.getItem(FULLSCREEN_BACKDROP_KEY))
  );
  const [fluidFailed, setFluidFailed] = useState(false);
  const [backdropBlur, setBackdropBlur] = useState<number>(() =>
    parseBackdropBlur(window.localStorage.getItem(FULLSCREEN_BACKDROP_BLUR_KEY))
  );
  useEffect(() => {
    window.localStorage.setItem(FULLSCREEN_BACKDROP_KEY, backdrop);
    window.localStorage.setItem(FULLSCREEN_BACKDROP_BLUR_KEY, String(backdropBlur));
  }, [backdrop, backdropBlur]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const idleTimer = useRef<number | null>(null);
  const volumeTimer = useRef<number | null>(null);

  const heldMedia = useHeld(island?.media.has_session ? island.media : null, SONG_GAP_MS);
  const rawMedia = useSharpMedia(heldMedia ?? island?.media ?? null, island?.config.hires_artwork_enabled !== false);
  const effectiveMediaArt = resolveEffectiveMediaArtwork(rawMedia);
  const media: MediaSessionInfo | null = rawMedia
    ? { ...rawMedia, artwork_data_url: effectiveMediaArt.primaryUrl }
    : null;
  // The scene and backdrop keep the last cover's colours until the next cover is there.
  const heldArt = useHeld(media?.artwork_data_url, SONG_GAP_MS);
  const backdropArt = media?.has_session ? heldArt : null;
  const { accent, palette } = useArtworkColors(backdropArt ?? undefined);
  const activeView: FullscreenView = view ?? 'artwork_hero';
  const showsLyrics = activeView === 'lyrics_card' || lyricsOpen;
  const lyrics = useSyncedLyrics(media ?? EMPTY_MEDIA, showsLyrics && Boolean(media?.has_session));

  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    void tauriClient.getIslandState().then((s) => {
      setIsland((prev) => acceptNewestIslandState(prev, s));
      setView((v) => v ?? initialView(s.config));
    });
    const un = listen<DynamicIslandState>('island:state-changed', (e) =>
      setIsland((prev) => acceptNewestIslandState(prev, e.payload))
    );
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
      onAction: (action) =>
        void tauriClient
          .controlMediaSession(action)
          .then((s) => setIsland((prev) => acceptNewestIslandState(prev, s))),
      onSeek: (pos) =>
        tauriClient
          .seekMediaSession(pos)
          .then((s) => (setIsland((prev) => acceptNewestIslandState(prev, s)), true)),
      onShuffle: () =>
        void tauriClient
          .setMediaShuffleRepeat(media.shuffle_active ? 'shuffle_off' : 'shuffle_on')
          .then((s) => setIsland((prev) => acceptNewestIslandState(prev, s))),
      onRepeat: () => {
        const next =
          !media.repeat_mode || media.repeat_mode === 'none'
            ? 'repeat_list'
            : media.repeat_mode === 'list'
            ? 'repeat_track'
            : 'repeat_none';
        void tauriClient
          .setMediaShuffleRepeat(next)
          .then((s) => setIsland((prev) => acceptNewestIslandState(prev, s)));
      },
      onVolume: changeVolume,
      onActivity: wake,
      // The lyrics card is all lyrics: no toggle there.
      lyricsOpen,
      onToggleLyrics: activeView === 'lyrics_card' ? undefined : () => setLyricsOpen((v) => !v),
    };
  }, [media, accent, shownVolume, changeVolume, wake, lyricsOpen, activeView]);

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
      if (settingsOpen && e.key === 'Escape') {
        // Esc closes the sheet first, the player on the next press.
        e.preventDefault();
        setSettingsOpen(false);
      } else if (e.key === 'Escape' || e.key === 'F11') {
        e.preventDefault();
        close();
      } else if (e.key === 's' || e.key === 'S' || e.key === ',') {
        setSettingsOpen((v) => !v);
      } else if (e.key === 'm' || e.key === 'M' || e.key === ']') {
        stepView(1);
      } else if (e.key === '[') {
        stepView(-1);
      } else if (e.key >= '1' && e.key <= String(FULLSCREEN_VIEWS.length)) {
        setView(FULLSCREEN_VIEWS[Number(e.key) - 1].id);
      } else if (e.key === 'v' || e.key === 'V') {
        cycleLighting();
      } else if (e.key === 'g' || e.key === 'G') {
        cycleVizMode();
      } else if (e.key === 't' || e.key === 'T') {
        cycleTheme();
      } else if (!controls) {
        return;
      } else if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        controls.onAction('toggle');
      } else if ((e.key === 'l' || e.key === 'L') && activeView !== 'lyrics_card') {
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

  const pillSkin = useGlassSkin('pill', theme === 'liquid_glass' || view === 'glass_card');
  const dockSkin = useGlassSkin('dock', theme === 'liquid_glass' || view === 'glass_card');
  // The sheet is a form: the chrome and cursor stay while it is open.
  const chromeIdle = idle && !settingsOpen;
  const provider = media ? detectMediaProvider(media) : 'unknown';
  const sourceName =
    provider !== 'unknown' ? MEDIA_PROVIDER_LABEL[provider] : media?.source_app_name || MEDIA_PROVIDER_LABEL.unknown;
  const fullBleed = FULL_BLEED_VIEWS.includes(activeView);
  const split = lyricsOpen && !OWN_LYRICS_VIEWS.includes(activeView);
  const hasVisibleLighting = Boolean(lighting && controls && !suspended && lightingLevel !== 'off');
  // Dedicated fullscreen modes (4-edge shaders/bars/particles & vortex) frame the centered player;
  // only `studio_sync` places the Island's 3D stage beside the card.
  const showcase = showcaseLayout(activeView, split, hasVisibleLighting && vizMode === 'studio_sync');
  const stage = lightingStage(activeView, split, showcase);
  const fluid = backdrop === 'fluid' && !fluidFailed;
  const look = backdropLook(backdrop, backdropBlur, activeView === 'lyrics_card');
  const chrome: FullscreenChrome = {
    glass: theme === 'liquid_glass',
    sourceName,
    onOpenSettings: () => setSettingsOpen(true),
    onToggleLyrics: () => setLyricsOpen((v) => !v),
    onNextView: () => stepView(1),
    onClose: close,
  };
  const spring = reducedMotion ? { duration: 0.01 } : { type: 'spring' as const, stiffness: 240, damping: 30 };
  const chromeFade = { opacity: chromeIdle ? 0 : 1, transition: { duration: chromeIdle ? 0.8 : 0.2 } };
  const pillBtn =
    'relative flex h-10 items-center justify-center gap-2 rounded-full px-4 text-[13px] font-medium text-white/85 transition hover:bg-white/14 hover:text-white active:scale-95 disabled:opacity-30';
  /** Header pill skin: Liquid Glass, or the classic tint passed in. */
  const pill = (classicBg: string, active = false) => ({
    className: `${pillBtn} ${pillSkin ? (active ? 'ring-1 ring-white/35 text-white' : '') : classicBg}`,
    style: pillSkin?.style,
  });

  return (
    <motion.div
      data-media-fullscreen
      data-fs-view={view ?? ''}
      data-fs-scene={hasVisibleLighting ? vizMode : undefined}
      onPointerMove={wake}
      onPointerDown={wake}
      initial={{ opacity: 0 }}
      animate={{ opacity: closing ? 0 : 1 }}
      transition={{ duration: reducedMotion ? 0.01 : closing ? 0.34 : 0.42, ease: [0.22, 1, 0.36, 1] }}
      className="fixed inset-0 overflow-hidden bg-[#07070a] text-white select-none"
      style={{ cursor: chromeIdle ? 'none' : 'default' }}
    >
      <style>{`@keyframes fs-spin { to { transform: rotate(360deg); } }
        [data-fs-cover] { transition: scale 900ms cubic-bezier(0.22, 1, 0.36, 1); }
        [data-fs-scene='hole'] [data-fs-cover] { scale: ${HOLE_COVER_SCALE}; }`}</style>

      {/* Backdrop: the artwork, blown up and blurred, under a vignette. */}
      <AnimatePresence>
        {backdropArt && fluid && (
          <motion.div
            key="fluid"
            data-fs-backdrop="fluid"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.2 }}
            className="pointer-events-none absolute inset-0"
          >
            <FluidBackdrop
              src={backdropArt}
              isPlaying={Boolean(media?.is_playing)}
              suspended={suspended}
              reducedMotion={reducedMotion}
              onUnavailable={() => setFluidFailed(true)}
            />
          </motion.div>
        )}
        {backdropArt && !fluid && backdrop !== 'artwork' && (
          <motion.div
            key={`wash-${backdropArt.slice(-48)}`}
            data-fs-backdrop={backdrop}
            initial={{ opacity: 0 }}
            animate={{ opacity: look.opacity }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.2 }}
            className="pointer-events-none absolute inset-0"
            style={{ transform: `scale(${look.scale})` }}
          >
            <AmbientWash src={backdropArt} />
          </motion.div>
        )}
        {backdropArt && backdrop === 'artwork' && (
          <motion.img
            key={backdropArt.slice(-48)}
            src={backdropArt}
            alt=""
            aria-hidden
            initial={{ opacity: 0 }}
            data-fs-backdrop={backdrop}
            animate={{ opacity: look.opacity }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.2 }}
            className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            // The cover itself, blurred as set in the settings sheet. The scale only hides the
            // soft rim a blur leaves at the edges.
            style={{ filter: look.filter, transform: `scale(${look.scale})` }}
          />
        )}
      </AnimatePresence>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: fluid
            ? backdropShade('fluid')
            : `${backdropShade(backdrop === 'fluid' ? 'ambient' : backdrop)}, radial-gradient(60% 50% at 75% 70%, ${rgba(accent, 0.13)}, transparent 70%)`,
        }}
      />

      {/* The 3D scenes are light on dark: lower the backdrop a little so their colours stay pure. */}
      <motion.div
        aria-hidden
        initial={false}
        animate={{ opacity: hasVisibleLighting && (media?.is_playing || vizMode === 'hole') ? backdropDim(vizMode, fluid) : 0 }}
        transition={{ duration: 0.9 }}
        className="pointer-events-none absolute inset-0 bg-[#050509]"
      />

      {lighting && controls && !suspended && (
        <FullscreenLighting
          lighting={lighting}
          accent={accent}
          palette={palette}
          split={split}
          hasArtwork={Boolean(backdropArt)}
          view={activeView}
          stage={stage}
          level={lightingLevel}
          vizMode={vizMode}
          isPlaying={Boolean(media?.is_playing)}
        />
      )}

      {/* Top bar: source · settings · back to island (lyrics live with the controls) */}
      <motion.header
        animate={chromeFade}
        className="pointer-events-none absolute inset-x-0 top-0 z-20 grid grid-cols-[1fr_auto_1fr] items-center px-10 pt-8"
      >
        <span className="flex items-center gap-2.5 text-[13px] font-medium text-white/70">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10">
            <Music2 className="h-3.5 w-3.5" />
          </span>
          {t('dynamic-island:fullscreenPlayer.nowPlaying')}
          {media?.has_session && <span className="text-white/40">· {sourceName}</span>}
        </span>

        <span />

        <span className="pointer-events-auto flex items-center justify-end gap-2">
          {lighting && (
            <button
              type="button"
              data-fs-viz-cycle
              onClick={cycleVizMode}
              title={t('dynamic-island:fullscreenPlayer.vizModeHint')}
              {...pill('bg-white/8')}
            >
              {pillSkin?.layers}
              <Frame className="h-4 w-4" style={{ color: rgba(accent, 1) }} />
              {t(`dynamic-island:fullscreenPlayer.vizModes.${vizMode}`)}
            </button>
          )}
          <button
            type="button"
            data-fs-settings-open
            aria-haspopup="dialog"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen(true)}
            title={t('dynamic-island:fullscreenPlayer.settingsHint')}
            {...pill(settingsOpen ? 'bg-white/18 text-white' : 'bg-white/8', settingsOpen)}
          >
            {pillSkin?.layers}
            <Settings2 className="h-4 w-4" />
            {t('dynamic-island:fullscreenPlayer.settings')}
          </button>
          <button
            type="button"
            data-fs-close
            onClick={close}
            title={t('dynamic-island:fullscreenPlayer.escHint')}
            {...pill('bg-white/8')}
          >
            {pillSkin?.layers}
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
              ? 'absolute inset-0 z-10'
              : showcase !== 'none'
              ? 'relative z-10 grid h-full w-full grid-rows-1 items-center justify-center pb-28 pt-24'
              : `relative z-10 mx-auto flex h-full w-full max-w-[1480px] items-center px-16 pb-28 pt-24 ${
                  split ? 'justify-between gap-16' : 'justify-center'
                }`
          }
          style={
            showcase !== 'none'
              ? { gridTemplateColumns: showcaseGridTemplate(showcase), columnGap: SHOWCASE[showcase].gap }
              : undefined
          }
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`${activeView}-${split ? 'split' : 'solo'}`}
              // Opacity + a short slide only: a blur filter or a scale transform resamples the
              // text and artwork while they come in, which read as a blurry, soft opening.
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -10 }}
              transition={{ duration: reducedMotion ? 0.01 : 0.28, ease: [0.22, 1, 0.36, 1] }}
              className={
                fullBleed
                  ? 'absolute inset-0'
                  : showcase !== 'none'
                  ? 'flex h-full w-full min-w-0 items-center justify-center'
                  : `flex h-full min-w-0 items-center ${
                      split
                        ? 'w-[min(44vw,620px)] shrink-0'
                        : activeView === 'compact_bar' && hasVisibleLighting
                        ? 'w-full justify-center pt-[32vh]'
                        : 'w-full justify-center'
                    }`
              }
              // Explicit cells: an exiting view or lyrics column must not push the stage track.
              style={showcase !== 'none' ? { gridColumn: 1, gridRow: 1 } : undefined}
            >
              {view && (
                <FullscreenViewBody
                  view={activeView}
                  chrome={chrome}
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
                className={showcase !== 'none' ? 'h-[68vh] w-full min-w-0' : 'h-[70vh] min-w-0 flex-1'}
                style={showcase !== 'none' ? { gridColumn: 2, gridRow: 1 } : undefined}
              >
                <LyricsColumn lyrics={lyrics} accent={accent} reducedMotion={reducedMotion} />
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
        className={`absolute bottom-6 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 p-1.5 ${
          dockSkin ? '' : 'rounded-[22px] border border-white/12 bg-black/35 shadow-[0_20px_60px_-20px_rgba(0,0,0,0.8)] backdrop-blur-2xl'
        }`}
        style={dockSkin?.style}
        onWheel={(e) => stepView(e.deltaY > 0 ? 1 : -1)}
        title={t('dynamic-island:fullscreenPlayer.keysHint')}
      >
        {dockSkin?.layers}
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
              <span className="relative whitespace-nowrap">
                {t(
                  id === 'glass_card'
                    ? 'dynamic-island:fullscreenPlayer.view_glass_card'
                    : `dynamic-island:behavior.presentations.${id}`
                )}
              </span>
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

      <FullscreenSettings
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        theme={theme}
        onTheme={setTheme}
        backdrop={backdrop}
        onBackdrop={setBackdrop}
        blur={backdropBlur}
        onBlur={(v) => setBackdropBlur(clampBackdropBlur(v))}
        lightingLevel={lightingLevel}
        onLightingLevel={setLightingLevel}
        vizMode={vizMode}
        onVizMode={setVizMode}
        lightingAvailable={Boolean(lighting)}
        accent={rgba(accent, 1)}
        reducedMotion={reducedMotion}
      />
    </motion.div>
  );
}
