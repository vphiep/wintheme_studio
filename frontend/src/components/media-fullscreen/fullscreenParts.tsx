import { useEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ListMusic,
  MicVocal,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
  type LucideIcon,
} from 'lucide-react';
import type { MediaSessionInfo } from '../../types/liquidGlass';
import type { SyncedLyricsState } from '../../media/lyrics/useSyncedLyrics';
import { FramePacer, MOTION_GRID_MS } from '../../animations/framePacing';
import { subscribeSpectrum } from '../../media/spectrumBus';
import { useI18n } from '../../localization';
import { MediaTimelineBar } from '../dynamic-island/MediaTimelineBar';
import { FullscreenLyrics } from './FullscreenLyrics';
import { useGlassSkin } from './fullscreenTheme';
import type { PlayerControls } from './fullscreenViews';
import { luminance } from './personalization/colors';
import { useLook } from './personalization/LookContext';
import { css, hex } from './personalization/resolve';

/* The pieces the views are put together from. What the user can change about them is read from
 * `useLook`; a hidden piece renders nothing, so the ones around it close the gap. */

export type Align = 'left' | 'center' | 'right';

/** Secondary text: a share of the text colour, times the strength the user gave it. */
export const soft = (alpha: number): CSSProperties => ({
  color: `rgb(var(--fs-ink, 255 255 255) / calc(${alpha} * var(--fs-muted, 1)))`,
});
/** Space between the parts of a view, `n` hundredths of the player's height or width. */
export const gapY = (n: number) => `calc(${n}cqh * var(--fs-gap-y, 1))`;
export const gapX = (size: string) => `calc(${size} * var(--fs-gap-x, 1))`;

/** Size of a whole view: the user's scale, less where the screen is too small for it (`useFit`). */
export const FIT = 'var(--fs-fit, 1)';

export const btn =
  'fs-hover flex items-center justify-center rounded-full text-ink/85 transition active:scale-95';
const hidden: CSSProperties = { visibility: 'hidden' };
const EASE = [0.22, 1, 0.36, 1] as const;

const TEXT: Record<Align, string> = { left: 'text-left', center: 'text-center', right: 'text-right' };
const JUSTIFY: Record<Align, string> = { left: 'justify-start', center: 'justify-center', right: 'justify-end' };
/** Where a block narrower than its column sits in it. */
export const SELF: Record<Align, string> = { left: 'mr-auto', center: 'mx-auto', right: 'ml-auto' };

/** The alignment a view was designed with, unless the user chose another. */
export function useAlign(design: Align): Align {
  const chosen = useLook().cfg['layout.align'];
  return chosen === 'auto' ? design : chosen;
}

// ------------------------------------------------------------------------------------- artwork

/** The cover image, changing from song to song the way the user likes. Fills its parent. */
export function Cover({ media, className = '', style }: { media: MediaSessionInfo; className?: string; style?: CSSProperties }) {
  const { cfg, motion: m } = useLook();
  const src = media.artwork_data_url;
  const picture = src ? (
    <img src={src} alt="" className={`h-full w-full object-cover ${className}`} style={style} draggable={false} />
  ) : (
    <div className="flex h-full w-full items-center justify-center">
      <Music2 className="h-1/3 w-1/3 text-ink/25" />
    </div>
  );
  const change = m.reduced ? 'cut' : cfg['motion.trackChange'];
  const off =
    change === 'slide' ? { opacity: 0, x: `${Math.min(60, 26 * m.intensity)}%` } : change === 'zoom' ? { opacity: 0, scale: 1 + 0.16 * m.intensity } : { opacity: 0 };
  const gone =
    change === 'slide' ? { opacity: 0, x: `-${Math.min(60, 26 * m.intensity)}%` } : change === 'zoom' ? { opacity: 0, scale: 1 - Math.min(0.5, 0.12 * m.intensity) } : { opacity: 0 };
  return (
    <AnimatePresence initial={false}>
      <motion.div
        // The song, not the file: a sharper copy of the same cover takes over without a show.
        key={change === 'cut' ? 'cover' : `${media.title}|${media.artist}|${src ? 1 : 0}`}
        className="absolute inset-0"
        initial={off}
        animate={{ opacity: 1, x: 0, scale: 1 }}
        exit={gone}
        transition={{ duration: m.time(0.7), ease: EASE }}
      >
        {picture}
      </motion.div>
    </AnimatePresence>
  );
}

/** Light on the glass over the cover, and its rim; both off by default. */
export function CoverFinish() {
  const { cfg } = useLook();
  if (!cfg['artwork.border'] && !cfg['artwork.gloss']) return null;
  const white = (k: number) => `rgb(255 255 255 / calc(${k} * var(--fs-gloss, 0)))`;
  return (
    <span
      aria-hidden
      data-fs-cover-finish
      className="pointer-events-none absolute inset-0 rounded-[inherit]"
      style={{
        boxShadow: 'inset 0 0 0 2px rgb(255 255 255 / var(--fs-border, 0))',
        background: `linear-gradient(125deg, ${white(0.55)} 0%, ${white(0.16)} 32%, transparent 44%, transparent 76%, ${white(0.24)} 100%)`,
      }}
    />
  );
}

/** Lets a beat swell the element a little: real drum hits, eased in and out. */
function useBeat(ref: RefObject<HTMLElement>, on: boolean, amount: number) {
  useEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    let hit = 0;
    let value = 0;
    let last = performance.now();
    const unsubscribe = subscribeSpectrum((f) => (hit = Math.max(hit, f.playing ? f.beat : 0)));
    const pacer = new FramePacer();
    const draw = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      value += (hit - value) * (1 - Math.exp(-dt / (hit > value ? 0.05 : 0.24)));
      hit *= Math.exp(-dt / 0.08);
      el.style.transform = `scale(${(1 + value * 0.045 * amount).toFixed(4)})`;
      pacer.requestTick(draw, now, 1000 / 60);
    };
    pacer.request(draw);
    return () => {
      pacer.cancel();
      unsubscribe();
      el.style.transform = '';
    };
  }, [ref, on, amount]);
}

/** Hover feedback of the player's own buttons; `data-fs-hover="off"` on the frame removes it. */
export const HOVER_CSS = `
[data-fs-hover='on'] .fs-hover:hover { background-color: rgb(var(--fs-ink) / 0.12); color: rgb(var(--fs-ink)); }
[data-fs-hover='on'] .fs-hover-grow:hover { transform: scale(1.04); }`;

/** A slow rise and fall in steps of the shared motion grid (see framePacing.ts). */
export const FLOAT_KEYFRAMES = `@keyframes fs-float { ${Array.from({ length: 9 }, (_, i) => {
  const y = Math.sin((i / 8) * Math.PI * 2);
  return `${((i / 8) * 100).toFixed(1)}% { transform: translateY(calc(${y.toFixed(3)} * var(--fs-float, 0px))); animation-timing-function: steps(24); }`;
}).join(' ')} }`;
const FLOAT_MS = 8 * 24 * MOTION_GRID_MS;

/** Holds the cover: turned in space, floating or moving with the beat. */
export function Poise({ playing, className = '', style, children }: { playing: boolean; className?: string; style?: CSSProperties; children: ReactNode }) {
  const { cfg, motion: m } = useLook();
  const ref = useRef<HTMLDivElement>(null);
  const moves = m.reduced ? 'still' : cfg['artwork.motion'];
  useBeat(ref, moves === 'pulse' && playing, m.intensity);
  return (
    <div className={className} style={{ ...style, transform: cfg['artwork.tilt'] ? 'perspective(1400px) rotateY(var(--fs-tilt))' : undefined }}>
      <div
        ref={ref}
        style={
          moves === 'float'
            ? ({
                '--fs-float': `${(7 * m.intensity).toFixed(1)}px`,
                animationName: 'fs-float',
                animationDuration: `${FLOAT_MS}ms`,
                animationIterationCount: 'infinite',
                animationPlayState: playing ? 'running' : 'paused',
              } as CSSProperties)
            : undefined
        }
      >
        {children}
      </div>
    </div>
  );
}

export function Artwork({
  media,
  className = '',
  style,
  radius = 28,
  round = false,
}: {
  media: MediaSessionInfo;
  className?: string;
  style?: CSSProperties;
  /** Corners of the design in pixels; the user's own value takes its place. */
  radius?: number;
  /** Always a circle. */
  round?: boolean;
}) {
  return (
    <div
      className={`relative aspect-square shrink-0 overflow-hidden bg-ink/[0.08] ${className}`}
      style={{ borderRadius: round ? 9999 : `var(--fs-radius, ${radius}px)`, ...style }}
    >
      <Cover media={media} />
      <CoverFinish />
    </div>
  );
}

// ---------------------------------------------------------------------------------------- text

/** The album, unless it only repeats the track title (singles). */
export const albumIfDistinct = (m: MediaSessionInfo) =>
  m.album && m.album.trim().toLowerCase() !== m.title.trim().toLowerCase() ? m.album : '';

export const metaSize = (size: string) => `calc(${size} * var(--fs-meta, 1))`;

/** Weight of headlines: the design's, unless the user chose one. */
export function useTitleWeight(): CSSProperties {
  const weight = useLook().cfg['type.weight'];
  return weight === 'auto' ? {} : { fontWeight: Number(weight) };
}

export function TitleBlock({
  media,
  align = 'left',
  size = 'xl',
  style,
}: {
  media: MediaSessionInfo;
  align?: Align;
  size?: 'xl' | 'lg' | 'md';
  style?: CSSProperties;
}) {
  const { cfg } = useLook();
  const weight = useTitleWeight();
  const side = useAlign(align);
  const title = { xl: 'clamp(26px, 3cqw, 42px)', lg: 'clamp(22px, 2.4cqw, 32px)', md: '18px' }[size];
  const sub = { xl: 'clamp(15px, 1.5cqw, 20px)', lg: 'clamp(14px, 1.3cqw, 17px)', md: '13px' }[size];
  const line = [cfg['show.artist'] && media.artist, cfg['show.album'] && albumIfDistinct(media)].filter(Boolean).join(' — ');
  if (!cfg['show.title'] && !line) return null;
  return (
    <div className={`min-w-0 ${TEXT[side]}`} style={style}>
      {cfg['show.title'] && (
        <h1 className="truncate font-bold leading-tight tracking-tight" style={{ fontSize: metaSize(title), ...weight }} title={media.title}>
          {media.title || '—'}
        </h1>
      )}
      {line && (
        <p className="mt-1 truncate" style={{ fontSize: metaSize(sub), ...soft(0.6) }} title={media.artist}>
          {line}
        </p>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------ progress

/** Seek bar and times. `design` is the look of the view, used until the user picks another. */
export function Timeline({
  c,
  className = '',
  style,
  design = 'line',
  times = 'remaining',
}: {
  c: PlayerControls;
  className?: string;
  style?: CSSProperties;
  design?: 'line' | 'gradient';
  times?: 'remaining' | 'duration';
}) {
  const { cfg, mark2 } = useLook();
  if (!cfg['show.progress']) return null;
  const chosen = cfg['progress.style'];
  const look = chosen === 'auto' ? design : chosen;
  const time = cfg['progress.time'] === 'auto' ? times : cfg['progress.time'];
  const mark = css(c.mark);
  const fill =
    look === 'gradient'
      ? chosen === 'auto'
        ? `linear-gradient(90deg, ${css(c.mark, 0.55)} 0%, ${mark} 100%)`
        : `linear-gradient(90deg, ${mark} 0%, ${css(mark2)} 100%)`
      : look === 'glow'
      ? mark
      : undefined;
  return (
    <div className={className} style={style} data-fs-progress={look}>
      <MediaTimelineBar
        media={c.media}
        accentColor={mark}
        trackHeightClass="h-1.5"
        thickness={cfg['progress.thickness'] ?? undefined}
        timelineStyle={look === 'wave' ? 'wavy' : 'bar'}
        fillGradient={fill}
        glowActive={look === 'glow'}
        showThumb={cfg['progress.thumb']}
        rightFormat={time === 'duration' ? 'duration' : 'remaining'}
        showTimes={time !== 'hidden'}
        onSeek={c.media.can_seek === false ? undefined : c.onSeek}
        onActivity={c.onActivity}
      />
    </div>
  );
}

// ----------------------------------------------------------------------------------- transport

const DESIGN = {
  /** The wide glass card: five buttons spread evenly, the play button grows with the frame. */
  xl: { play: 'clamp(84px, 7cqw, 116px)', playIcon: 40, skip: 64, skipIcon: 36, side: 56, sideIcon: 28, inner: 0, outer: 0 },
  lg: { play: '76px', playIcon: 32, skip: 56, skipIcon: 28, side: 40, sideIcon: 20, inner: 24, outer: 32 },
  md: { play: '56px', playIcon: 24, skip: 44, skipIcon: 20, side: 40, sideIcon: 20, inner: 16, outer: 32 },
};

/** Shuffle · previous · play · next · repeat, in the button style the user chose. */
export function Transport({
  c,
  size = 'lg',
  spread = false,
  align = 'center',
  outer,
  className = '',
  style,
}: {
  c: PlayerControls;
  size?: 'xl' | 'lg' | 'md';
  /** Shuffle / repeat pushed to the edges (full-width rows). */
  spread?: boolean;
  align?: Align;
  /** Space between shuffle / repeat and the rest, in pixels. */
  outer?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const { t } = useI18n();
  const { cfg } = useLook();
  const kind = cfg['controls.style'];
  const glass = useGlassSkin('button', kind === 'glass');
  const side = useAlign(align);
  if (!cfg['show.controls']) return null;

  const m = c.media;
  const k = kind === 'compact' ? 0.78 : 1;
  const d = DESIGN[size];
  const gap = (cfg['controls.gap'] / 100) * (kind === 'compact' ? 0.55 : 1);
  const mark = css(c.mark);
  const modes = cfg['show.modes'];
  const repeatOn = m.repeat_mode === 'list' || m.repeat_mode === 'track';
  const solid = cfg['controls.icons'] === 'filled' ? 'fill-current' : '';

  const disc = (px: number, plain: string): { className: string; style: CSSProperties } => {
    const box = { width: px * k, height: px * k };
    if (glass) return { className: `relative ${btn}`, style: { ...(glass.style as CSSProperties), ...box } };
    if (kind === 'circular') return { className: `${btn} bg-ink/10 ring-1 ring-ink/20`, style: box };
    return { className: `${btn} ${plain}`, style: box };
  };
  const icon = (px: number): CSSProperties => ({ width: px * k, height: px * k });
  const wide = size === 'xl';
  // Edge to edge as designed. Closer: a shorter row. Wider: out to where the glyphs, not the round
  // areas around them, line up with the seek bar, and a little into the card's margin.
  const reach = Math.min(1, Math.max(0, gap - 1) / 1.2) * 20;
  const row: CSSProperties | undefined =
    wide && kind !== 'floating'
      ? { minWidth: 'max-content', ...(reach ? { width: `calc(100% + ${reach * 2}px)`, marginInline: -reach } : { maxWidth: `${Math.round(gap * 100)}%` }) }
      : undefined;
  const quiet = wide ? '!text-ink/70' : '';
  const side1 = disc(d.side, m.shuffle_active ? '' : quiet);
  const side2 = disc(d.side, repeatOn ? '' : quiet);
  const skip = disc(d.skip, wide ? '!text-ink' : '');
  const dark = luminance(c.mark) > 0.3;
  const play =
    kind === 'minimal'
      ? { className: 'text-ink', style: undefined }
      : kind === 'glass'
      ? { className: 'relative text-ink', style: glass?.style }
      : kind === 'circular'
      ? { className: `${dark ? 'text-black' : 'text-white'} ring-1 ring-white/30`, style: { background: mark, boxShadow: `0 10px 40px -8px ${css(c.mark, 0.6)}` } }
      : {
          className: `bg-ink text-black ${wide ? '' : 'shadow-2xl'}`,
          style: wide ? { boxShadow: `0 0 0 8px rgba(255,255,255,0.08), 0 0 60px ${css(c.accent, 0.45)}, 0 18px 40px rgba(0,0,0,0.45)` } : undefined,
        };
  const playIcon = d.playIcon * (kind === 'minimal' ? 1.45 : 1);
  const PlayMark = m.is_playing ? Pause : Play;
  const RepeatMark = m.repeat_mode === 'track' ? Repeat1 : Repeat;

  return (
    <div
      data-fs-transport={kind}
      className={`flex items-center ${spread && kind !== 'floating' ? 'justify-between' : JUSTIFY[side]} ${className}`}
      style={{ ...style, opacity: cfg['controls.opacity'] / 100, zoom: cfg['controls.size'] / 100 }}
    >
      <div
        className={`flex items-center ${spread && kind !== 'floating' ? 'mx-auto w-full shrink-0 justify-between' : ''} ${
          kind === 'floating' ? 'rounded-full border border-ink/[0.12] bg-[rgba(16,16,22,0.62)] px-4 py-2 shadow-[0_24px_60px_-18px_rgba(0,0,0,0.85)] backdrop-blur-xl' : ''
        }`}
        style={{ gap: (outer ?? d.outer) * gap, ...row }}
      >
        {modes && (
          <button
            type="button"
            data-fs-shuffle
            aria-label={t('media:controls.shuffle')}
            aria-pressed={Boolean(m.shuffle_active)}
            onClick={c.onShuffle}
            className={side1.className}
            style={m.can_shuffle ? side1.style : { ...side1.style, ...hidden }}
          >
            {glass?.layers}
            <Shuffle style={{ ...icon(d.sideIcon), ...(m.shuffle_active ? { color: mark } : null) }} />
          </button>
        )}
        <span className={wide && kind !== 'floating' ? 'contents' : 'flex items-center'} style={{ gap: d.inner * gap }}>
          <button
            type="button"
            data-fs-prev
            aria-label={t('media:controls.previous')}
            onClick={() => c.onAction('previous')}
            className={skip.className}
            style={m.can_skip_previous === false ? { ...skip.style, ...hidden } : skip.style}
          >
            {glass?.layers}
            <SkipBack className={solid} style={icon(d.skipIcon)} />
          </button>
          <motion.button
            type="button"
            data-fs-toggle
            whileTap={{ scale: 0.92 }}
            aria-label={m.is_playing ? t('media:controls.pause') : t('media:controls.play')}
            onClick={() => c.onAction('toggle')}
            className={`flex shrink-0 items-center justify-center fs-hover-grow transition ${kind === 'compact' ? 'rounded-[18px]' : 'rounded-full'} ${play.className}`}
            style={{ ...play.style, width: `calc(${d.play} * ${k})`, height: `calc(${d.play} * ${k})` }}
          >
            {kind === 'glass' && glass?.layers}
            <PlayMark className={solid} style={{ ...icon(playIcon), marginLeft: m.is_playing ? 0 : 4 * k }} />
          </motion.button>
          <button
            type="button"
            data-fs-next
            aria-label={t('media:controls.next')}
            onClick={() => c.onAction('next')}
            className={skip.className}
            style={m.can_skip_next === false ? { ...skip.style, ...hidden } : skip.style}
          >
            {glass?.layers}
            <SkipForward className={solid} style={icon(d.skipIcon)} />
          </button>
        </span>
        {modes && (
          <button
            type="button"
            data-fs-repeat
            aria-label={t(`media:controls.repeat_${m.repeat_mode ?? 'none'}`)}
            aria-pressed={repeatOn}
            onClick={c.onRepeat}
            className={side2.className}
            style={m.can_repeat ? side2.style : { ...side2.style, ...hidden }}
          >
            {glass?.layers}
            <RepeatMark style={{ ...icon(d.sideIcon), ...(repeatOn ? { color: mark } : null) }} />
          </button>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------ volume, toggles

function PanelToggle({
  id,
  label,
  hint,
  icon: Icon,
  on,
  onPress,
  c,
  className = '',
}: {
  id: 'lyrics' | 'queue';
  label: string;
  hint: string;
  icon: LucideIcon;
  on: boolean;
  onPress: () => void;
  c: PlayerControls;
  className?: string;
}) {
  return (
    <button
      type="button"
      {...{ [`data-fs-${id}`]: '' }}
      aria-pressed={on}
      aria-label={label}
      title={hint}
      onClick={onPress}
      className={`${btn} h-9 w-9 shrink-0 ${on ? 'bg-ink/[0.16] text-ink ring-1 ring-ink/25' : 'text-ink/60'} ${className}`}
    >
      <Icon className="h-[18px] w-[18px]" style={on ? { color: css(c.mark) } : undefined} />
    </button>
  );
}

/** Lyrics on/off and the play queue, part of each view's controls. */
export function PanelToggles({ c, className }: { c: PlayerControls; className?: string }) {
  const { t } = useI18n();
  const { cfg } = useLook();
  const lyrics = t('dynamic-island:fullscreenPlayer.lyrics');
  const queue = t('player-studio:queue');
  return (
    <>
      {cfg['show.lyricsButton'] && c.onToggleLyrics && (
        <PanelToggle id="lyrics" label={lyrics} hint={`${lyrics} (L)`} icon={MicVocal} on={Boolean(c.lyricsOpen)} onPress={c.onToggleLyrics} c={c} className={className} />
      )}
      {cfg['show.queueButton'] && c.onToggleQueue && (
        <PanelToggle id="queue" label={queue} hint={`${queue} (Q)`} icon={ListMusic} on={Boolean(c.queueOpen)} onPress={c.onToggleQueue} c={c} className={className} />
      )}
    </>
  );
}

export const volumeIcon = (volume: number) => (volume === 0 ? VolumeX : volume < 50 ? Volume1 : Volume2);

/** Volume slider with the panel toggles at its end; whatever of them is left when some are off. */
export function VolumeRow({
  c,
  narrow,
  className = '',
  style,
}: {
  c: PlayerControls;
  /** Set to keep the slider short, on this side of the column unless the user aligned it otherwise. */
  narrow?: Align;
  className?: string;
  style?: CSSProperties;
}) {
  const { t } = useI18n();
  const { cfg } = useLook();
  const side = useAlign(narrow ?? 'center');
  const toggles = (cfg['show.lyricsButton'] && c.onToggleLyrics) || (cfg['show.queueButton'] && c.onToggleQueue);
  const Icon = volumeIcon(c.volume);
  if (!cfg['show.volume']) {
    if (!toggles) return null;
    return (
      <div className={`flex items-center gap-2 ${JUSTIFY[side]} ${narrow ? 'w-full' : ''} ${className}`} style={style}>
        <PanelToggles c={c} />
      </div>
    );
  }
  return (
    <div className={`flex items-center gap-3 text-ink/60 ${narrow ? `w-full max-w-[380px] ${SELF[side]}` : ''} ${className}`} style={style}>
      <button type="button" aria-label={t('media:volume')} onClick={() => c.onVolume(c.volume === 0 ? 40 : 0)} className={`${btn} h-8 w-8`}>
        <Icon className="h-4 w-4" />
      </button>
      <input
        type="range"
        data-fs-volume
        min={0}
        max={100}
        value={c.volume}
        aria-label={t('media:volume')}
        onChange={(e) => c.onVolume(Number(e.target.value))}
        className="h-1 min-w-0 flex-1 cursor-pointer appearance-none rounded-full"
        style={{
          accentColor: '#fff',
          background: `linear-gradient(90deg, rgb(var(--fs-ink) / 0.9) ${c.volume}%, rgb(var(--fs-ink) / 0.18) ${c.volume}%)`,
        }}
      />
      <span className="w-8 text-right text-[11px] tabular-nums">{Math.round(c.volume)}</span>
      {toggles && (
        <>
          <span aria-hidden className="h-5 w-px shrink-0 bg-ink/15" />
          <span className="flex shrink-0 items-center gap-1">
            <PanelToggles c={c} />
          </span>
        </>
      )}
    </div>
  );
}

// -------------------------------------------------------------------------------------- lyrics

/** Lyrics beside or instead of the player: active line large and centred, on a panel if wanted. */
export function LyricsColumn({
  lyrics,
  media,
  mark,
  align = 'left',
  scale = 'lg',
}: {
  lyrics: SyncedLyricsState;
  media: MediaSessionInfo;
  mark: PlayerControls['mark'];
  align?: Align;
  scale?: 'lg' | 'xl';
}) {
  const { cfg } = useLook();
  const panel = cfg['lyrics.panel'] / 100;
  const blur = cfg['lyrics.panelBlur'];
  const chosen = cfg['lyrics.align'];
  return (
    <div
      className="h-full min-h-0"
      data-fs-lyrics-backing={panel > 0 || blur > 0 || undefined}
      style={
        panel > 0 || blur > 0
          ? {
              borderRadius: 28,
              padding: '18px 28px',
              background: `rgba(8, 8, 14, ${panel})`,
              backdropFilter: blur > 0 ? `blur(${blur}px)` : undefined,
              WebkitBackdropFilter: blur > 0 ? `blur(${blur}px)` : undefined,
            }
          : undefined
      }
    >
      <FullscreenLyrics state={lyrics} media={media} accentHex={hex(mark)} align={chosen === 'auto' ? align : chosen} scale={scale} />
    </div>
  );
}
