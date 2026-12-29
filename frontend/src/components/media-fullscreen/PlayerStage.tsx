import { Suspense, lazy, useCallback, useState, type CSSProperties, type ReactNode } from 'react';
import { AnimatePresence, motion, type MotionProps } from 'framer-motion';
import { ChevronLeft, ChevronRight, Frame, Minimize2, Music2, Palette, Settings2, Wind, X } from 'lucide-react';
import { useI18n } from '../../localization';
import type { SyncedLyricsState } from '../../media/lyrics/useSyncedLyrics';
import type { LightingStudioConfig } from '../../types/liquidGlass';
import type { ArtworkPalette } from './artworkPalette';
import { FullscreenLighting } from './FullscreenLighting';
import { FLOAT_KEYFRAMES, HOVER_CSS, LyricsColumn } from './fullscreenParts';
import { HOLE_COVER_SCALE, SHOWCASE, lightingStage, showcaseGridTemplate, showcaseLayout } from './fullscreenLayout';
import { useGlassSkin } from './fullscreenTheme';
import {
  FULL_BLEED_VIEWS,
  FULLSCREEN_VIEWS,
  FullscreenViewBody,
  OWN_LYRICS_VIEWS,
  rgba,
  type FullscreenChrome,
  type FullscreenView,
  type PlayerControls,
  type Rgb,
} from './fullscreenViews';
import { backdropDim } from './fullscreenVisualizerPresets';
import { useLook } from './personalization/LookContext';
import { hex } from './personalization/resolve';
import { PlayerBackdrop } from './PlayerBackdrop';
import { useFit } from './useFit';

const PlaybackQueuePanel = lazy(() => import('../queue/PlaybackQueuePanel').then((m) => ({ default: m.PlaybackQueuePanel })));

/** Bars that are switched off come back while the pointer is this close to their edge. */
const EDGE_PX = 96;

export interface PlayerStageProps {
  controls: PlayerControls | null;
  lyrics: SyncedLyricsState;
  lyricsOpen: boolean;
  queueOpen: boolean;
  sourceName: string;
  lighting: LightingStudioConfig | null;
  /** The cover's own colours: light of the visualizer unless the look says otherwise. */
  coverAccent: Rgb;
  coverPalette: ArtworkPalette | null;
  backdropArt: string | null | undefined;
  image: string | null;
  suspended: boolean;
  /** No pointer for a while: bars and cursor rest. */
  idle: boolean;
  /** Shown inside the Personalization Studio: complete, awake, and not operable. */
  preview: boolean;
  settingsOpen: boolean;
  onOpenSettings: () => void;
  onOpenStudio: () => void;
  onView: (v: FullscreenView) => void;
  onStepView: (dir: 1 | -1) => void;
  onToggleLyrics: () => void;
  onToggleQueue: () => void;
  onCycleViz: () => void;
  onCycleSilk: () => void;
  onClose: () => void;
}

const ITEMS = { auto: 'center', top: 'flex-start', center: 'center', bottom: 'flex-end' } as const;
/** Narrow and upright frames (the player's own shape decides, so the Studio's preview shows it too). */
const FRAME_CSS = `
  @container (max-width: 1160px) { [data-fs-view-name=""] { display: none } }
  @container (max-aspect-ratio: 1/1) {
    [data-fs-glass-card] { flex-direction: column; height: auto !important; max-width: 660px !important; margin-inline: auto }
    [data-fs-card-cover] { width: 100%; height: auto }
    [data-fs-card-side] { gap: 28px; padding: 30px 34px !important }
  }`;

const JUSTIFY = { auto: 'center', left: 'flex-start', center: 'center', right: 'flex-end' } as const;

/** The player itself, drawn with the look around it (`useLook`). Fills its frame, whatever its size. */
export function PlayerStage(p: PlayerStageProps) {
  const { t } = useI18n();
  const k = (key: string) => t(`dynamic-island:fullscreenPlayer.${key}`);
  const look = useLook();
  const { cfg, view, mark, motion: m } = look;
  const glassTheme = cfg['theme.skin'] === 'liquid_glass';
  const pillSkin = useGlassSkin('pill', glassTheme || view === 'glass_card');
  const dockSkin = useGlassSkin('dock', glassTheme || view === 'glass_card');
  const queueSkin = useGlassSkin('sheet', glassTheme || view === 'glass_card');
  const [fluidWorks, setFluidWorks] = useState(true);
  const [edge, setEdge] = useState<'top' | 'bottom' | null>(null);
  const { controls } = p;
  const media = controls?.media;
  const vizMode = cfg['viz.mode'];
  const level = cfg['viz.level'];

  const fullBleed = FULL_BLEED_VIEWS.includes(view);
  const split = p.lyricsOpen && !OWN_LYRICS_VIEWS.includes(view);
  const hasVisibleLighting = Boolean(p.lighting && controls && !p.suspended && level !== 'off');
  // Dedicated fullscreen modes (4-edge shaders/bars/particles & vortex) frame the centered player;
  // only `studio_sync` places the Island's 3D stage beside the card, unless the user has put the
  // player somewhere: then the stage lies behind it like every other scene.
  const placed = cfg['layout.horizontal'] !== 'auto' || cfg['layout.vertical'] !== 'auto' || cfg['layout.arrangement'] !== 'stacked';
  const showcase = showcaseLayout(view, split, hasVisibleLighting && vizMode === 'studio_sync' && !placed);
  const stage = lightingStage(view, split, showcase);
  const fluid = cfg['background.type'] === 'fluid' && fluidWorks;

  const boxRef = useFit(cfg['layout.scale'] / 100, cfg);

  const onMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const h = e.currentTarget.clientHeight;
    setEdge(e.clientY < EDGE_PX ? 'top' : e.clientY > h - EDGE_PX ? 'bottom' : null);
  }, []);

  const chrome: FullscreenChrome = {
    glass: glassTheme,
    sourceName: p.sourceName,
    onOpenSettings: p.onOpenSettings,
    onToggleLyrics: p.onToggleLyrics,
    onNextView: () => p.onStepView(1),
    onClose: p.onClose,
  };
  /** A bar rests with the pointer, or stays away until its edge is touched. */
  const bar = (shown: boolean, side: 'top' | 'bottom') => {
    const on = !p.idle && (shown || (!p.preview && edge === side));
    return {
      animate: { opacity: on ? 1 : 0, transition: { duration: on ? 0.2 : shown ? 0.8 : 0.3 } },
      style: { zoom: cfg['layout.navScale'] / 100, ...(on || shown ? null : { visibility: 'hidden' as const, transition: 'visibility 0s 300ms' }) },
    };
  };
  const top = bar(cfg['show.header'], 'top');
  const bottom = bar(cfg['show.nav'], 'bottom');

  const pillBtn =
    'relative flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-full px-4 text-[13px] font-medium text-ink/85 fs-hover transition active:scale-95 disabled:opacity-30';
  /** Header pill skin: Liquid Glass, or the classic tint passed in. */
  const pill = (classicBg: string, active = false) => ({
    className: `${pillBtn} ${pillSkin ? (active ? 'ring-1 ring-ink/35 text-ink' : '') : classicBg}`,
    style: pillSkin?.style as CSSProperties | undefined,
  });

  const { transition: pace, ...how } = viewSwitch(m, cfg['motion.viewSwitch']);
  const spring = m.spring(240, 30);
  const slide = m.reduced ? 0 : 40 * m.intensity;

  return (
    <div
      data-fs-view={view}
      data-fs-scene={hasVisibleLighting ? vizMode : undefined}
      data-fs-hover={cfg['motion.hover'] ? 'on' : 'off'}
      onPointerMove={onMove}
      className="absolute inset-0 overflow-hidden bg-[#07070a] text-ink"
      style={{ ...(look.vars as CSSProperties), fontFamily: 'var(--fs-font)' }}
    >
      <style>{`@keyframes fs-spin { to { transform: rotate(360deg); } }
        ${FLOAT_KEYFRAMES} ${HOVER_CSS} ${FRAME_CSS}
        [data-fs-cover] { transition: scale 900ms cubic-bezier(0.22, 1, 0.36, 1); }
        [data-fs-scene='hole'] [data-fs-cover] { scale: ${HOLE_COVER_SCALE}; }`}</style>

      <PlayerBackdrop
        art={p.backdropArt}
        image={p.image}
        playing={Boolean(media?.is_playing)}
        suspended={p.suspended}
        onShown={setFluidWorks}
      />

      {/* The 3D scenes are light on dark: lower the backdrop a little so their colours stay pure. */}
      <motion.div
        aria-hidden
        initial={false}
        animate={{ opacity: hasVisibleLighting && (media?.is_playing || vizMode === 'hole') ? backdropDim(vizMode, fluid) : 0 }}
        transition={{ duration: 0.9 }}
        className="pointer-events-none absolute inset-0 bg-[#050509]"
      />

      {p.lighting && controls && !p.suspended && (
        <FullscreenLighting
          lighting={p.lighting}
          accent={p.coverAccent}
          palette={p.coverPalette}
          split={split}
          hasArtwork={Boolean(p.backdropArt)}
          view={view}
          stage={stage}
          level={level}
          vizMode={vizMode}
          silkStyle={cfg['viz.silkStyle']}
          isPlaying={Boolean(media?.is_playing)}
          awake={p.preview}
        />
      )}

      {/* Top bar: source · personalize · settings · back to island (lyrics live with the controls) */}
      <motion.header
        data-fs-header={cfg['show.header'] ? 'on' : 'off'}
        animate={top.animate}
        style={top.style}
        className="pointer-events-none absolute inset-x-0 top-0 z-20 grid grid-cols-[1fr_auto_1fr] items-center px-10 pt-8"
      >
        <span className="flex items-center gap-2.5 text-[13px] font-medium text-ink/70">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink/10">
            <Music2 className="h-3.5 w-3.5" />
          </span>
          {k('nowPlaying')}
          {media?.has_session && cfg['show.source'] && <span className="text-ink/40">· {p.sourceName}</span>}
        </span>

        <span />

        <span className="pointer-events-auto flex items-center justify-end gap-2">
          {p.lighting && (
            <button type="button" data-fs-viz-cycle onClick={p.onCycleViz} title={k('vizModeHint')} {...pill('bg-ink/[0.08]')}>
              {pillSkin?.layers}
              <Frame className="h-4 w-4" style={{ color: rgba(mark, 1) }} />
              {k(`vizModes.${vizMode}`)}
            </button>
          )}
          {p.lighting && vizMode === 'satin' && (
            <button type="button" data-fs-silk-cycle onClick={p.onCycleSilk} title={k('silkStyleHint')} {...pill('bg-ink/[0.08]')}>
              {pillSkin?.layers}
              <Wind className="h-4 w-4" style={{ color: rgba(mark, 1) }} />
              {k(`silkStyles.${cfg['viz.silkStyle']}`)}
            </button>
          )}
          <button type="button" data-fs-studio-open aria-haspopup="dialog" onClick={p.onOpenStudio} title={t('player-studio:openHint')} {...pill('bg-ink/[0.08]')}>
            {pillSkin?.layers}
            <Palette className="h-4 w-4" />
            {t('player-studio:open')}
          </button>
          <button
            type="button"
            data-fs-settings-open
            aria-haspopup="dialog"
            aria-expanded={p.settingsOpen}
            onClick={p.onOpenSettings}
            title={k('settingsHint')}
            {...pill(p.settingsOpen ? 'bg-ink/[0.18] text-ink' : 'bg-ink/[0.08]', p.settingsOpen)}
          >
            {pillSkin?.layers}
            <Settings2 className="h-4 w-4" />
            {k('settings')}
          </button>
          <button type="button" data-fs-close onClick={p.onClose} title={k('escHint')} {...pill('bg-ink/[0.08]')}>
            {pillSkin?.layers}
            <Minimize2 className="h-4 w-4" />
            {k('backToIsland')}
          </button>
        </span>
      </motion.header>

      {/* Stepped aside: drop the views too (radial rays, spinning record, timelines). */}
      {p.suspended ? null : !controls ? (
        <div className="relative flex h-full flex-col items-center justify-center gap-3 text-ink/60">
          <Music2 className="h-12 w-12 opacity-50" />
          <p className="text-lg">{k('nothingPlaying')}</p>
        </div>
      ) : (
        <main
          className={
            fullBleed
              ? // A lyrics column still on its way out would spread over the whole record.
                'absolute inset-0 z-10 [&>[data-fs-lyrics-panel]]:hidden'
              : showcase !== 'none'
              ? 'relative z-10 grid h-full w-full grid-rows-1 items-center justify-center pb-28 pt-24'
              : `relative z-10 mx-auto flex h-full w-full max-w-[1480px] items-center px-16 pb-28 pt-24 ${
                  split ? `justify-between gap-16 ${cfg['layout.horizontal'] === 'right' ? 'flex-row-reverse' : ''}` : 'justify-center'
                }`
          }
          style={
            showcase !== 'none'
              ? { gridTemplateColumns: showcaseGridTemplate(showcase), columnGap: SHOWCASE[showcase].gap }
              : // A view moved to the side goes all the way: wide screens keep no empty margin there.
              !split && !fullBleed && cfg['layout.horizontal'] !== 'auto'
              ? { maxWidth: 'none' }
              : undefined
          }
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`${view}-${split ? 'split' : 'solo'}`}
              ref={fullBleed ? undefined : boxRef}
              {...how}
              transition={pace}
              className={
                fullBleed
                  ? 'absolute inset-0'
                  : showcase !== 'none'
                  ? 'flex h-full w-full min-w-0 items-center justify-center'
                  : `flex h-full min-w-0 ${split ? 'w-[min(44cqw,620px)] shrink-0' : 'w-full'} ${
                      !split && view === 'compact_bar' && hasVisibleLighting && cfg['layout.vertical'] === 'auto' ? 'pt-[32cqh]' : ''
                    }`
              }
              // Explicit cells: an exiting view or lyrics column must not push the stage track.
              style={
                fullBleed
                  ? undefined
                  : showcase !== 'none'
                  ? { gridColumn: 1, gridRow: 1 }
                  : { alignItems: ITEMS[cfg['layout.vertical']], justifyContent: JUSTIFY[split ? 'auto' : cfg['layout.horizontal']] }
              }
            >
              <FullscreenViewBody view={view} chrome={chrome} c={controls} lyrics={p.lyrics} split={split} lyricsOpen={p.lyricsOpen} />
            </motion.div>
          </AnimatePresence>

          <AnimatePresence>
            {split && (
              <motion.section
                key="lyrics"
                data-fs-lyrics-panel
                initial={{ opacity: 0, x: slide }}
                // The view leaves first: only then is there room for the words.
                animate={{ opacity: 1, x: 0, transition: { ...spring, delay: m.time(0.28) } }}
                exit={{ opacity: 0, x: slide }}
                transition={spring}
                className={showcase !== 'none' ? 'h-[68cqh] w-full min-w-0' : 'h-[70cqh] min-w-0 flex-1'}
                style={showcase !== 'none' ? { gridColumn: 2, gridRow: 1 } : undefined}
              >
                <LyricsColumn lyrics={p.lyrics} media={controls.media} mark={mark} />
              </motion.section>
            )}
          </AnimatePresence>
        </main>
      )}

      {/* View dock: every presentation with its name, big targets, ‹ › to step, 1–6 / M keys. */}
      <motion.nav
        data-fs-views={cfg['show.nav'] ? 'on' : 'off'}
        aria-label={k('view')}
        animate={bottom.animate}
        className={`absolute bottom-6 left-1/2 z-20 flex items-center gap-1 p-1.5 ${
          dockSkin ? '' : 'rounded-[22px] border border-ink/[0.12] bg-black/35 shadow-[0_20px_60px_-20px_rgba(0,0,0,0.8)] backdrop-blur-2xl'
        }`}
        style={{ ...dockSkin?.style, x: '-50%', ...bottom.style }}
        onWheel={(e) => p.onStepView(e.deltaY > 0 ? 1 : -1)}
        title={k('keysHint')}
      >
        {dockSkin?.layers}
        <NavArrow id="prev" label={k('prevView')} onPress={() => p.onStepView(-1)}>
          <ChevronLeft className="h-5 w-5" />
        </NavArrow>
        {FULLSCREEN_VIEWS.map(({ id, icon: Icon }, i) => {
          const active = id === view;
          return (
            <button
              key={id}
              type="button"
              data-fs-view-option={id}
              aria-pressed={active}
              onClick={() => p.onView(id)}
              className={`relative flex h-12 items-center gap-2.5 rounded-2xl px-4 text-[13px] font-medium transition ${
                active ? 'text-ink' : 'fs-hover text-ink/60'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="fs-view-active"
                  transition={spring}
                  className="absolute inset-0 rounded-2xl bg-ink/[0.16] ring-1 ring-ink/20"
                />
              )}
              <Icon className="relative h-[18px] w-[18px]" style={active ? { color: rgba(mark, 1) } : undefined} />
              <span className="relative whitespace-nowrap" data-fs-view-name={active ? 'active' : ''}>
                {t(id === 'glass_card' ? 'dynamic-island:fullscreenPlayer.view_glass_card' : `dynamic-island:behavior.presentations.${id}`)}
              </span>
              <kbd className="relative rounded-md bg-ink/10 px-1.5 text-[10px] font-semibold text-ink/45">{i + 1}</kbd>
            </button>
          );
        })}
        <NavArrow id="next" label={k('nextView')} onPress={() => p.onStepView(1)}>
          <ChevronRight className="h-5 w-5" />
        </NavArrow>
      </motion.nav>

      {/* Play queue: a panel over the right edge of every view. */}
      <AnimatePresence>
        {p.queueOpen && !p.suspended && (
          <motion.aside
            key="queue"
            data-fs-queue-panel
            aria-label={t('player-studio:queue')}
            initial={{ opacity: 0, x: slide + 40 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: slide + 40 }}
            transition={spring}
            className={`absolute bottom-24 right-8 top-24 z-30 flex w-[min(440px,86cqw)] flex-col p-4 text-white ${
              queueSkin ? '' : 'rounded-[30px] border border-white/10 bg-[rgba(22,22,26,0.82)] shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)] backdrop-blur-2xl'
            }`}
            style={queueSkin?.style}
          >
            {queueSkin?.layers}
            <div className="mb-3 flex shrink-0 items-center justify-between pl-1">
              <h2 className="text-[17px] font-semibold tracking-[-0.01em]">{t('player-studio:queue')}</h2>
              <button
                type="button"
                data-fs-queue-close
                aria-label={t('player-studio:close')}
                onClick={p.onToggleQueue}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/80 transition hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:none]">
              <Suspense fallback={null}>
                <PlaybackQueuePanel density="studio" accentHex={hex(mark)} />
              </Suspense>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  );
}

function NavArrow({ id, label, onPress, children }: { id: 'prev' | 'next'; label: string; onPress: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      {...{ [`data-fs-view-${id}`]: '' }}
      aria-label={label}
      onClick={onPress}
      className="fs-hover flex h-12 w-9 items-center justify-center rounded-2xl text-ink/60 transition"
    >
      {children}
    </button>
  );
}

/** How one view makes room for the next. */
function viewSwitch(
  m: ReturnType<typeof useLook>['motion'],
  kind: 'slide' | 'fade' | 'zoom' | 'cut'
): Pick<MotionProps, 'initial' | 'animate' | 'exit' | 'transition'> {
  const plain = { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } };
  const transition = { duration: m.time(0.28), ease: [0.22, 1, 0.36, 1] };
  if (kind === 'cut') return { initial: { opacity: 1 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.01 } };
  if (m.reduced || kind === 'fade') return { ...plain, transition };
  const k = m.intensity;
  if (kind === 'zoom') {
    return {
      initial: { opacity: 0, scale: 1 - Math.min(0.3, 0.06 * k) },
      animate: { opacity: 1, scale: 1 },
      exit: { opacity: 0, scale: 1 + Math.min(0.3, 0.05 * k) },
      transition,
    };
  }
  // Opacity + a short slide only: a blur filter or a scale transform resamples the text and
  // artwork while they come in, which read as a blurry, soft opening.
  return { initial: { opacity: 0, y: 14 * k }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -10 * k }, transition };
}
