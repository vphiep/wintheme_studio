import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  File,
  Files,
  Image as ImageIcon,
  Link2,
  RefreshCw,
  Type,
} from 'lucide-react';
import { useI18n } from '../../../localization';
import type { DynamicIslandState } from '../../../types/liquidGlass';
import type { NotchHubPage } from './NotchIconNavBar';
import { getQuickActiveTone } from './quickColor';
import {
  type ClipboardCategory,
  type ClipboardHistoryItem,
  useNotchUtilities,
} from './useNotchUtilities';

interface NotchClipboardViewProps {
  state: DynamicIslandState;
  accentHex: string;
  activeColor?: string;
  activePage: NotchHubPage;
  onSelectPage: (page: NotchHubPage) => void;
  onOpenQuickSettings?: () => void;
  onCollapse?: () => void;
  onActivity: () => void;
}

const FILTER_TABS: ClipboardCategory[] = ['all', 'text', 'link', 'image', 'file', 'snippet'];

const CATEGORY_BADGE_COLORS: Record<Exclude<ClipboardCategory, 'all'>, string> = {
  file: '#F59E0B',
  image: '#22C55E',
  link: '#38BDF8',
  snippet: '#A855F7',
  text: '#94A3B8',
};

/**
 * Image 8: Interactive Clipboard History & Snippets Manager inside Notch / Expanded Island.
 */
export function NotchClipboardView({
  activeColor,
  onActivity,
}: NotchClipboardViewProps) {
  const { t } = useI18n();
  const activeTone = getQuickActiveTone(activeColor);
  const { clipboardItems, syncSystemClipboard, copyItemBack, clearClipboard } = useNotchUtilities();
  const [filter, setFilter] = useState<ClipboardCategory>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [scrollEdges, setScrollEdges] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });

  useEffect(() => {
    void syncSystemClipboard();
  }, [syncSystemClipboard]);

  const visibleItems =
    filter === 'all'
      ? clipboardItems
      : clipboardItems.filter((item) => item.category === filter);

  const updateScrollEdges = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) {
      setScrollEdges((prev) => (prev.left || prev.right ? { left: false, right: false } : prev));
      return;
    }
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const left = el.scrollLeft > 2;
    const right = maxScroll > 2 && el.scrollLeft < maxScroll - 2;
    setScrollEdges((prev) =>
      prev.left === left && prev.right === right ? prev : { left, right }
    );
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) {
      updateScrollEdges();
      return;
    }
    updateScrollEdges();

    // Support vertical mouse wheel -> horizontal scrolling as well as native trackpad deltaX.
    const onWheel = (ev: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      const scale = ev.deltaMode === 1 ? 28 : ev.deltaMode === 2 ? el.clientWidth : 1;
      const dx = ev.deltaX * scale;
      const dy = ev.deltaY * scale;
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 0) {
        el.scrollLeft += dy;
        ev.preventDefault();
        ev.stopPropagation();
        onActivity();
        updateScrollEdges();
      } else if (Math.abs(dx) > 0) {
        onActivity();
      }
    };

    const onScroll = () => updateScrollEdges();
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('scroll', onScroll, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateScrollEdges) : null;
    ro?.observe(el);

    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('scroll', onScroll);
      ro?.disconnect();
    };
  }, [visibleItems.length, onActivity, updateScrollEdges]);

  const scrollByCards = (direction: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    onActivity();
    el.scrollBy({ left: direction * 284, behavior: 'smooth' });
  };

  const handleCopy = (item: ClipboardHistoryItem) => {
    onActivity();
    void copyItemBack(item);
    setCopiedId(item.id);
    window.setTimeout(() => setCopiedId((cur) => (cur === item.id ? null : cur)), 1200);
  };

  const renderIcon = (item: ClipboardHistoryItem) => {
    if (item.fileCount && item.fileCount > 1) return <Files className="h-5 w-5 text-rose-400" />;
    switch (item.category) {
      case 'image':
        return <ImageIcon className="h-5 w-5 text-emerald-400" />;
      case 'link':
        return <Link2 className="h-5 w-5 text-sky-400" />;
      case 'snippet':
        return <Code2 className="h-5 w-5 text-purple-400" />;
      case 'file':
        return <File className="h-5 w-5 text-amber-400" />;
      default:
        return <Type className="h-5 w-5 text-fg-icon-muted" />;
    }
  };

  return (
    <div
      className="flex h-full min-w-0 flex-col justify-between px-4 pb-2.5 pt-3 text-fg-primary"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      {/* Category Filter Strip + Clear / Sync */}
      <div className="flex shrink-0 items-center justify-between gap-2 pb-1.5 text-[10px]">
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {FILTER_TABS.map((cat) => {
            const active = filter === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  onActivity();
                  setFilter(cat);
                }}
                className={`rounded-full px-2.5 py-0.5 font-semibold transition ${
                  active
                    ? 'shadow-sm'
                    : 'bg-glass-subtle text-fg-secondary hover:bg-glass-hover hover:text-fg-interactive-hover'
                }`}
                style={
                  active
                    ? { backgroundColor: activeTone.hex, color: activeTone.textColor }
                    : undefined
                }
              >
                {t(`dynamic-island:clipboard.filters.${cat}`)}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              onActivity();
              void syncSystemClipboard();
            }}
            title={t('dynamic-island:clipboard.syncNow')}
            className="rounded-full bg-glass-subtle p-1 text-fg-icon-muted transition hover:bg-glass-hover hover:text-fg-interactive-hover"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              onActivity();
              clearClipboard();
            }}
            className="rounded-full px-2 py-0.5 text-fg-secondary transition hover:bg-glass-hover hover:text-fg-interactive-hover"
          >
            {t('dynamic-island:clipboard.clear')}
          </button>
        </div>
      </div>

      {/* Rich Preview Cards Row */}
      {visibleItems.length === 0 ? (
        <div className="flex min-h-0 flex-1 items-center justify-center rounded-2xl border border-glass-border bg-glass-subtle text-[11px] text-fg-muted">
          {t('dynamic-island:clipboard.empty')}
        </div>
      ) : (
        <div className="relative flex min-h-0 min-w-0 flex-1 items-stretch">
          {scrollEdges.left && (
            <button
              type="button"
              data-clipboard-scroll="left"
              onClick={() => scrollByCards(-1)}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label="Scroll clipboard left"
              className="absolute left-1 top-1/2 z-20 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-glass-border-strong bg-glass-active text-fg-primary shadow-lg backdrop-blur-md transition hover:scale-105 hover:bg-glass-hover"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
          )}
          <div
            ref={scrollerRef}
            data-clipboard-scroller
            className="liquid-glass-scroll-x flex h-full w-full min-w-0 min-h-0 flex-1 items-stretch gap-2 overflow-x-auto overflow-y-hidden pb-1.5"
          >
            {visibleItems.map((item) => {
              const accent = CATEGORY_BADGE_COLORS[item.category];
              const isCopied = copiedId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-clipboard-card
                  onClick={() => handleCopy(item)}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="group relative flex h-full w-[134px] shrink-0 flex-col justify-between overflow-hidden rounded-2xl border border-glass-border bg-glass-subtle text-left transition hover:border-glass-border-strong hover:bg-glass-hover"
                >
                  <div
                    className="flex shrink-0 items-center justify-between px-2.5 py-1 text-[9.5px] font-semibold"
                    style={{ backgroundColor: `${accent}24`, color: accent }}
                  >
                    <span className="truncate capitalize">
                      {t(`dynamic-island:clipboard.filters.${item.category}`)}
                    </span>
                    <span className="opacity-85">{isCopied ? '✓' : item.timestampLabel}</span>
                  </div>

                  <div className="flex min-h-0 flex-1 flex-col justify-between p-2">
                    {item.imageDataUrl ? (
                      <div className="relative flex min-h-0 flex-1 flex-col justify-between gap-1">
                        <img
                          src={item.imageDataUrl}
                          alt={item.title}
                          className="h-[58px] w-full rounded-lg bg-glass-subtle object-cover ring-1 ring-glass-border"
                        />
                        <span className="truncate text-[9px] font-medium text-fg-secondary">{item.meta}</span>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-2">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-glass-subtle">
                            {isCopied ? <Check className="h-4 w-4 text-fg-success" /> : renderIcon(item)}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-[11px] font-bold leading-tight text-fg-primary">{item.title}</p>
                            <p className="mt-0.5 truncate text-[9.5px] text-fg-secondary">{item.preview}</p>
                          </div>
                        </div>
                        <span className="truncate text-[9px] font-medium text-fg-muted">{item.meta}</span>
                      </>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
          {scrollEdges.right && (
            <button
              type="button"
              data-clipboard-scroll="right"
              onClick={() => scrollByCards(1)}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label="Scroll clipboard right"
              className="absolute right-1 top-1/2 z-20 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-glass-border-strong bg-glass-active text-fg-primary shadow-lg backdrop-blur-md transition hover:scale-105 hover:bg-glass-hover"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

    </div>
  );
}
