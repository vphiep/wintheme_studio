import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { motion } from 'framer-motion';
import {
  CircleDot,
  Disc3,
  Headphones,
  Heart,
  Minus,
  Plus,
  Image as ImageIcon,
  Layers,
  RectangleHorizontal,
  ScrollText,
  type LucideIcon,
} from 'lucide-react';
import type { MediaSessionInfo } from '../../types/liquidGlass';
import type { SyncedLyricsState } from '../../media/lyrics/useSyncedLyrics';
import { FramePacer, spinTiming } from '../../animations/framePacing';
import { getLatestSpectrum, subscribeSpectrum } from '../../media/spectrumBus';
import { I18nEngine, useI18n } from '../../localization';
import { useLikedTrack } from '../../media/useLikedTrack';
import { useMediaTimeline } from '../../media/useMediaTimeline';
import {
  Artwork,
  Cover,
  CoverFinish,
  FIT,
  LyricsColumn,
  PanelToggles,
  Poise,
  Timeline,
  TitleBlock,
  Transport,
  SELF,
  VolumeRow,
  btn,
  gapX,
  gapY,
  metaSize,
  soft,
  useAlign,
  useTitleWeight,
} from './fullscreenParts';
import { GlassCardView } from './GlassCardView';
import { useGlassSkin } from './fullscreenTheme';
import { useLook } from './personalization/LookContext';

/** Same presentations as the island's music views (Behavior → Default Music Presentation). */
export type FullscreenView =
  | 'compact_bar'
  | 'lyrics_card'
  | 'radial_studio'
  | 'vinyl_deck'
  | 'artwork_hero'
  /** Fullscreen only: one wide Liquid Glass card over the artwork. */
  | 'glass_card';

export const FULLSCREEN_VIEWS: { id: FullscreenView; icon: LucideIcon }[] = [
  { id: 'compact_bar', icon: RectangleHorizontal },
  { id: 'lyrics_card', icon: ScrollText },
  { id: 'radial_studio', icon: CircleDot },
  { id: 'vinyl_deck', icon: Disc3 },
  { id: 'artwork_hero', icon: ImageIcon },
  { id: 'glass_card', icon: Layers },
];

/** Views that place the lyrics themselves (no lyrics column opened beside them). */
export const OWN_LYRICS_VIEWS: FullscreenView[] = ['lyrics_card', 'vinyl_deck', 'glass_card'];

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
  /** Glows and shadows, and the colour of what is switched on. */
  accent: Rgb;
  mark: Rgb;
  volume: number;
  onAction: (action: 'toggle' | 'next' | 'previous') => void;
  onSeek?: (positionSeconds: number) => Promise<boolean>;
  onShuffle: () => void;
  onRepeat: () => void;
  onVolume: (percent: number) => void;
  onActivity: () => void;
  /** Lyrics column state; the toggle sits with the controls (absent in the lyrics card). */
  lyricsOpen?: boolean;
  onToggleLyrics?: () => void;
  /** Play queue panel. */
  queueOpen?: boolean;
  onToggleQueue?: () => void;
}

/** Player-level state and actions some views put on screen themselves. */
export interface FullscreenChrome {
  /** Liquid Glass theme: content sits on glass panels. */
  glass: boolean;
  sourceName: string;
  /** Opens the player's settings sheet (theme, background, lighting). */
  onOpenSettings: () => void;
  onToggleLyrics: () => void;
  onNextView: () => void;
  onClose: () => void;
}

interface ViewProps {
  view: FullscreenView;
  chrome: FullscreenChrome;
  c: PlayerControls;
  lyrics: SyncedLyricsState;
  /** Lyrics column open beside the view (not used by the lyrics card, which is all lyrics). */
  split: boolean;
  /** Lyrics requested; full-bleed views place them themselves. */
  lyricsOpen: boolean;
}

/** Rough size of the spinning covers: large enough for the finest steps (60 per second). */
const SPIN_DISC_PX = 480;

/** `speed`: the user's factor, 0 for a still disc. Spinning slowly while playing; frozen in place (not reset) while paused. */
function spin(seconds: number, playing: boolean, speed: number): CSSProperties {
  if (speed <= 0) return {};
  seconds = Math.round((seconds / speed) * 100) / 100;
  return {
    animationName: 'fs-spin',
    animationDuration: `${seconds}s`,
    animationTimingFunction: spinTiming(SPIN_DISC_PX, seconds),
    animationIterationCount: 'infinite',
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
    case 'glass_card':
      return <GlassCardView {...props} />;
    default:
      return <ArtworkHeroView {...props} />;
  }
}

/**
 * Size of the big cover of a column view: `share` hundredths of the height times the user's
 * factor, as long as `rest` pixels stay free for the title and the controls under it.
 */
const coverSize = (share: number, rest: number, width: string) =>
  `min(${share}cqh * var(--fs-art, 1), max(${share}cqh, 100cqh - ${rest}px), ${width})`;

/** Big artwork, title, controls; the classic now-playing screen. */
function ArtworkHeroView({ c, split, chrome }: ViewProps) {
  const { cfg, motion: m } = useLook();
  const panel = useGlassSkin('panel', chrome.glass);
  const playing = c.media.is_playing;
  const side = split ? 'stacked' : cfg['layout.arrangement'];
  const row = side !== 'stacked';
  const place = useAlign('center');
  const gaps = panel ? [2.6, 2, 1.6, 1.6] : [4, 3, 2.4, 2.6];
  const art = cfg['show.artwork'] && (
    <motion.div
      // The `hole` scene draws the cover smaller, to fit inside the black hole's shadow.
      data-fs-cover={panel || row ? undefined : ''}
      initial={m.entrance ? { scale: 1 - Math.min(0.5, 0.14 * m.intensity), y: 24 * m.intensity, opacity: 0 } : false}
      animate={{ scale: playing ? 1 : 1 - 0.05 * Math.min(1, m.intensity || 1), y: 0, opacity: 1 }}
      transition={m.spring(240, 28)}
      className={`shrink-0 ${split || row ? '' : SELF[place]}`}
      // The glass panel adds padding: a smaller cover keeps the column clear of the header and dock.
      style={{ width: row ? `min(${panel ? 44 : 52}cqh * var(--fs-art, 1), 62cqh, 40cqw)` : coverSize(panel ? 33 : 42, panel ? 600 : 530, '100%') }}
    >
      <Poise playing={playing}>
        <Artwork
          media={c.media}
          className="w-full"
          style={{
            boxShadow: `0 40px 120px -20px rgb(${c.accent.join(' ')} / calc(0.4 * var(--fs-shadow, 1))), 0 24px 60px rgb(0 0 0 / calc(0.55 * var(--fs-shadow, 1)))`,
          }}
        />
      </Poise>
    </motion.div>
  );
  return (
    <section
      className={`relative flex w-full ${
        row ? `${side === 'art_right' ? 'flex-row-reverse' : 'flex-row'} items-center justify-center` : `flex-col ${split ? '' : 'items-stretch'}`
      } ${panel ? 'p-[clamp(22px,2.4cqw,36px)]' : ''}`}
      style={{ ...(panel?.style as CSSProperties), maxWidth: row ? 1240 : split ? 500 : 'calc(560px * max(1, var(--fs-art, 1)))', columnGap: gapX('clamp(32px, 4.4cqw, 84px)'), zoom: FIT }}
    >
      {panel?.layers}
      {art}
      <div className={row ? 'min-w-0 max-w-[560px] flex-1' : 'w-full min-w-0'}>
        <TitleBlock media={c.media} align={split || row ? 'left' : 'center'} style={{ marginTop: row || !art ? 0 : gapY(gaps[0]) }} />
        <Timeline c={c} style={{ marginTop: gapY(gaps[1]) }} />
        <Transport c={c} spread={split} align={row ? 'left' : 'center'} style={{ marginTop: gapY(gaps[2]) }} />
        <VolumeRow c={c} narrow={split ? undefined : row ? 'left' : 'center'} style={{ marginTop: gapY(gaps[3]) }} />
      </div>
    </section>
  );
}

/** The island's compact bar, blown up into one wide glass card (compact horizontal silhouette). */
function CompactBarView({ c, split, chrome }: ViewProps) {
  const { cfg, motion: m } = useLook();
  const panel = useGlassSkin('panel', chrome.glass);
  const right = useAlign('left') === 'right';
  const art = (width: string, radius: number, blur: string) =>
    cfg['show.artwork'] && (
      <Poise playing={c.media.is_playing} className="shrink-0" style={{ width: `calc(${width} * var(--fs-art, 1))` }}>
        <Artwork
          media={c.media}
          radius={radius}
          className="w-full"
          style={{ boxShadow: `${blur} rgb(${c.accent.join(' ')} / calc(0.35 * var(--fs-shadow, 1)))` }}
        />
      </Poise>
    );
  return (
    <motion.section
      initial={m.entrance ? { opacity: 0, y: 30 * m.intensity } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={m.spring(220, 26)}
      className={`relative flex w-full ${
        panel ? '' : 'rounded-[36px] border border-ink/[0.12] bg-ink/[0.07] shadow-[0_40px_120px_-30px_rgba(0,0,0,0.7)] backdrop-blur-2xl'
      } ${split ? 'max-w-[500px] flex-col p-6' : 'max-w-[1040px] items-center p-[clamp(20px,2.4cqw,36px)]'}`}
      style={{ ...panel?.style, gap: split ? 'calc(20px * var(--fs-gap-y, 1))' : gapX('clamp(20px, 2.4cqw, 40px)'), zoom: FIT }}
    >
      {panel?.layers}
      {split ? (
        <>
          <div className={`flex items-center gap-4 ${right ? 'flex-row-reverse' : ''}`}>
            {art('88px', 16, '0 16px 40px -10px')}
            <TitleBlock media={c.media} size="md" />
          </div>
          <Timeline c={c} />
          <div className="flex flex-col" style={{ gap: 'calc(12px * var(--fs-gap-y, 1))' }}>
            <Transport c={c} size="md" spread />
            <VolumeRow c={c} />
          </div>
        </>
      ) : (
        <>
          {art('min(26cqh, 240px)', 22, '0 20px 60px -10px')}
          <div className="flex min-w-0 flex-1 flex-col" style={{ gap: 'calc(20px * var(--fs-gap-y, 1))' }}>
            <TitleBlock media={c.media} size="lg" />
            <Timeline c={c} />
            <div className="flex items-center justify-between gap-6">
              <Transport c={c} size="md" align="left" outer={12} />
              <VolumeRow c={c} className={cfg['show.volume'] ? 'w-[min(280px,36%)]' : ''} />
            </div>
          </div>
        </>
      )}
    </motion.section>
  );
}

/** Lyrics first: they own the screen, the track sits small above and the controls below. */
function LyricsCardView({ c, lyrics, chrome }: ViewProps) {
  const { cfg, motion: m } = useLook();
  const bar = useGlassSkin('dock', chrome.glass);
  const right = useAlign('left') === 'right';
  const above = cfg['controls.bar'] === 'top';
  // With parts of the bar hidden, what is left sits together in the middle.
  const full = cfg['show.progress'] && cfg['show.controls'];
  const row = Boolean(cfg['show.progress'] || cfg['show.controls'] || cfg['show.volume'] || cfg['show.queueButton']);
  const controls = row && (
    <div
      data-fs-control-bar={cfg['controls.bar']}
      className={`relative items-center ${full ? 'grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]' : 'flex justify-center'} ${bar ? 'px-7 py-4' : ''}`}
      style={{ ...(bar?.style as CSSProperties), columnGap: gapX('32px') }}
    >
      {bar?.layers}
      <Timeline c={c} className={full ? '' : 'min-w-0 max-w-[620px] flex-1'} />
      <Transport c={c} size="md" />
      <VolumeRow c={c} className={cfg['show.volume'] ? (full ? '' : 'w-[260px]') : full ? 'justify-end' : ''} />
    </div>
  );
  return (
    <section className="flex h-full w-full max-w-[1100px] flex-col" style={{ rowGap: gapY(3), zoom: FIT }}>
      <motion.div
        initial={m.entrance ? { opacity: 0, y: -12 * m.intensity } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: m.time(0.4) }}
        className={`flex items-center gap-4 ${right ? 'flex-row-reverse' : cfg['layout.align'] === 'center' ? 'justify-center' : ''}`}
      >
        {cfg['show.artwork'] && (
          <Poise playing={c.media.is_playing} className="shrink-0" style={{ width: 'calc(72px * var(--fs-art, 1))' }}>
            <Artwork media={c.media} radius={16} className="w-full" />
          </Poise>
        )}
        <TitleBlock media={c.media} size="lg" />
      </motion.div>
      {above && controls}
      <motion.div
        data-fs-lyrics-panel
        initial={m.entrance ? { opacity: 0 } : false}
        animate={{ opacity: 1 }}
        transition={{ duration: m.time(0.6), delay: m.time(0.1) }}
        className="min-h-0 flex-1"
      >
        <LyricsColumn lyrics={lyrics} media={c.media} mark={c.mark} align="center" scale="xl" />
      </motion.div>
      {!above && controls}
    </section>
  );
}

/** Circular artwork inside a ring of audio-reactive rays (the island's Radial Studio). */
function RadialStudioView({ c, split, chrome }: ViewProps) {
  const { cfg, motion: m } = useLook();
  const panel = useGlassSkin('panel', chrome.glass);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playingRef = useRef(c.media.is_playing);
  playingRef.current = c.media.is_playing;
  const accentRef = useRef(c.mark);
  accentRef.current = c.mark;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let frame = getLatestSpectrum();
    const unsubscribe = subscribeSpectrum((f) => (frame = f));
    const smooth = new Float32Array(120);
    const pacer = new FramePacer();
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
      pacer.requestTick(draw, now, 1000 / 60);
    };
    pacer.request(draw);
    return () => {
      pacer.cancel();
      unsubscribe();
    };
  }, []);

  // Sized so dial + title + seek + transport + volume fit between the header and the dock.
  const side = split ? 'stacked' : cfg['layout.arrangement'];
  const row = side !== 'stacked';
  const place = useAlign('center');
  const dial = split
    ? 'min(38cqh * var(--fs-art, 1), 460px, 100%)'
    : row
    ? 'min(58cqh * var(--fs-art, 1), 70cqh, 42cqw)'
    : `min(${panel ? 40 : 46}cqh * var(--fs-art, 1), max(${panel ? 40 : 46}cqh, 100cqh - 530px), ${panel ? 460 : 540}px * max(1, var(--fs-art, 1)))`;
  return (
    <section
      className={`relative flex w-full items-center ${row ? `${side === 'art_right' ? 'flex-row-reverse' : 'flex-row'} justify-center` : 'flex-col'} ${
        panel ? 'px-[clamp(22px,2.4cqw,36px)] pb-[clamp(20px,2.2cqw,32px)] pt-2' : ''
      }`}
      style={{ ...(panel?.style as CSSProperties), maxWidth: row ? 1240 : split ? 520 : 'calc(640px * max(1, var(--fs-art, 1)))', columnGap: gapX('clamp(32px, 4cqw, 76px)'), zoom: FIT }}
    >
      {panel?.layers}
      <motion.div
        data-fs-radial
        initial={m.entrance ? { scale: 1 - Math.min(0.6, 0.2 * m.intensity), opacity: 0 } : false}
        animate={{ scale: 1, opacity: 1 }}
        transition={m.spring(180, 24)}
        className={`relative aspect-square shrink-0 ${row ? '' : SELF[place]}`}
        style={{ width: dial }}
      >
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
        {cfg['show.artwork'] && (
          <div
            className="absolute left-1/2 top-1/2 aspect-square w-[60%] -translate-x-1/2 -translate-y-1/2 rounded-full"
            style={{ boxShadow: `0 0 120px -10px rgb(${c.accent.join(' ')} / calc(0.45 * var(--fs-shadow, 1)))` }}
          >
            <div className="h-full w-full" style={spin(40, c.media.is_playing, m.reduced ? 0 : cfg['artwork.spin'] / 100)}>
              <Artwork media={c.media} round className="w-full" />
            </div>
          </div>
        )}
      </motion.div>
      <div className={row ? 'min-w-0 max-w-[560px] flex-1' : 'w-full'}>
        <TitleBlock media={c.media} align={row ? 'left' : 'center'} size="lg" style={{ marginTop: row ? 0 : gapY(2) }} />
        <Timeline c={c} className="w-full" style={{ marginTop: gapY(2.4) }} />
        <Transport c={c} align={row ? 'left' : 'center'} style={{ marginTop: gapY(2) }} />
        <VolumeRow c={c} narrow={row ? 'left' : 'center'} style={{ marginTop: gapY(2.2) }} />
      </div>
    </section>
  );
}

/** Layout size of an element that fills the player's frame, in the player's own pixels. */
function useFrameSize() {
  const ref = useRef<HTMLElement | null>(null);
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () =>
      setSize((s) => (el.clientWidth && (s.w !== el.clientWidth || s.h !== el.clientHeight) ? { w: el.clientWidth, h: el.clientHeight } : s));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, ...size };
}

/**
 * The island's Vinyl Deck at screen scale: a big record bleeding off the left edge with the seek
 * arc hugging it, centred track info + transport, and a utility column + vertical volume fader
 * on the right. With lyrics on, they take the centre and the track info folds into a header.
 */
function VinylDeckView({ c, lyrics, lyricsOpen, chrome }: ViewProps) {
  const { cfg, motion: k, accent } = useLook();
  const bar = useGlassSkin('dock', chrome.glass);
  const { t } = useI18n();
  const { ref, w, h } = useFrameSize();
  const m = c.media;
  const { liked, toggleLiked } = useLikedTrack(m);
  const weight = useTitleWeight();
  const align = useAlign(lyricsOpen ? 'left' : 'center');
  const size = cfg['artwork.size'] / 100;
  const record = cfg['show.artwork'];
  const discR = Math.round(Math.min(Math.min(h * 0.44, w * 0.32) * size, Math.max(h * 0.44, h * 0.5 - 60), w * 0.36));
  const cx = Math.round(w * 0.015);
  const cy = Math.round(h / 2);
  const arcR = discR + 34;
  const centreLeft = cx + arcR + 72 * (cfg['layout.gapX'] / 100);
  // Same inset on both sides: the track info and transport sit on the screen's centre line
  // (they used to centre between the record and the fader, ~60% across). The fader needs 190px.
  const centreInset = record || cfg['show.progress'] ? Math.max(centreLeft, 190) : 190;
  // An upright screen has no width to give away: there the track sits between record and fader.
  const rightInset = w < h ? 130 : centreInset;
  const items = { left: 'items-start', center: 'items-center', right: 'items-end' }[align];
  const words = { left: 'text-left', center: 'text-center', right: 'text-right' }[align];
  const favourite = cfg['show.favorite'];
  const toggles = (cfg['show.lyricsButton'] && c.onToggleLyrics) || (cfg['show.queueButton'] && c.onToggleQueue);
  const source = cfg['show.source'] && m.source_app_name;

  return (
    <section ref={ref} data-fs-vinyl-deck className="absolute inset-0 text-ink">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          // Light enough that the lighting around the record (and behind the lyrics) shows
          // through; the darkest band sits under the text on the right only.
          background: `linear-gradient(100deg, rgba(3,6,14,0.1) 0%, rgba(3,6,14,0.22) 26%, ${rgba(accent.map((v) => Math.round(v * 0.24)) as Rgb, 0.34)} 52%, rgba(4,8,18,0.5) 100%)`,
        }}
      />

      {/* Record */}
      {record && (
        <motion.div
          aria-hidden
          initial={k.entrance ? { x: -discR * 0.6 * Math.min(1.6, k.intensity), rotate: -40 * k.intensity, opacity: 0 } : false}
          animate={{ x: 0, rotate: 0, opacity: 1 }}
          transition={k.spring(70, 16)}
          className="pointer-events-none absolute"
          style={{ left: cx - discR, top: cy - discR, width: discR * 2, height: discR * 2 }}
        >
          <div
            data-fs-vinyl
            className="absolute inset-0 rounded-full shadow-[0_0_120px_rgba(0,0,0,0.7)]"
            style={{
              ...spin(9, m.is_playing, k.reduced ? 0 : cfg['artwork.spin'] / 100),
              background:
                'repeating-radial-gradient(circle at 50% 50%, #0a0a0c 0px, #0a0a0c 2px, #17171b 2.6px, #0a0a0c 3.4px)',
            }}
          >
            <span
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full ring-4 ring-black/70"
              style={{ width: discR * 0.74, height: discR * 0.74, background: rgba(c.accent, 0.4) }}
            >
              {m.artwork_data_url && <Cover media={m} />}
              <CoverFinish />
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
      )}

      {cfg['show.progress'] && <SeekArc c={c} cx={cx} cy={cy} r={arcR} width={w} height={h} />}

      {/* Centre */}
      <div
        className={`pointer-events-none absolute z-10 flex flex-col ${lyricsOpen ? 'pb-24 pt-28' : `${items} justify-center`}`}
        style={{ left: centreInset, right: rightInset, top: 0, bottom: 0, gap: `calc(${lyricsOpen ? 20 : 24}px * var(--fs-gap-y, 1))` }}
      >
        {(cfg['show.title'] || cfg['show.artist']) && (
          <div className={`w-full min-w-0 ${words}`}>
            {cfg['show.artist'] && (
              <p className="truncate font-semibold" style={{ fontSize: metaSize(lyricsOpen ? '14px' : 'clamp(14px, 1.3cqw, 18px)'), ...soft(0.65) }}>
                {m.artist || m.source_app_name}
              </p>
            )}
            {cfg['show.title'] && (
              <h1
                className="truncate font-extrabold uppercase leading-tight tracking-[0.02em]"
                style={{ fontSize: metaSize(lyricsOpen ? 'clamp(22px, 2.2cqw, 30px)' : 'clamp(30px, 3.6cqw, 56px)'), ...weight }}
                title={m.title}
              >
                {m.title || '—'}
              </h1>
            )}
          </div>
        )}

        {lyricsOpen && (
          <div data-fs-lyrics-panel className="pointer-events-auto min-h-0 w-full flex-1">
            <LyricsColumn lyrics={lyrics} media={m} mark={c.mark} />
          </div>
        )}

        <div
          className={`pointer-events-auto flex gap-4 ${lyricsOpen ? 'flex-wrap items-center justify-center' : `flex-col ${items}`}`}
          style={{ gap: 'calc(16px * var(--fs-gap-y, 1))' }}
        >
          {(favourite || toggles || source) && (
            <div className="flex items-center rounded-full bg-black/30 px-1.5 py-1 ring-1 ring-ink/10">
              {favourite && (
                <button
                  type="button"
                  onClick={toggleLiked}
                  aria-pressed={liked}
                  title={t('media:controls.favorite')}
                  className={`${btn} h-10 w-10`}
                >
                  <Heart className={`h-5 w-5 ${liked ? 'fill-rose-400 text-rose-400' : ''}`} />
                </button>
              )}
              <PanelToggles c={c} className="!h-10 !w-10" />
              {source && (favourite || toggles) && <span className="mx-1 h-5 w-px bg-ink/20" />}
              {source && (
                <span className="flex h-10 items-center gap-2 px-3 text-[13px]" style={soft(0.75)} title={m.source_app_name}>
                  <Headphones className="h-4 w-4" />
                  {m.source_app_name}
                </span>
              )}
            </div>
          )}
          {/* The same transport row as every other view: shuffle · prev · play · next · repeat. */}
          {cfg['show.controls'] && (
            <div className={`relative ${bar ? 'px-6 py-3' : ''}`} style={bar?.style as CSSProperties}>
              {bar?.layers}
              <Transport c={c} size={lyricsOpen ? 'md' : 'lg'} />
            </div>
          )}
        </div>
      </div>

      {/* Vertical volume fader */}
      {cfg['show.volume'] && <VolumeFader c={c} />}
    </section>
  );
}

/** Seek arc around the record's right edge; painted via refs at 4 Hz, drag or click to seek. */
function SeekArc({ c, cx, cy, r, width, height }: { c: PlayerControls; cx: number; cy: number; r: number; width: number; height: number }) {
  const { cfg, mark2 } = useLook();
  const m = c.media;
  const engine = useMediaTimeline(m);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const fillRef = useRef<SVGPathElement | null>(null);
  const thumbRef = useRef<SVGCircleElement | null>(null);
  const elapsedRef = useRef<SVGTextElement | null>(null);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const duration = Math.max(0, m.duration_precise_seconds ?? m.duration_seconds ?? 0);
  const thick = cfg['progress.thickness'] ?? 5;
  const line = cfg['progress.style'];
  const time = cfg['progress.time'];
  // One colour, the two of the gradient, or the design's own fade to the text colour.
  const stops = line === 'line' ? ['rgb(var(--fs-ink))', 'rgb(var(--fs-ink))'] : line === 'gradient' ? [rgba(c.mark, 1), rgba(mark2, 1)] : line === 'glow' ? [rgba(c.mark, 1), rgba(c.mark, 1)] : null;
  const remainingRef = useRef<SVGTextElement | null>(null);
  const START = 42;
  const END = -42;
  const SWEEP = START - END;
  const len = (r * SWEEP * Math.PI) / 180;
  const polar = (deg: number, radius = r) => {
    const rad = (deg * Math.PI) / 180;
    return { x: cx + radius * Math.cos(rad), y: cy + radius * Math.sin(rad) };
  };
  /** Point of the played line at a ratio: on the arc, or on the ripple around it. */
  const ripples = line === 'wave' ? Math.max(1, Math.round(len / 34)) : 0;
  const played = (q: number) => polar(START - SWEEP * q, r + (4 + thick * 0.4) * Math.sin(q * ripples * 2 * Math.PI));
  const a = polar(START);
  const b = polar(END);
  const path = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} A ${r} ${r} 0 0 0 ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  const playedPath = ripples
    ? Array.from({ length: ripples * 10 + 1 }, (_, i) => {
        const p = played(i / (ripples * 10));
        return `${i ? 'L' : 'M'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
      }).join(' ')
    : path;

  const paint = (ratio: number, position: number) => {
    const q = Math.max(0, Math.min(1, ratio));
    fillRef.current?.setAttribute('stroke-dasharray', `${(len * q).toFixed(1)} ${len.toFixed(1)}`);
    const p = played(q);
    thumbRef.current?.setAttribute('cx', p.x.toFixed(1));
    thumbRef.current?.setAttribute('cy', p.y.toFixed(1));
    if (elapsedRef.current) elapsedRef.current.textContent = I18nEngine.formatMediaTime(position);
    if (remainingRef.current && time === 'remaining' && duration > 0) {
      remainingRef.current.textContent = `-${I18nEngine.formatMediaTime(Math.max(0, duration - position))}`;
    }
  };

  useEffect(() => {
    if (dragRatio !== null) {
      paint(dragRatio, dragRatio * duration);
      return undefined;
    }
    return engine.subscribe((snap) => {
      paint(snap.ratio, snap.positionSeconds);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, dragRatio, duration, r, cx, cy, time, ripples, thick]);

  const ratioFromPointer = (e: ReactPointerEvent) => {
    const box = svgRef.current?.getBoundingClientRect();
    const k = box && box.width > 0 ? width / box.width : 1;
    const deg = (Math.atan2((e.clientY - (box?.top ?? 0)) * k - cy, (e.clientX - (box?.left ?? 0)) * k - cx) * 180) / Math.PI;
    return (START - Math.max(END, Math.min(START, deg))) / SWEEP;
  };
  const seekable = m.can_seek !== false && duration > 0 && Boolean(c.onSeek);
  const label = { fill: 'rgb(var(--fs-ink) / 0.72)', fontSize: 14, fontWeight: 600, style: { fontVariantNumeric: 'tabular-nums' as const } };

  return (
    <svg ref={svgRef} data-fs-seek-arc viewBox={`0 0 ${width} ${height}`} className="pointer-events-none absolute inset-0 z-[5] h-full w-full">
      <defs>
        <linearGradient id="fs-arc-fill" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor={stops?.[0] ?? rgba(c.mark, 1)} stopOpacity={stops ? 1 : 0.85} />
          <stop offset="100%" stopColor={stops?.[1] ?? 'rgb(var(--fs-ink))'} />
        </linearGradient>
      </defs>
      <path d={path} fill="none" stroke="rgb(var(--fs-ink) / 0.16)" strokeWidth={Math.max(1, thick - 1)} strokeLinecap="round" />
      <path
        ref={fillRef}
        d={playedPath}
        // The ripple is longer than the arc: the dash that shows the progress counts along the arc.
        pathLength={len}
        strokeLinejoin="round"
        fill="none"
        stroke="url(#fs-arc-fill)"
        strokeWidth={thick}
        strokeLinecap="round"
        strokeDasharray={`0 ${len}`}
        style={{ filter: `drop-shadow(0 0 ${line === 'glow' ? 14 : 6}px ${rgba(c.mark, line === 'glow' ? 1 : 0.6)})` }}
      />
      {cfg['progress.thumb'] && (
        <circle ref={thumbRef} cx={a.x} cy={a.y} r={(dragRatio !== null ? 5 : 3) + thick} fill="rgb(var(--fs-ink))" />
      )}
      {time !== 'hidden' && (
        <>
          <text ref={elapsedRef} x={a.x + 18} y={a.y + 4} {...label}>
            0:00
          </text>
          <text key={time} ref={remainingRef} x={b.x + 18} y={b.y + 8} {...label}>
            {duration > 0 ? I18nEngine.formatMediaTime(duration) : '--:--'}
          </text>
        </>
      )}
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
            const target = ratio * duration;
            engine.confirmSeek(target, performance.now());
            void c.onSeek?.(target);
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
    <div data-fs-volume-fader className="absolute top-1/2 z-10 flex -translate-y-1/2 flex-col items-center justify-center gap-3" style={{ right: 44 }}>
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
        className="relative w-2 cursor-pointer rounded-full bg-ink/30 ring-1 ring-ink/10"
        style={{ height: '34cqh' }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
          c.onVolume(fromPointer(e.clientY));
        }}
        onPointerMove={(e) => dragging && c.onVolume(fromPointer(e.clientY))}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
      >
        <span className="absolute inset-x-0 bottom-0 rounded-full bg-ink" style={{ height: `${v}%` }} />
        <span
          className="absolute left-1/2 h-5 w-5 -translate-x-1/2 translate-y-1/2 rounded-full bg-ink shadow-lg"
          style={{ bottom: `${v}%` }}
        />
      </div>
      <button type="button" onClick={() => c.onVolume(Math.max(0, v - 5))} className={`${btn} h-9 w-9`}>
        <Minus className="h-4 w-4" />
      </button>
      <span className="text-[12px] tabular-nums text-ink/60">{v}</span>
    </div>
  );
}
