import { useEffect, useState } from 'react';
import {
  Check,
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
import { NotchIconNavBar, type NotchHubPage } from './NotchIconNavBar';
import {
  type ClipboardCategory,
  type ClipboardHistoryItem,
  useNotchUtilities,
} from './useNotchUtilities';

interface NotchClipboardViewProps {
  state: DynamicIslandState;
  accentHex: string;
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
  accentHex,
  activePage,
  onSelectPage,
  onOpenQuickSettings,
  onCollapse,
  onActivity,
}: NotchClipboardViewProps) {
  const { t } = useI18n();
  const { clipboardItems, syncSystemClipboard, copyItemBack, clearClipboard } = useNotchUtilities();
  const [filter, setFilter] = useState<ClipboardCategory>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    void syncSystemClipboard();
  }, [syncSystemClipboard]);

  const visibleItems =
    filter === 'all'
      ? clipboardItems
      : clipboardItems.filter((item) => item.category === filter);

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
        return <Type className="h-5 w-5 text-slate-300" />;
    }
  };

  return (
    <div
      className="flex h-full flex-col justify-between px-4 pb-2.5 pt-3"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      {/* Category Filter Strip + Clear / Sync */}
      <div className="flex items-center justify-between gap-2 pb-1.5 text-[10px]">
        <div className="flex flex-wrap items-center gap-1">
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
                    ? 'bg-white text-slate-950 shadow-sm'
                    : 'bg-white/10 opacity-75 hover:bg-white/18 hover:opacity-100'
                }`}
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
            className="rounded-full bg-white/10 p-1 opacity-75 hover:bg-white/20 hover:opacity-100"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              onActivity();
              clearClipboard();
            }}
            className="rounded-full px-2 py-0.5 opacity-65 hover:bg-white/12 hover:opacity-100"
          >
            {t('dynamic-island:clipboard.clear')}
          </button>
        </div>
      </div>

      {/* Rich Preview Cards Row */}
      {visibleItems.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-[11px] opacity-65">
          {t('dynamic-island:clipboard.empty')}
        </div>
      ) : (
        <div className="flex flex-1 items-stretch gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
          {visibleItems.map((item) => {
            const accent = CATEGORY_BADGE_COLORS[item.category];
            const isCopied = copiedId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleCopy(item)}
                className="group relative flex w-[134px] shrink-0 flex-col justify-between overflow-hidden rounded-2xl border border-white/12 bg-white/[0.06] text-left transition hover:border-white/28 hover:bg-white/[0.11]"
              >
                <div
                  className="flex items-center justify-between px-2.5 py-1 text-[9.5px] font-semibold"
                  style={{ backgroundColor: `${accent}24`, color: accent }}
                >
                  <span className="truncate capitalize">
                    {t(`dynamic-island:clipboard.filters.${item.category}`)}
                  </span>
                  <span className="opacity-80">{isCopied ? '✓' : item.timestampLabel}</span>
                </div>

                <div className="flex flex-1 flex-col justify-between p-2">
                  {item.imageDataUrl ? (
                    <div className="relative flex flex-1 flex-col justify-between gap-1">
                      <img
                        src={item.imageDataUrl}
                        alt={item.title}
                        className="h-[58px] w-full rounded-lg bg-black/30 object-cover ring-1 ring-white/15"
                      />
                      <span className="truncate text-[9px] font-medium opacity-65">{item.meta}</span>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/10">
                          {isCopied ? <Check className="h-4 w-4 text-emerald-400" /> : renderIcon(item)}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-[11px] font-bold leading-tight">{item.title}</p>
                          <p className="mt-0.5 truncate text-[9.5px] opacity-60">{item.preview}</p>
                        </div>
                      </div>
                      <span className="text-[9px] font-medium opacity-50">{item.meta}</span>
                    </>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      <NotchIconNavBar
        variant="dock"
        activePage={activePage}
        onSelectPage={onSelectPage}
        onOpenQuickSettings={onOpenQuickSettings}
        onCollapse={onCollapse}
        onActivity={onActivity}
        accentHex={accentHex}
      />
    </div>
  );
}
