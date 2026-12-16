import { type ReactNode } from 'react';
import { Sparkles, X } from 'lucide-react';
import { useI18n } from '../../../localization';
import type { AudioSpectrumFrame } from '../../../types/liquidGlass';

export type NotchHubPage =
  | 'media'
  | 'queue'
  | 'apps'
  | 'notifications'
  | 'widgets'
  | 'utilities'
  | 'todolist'
  | 'clipboard'
  | 'audio_studio'
  | 'shelf'
  | 'calendar'
  | 'lighting'
  | 'quick'
  | 'system'
  | 'screen_time';

export const NOTCH_HUB_PAGES: NotchHubPage[] = [
  'media',
  'apps',
  'calendar',
  'todolist',
  'widgets',
  'utilities',
  'shelf',
  'system',
  'screen_time',
  'clipboard',
  'notifications',
  'audio_studio',
  'quick',
];

interface NotchHeaderBarProps {
  leftSlot?: ReactNode;
  rightSlot?: ReactNode;
  clockText: string;
  batteryPercent?: number;
  accentHex: string;
  spectrum?: AudioSpectrumFrame;
  isPlaying?: boolean;
  onToggleQuickSettings?: () => void;
  onCollapse?: () => void;
  onActivity?: () => void;
}

/**
 * Shared macOS/iMac Notch top status bar (Green ring + formatted Date/Time + equalizer bars).
 */
export function NotchHeaderBar({
  leftSlot,
  rightSlot,
  clockText,
  batteryPercent = 82,
  accentHex,
  spectrum,
  isPlaying = false,
  onToggleQuickSettings,
  onCollapse,
  onActivity,
}: NotchHeaderBarProps) {
  const { locale, t } = useI18n();
  const datePart = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date());

  const pct = Math.max(8, Math.min(100, batteryPercent));
  const circumference = 2 * Math.PI * 5;
  const dashOffset = circumference * (1 - pct / 100);

  return (
    <div className="relative z-20 flex items-center justify-between gap-2 pb-1">
      <div className="flex min-w-[68px] items-center">{leftSlot}</div>

      <div className="flex items-center gap-2 font-tabular text-[11px] font-semibold tracking-tight opacity-95">
        <svg
          aria-hidden
          viewBox="0 0 14 14"
          className="h-3.5 w-3.5 shrink-0 -rotate-90"
        >
          <circle
            cx="7"
            cy="7"
            r="5"
            fill="none"
            stroke="rgba(34, 197, 94, 0.22)"
            strokeWidth="2.1"
          />
          <circle
            cx="7"
            cy="7"
            r="5"
            fill="none"
            stroke="#22C55E"
            strokeWidth="2.1"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            strokeLinecap="round"
          />
        </svg>
        <span className="whitespace-nowrap">
          {datePart} <span className="font-bold">{clockText}</span>
        </span>
      </div>

      <div className="flex min-w-[68px] items-center justify-end gap-1.5">
        {rightSlot ?? (
          <div className="flex h-4 items-center gap-[2px] px-1">
            {[1, 4, 7, 10, 14].map((bandIdx, idx) => {
              const raw = isPlaying ? (spectrum?.spectrum[bandIdx] ?? spectrum?.amplitude ?? 0.35) : 0.12;
              const h = Math.max(4, Math.min(13, Math.round(4 + raw * 12)));
              return (
                <span
                  key={idx}
                  className="w-[2px] rounded-full bg-current opacity-90 transition-[height] duration-75"
                  style={{ height: `${h}px` }}
                />
              );
            })}
          </div>
        )}

        {onToggleQuickSettings && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActivity?.();
              onToggleQuickSettings();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={t('lighting:quickSettings.title')}
            className="rounded-full p-1 text-fg-icon-muted opacity-0 transition group-hover:opacity-100 hover:bg-glass-hover hover:text-fg-interactive-hover"
            style={{ color: accentHex }}
          >
            <Sparkles className="h-3 w-3" />
          </button>
        )}

        {onCollapse && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCollapse();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={t('dynamic-island:expanded.collapse')}
            className="rounded-full p-1 text-fg-icon-muted opacity-0 transition group-hover:opacity-100 hover:bg-glass-hover hover:text-fg-interactive-hover"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
}

interface NotchPageDotsProps {
  activePage: NotchHubPage;
  onSelectPage: (page: NotchHubPage) => void;
}

export function NotchPageDots({ activePage, onSelectPage }: NotchPageDotsProps) {
  return (
    <div className="relative z-20 flex items-center justify-center gap-1.5 pt-1">
      {NOTCH_HUB_PAGES.map((page) => {
        const active = page === activePage;
        return (
          <button
            key={page}
            type="button"
            aria-label={page}
            onClick={(e) => {
              e.stopPropagation();
              onSelectPage(page);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className={`h-1 rounded-full transition-all duration-200 ${
              active ? 'w-4 bg-fg-primary' : 'w-1 bg-fg-disabled hover:bg-fg-secondary'
            }`}
          />
        );
      })}
    </div>
  );
}
