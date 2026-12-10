import { useLayoutEffect, useRef } from 'react';
import { animate, motion, useMotionValue } from 'framer-motion';
import { Loader2 } from 'lucide-react';
import { useI18n } from '../../localization';
import type { SyncedLyricsState } from '../../media/lyrics/useSyncedLyrics';
import type { LyricLine } from '../../media/lyrics/lrclib';
import { lyricsWindow, LYRICS_CONTEXT_LINES } from './lyricsWindow';

type Align = 'left' | 'center';
/** `xl`: lyrics own the screen (Lyrics card); `lg`: a column beside the player. */
type Scale = 'xl' | 'lg';

const ACTIVE_SIZE: Record<Scale, string> = {
  xl: 'clamp(34px, 3.9vw, 64px)',
  lg: 'clamp(28px, 2.7vw, 46px)',
};
/** Neighbour lines shrink and fade with their distance from the active one. */
const NEAR_SIZE: Record<Scale, string[]> = {
  xl: ['clamp(22px, 2.2vw, 34px)', 'clamp(19px, 1.85vw, 28px)', 'clamp(17px, 1.6vw, 24px)'],
  lg: ['clamp(19px, 1.75vw, 28px)', 'clamp(17px, 1.5vw, 23px)', 'clamp(15px, 1.3vw, 20px)'],
};
const NEAR_ALPHA = [0.58, 0.36, 0.2];

const ease = [0.22, 1, 0.36, 1] as const;

/**
 * Fullscreen lyrics: the line being sung, large and exactly centred, with at most
 * {@link LYRICS_CONTEXT_LINES} lines before and after it. No backdrop of its own, so the player's
 * lighting stays visible behind the words. Unsynced lyrics fall back to a plain scrolling column.
 */
export function FullscreenLyrics({
  state,
  accentHex,
  align = 'center',
  scale = 'lg',
  reducedMotion = false,
}: {
  state: SyncedLyricsState;
  accentHex: string;
  align?: Align;
  scale?: Scale;
  reducedMotion?: boolean;
}) {
  const { t } = useI18n();
  const { status, result, activeIndex } = state;
  const synced = result?.synced ?? null;

  const message = (text: string, spinner = false) => (
    <div
      className={`flex h-full items-center gap-2.5 text-[15px] text-white/60 ${align === 'left' ? 'justify-start' : 'justify-center'}`}
    >
      {spinner && <Loader2 className="h-4 w-4 animate-spin" />}
      {text}
    </div>
  );

  if (status === 'loading' || status === 'idle') return message(t('media:lyrics.loading'), true);
  if (status === 'error') return message(t('media:lyrics.error'));
  if (status === 'missing' || !result) return message(t('media:lyrics.missing'));
  if (result.instrumental && !synced && !result.plain) return message(t('media:lyrics.instrumental'));

  const textAlign = align === 'left' ? 'text-left' : 'text-center';

  if (!synced) {
    const fade = 'linear-gradient(180deg, transparent 0%, #000 12%, #000 88%, transparent 100%)';
    return (
      <div
        data-fs-lyrics-plain
        className={`h-full overflow-y-auto [scrollbar-width:none] ${textAlign}`}
        style={{ WebkitMaskImage: fade, maskImage: fade }}
      >
        <div className="py-[18vh]">
          {result.plain?.map((line, i) => (
            <p key={i} className="py-1 font-semibold leading-snug text-white/80" style={{ fontSize: NEAR_SIZE[scale][0] }}>
              {line || ' '}
            </p>
          ))}
          <p className="pt-6 text-[11px] uppercase tracking-[0.18em] text-white/35">{t('media:lyrics.plainOnly')}</p>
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
      reducedMotion={reducedMotion}
    />
  );
}

/**
 * One column holding the active line, {@link LYRICS_CONTEXT_LINES} lines each side and one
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
  reducedMotion,
}: {
  lines: LyricLine[];
  activeIndex: number;
  accentHex: string;
  textAlign: string;
  scale: Scale;
  reducedMotion: boolean;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const y = useMotionValue(0);
  /** Each rendered line's offset in the column at the last layout, keyed by line index. */
  const lastOffsets = useRef(new Map<number, number>());
  const shown = lyricsWindow(lines.length, activeIndex, LYRICS_CONTEXT_LINES + 1);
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
      if (smooth && !reducedMotion) {
        animate(y, target, { duration: 0.55, ease });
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
    const ro = new ResizeObserver(() => place(false));
    ro.observe(box);
    return () => ro.disconnect();
  }, [centreIndex, lines, reducedMotion, y]);

  return (
    <div ref={boxRef} data-fs-lyrics-view className={`relative h-full min-h-0 overflow-hidden ${textAlign}`}>
      <motion.div ref={trackRef} className="absolute inset-x-0 top-0" style={{ y }}>
        {shown.map((l) => {
          const isActive = activeIndex >= 0 && l.offset === 0;
          const dist = Math.abs(l.offset);
          const edge = dist > LYRICS_CONTEXT_LINES;
          const d = Math.min(dist, LYRICS_CONTEXT_LINES) - 1;
          return (
            <p
              key={l.index}
              data-line={l.index}
              data-active={isActive || undefined}
              className={`break-words py-[0.32em] leading-[1.18] tracking-[-0.01em] text-white [text-wrap:balance] ${
                isActive ? 'font-extrabold' : 'font-semibold'
              }`}
              style={{
                fontSize: isActive ? ACTIVE_SIZE[scale] : NEAR_SIZE[scale][Math.max(0, d)],
                opacity: edge ? 0 : isActive ? 1 : NEAR_ALPHA[Math.max(0, d)],
                textShadow: isActive
                  ? `0 0 28px ${accentHex}66, 0 2px 18px rgba(0,0,0,0.45)`
                  : '0 1px 12px rgba(0,0,0,0.35)',
                transition: reducedMotion ? undefined : 'opacity 450ms ease, text-shadow 450ms ease',
              }}
            >
              {lines[l.index]?.text || '\u266a'}
            </p>
          );
        })}
      </motion.div>
    </div>
  );
}
