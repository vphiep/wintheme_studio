import { getCurrentWindow } from '@tauri-apps/api/window';
import { Minus, Square, X } from 'lucide-react';
import { useI18n } from '../localization';
import { isTauriRuntime } from '../services/tauriClient';
import { useAppStore } from '../stores/useAppStore';
import type { NavSection } from '../types/settings';

const NAV_ITEMS: Array<{ id: NavSection; labelKey: string }> = [
  { id: 'home', labelKey: 'common:nav.home' },
  { id: 'appearance', labelKey: 'common:nav.appearance' },
  { id: 'lighting', labelKey: 'common:nav.lighting' },
  { id: 'media', labelKey: 'common:nav.media' },
  { id: 'behavior', labelKey: 'common:nav.behavior' },
  { id: 'preferences', labelKey: 'common:nav.preferences' },
];

export function TitleBar() {
  const { t } = useI18n();
  const activeNav = useAppStore((s) => s.activeNav);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const islandState = useAppStore((s) => s.islandState);
  const updateIslandConfig = useAppStore((s) => s.updateIslandConfig);

  const cfg = islandState?.config;
  const runtimeActive = Boolean(cfg?.enabled && cfg?.overlay_window_open);

  const handleMinimize = () => {
    if (isTauriRuntime()) void getCurrentWindow().minimize();
  };
  const handleMaximize = () => {
    if (isTauriRuntime()) void getCurrentWindow().toggleMaximize();
  };
  const handleClose = () => {
    if (isTauriRuntime()) void getCurrentWindow().close();
  };

  const handleToggleRuntime = () => {
    if (!cfg) return;
    const nextOpen = !(cfg.enabled && cfg.overlay_window_open);
    void updateIslandConfig({
      ...cfg,
      enabled: nextOpen ? true : cfg.enabled,
      overlay_window_open: nextOpen,
    });
  };

  return (
    <header
      data-tauri-drag-region
      className="flex h-12 shrink-0 select-none items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface-1)] px-3.5"
    >
      {/* Left: Monochrome Studio Wordmark */}
      <div className="flex shrink-0 items-center gap-2.5" data-tauri-drag-region>
        <div
          data-tauri-drag-region
          className="flex h-6 w-6 items-center justify-center rounded-md border border-[var(--border-default)] bg-[var(--surface-2)]"
        >
          <span className="h-1.5 w-3.5 rounded-full bg-white" />
        </div>
        <span
          data-tauri-drag-region
          className="text-xs font-semibold tracking-tight text-[var(--text-primary)]"
        >
          {t('common:appName')}
        </span>
      </div>

      {/* Center: Compact Horizontal Segmented Navigation */}
      <nav
        aria-label="Primary navigation"
        className="flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] p-0.5 [scrollbar-width:none]"
      >
        {NAV_ITEMS.map((item) => {
          const active = activeNav === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveNav(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-[11.5px] font-medium transition ${
                active
                  ? 'bg-[var(--active-bg)] text-[var(--text-primary)] shadow-sm'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t(item.labelKey)}
            </button>
          );
        })}
      </nav>

      {/* Right: Island Runtime Pill & Window Controls */}
      <div className="flex shrink-0 items-center gap-2.5">
        {cfg && (
          <button
            type="button"
            onClick={handleToggleRuntime}
            title={
              runtimeActive
                ? t('dynamic-island:overlay.close')
                : t('dynamic-island:overlay.open')
            }
            className={`hidden sm:inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
              runtimeActive
                ? 'border-[var(--border-default)] bg-[var(--surface-2)] text-[var(--text-primary)] hover:bg-[var(--hover-bg)]'
                : 'border-[var(--border-subtle)] bg-[var(--app-bg)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-white'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                runtimeActive ? 'bg-white' : 'bg-[var(--text-muted)]'
              }`}
            />
            <span>
              {runtimeActive
                ? t('common:titleBar.islandActive')
                : t('common:titleBar.islandHidden')}
            </span>
          </button>
        )}

        <div className="flex items-center gap-0.5 border-l border-[var(--border-subtle)] pl-2">
          <button
            type="button"
            onClick={handleMinimize}
            aria-label={t('common:titleBar.minimize')}
            className="rounded-md p-1.5 text-[var(--text-secondary)] transition hover:bg-[var(--hover-bg)] hover:text-white"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleMaximize}
            aria-label={t('common:titleBar.maximize')}
            className="rounded-md p-1.5 text-[var(--text-secondary)] transition hover:bg-[var(--hover-bg)] hover:text-white"
          >
            <Square className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={handleClose}
            aria-label={t('common:titleBar.close')}
            className="rounded-md p-1.5 text-[var(--text-secondary)] transition hover:bg-[var(--hover-bg)] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}
