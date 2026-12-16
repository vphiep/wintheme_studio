import { useEffect, useRef } from 'react';
import { Loader2 } from 'lucide-react';
import { useI18n } from '../../localization';
import type { SyncedLyricsState } from '../../media/lyrics/useSyncedLyrics';

interface LyricsPanelProps {
  state: SyncedLyricsState;
  accentHex: string;
  align?: 'center' | 'left';
  /** `lg` for wide lyric columns (Radial Studio / notch split view). */
  size?: 'md' | 'lg';
}

/** Synced lyrics: active line highlighted and kept centred; plain lyrics scroll freely. */
export function LyricsPanel({ state, accentHex, align = 'center', size = 'md' }: LyricsPanelProps) {
  const { t } = useI18n();
  const listRef = useRef<HTMLDivElement | null>(null);
  const { status, result, activeIndex } = state;
  const synced = result?.synced ?? null;

  useEffect(() => {
    const list = listRef.current;
    if (!list || !synced || activeIndex < 0) return;
    const el = list.querySelector<HTMLElement>(`[data-line="${activeIndex}"]`);
    if (!el) return;
    // Measure relative to the scroll box itself: `offsetTop` is relative to the nearest
    // *positioned* ancestor (the island shell), which over-scrolled the active line to the top.
    // Rects include the island's CSS scale, so convert back to layout pixels.
    const listRect = list.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const scale = list.clientHeight > 0 ? listRect.height / list.clientHeight || 1 : 1;
    const elCenter = (elRect.top - listRect.top + elRect.height / 2) / scale;
    list.scrollTo({
      top: list.scrollTop + elCenter - list.clientHeight / 2,
      behavior: 'smooth',
    });
  }, [activeIndex, synced]);

  const message = (text: string, spinner = false) => (
    <div className="flex h-full items-center justify-center gap-2 text-[12px] text-fg-secondary">
      {spinner && <Loader2 className="h-3.5 w-3.5 animate-spin text-fg-icon-muted" />}
      {text}
    </div>
  );

  if (status === 'loading' || status === 'idle') return message(t('media:lyrics.loading'), true);
  if (status === 'error') return message(t('media:lyrics.error'));
  if (status === 'missing' || !result) return message(t('media:lyrics.missing'));
  if (result.instrumental && !synced && !result.plain) return message(t('media:lyrics.instrumental'));

  const fadeMask =
    'linear-gradient(to bottom, transparent 0%, #000 22%, #000 78%, transparent 100%)';

  return (
    <div
      ref={listRef}
      className={`h-full overflow-y-auto px-1 [scrollbar-width:none] ${
        align === 'left' ? 'text-left' : 'text-center'
      }`}
      style={{ WebkitMaskImage: fadeMask, maskImage: fadeMask }}
    >
      {/* Half-height spacers let the first/last lines reach the vertical centre too. */}
      <div aria-hidden style={{ height: '50%' }} />
      <div>
        {synced
          ? synced.map((line, i) => {
              const active = i === activeIndex;
              return (
                <p
                  key={`${line.time}-${i}`}
                  data-line={i}
                  className={`px-2 py-0.5 leading-snug transition-all duration-300 ${
                    active
                      ? `${size === 'lg' ? 'text-[18px]' : 'text-[15px]'} font-bold text-fg-primary`
                      : `${size === 'lg' ? 'text-[14px]' : 'text-[12.5px]'} font-medium text-fg-muted`
                  }`}
                  style={active ? { textShadow: `0 0 14px ${accentHex}66` } : undefined}
                >
                  {line.text || '♪'}
                </p>
              );
            })
          : result.plain?.map((line, i) => (
              <p
                key={i}
                className={`px-2 py-0.5 leading-snug text-fg-secondary ${size === 'lg' ? 'text-[14px]' : 'text-[12.5px]'}`}
              >
                {line || ' '}
              </p>
            ))}
        <p className="pt-3 text-[9px] uppercase tracking-wider text-fg-disabled">
          {synced ? t('media:lyrics.source') : t('media:lyrics.plainOnly')}
        </p>
      </div>
      <div aria-hidden style={{ height: '50%' }} />
    </div>
  );
}
