import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { motion } from 'framer-motion';
import {
  CircleDot,
  Disc3,
  FastForward,
  Headphones,
  Heart,
  Minus,
  Plus,
  Rewind,
  Image as ImageIcon,
  Music2,
  Pause,
  Play,
  RectangleHorizontal,
  Repeat,
  Repeat1,
  ScrollText,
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
import { getLatestSpectrum, subscribeSpectrum } from '../../media/spectrumBus';
import { I18nEngine, useI18n } from '../../localization';
import { useLikedTrack } from '../../media/useLikedTrack';
import { useMediaTimeline } from '../../media/useMediaTimeline';
import { LyricsPanel } from '../dynamic-island/LyricsPanel';
import { MediaTimelineBar } from '../dynamic-island/MediaTimelineBar';

/** Same presentations as the island's music views (Behavior → Default Music Presentation). */
export type FullscreenView = 'compact_bar' | 'lyrics_card' | 'radial_studio' | 'vinyl_deck' | 'artwork_hero';

export const FULLSCREEN_VIEWS: { id: FullscreenView; icon: LucideIcon }[] = [
  { id: 'compact_bar', icon: RectangleHorizontal },
  { id: 'lyrics_card', icon: ScrollText },
  { id: 'radial_studio', icon: CircleDot },
  { id: 'vinyl_deck', icon: Disc3 },
  { id: 'artwork_hero', icon: ImageIcon },
];

export const isFullscreenView = (v: unknown): v is FullscreenView =>
  FULLSCREEN_VIEWS.some((x) => x.id === v);

export type Rgb = [number, number, number];
export const rgba = (c: Rgb, a: number) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;
export const toHex = (c: Rgb) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** Views that lay themselves out over the whole screen (no centred column, own lyrics slot). */
export const FULL_BLEED_VIEWS: FullscreenView[] = ['vinyl_deck'];

/** Everything a view needs to drive playback; built once by the shell. */
export interface PlayerControls {
  media: MediaSessionInfo;
  accent: Rgb;
  volume: number;
  onAction: (action: 'toggle' | 'next' | 'previous') => void;
  onSeek?: (positionSeconds: number) => Promise<boolean>;
  onShuffle: () => void;
  onRepeat: () => void;
  onVolume: (percent: number) => void;
  onActivity: () => void;
}

interface ViewProps {
  view: FullscreenView;
  c: PlayerControls;
  lyrics: SyncedLyricsState;
  /** Lyrics column open beside the view (not used by the lyrics card, which is all lyrics). */
  split: boolean;
  /** Lyrics requested; full-bleed views place them themselves. */
  lyricsOpen: boolean;
  reducedMotion: boolean;
}

const btn =
  'flex items-center justify-center rounded-full text-white/85 transition hover:bg-white/12 hover:text-white active:scale-95';
const hidden: CSSProperties = { visibility: 'hidden' };

// ---------------------------------------------------------------------------------------------
// Shared pieces

function Artwork({
  media,
  className = '',
  style,
  rounded = 'rounded-[28px]',
}: {
  media: MediaSessionInfo;
  className?: string;
  style?: CSSProperties;
  rounded?: string;
}) {
  return (
    <div className={`relative aspect-square shrink-0 overflow-hidden bg-white/8 ${rounded} ${className}`} style={style}>
      {media.artwork_data_url ? (
        <img src={media.artwork_data_url} alt="" className="h-full w-full object-cover" draggable={false} />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <Music2 className="h-1/3 w-1/3 text-white/25" />
        </div>
      )}
    </div>
  );
}

/** The album, unless it only repeats the track title (singles). */
const albumIfDistinct = (m: MediaSessionInfo) =>
  m.album && m.album.trim().toLowerCase() !== m.title.trim().toLowerCase() ? m.album : '';

function TitleBlock({
  media,
  align = 'left',
  size = 'xl',
}: {
  media: MediaSessionInfo;
  align?: 'left' | 'center';
  size?: 'xl' | 'lg' | 'md';
}) {
  const title = { xl: 'text-[clamp(26px,3vw,42px)]', lg: 'text-[clamp(22px,2.4vw,32px)]', md: 'text-[18px]' }[size];
  const sub = { xl: 'text-[clamp(15px,1.5vw,20px)]', lg: 'text-[clamp(14px,1.3vw,17px)]', md: 'text-[13px]' }[size];
  return (
    <div className={`min-w-0 ${align === 'center' ? 'text-center' : ''}`}>
      <h1 className={`truncate font-bold leading-tight tracking-tight ${title}`} title={media.title}>
        {media.title || '—'}
      </h1>
      <p className={`mt-1 truncate text-white/60 ${sub}`} title={media.artist}>
        {[media.artist, albumIfDistinct(media)].filter(Boolean).join(' — ')}
      </p>
    </div>
  );
}

function Timeline({ c, className = '' }: { c: PlayerControls; className?: string }) {
  return (
    <div className={className}>
      <MediaTimelineBar
        media={c.media}
        accentColor={rgba(c.accent, 1)}
        trackHeightClass="h-1.5"
        rightFormat="remaining"
        onSeek={c.media.can_seek === false ? undefined : c.onSeek}
        onActivity={c.onActivity}
      />
    </div>
  );
}

function Transport({
  c,
  size = 'lg',
  spread = false,
  className = '',
}: {
  c: PlayerControls;
  size?: 'lg' | 'md';
  /** Shuffle / repeat pushed to the edges (full-width rows). */
  spread?: boolean;
  className?: string;
}) {
  const m = c.media;
  const big = size === 'lg';
  const play = big ? 'h-[76px] w-[76px]' : 'h-14 w-14';
  const playIcon = big ? 'h-8 w-8' : 'h-6 w-6';
  const skip = big ? 'h-14 w-14' : 'h-11 w-11';
  const skipIcon = big ? 'h-7 w-7' : 'h-5 w-5';
  const accent = rgba(c.accent, 1);
  const repeatOn = m.repeat_mode === 'list' || m.repeat_mode === 'track';
  return (
    <div className={`flex items-center ${spread ? 'justify-between' : 'justify-center gap-8'} ${className}`}>
      <button
        type="button"
        aria-label="shuffle"
        onClick={c.onShuffle}
        className={`${btn} h-10 w-10 ${m.shuffle_active ? '' : 'text-white/50'}`}
        style={m.can_shuffle ? undefined : hidden}
      >
        <Shuffle className="h-5 w-5" style={m.shuffle_active ? { color: accent } : undefined} />
      </button>
      <span className={`flex items-center ${big ? 'gap-6' : 'gap-4'}`}>
        <button
          type="button"
          data-fs-prev
          onClick={() => c.onAction('previous')}
          className={`${btn} ${skip}`}
          style={m.can_skip_previous === false ? hidden : undefined}
        >
          <SkipBack className={`${skipIcon} fill-current`} />
        </button>
        <motion.button
          type="button"
          data-fs-toggle
          whileTap={{ scale: 0.92 }}
          onClick={() => c.onAction('toggle')}
          className={`flex items-center justify-center rounded-full bg-white text-black shadow-2xl transition hover:scale-[1.04] ${play}`}
        >
          {m.is_playing ? (
            <Pause className={`${playIcon} fill-current`} />
          ) : (
            <Play className={`ml-1 ${playIcon} fill-current`} />
          )}
        </motion.button>
        <button
          type="button"
          data-fs-next
          onClick={() => c.onAction('next')}
          className={`${btn} ${skip}`}
          style={m.can_skip_next === false ? hidden : undefined}
        >
          <SkipForward className={`${skipIcon} fill-current`} />
        </button>
      </span>
      <button
        type="button"
        aria-label="repeat"
        onClick={c.onRepeat}
        className={`${btn} h-10 w-10 ${repeatOn ? '' : 'text-white/50'}`}
        style={m.can_repeat ? undefined : hidden}
      >
        {m.repeat_mode === 'track' ? (
          <Repeat1 className="h-5 w-5" style={{ color: accent }} />
        ) : (
          <Repeat className="h-5 w-5" style={repeatOn ? { color: accent } : undefined} />
        )}
      </button>
    </div>
  );
}

export function VolumeRow({ c, className = '' }: { c: PlayerControls; className?: string }) {
  const Icon = c.volume === 0 ? VolumeX : c.volume < 50 ? Volume1 : Volume2;
  return (
    <div className={`flex items-center gap-3 text-white/60 ${className}`}>
      <button type="button" onClick={() => c.onVolume(c.volume === 0 ? 40 : 0)} className={`${btn} h-8 w-8`}>
        <Icon className="h-4 w-4" />
      </button>
      <input
        type="range"
        data-fs-volume
        min={0}
        max={100}
        value={c.volume}
        onChange={(e) => c.onVolume(Number(e.target.value))}
        className="h-1 flex-1 cursor-pointer appearance-none rounded-full"
        style={{
          accentColor: '#fff',
          background: `linear-gradient(90deg, rgba(255,255,255,0.9) ${c.volume}%, rgba(255,255,255,0.18) ${c.volume}%)`,
        }}
      />
      <span className="w-8 text-right text-[11px] tabular-nums">{Math.round(c.volume)}</span>
    </div>
  );
}

const lyricsMask: CSSProperties = {
  maskImage: 'linear-gradient(180deg, transparent 0%, #000 14%, #000 86%, transparent 100%)',
  WebkitMaskImage: 'linear-gradient(180deg, transparent 0%, #000 14%, #000 86%, transparent 100%)',
};

export function LyricsColumn({ lyrics, accent, align = 'left' }: { lyrics: SyncedLyricsState; accent: Rgb; align?: 'left' | 'center' }) {
  return (
    <div className="h-full min-h-0" style={lyricsMask}>
      <LyricsPanel state={lyrics} accentHex={rgba(accent, 1)} align={align} size="lg" />
    </div>
  );
}

/** Spinning slowly while playing; frozen in place (not reset) while paused. */
function spin(seconds: number, playing: boolean, reducedMotion: boolean): CSSProperties {
  if (reducedMotion) return {};
  return {
    animation: `fs-spin ${seconds}s linear infinite`,
    animationPlayState: playing ? 'running' : 'paused',
  };
}

// ---------------------------------------------------------------------------------------------
// Views

export function FullscreenViewBody(props: ViewProps) {
  switch (props.view) {
    case 'compact_bar':
      return <CompactBarView {...props} />;
    case 'lyrics_card':
      return <LyricsCardView {...props} />;
    case 'radial_studio':
      return <RadialStudioView {...props} />;
    case 'vinyl_deck':
      return <VinylDeckView {...props} />;
    default:
      return <ArtworkHeroView {...props} />;
  }
}

/** Big artwork, title, controls; the classic now-playing screen. */
function ArtworkHeroView({ c, split, reducedMotion }: ViewProps) {
  const art = (
    <motion.div
      initial={reducedMotion ? false : { scale: 0.86, y: 24, opacity: 0 }}
      animate={{ scale: c.media.is_playing ? 1 : 0.95, y: 0, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 240, damping: 28 }}
      className={split ? '' : 'mx-auto'}
      style={{ width: 'min(42vh, 100%)' }}
    >
      <Artwork
        media={c.media}
        className="w-full"
        style={{ boxShadow: `0 40px 120px -20px ${rgba(c.accent, 0.4)}, 0 24px 60px rgba(0,0,0,0.55)` }}
      />
    </motion.div>
  );
  return (
    <section className={`flex w-full flex-col ${split ? 'max-w-[500px]' : 'max-w-[560px] items-stretch'}`}>
      {art}
      <div className="mt-[4vh]">
        <TitleBlock media={c.media} align={split ? 'left' : 'center'} />
      </div>
      <Timeline c={c} className="mt-[3vh]" />
      <Transport c={c} spread={split} className="mt-[2.4vh]" />
      <VolumeRow c={c} className={`mt-[2.6vh] ${split ? '' : 'mx-auto w-full max-w-[320px]'}`} />
    </section>
  );
}

/** The island's compact bar, blown up into one wide glass card. */
function CompactBarView({ c, split, reducedMotion }: ViewProps) {
  return (
    <motion.section
      initial={reducedMotion ? false : { opacity: 0, y: 30, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 220, damping: 26 }}
      className={`flex w-full items-center gap-[clamp(20px,2.4vw,40px)] rounded-[36px] border border-white/12 bg-white/[0.07] p-[clamp(20px,2.4vw,36px)] shadow-[0_40px_120px_-30px_rgba(0,0,0,0.7)] backdrop-blur-2xl ${
        split ? 'max-w-[640px] flex-col items-stretch' : 'max-w-[1040px]'
      }`}
    >
      <Artwork
        media={c.media}
        rounded="rounded-[22px]"
        className={split ? 'mx-auto' : ''}
        style={{ width: split ? 'min(30vh, 260px)' : 'min(26vh, 240px)', boxShadow: `0 20px 60px -10px ${rgba(c.accent, 0.35)}` }}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-5">
        <TitleBlock media={c.media} size="lg" />
        <Timeline c={c} />
        <div className="flex items-center justify-between gap-6">
          <Transport c={c} size="md" className="!justify-start !gap-3" />
          <VolumeRow c={c} className="w-[min(220px,30%)]" />
        </div>
      </div>
    </motion.section>
  );
}

/** Lyrics first: they own the screen, the track sits small above and the controls below. */
function LyricsCardView({ c, lyrics, reducedMotion }: ViewProps) {
  return (
    <section className="flex h-full w-full max-w-[1100px] flex-col">
      <motion.div
        initial={reducedMotion ? false : { opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex items-center gap-4"
      >
        <Artwork media={c.media} rounded="rounded-2xl" style={{ width: 72 }} />
        <TitleBlock media={c.media} size="lg" />
      </motion.div>
      <motion.div
        data-fs-lyrics-panel
        initial={reducedMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.6, delay: 0.1 }}
        className="my-[3vh] min-h-0 flex-1"
      >
        <LyricsColumn lyrics={lyrics} accent={c.accent} align="center" />
      </motion.div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-8">
        <Timeline c={c} />
        <Transport c={c} size="md" />
        <VolumeRow c={c} />
      </div>
    </section>
  );
}

/** Circular artwork inside a ring of audio-reactive rays (the island's Radial Studio). */
function RadialStudioView({ c, split, reducedMotion }: ViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playingRef = useRef(c.media.is_playing);
  playingRef.current = c.media.is_playing;
  const accentRef = useRef(c.accent);
  accentRef.current = c.accent;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let frame = getLatestSpectrum();
    const unsubscribe = subscribeSpectrum((f) => (frame = f));
    const smooth = new Float32Array(120);
    let raf = 0;
    const draw = (now: number) => {
      const dpr = window.devicePixelRatio || 1;
      const size = canvas.clientWidth;
      if (canvas.width !== Math.round(size * dpr)) {
        canvas.width = canvas.height = Math.round(size * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);
      const n = smooth.length;
      const cx = size / 2;
      const r0 = size * 0.33;
      const bins = frame?.spectrum ?? [];
      const live = playingRef.current && bins.length > 0;
      const [r, g, b] = accentRef.current;
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(2, ((Math.PI * 2 * r0) / n) * 0.42);
      for (let i = 0; i < n; i++) {
        // Mirror the bins around the circle so lows sit at the top and the ring is symmetric.
        const half = i < n / 2 ? i : n - 1 - i;
        const target = live
          ? Math.min(1, bins[Math.floor((half / (n / 2)) * bins.length)] ?? 0)
          : 0.06 + 0.04 * Math.sin(now / 700 + i * 0.35);
        smooth[i] += (target - smooth[i]) * (target > smooth[i] ? 0.5 : 0.12);
        const v = smooth[i];
        const len = size * 0.02 + v * size * 0.15;
        const a = (i / n) * Math.PI * 2 - Math.PI / 2;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${0.3 + v * 0.65})`;
        ctx.beginPath();
        ctx.moveTo(cx + cos * r0, cx + sin * r0);
        ctx.lineTo(cx + cos * (r0 + len), cx + sin * (r0 + len));
        ctx.stroke();
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      unsubscribe();
    };
  }, []);

  const dial = split ? 'min(44vh, 440px)' : 'min(56vh, 600px)';
  return (
    <section className={`flex w-full flex-col items-center ${split ? 'max-w-[520px]' : 'max-w-[640px]'}`}>
      <motion.div
        data-fs-radial
        initial={reducedMotion ? false : { scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 180, damping: 24 }}
        className="relative aspect-square"
        style={{ width: dial }}
      >
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
        <div
          className="absolute left-1/2 top-1/2 aspect-square w-[60%] -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{ boxShadow: `0 0 120px -10px ${rgba(c.accent, 0.45)}` }}
        >
          <div className="h-full w-full" style={spin(40, c.media.is_playing, reducedMotion)}>
            <Artwork media={c.media} rounded="rounded-full" className="w-full" />
          </div>
        </div>
      </motion.div>
      <div className="mt-[2vh] w-full">
        <TitleBlock media={c.media} align="center" size="lg" />
      </div>
      <Timeline c={c} className="mt-[2.4vh] w-full" />
      <Transport c={c} className="mt-[2vh]" />
    </section>
  );
}

function useViewport() {
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return size;
}

/**
 * The island's Vinyl Deck at screen scale: a big record bleeding off the left edge with the seek
 * arc hugging it, centred track info + transport, and a utility column + vertical volume fader
 * on the right. With lyrics on, they take the centre and the track info folds into a header.
 */
function VinylDeckView({ c, lyrics, lyricsOpen, reducedMotion }: ViewProps) {
  const { t } = useI18n();
  const { w, h } = useViewport();
  const m = c.media;
  const { liked, toggleLiked } = useLikedTrack(m);
  const accent = rgba(c.accent, 1);
  const discR = Math.round(Math.min(h * 0.44, w * 0.32));
  const cx = Math.round(w * 0.015);
  const cy = Math.round(h / 2);
  const arcR = discR + 34;
  const centreLeft = cx + arcR + 72;
  const repeatOn = m.repeat_mode === 'list' || m.repeat_mode === 'track';

  return (
    <section data-fs-vinyl-deck className="absolute inset-0 text-white">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: `linear-gradient(100deg, rgba(3,6,14,0.82) 0%, ${rgba(c.accent.map((v) => Math.round(v * 0.24)) as Rgb, 0.8)} 48%, rgba(4,8,18,0.82) 100%)`,
        }}
      />

      {/* Record */}
      <motion.div
        aria-hidden
        initial={reducedMotion ? false : { x: -discR * 0.6, rotate: -40, opacity: 0 }}
        animate={{ x: 0, rotate: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 70, damping: 16 }}
        className="pointer-events-none absolute"
        style={{ left: cx - discR, top: cy - discR, width: discR * 2, height: discR * 2 }}
      >
        <div
          data-fs-vinyl
          className="absolute inset-0 rounded-full shadow-[0_0_120px_rgba(0,0,0,0.7)]"
          style={{
            ...spin(9, m.is_playing, reducedMotion),
            background:
              'repeating-radial-gradient(circle at 50% 50%, #0a0a0c 0px, #0a0a0c 2px, #17171b 2.6px, #0a0a0c 3.4px)',
          }}
        >
          <span
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full ring-4 ring-black/70"
            style={{ width: discR * 0.74, height: discR * 0.74, background: rgba(c.accent, 0.4) }}
          >
            {m.artwork_data_url && (
              <img src={m.artwork_data_url} alt="" className="h-full w-full object-cover" draggable={false} />
            )}
          </span>
          <span className="absolute left-1/2 top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black ring-1 ring-white/25" />
        </div>
        {/* Fixed sheen: stays put while the grooves spin underneath, like a real record. */}
        <span
          className="absolute inset-0 rounded-full"
          style={{
            background:
              'conic-gradient(from 20deg, transparent 0deg, rgba(255,255,255,0.10) 28deg, transparent 62deg, transparent 180deg, rgba(255,255,255,0.07) 208deg, transparent 240deg)',
          }}
        />
      </motion.div>

      <SeekArc c={c} cx={cx} cy={cy} r={arcR} width={w} height={h} />

      {/* Centre */}
      <div
        className={`absolute z-10 flex flex-col ${lyricsOpen ? 'gap-5 pb-24 pt-28' : 'items-center justify-center gap-6'}`}
        style={{ left: centreLeft, right: 190, top: 0, bottom: 0 }}
      >
        <div className={`w-full min-w-0 ${lyricsOpen ? '' : 'text-center'}`}>
          <p className={`truncate font-semibold text-white/65 ${lyricsOpen ? 'text-[14px]' : 'text-[clamp(14px,1.3vw,18px)]'}`}>
            {m.artist || m.source_app_name}
          </p>
          <h1
            className={`truncate font-extrabold uppercase leading-tight tracking-[0.02em] ${
              lyricsOpen ? 'text-[clamp(22px,2.2vw,30px)]' : 'text-[clamp(30px,3.6vw,56px)]'
            }`}
            title={m.title}
          >
            {m.title || '—'}
          </h1>
        </div>

        {lyricsOpen && (
          <div data-fs-lyrics-panel className="min-h-0 w-full flex-1">
            <LyricsColumn lyrics={lyrics} accent={c.accent} />
          </div>
        )}

        <div className={`flex items-center gap-4 ${lyricsOpen ? '' : 'flex-col'}`}>
          <div className="flex items-center rounded-full bg-black/30 px-1.5 py-1 ring-1 ring-white/10">
            <button
              type="button"
              onClick={toggleLiked}
              aria-pressed={liked}
              title={t('media:controls.favorite')}
              className={`${btn} h-10 w-10`}
            >
              <Heart className={`h-5 w-5 ${liked ? 'fill-rose-400 text-rose-400' : ''}`} />
            </button>
            <span className="mx-1 h-5 w-px bg-white/20" />
            <span className="flex h-10 items-center gap-2 px-3 text-[13px] text-white/75" title={m.source_app_name}>
              <Headphones className="h-4 w-4" />
              {m.source_app_name}
            </span>
          </div>
          <div className="flex items-center gap-2 rounded-[28px] bg-black/30 p-2 ring-1 ring-white/10">
            <button
              type="button"
              data-fs-prev
              onClick={() => c.onAction('previous')}
              title={t('media:controls.previous')}
              className="flex h-14 w-16 items-center justify-center rounded-[20px] text-white/90 transition hover:bg-white/10 active:scale-90"
              style={m.can_skip_previous === false ? hidden : undefined}
            >
              <Rewind className="h-7 w-7 fill-current" />
            </button>
            <button
              type="button"
              data-fs-toggle
              onClick={() => c.onAction('toggle')}
              className="flex h-16 w-20 items-center justify-center rounded-[22px] text-slate-950 transition hover:brightness-110 active:scale-95"
              style={{ background: accent, boxShadow: `0 10px 36px ${rgba(c.accent, 0.4)}` }}
            >
              {m.is_playing ? <Pause className="h-7 w-7 fill-current" /> : <Play className="ml-0.5 h-7 w-7 fill-current" />}
            </button>
            <button
              type="button"
              data-fs-next
              onClick={() => c.onAction('next')}
              title={t('media:controls.next')}
              className="flex h-14 w-16 items-center justify-center rounded-[20px] text-white/90 transition hover:bg-white/10 active:scale-90"
              style={m.can_skip_next === false ? hidden : undefined}
            >
              <FastForward className="h-7 w-7 fill-current" />
            </button>
          </div>
        </div>
      </div>

      {/* Right utility column + vertical fader */}
      <div className="absolute inset-y-0 z-10 flex flex-col items-center justify-center gap-3" style={{ right: 120 }}>
        <button
          type="button"
          aria-pressed={Boolean(m.shuffle_active)}
          disabled={!m.can_shuffle}
          onClick={c.onShuffle}
          title={t('media:controls.shuffle')}
          className={`${btn} h-11 w-11 disabled:opacity-30 ${m.shuffle_active ? 'bg-white/18' : 'text-white/60'}`}
        >
          <Shuffle className="h-5 w-5" />
        </button>
        <button
          type="button"
          aria-pressed={repeatOn}
          disabled={!m.can_repeat}
          onClick={c.onRepeat}
          className={`${btn} h-11 w-11 disabled:opacity-30 ${repeatOn ? 'bg-white/18' : 'text-white/60'}`}
        >
          {m.repeat_mode === 'track' ? <Repeat1 className="h-5 w-5" /> : <Repeat className="h-5 w-5" />}
        </button>
      </div>
      <VolumeFader c={c} />
    </section>
  );
}

/** Seek arc around the record's right edge; painted via refs at 4 Hz, drag or click to seek. */
function SeekArc({ c, cx, cy, r, width, height }: { c: PlayerControls; cx: number; cy: number; r: number; width: number; height: number }) {
  const m = c.media;
  const engine = useMediaTimeline(m);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const fillRef = useRef<SVGPathElement | null>(null);
  const thumbRef = useRef<SVGCircleElement | null>(null);
  const elapsedRef = useRef<SVGTextElement | null>(null);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const duration = Math.max(0, m.duration_precise_seconds ?? m.duration_seconds ?? 0);
  const START = 42;
  const END = -42;
  const SWEEP = START - END;
  const len = (r * SWEEP * Math.PI) / 180;
  const polar = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  };
  const a = polar(START);
  const b = polar(END);
  const path = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} A ${r} ${r} 0 0 0 ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;

  const paint = (ratio: number, position: number) => {
    const q = Math.max(0, Math.min(1, ratio));
    fillRef.current?.setAttribute('stroke-dasharray', `${(len * q).toFixed(1)} ${len.toFixed(1)}`);
    const p = polar(START - SWEEP * q);
    thumbRef.current?.setAttribute('cx', p.x.toFixed(1));
    thumbRef.current?.setAttribute('cy', p.y.toFixed(1));
    if (elapsedRef.current) elapsedRef.current.textContent = I18nEngine.formatMediaTime(position);
  };

  useEffect(() => {
    if (dragRatio !== null) {
      paint(dragRatio, dragRatio * duration);
      return;
    }
    let timer: number | null = null;
    const tick = () => {
      timer = null;
      const snap = engine.getSnapshot(performance.now());
      paint(snap.ratio, snap.positionSeconds);
      if (snap.isPlaying && !document.hidden) timer = window.setTimeout(tick, 250);
    };
    tick();
    return () => {
      if (timer !== null) window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, dragRatio, duration, r, cx, cy, m.is_playing, m.position_seconds, m.progress_seconds, m.track_id]);

  const ratioFromPointer = (e: ReactPointerEvent) => {
    const deg = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
    return (START - Math.max(END, Math.min(START, deg))) / SWEEP;
  };
  const seekable = m.can_seek !== false && duration > 0 && Boolean(c.onSeek);
  const label = { fill: 'rgba(255,255,255,0.72)', fontSize: 14, fontWeight: 600, style: { fontVariantNumeric: 'tabular-nums' as const } };

  return (
    <svg ref={svgRef} data-fs-seek-arc viewBox={`0 0 ${width} ${height}`} className="pointer-events-none absolute inset-0 z-[5] h-full w-full">
      <defs>
        <linearGradient id="fs-arc-fill" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor={rgba(c.accent, 1)} stopOpacity="0.85" />
          <stop offset="100%" stopColor="#ffffff" />
        </linearGradient>
      </defs>
      <path d={path} fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth={4} strokeLinecap="round" />
      <path
        ref={fillRef}
        d={path}
        fill="none"
        stroke="url(#fs-arc-fill)"
        strokeWidth={5}
        strokeLinecap="round"
        strokeDasharray={`0 ${len}`}
        style={{ filter: `drop-shadow(0 0 6px ${rgba(c.accent, 0.6)})` }}
      />
      <circle ref={thumbRef} cx={a.x} cy={a.y} r={dragRatio !== null ? 10 : 8} fill="#fff" />
      <text ref={elapsedRef} x={a.x + 18} y={a.y + 4} {...label}>
        0:00
      </text>
      <text x={b.x + 18} y={b.y + 8} {...label}>
        {duration > 0 ? I18nEngine.formatMediaTime(duration) : '--:--'}
      </text>
      {seekable && (
        <path
          d={path}
          fill="none"
          stroke="transparent"
          strokeWidth={40}
          className="cursor-pointer"
          style={{ pointerEvents: 'stroke' }}
          onPointerDown={(e) => {
            c.onActivity();
            (e.currentTarget as Element).setPointerCapture(e.pointerId);
            setDragRatio(ratioFromPointer(e));
          }}
          onPointerMove={(e) => {
            if (dragRatio !== null) setDragRatio(ratioFromPointer(e));
          }}
          onPointerUp={(e) => {
            if (dragRatio === null) return;
            const ratio = ratioFromPointer(e);
            setDragRatio(null);
            void c.onSeek?.(ratio * duration);
          }}
          onPointerCancel={() => setDragRatio(null)}
        />
      )}
    </svg>
  );
}

/** Vertical volume fader with +/- steppers on the right edge. */
function VolumeFader({ c }: { c: PlayerControls }) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const v = Math.max(0, Math.min(100, Math.round(c.volume)));
  const fromPointer = (clientY: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return v;
    return Math.round(Math.max(0, Math.min(1, (rect.bottom - clientY) / rect.height)) * 100);
  };
  return (
    <div data-fs-volume-fader className="absolute inset-y-0 z-10 flex flex-col items-center justify-center gap-3" style={{ right: 44 }}>
      <button type="button" onClick={() => c.onVolume(Math.min(100, v + 5))} className={`${btn} h-9 w-9`}>
        <Plus className="h-4 w-4" />
      </button>
      <div
        ref={trackRef}
        role="slider"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={v}
        tabIndex={0}
        className="relative w-2 cursor-pointer rounded-full bg-white/30 ring-1 ring-white/10"
        style={{ height: '34vh' }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
          c.onVolume(fromPointer(e.clientY));
        }}
        onPointerMove={(e) => dragging && c.onVolume(fromPointer(e.clientY))}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
      >
        <span className="absolute inset-x-0 bottom-0 rounded-full bg-white" style={{ height: `${v}%` }} />
        <span
          className="absolute left-1/2 h-5 w-5 -translate-x-1/2 translate-y-1/2 rounded-full bg-white shadow-lg"
          style={{ bottom: `${v}%` }}
        />
      </div>
      <button type="button" onClick={() => c.onVolume(Math.max(0, v - 5))} className={`${btn} h-9 w-9`}>
        <Minus className="h-4 w-4" />
      </button>
      <span className="text-[12px] tabular-nums text-white/60">{v}</span>
    </div>
  );
}
