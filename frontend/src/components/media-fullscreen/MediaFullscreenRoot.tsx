import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { listen } from '@tauri-apps/api/event';
import { motion, useReducedMotion } from 'framer-motion';
import { I18nProvider } from '../../localization';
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
import { TimelineIsolationContext, acceptNewestIslandState } from '../../media/playbackTimelineStore';
import { paletteFromPixels } from './artworkPalette';
import { AmbientWash } from './AmbientWash';
import { useSharpMedia } from '../../media/sharpArtwork';
import { resolveEffectiveMediaArtwork } from '../../media/mediaSiteBranding';
import { MUSIC_VIEW_STORAGE_KEY } from '../../media/musicViewStorage';
import { MEDIA_PROVIDER_LABEL, detectMediaProvider } from '../dynamic-island/activity/islandActivityCoordinator';
import { FULLSCREEN_VIEWS, isFullscreenView, rgba, type FullscreenView, type PlayerControls, type Rgb } from './fullscreenViews';
import { FullscreenSettings } from './FullscreenSettings';
import { PlayerStage } from './PlayerStage';
import { readBackgroundImage } from './personalization/backgroundImage';
import { luminance } from './personalization/colors';
import { LookProvider } from './personalization/LookContext';
import { resolveLook, type CoverColors } from './personalization/resolve';
import { useSamples } from './personalization/sample';
import { SETTINGS, effective, type SettingId } from './personalization/schema';
import type { PreviewFrame } from './personalization/FullscreenPersonalizationStudio';
import { usePersonalization } from './personalization/usePersonalization';

const PersonalizationStudio = lazy(() =>
  import('./personalization/FullscreenPersonalizationStudio').then((m) => ({ default: m.FullscreenPersonalizationStudio }))
);

/** "Pin full screen": the now-playing track over the whole monitor. Esc returns to the island. */
export function MediaFullscreenRoot() {
  return (
    <I18nProvider>
      <MediaFullscreen />
    </I18nProvider>
  );
}

const FALLBACK_ACCENT: Rgb = [244, 114, 182];
const NO_ARTWORK_COLORS: CoverColors = { accent: FALLBACK_ACCENT, palette: null, light: 0 };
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

/** Average colour of the artwork, lifted so it reads as an accent on a dark backdrop, the four
 *  colours the cover is made of (null without a cover), and how bright it is. */
function useArtworkColors(src: string | undefined): CoverColors {
  const [colors, setColors] = useState<CoverColors>(NO_ARTWORK_COLORS);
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
      let light = 0;
      for (let i = 0; i < data.length; i += 4) {
        const max = Math.max(data[i], data[i + 1], data[i + 2]);
        const min = Math.min(data[i], data[i + 1], data[i + 2]);
        // Weight saturated pixels so a grey border doesn't wash the accent out.
        const weight = 1 + (max - min) / 32;
        r += data[i] * weight;
        g += data[i + 1] * weight;
        b += data[i + 2] * weight;
        w += weight;
        light += luminance([data[i], data[i + 1], data[i + 2]]) / (data.length / 4);
      }
      const lift = (v: number) => Math.round(Math.min(255, 70 + (v / w) * 0.85));
      c.width = c.height = 40;
      ctx.drawImage(img, 0, 0, 40, 40);
      const palette = paletteFromPixels(ctx.getImageData(0, 0, 40, 40).data);
      setColors({ accent: [lift(r), lift(g), lift(b)], palette, light });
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

/** The next value of a choice, for the player's one-key switches. */
function following<T extends string>(id: SettingId, value: T): T {
  const { options } = SETTINGS[id] as { options: readonly string[] };
  return options[(options.indexOf(value) + 1) % options.length] as T;
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches('textarea, select, input:not([type=range]):not([type=checkbox]):not([type=color])'));

function MediaFullscreen() {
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
  // Motion-sensitive users start without the moving light; it is one click away.
  const personal = usePersonalization(reducedMotion);
  const { quick } = personal;
  const studio = personal.session !== null;
  const [image, setImage] = useState(readBackgroundImage);
  const [queueOpen, setQueueOpen] = useState(false);
  // The Studio's preview has a view, lyrics and a queue of its own: the player's stay as they are.
  const [preview, setPreview] = useState<{ view: FullscreenView; lyrics: boolean; queue: boolean }>({
    view: 'artwork_hero',
    lyrics: false,
    queue: false,
  });
  const [frame, setFrame] = useState<PreviewFrame | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const idleTimer = useRef<number | null>(null);
  const volumeTimer = useRef<number | null>(null);

  const heldMedia = useHeld(island?.media.has_session ? island.media : null, SONG_GAP_MS);
  const rawMedia = useSharpMedia(heldMedia ?? island?.media ?? null, island?.config.hires_artwork_enabled !== false);
  const effectiveMediaArt = resolveEffectiveMediaArtwork(rawMedia);
  const realMedia: MediaSessionInfo | null = rawMedia
    ? { ...rawMedia, artwork_data_url: effectiveMediaArt.primaryUrl }
    : null;
  const playing = Boolean(realMedia?.has_session);

  const activeView: FullscreenView = view ?? 'artwork_hero';
  const shownView = studio ? preview.view : activeView;
  const lyricsShown = studio ? preview.lyrics : lyricsOpen;
  const queueShown = studio ? preview.queue : queueOpen;
  const showsLyrics = shownView === 'lyrics_card' || lyricsShown;
  const realLyrics = useSyncedLyrics(realMedia ?? EMPTY_MEDIA, showsLyrics && playing);
  const noLyrics = realLyrics.status === 'missing' || realLyrics.status === 'error' || (realLyrics.status === 'ready' && !realLyrics.result?.synced);
  const samples = useSamples({ media: studio && !playing, lyrics: studio && showsLyrics && (!playing || noLyrics) });
  const media = samples.media ?? realMedia;
  const lyrics = samples.lyrics ?? realLyrics;
  // The scene and backdrop keep the last cover's colours until the next cover is there.
  const heldArt = useHeld(media?.artwork_data_url, SONG_GAP_MS);
  const backdropArt = media?.has_session ? heldArt : null;
  const cover = useArtworkColors(backdropArt ?? undefined);

  const cfg = useMemo(() => effective(personal.look, shownView), [personal.look, shownView]);
  const look = useMemo(() => resolveLook(cfg, shownView, cover, reducedMotion), [cfg, shownView, cover, reducedMotion]);
  const { accent, mark } = look;

  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    void tauriClient
      .getIslandState()
      .then((s) => {
        setIsland((prev) => acceptNewestIslandState(prev, s));
        setView((v) => v ?? initialView(s.config));
      })
      .catch(() => setView((v) => v ?? initialView(undefined)));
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
    void tauriClient.mediaFullscreenLeaving().catch(() => undefined);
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

  const toggleLyrics = useCallback(() => setLyricsOpen((v) => !v), []);
  const toggleQueue = useCallback(() => setQueueOpen((v) => !v), []);

  const controls: PlayerControls | null = useMemo(() => {
    if (!media?.has_session) return null;
    return {
      media,
      accent,
      mark,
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
      lyricsOpen: lyricsShown,
      onToggleLyrics: shownView === 'lyrics_card' ? undefined : toggleLyrics,
      queueOpen: queueShown,
      onToggleQueue: toggleQueue,
    };
  }, [media, accent, mark, shownVolume, changeVolume, wake, lyricsShown, queueShown, shownView, toggleLyrics, toggleQueue]);

  const stepView = useCallback((dir: 1 | -1) => {
    setView((v) => {
      const n = FULLSCREEN_VIEWS.length;
      const i = FULLSCREEN_VIEWS.findIndex((x) => x.id === (v ?? 'artwork_hero'));
      return FULLSCREEN_VIEWS[(i + dir + n) % n].id;
    });
  }, []);

  const openStudio = useCallback(() => {
    setSettingsOpen(false);
    setPreview({ view: activeView, lyrics: lyricsOpen, queue: false });
    personal.open();
  }, [activeView, lyricsOpen, personal.open]);
  const closeStudio = useCallback(() => {
    personal.close();
    setFrame(null);
  }, [personal.close]);

  const cycleViz = () => quick({ 'viz.mode': following('viz.mode', cfg['viz.mode']) }, activeView);
  const cycleSilk = () => quick({ 'viz.silkStyle': following('viz.silkStyle', cfg['viz.silkStyle']) }, activeView);

  useEffect(() => {
    // The Studio has keys of its own; the player behind it is only a picture.
    if (studio) return;
    const onKey = (e: KeyboardEvent) => {
      wake();
      if (isTyping(e.target)) {
        if (e.key === 'Escape') (e.target as HTMLElement).blur();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if ((settingsOpen || queueOpen) && e.key === 'Escape') {
        // Esc closes what lies on top first, the player on the next press.
        e.preventDefault();
        if (settingsOpen) setSettingsOpen(false);
        else setQueueOpen(false);
      } else if (e.key === 'p' || e.key === 'P') {
        openStudio();
      } else if (e.key === 'q' || e.key === 'Q') {
        toggleQueue();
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
        quick({ 'viz.level': following('viz.level', cfg['viz.level']) }, activeView);
      } else if (e.key === 'g' || e.key === 'G') {
        cycleViz();
      } else if ((e.key === 'f' || e.key === 'F') && cfg['viz.mode'] === 'satin') {
        cycleSilk();
      } else if (e.key === 't' || e.key === 'T') {
        quick({ 'theme.skin': following('theme.skin', cfg['theme.skin']) }, activeView);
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

  // The sheet is a form: the chrome and cursor stay while it is open.
  const resting = idle && !settingsOpen && !queueOpen && !studio;
  const provider = media ? detectMediaProvider(media) : 'unknown';
  const sourceName =
    provider !== 'unknown' ? MEDIA_PROVIDER_LABEL[provider] : media?.source_app_name || MEDIA_PROVIDER_LABEL.unknown;

  /** The Studio shows the player itself, smaller: same page, same WebGL context, live settings. */
  const placed: CSSProperties =
    studio && frame
      ? {
          width: frame.width,
          height: frame.height,
          transform: `translate(${frame.x}px, ${frame.y}px) scale(${frame.scale})`,
          borderRadius: 18 / frame.scale,
          boxShadow: `0 ${30 / frame.scale}px ${90 / frame.scale}px ${-20 / frame.scale}px rgba(0, 0, 0, 0.85), 0 0 0 ${1 / frame.scale}px rgba(255, 255, 255, 0.14)`,
        }
      : { width: '100%', height: '100%' };

  return (
    <motion.div
      data-fs-root
      onPointerMove={wake}
      onPointerDown={wake}
      initial={{ opacity: 0 }}
      animate={{ opacity: closing ? 0 : 1 }}
      transition={{ duration: reducedMotion ? 0.01 : closing ? 0.34 : 0.42, ease: [0.22, 1, 0.36, 1] }}
      className="fixed inset-0 overflow-hidden bg-[#07070a] text-white select-none"
      style={{ cursor: resting ? 'none' : 'default' }}
    >
      {studio && backdropArt && (
        <div aria-hidden className="absolute inset-0 opacity-20" style={{ transform: 'scale(1.25)' }}>
          <AmbientWash src={backdropArt} />
        </div>
      )}
      <div
        data-media-fullscreen
        data-fs-preview={studio || undefined}
        // Only to look at while the Studio is open: no clicks, no focus, nothing read out.
        {...(studio ? { inert: '', 'aria-hidden': true } : null)}
        className="absolute left-0 top-0 overflow-hidden"
        style={{
          ...placed,
          containerType: 'size',
          transformOrigin: '0 0',
          pointerEvents: studio ? 'none' : undefined,
          transition: reducedMotion ? undefined : 'transform 520ms cubic-bezier(0.22, 1, 0.36, 1), border-radius 520ms ease',
        }}
      >
        <LookProvider value={look}>
          <TimelineIsolationContext.Provider value={Boolean(samples.media)}>
            {view && (
              <PlayerStage
                controls={controls}
                lyrics={lyrics}
                lyricsOpen={lyricsShown}
                queueOpen={queueShown}
                sourceName={sourceName}
                lighting={lighting}
                coverAccent={cover.accent}
                coverPalette={cover.palette}
                backdropArt={backdropArt}
                image={image}
                suspended={suspended}
                idle={resting}
                preview={studio}
                settingsOpen={settingsOpen}
                onOpenSettings={() => setSettingsOpen(true)}
                onOpenStudio={openStudio}
                onView={setView}
                onStepView={stepView}
                onToggleLyrics={toggleLyrics}
                onToggleQueue={toggleQueue}
                onCycleViz={cycleViz}
                onCycleSilk={cycleSilk}
                onClose={close}
              />
            )}
          </TimelineIsolationContext.Provider>
        </LookProvider>
      </div>

      <FullscreenSettings
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        cfg={cfg}
        onChange={(patch) => quick(patch, activeView)}
        onOpenStudio={openStudio}
        hasImage={image !== null}
        lightingAvailable={Boolean(lighting)}
        accent={rgba(mark, 1)}
        reducedMotion={reducedMotion}
      />

      {studio && (
        <Suspense fallback={null}>
          <PersonalizationStudio
            personal={personal}
            preview={preview}
            onPreview={setPreview}
            onFrame={setFrame}
            onClose={closeStudio}
            image={image}
            onImage={setImage}
            hasLighting={Boolean(lighting)}
            sampleMedia={samples.media !== null}
            sampleLyrics={samples.lyrics !== null}
            reducedMotion={reducedMotion}
          />
        </Suspense>
      )}
    </motion.div>
  );
}
