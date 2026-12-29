import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react';
import { animate, motion, useMotionValue } from 'framer-motion';
import { Loader2 } from 'lucide-react';
import { useI18n } from '../../localization';
import type { SyncedLyricsState } from '../../media/lyrics/useSyncedLyrics';
import type { LyricLine } from '../../media/lyrics/lrclib';
import { useMediaTimeline } from '../../media/useMediaTimeline';
import type { MediaSessionInfo } from '../../types/liquidGlass';
import { lyricsWindow } from './lyricsWindow';
import { hexRgb } from './personalization/colors';
import { useLook } from './personalization/LookContext';
import { css, fontStack } from './personalization/resolve';

type Align = 'left' | 'center' | 'right';
/** `xl`: lyrics own the screen (Lyrics card); `lg`: a column beside the player. */
type Scale = 'xl' | 'lg';

const ACTIVE_SIZE: Record<Scale, string> = {
  xl: 'clamp(34px, 3.9cqw, 64px)',
  lg: 'clamp(28px, 2.7cqw, 46px)',
};
/** Neighbour lines shrink and fade with their distance from the active one. */
const NEAR_SIZE: Record<Scale, string[]> = {
  xl: ['clamp(22px, 2.2cqw, 34px)', 'clamp(19px, 1.85cqw, 28px)', 'clamp(17px, 1.6cqw, 24px)'],
  lg: ['clamp(19px, 1.75cqw, 28px)', 'clamp(17px, 1.5cqw, 23px)', 'clamp(15px, 1.3cqw, 20px)'],
};
const NEAR_ALPHA = [0.58, 0.36, 0.2, 0.15, 0.11, 0.08];
const TEXT: Record<Align, string> = { left: 'text-left', center: 'text-center', right: 'text-right' };
const JUSTIFY: Record<Align, string> = { left: 'justify-start', center: 'justify-center', right: 'justify-end' };

const ease = [0.22, 1, 0.36, 1] as const;

/**
 * Fullscreen lyrics: the line being sung, large and exactly centred, with a few lines before and
 * after it (`lyrics.lines`). No backdrop of its own, so the player's lighting stays visible behind
 * the words. Unsynced lyrics fall back to a plain scrolling column.
 */
export function FullscreenLyrics({
  state,
  media,
  accentHex,
  align = 'center',
  scale = 'lg',
}: {
  state: SyncedLyricsState;
  media: MediaSessionInfo;
  accentHex: string;
  align?: Align;
  scale?: Scale;
}) {
  const { t } = useI18n();
  const { cfg } = useLook();
  const font: CSSProperties = cfg['lyrics.font'] === 'match' ? {} : { fontFamily: fontStack(cfg['lyrics.font']) };
  const { status, result, activeIndex } = state;
  const synced = result?.synced ?? null;

  const message = (text: string, spinner = false) => (
    <div
      className={`flex h-full items-center gap-2.5 text-[15px] text-ink/60 ${JUSTIFY[align]}`}
    >
      {spinner && <Loader2 className="h-4 w-4 animate-spin" />}
      {text}
    </div>
  );

  if (status === 'loading' || status === 'idle') return message(t('media:lyrics.loading'), true);
  if (status === 'error') return message(t('media:lyrics.error'));
  if (status === 'missing' || !result) return message(t('media:lyrics.missing'));
  if (result.instrumental && !synced && !result.plain) return message(t('media:lyrics.instrumental'));

  const textAlign = TEXT[align];

  if (!synced) {
    const fade = 'linear-gradient(180deg, transparent 0%, #000 12%, #000 88%, transparent 100%)';
    return (
      <div
        data-fs-lyrics-plain
        className={`h-full overflow-y-auto [scrollbar-width:none] ${textAlign}`}
        style={{ WebkitMaskImage: fade, maskImage: fade, ...font }}
      >
        <div className="py-[18cqh]">
          {result.plain?.map((line, i) => (
            <p
              key={i}
              className="font-semibold leading-snug text-ink/80"
              style={{
                fontSize: `calc(${NEAR_SIZE[scale][0]} * ${cfg['lyrics.size'] / 100})`,
                paddingBlock: 4 * (cfg['lyrics.lineSpacing'] / 100),
                ...(cfg['lyrics.weight'] === 'auto' ? null : { fontWeight: Number(cfg['lyrics.weight']) }),
                ...(cfg['lyrics.inactiveColor'] ? { color: cfg['lyrics.inactiveColor'] } : null),
              }}
            >
              {line || ' '}
            </p>
          ))}
          <p className="pt-6 text-[11px] uppercase tracking-[0.18em] text-ink/35">{t('media:lyrics.plainOnly')}</p>
        </div>
      </div>
    );
  }

  return (
    <SyncedColumn
      lines={synced}
      activeIndex={activeIndex}
      accentHex={accentHex}
      textAlign={textAlign}
      scale={scale}
      media={media}
      font={font}
    />
  );
}

/** Seconds a line takes to sing, at most: a pause after it does not slow the fill down. */
const singing = (text: string) => Math.max(2, text.length * 0.12);

/**
 * The active line filling up while it is sung. Lyrics are timed by line, not by word, so the fill
 * runs evenly from the start of the line to the start of the next one, along with the real
 * position of the song: it stops, jumps and goes on with it.
 */
function FilledLine({ text, from, to, media, full, empty }: { text: string; from: number; to: number; media: MediaSessionInfo; full: string; empty: string }) {
  const engine = useMediaTimeline(media);
  const ref = useRef<HTMLSpanElement | null>(null);
  useEffect(
    () =>
      engine.subscribe((snap) => {
        const k = Math.max(0, Math.min(1, (snap.positionSeconds - from + 0.25) / Math.max(0.2, to - from)));
        ref.current?.style.setProperty('background-size', `${(k * 100).toFixed(1)}% 100%, 100% 100%`);
      }),
    [engine, from, to]
  );
  return (
    <span
      ref={ref}
      data-fs-lyrics-fill
      style={{
        // An inline box: over several lines the fill runs along the text, line after line.
        backgroundImage: `linear-gradient(${full}, ${full}), linear-gradient(${empty}, ${empty})`,
        backgroundRepeat: 'no-repeat',
        backgroundSize: '0% 100%, 100% 100%',
        backgroundClip: 'text',
        WebkitBackgroundClip: 'text',
        color: 'transparent',
        transition: 'background-size 260ms linear',
      }}
    >
      {text}
    </span>
  );
}

/**
 * One column holding the active line, `lyrics.lines` lines each side and one
 * invisible line beyond each edge (so lines fade in and out instead of popping). The column is
 * moved with a translate only, keeping the active line's centre on the box's centre: text is
 * never scaled, so it stays crisp.
 */
function SyncedColumn({
  lines,
  activeIndex,
  accentHex,
  textAlign,
  scale,
  media,
  font,
}: {
  lines: LyricLine[];
  activeIndex: number;
  accentHex: string;
  textAlign: string;
  scale: Scale;
  media: MediaSessionInfo;
  font: CSSProperties;
}) {
  const { cfg, motion: m, ink } = useLook();
  const context = cfg['lyrics.lines'];
  const size = cfg['lyrics.size'] / 100;
  const activeSize = (size * cfg['lyrics.activeScale']) / 100;
  const spacing = cfg['lyrics.lineSpacing'] / 100;
  const weight = cfg['lyrics.weight'] === 'auto' ? null : Number(cfg['lyrics.weight']);
  const highlight = cfg['lyrics.highlight'];
  const activeColor = cfg['lyrics.activeColor'];
  const inactiveColor = cfg['lyrics.inactiveColor'];
  const seconds = m.reduced ? 0 : cfg['lyrics.scroll'] / 1000;
  const boxRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const y = useMotionValue(0);
  /** Each rendered line's offset in the column at the last layout, keyed by line index. */
  const lastOffsets = useRef(new Map<number, number>());
  const glide = useRef<ReturnType<typeof animate> | null>(null);
  const shown = lyricsWindow(lines.length, activeIndex, context + 1);
  const centreIndex = activeIndex < 0 ? 0 : Math.min(activeIndex, lines.length - 1);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const track = trackRef.current;
    if (!box || !track) return;
    const place = (smooth: boolean) => {
      const el = track.querySelector<HTMLElement>(`[data-line="${centreIndex}"]`);
      if (!el) return;
      const target = box.clientHeight / 2 - (el.offsetTop + el.offsetHeight / 2);
      // FLIP: lines above were added/removed, so the flow moved under us. Put the column back
      // where the eye sees this line right now (mid-glide too), then glide to the new centre.
      const prev = lastOffsets.current.get(centreIndex);
      if (smooth && prev !== undefined) y.set(y.get() + prev - el.offsetTop);
      // A glide still under way would carry the column on to a place that is no longer right
      // (the box has another width now, the lines wrap differently).
      glide.current?.stop();
      // Nothing to glide from when the column shows up.
      if (smooth && seconds > 0 && lastOffsets.current.size > 0) {
        glide.current = animate(y, target, { duration: seconds, ease });
      } else {
        y.set(target);
      }
      const offsets = new Map<number, number>();
      track.querySelectorAll<HTMLElement>('[data-line]').forEach((n) => {
        offsets.set(Number(n.dataset.line), n.offsetTop);
      });
      lastOffsets.current = offsets;
    };
    place(true);
    // An observer also reports once when it starts: that must not cut the glide short.
    let size = `${box.clientWidth}x${box.clientHeight}`;
    const ro = new ResizeObserver(() => {
      const now = `${box.clientWidth}x${box.clientHeight}`;
      if (now === size) return;
      size = now;
      place(false);
    });
    ro.observe(box);
    return () => ro.disconnect();
    // The numbers that change the height of the lines place the column anew.
  }, [centreIndex, lines, seconds, y, context, size, activeSize, spacing, weight, font.fontFamily]);

  return (
    <div ref={boxRef} data-fs-lyrics-view className={`relative h-full min-h-0 overflow-hidden ${textAlign}`} style={font}>
      <motion.div ref={trackRef} className="absolute inset-x-0 top-0" style={{ y }}>
        {shown.map((l) => {
          const isActive = activeIndex >= 0 && l.offset === 0;
          const dist = Math.abs(l.offset);
          const edge = dist > context;
          const d = Math.max(0, Math.min(dist, context, NEAR_ALPHA.length) - 1);
          const text = lines[l.index]?.text || '\u266a';
          const next = lines[l.index + 1]?.time ?? lines[l.index].time + 6;
          const own = isActive ? activeColor : inactiveColor;
          return (
            <p
              key={l.index}
              data-line={l.index}
              data-active={isActive || undefined}
              className={`break-words leading-[1.18] tracking-[-0.01em] text-ink [text-wrap:balance] ${
                isActive ? 'font-extrabold' : 'font-semibold'
              }`}
              style={{
                fontSize: isActive ? `calc(${ACTIVE_SIZE[scale]} * ${activeSize})` : `calc(${NEAR_SIZE[scale][Math.min(2, d)]} * ${size})`,
                paddingBlock: `${0.32 * spacing}em`,
                ...(weight ? { fontWeight: weight } : null),
                ...(own ? { color: own } : null),
                opacity: edge ? 0 : isActive ? 1 : NEAR_ALPHA[d],
                textShadow:
                  isActive && highlight === 'fill'
                    ? undefined
                    : isActive && highlight === 'glow'
                    ? `0 0 28px ${accentHex}66, 0 2px 18px rgba(0,0,0,0.45)`
                    : '0 1px 12px rgba(0,0,0,0.35)',
                transition: m.reduced ? undefined : `opacity ${m.time(0.45)}s ease, text-shadow ${m.time(0.45)}s ease`,
              }}
            >
              {isActive && highlight === 'fill' ? (
                <FilledLine
                  text={text}
                  from={lines[l.index].time}
                  to={Math.min(next, lines[l.index].time + singing(text))}
                  media={media}
                  full={activeColor ?? css(ink)}
                  empty={css(activeColor ? hexRgb(activeColor) : ink, 0.32)}
                />
              ) : (
                text
              )}
            </p>
          );
        })}
      </motion.div>
    </div>
  );
}
