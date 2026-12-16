import { Palette, ChevronsUp } from 'lucide-react';
import { useI18n } from '../../../localization';
import { useResolvedGlassMaterial } from '../../../design-system/liquid-glass';
import type { GlassMaterialVariant, IslandPageDockSettings, IslandThemeId } from '../../../types/liquidGlass';
import { NOTCH_HUB_PAGES, type NotchHubPage } from './NotchChrome';
import { NAV_ITEMS } from './NotchIconNavBar';
import { resolveAccessoryThemeOverrides } from '../islandThemes';
import { getQuickActiveTone } from './quickColor';

export const DEFAULT_PAGE_DOCK: IslandPageDockSettings = {
  enabled: true,
  items: [...NOTCH_HUB_PAGES],
  show_quick_settings: true,
  show_collapse: true,
  open_by_default: true,
};

/** Keeps only known pages, without duplicates, in the user's order; migrates legacy lighting/queue lists once. */
export function normalizePageDock(v?: Partial<IslandPageDockSettings> | null): IslandPageDockSettings {
  const s = { ...DEFAULT_PAGE_DOCK, ...(v ?? {}) };
  const known = new Set<string>(NOTCH_HUB_PAGES);
  const raw = Array.isArray(s.items) ? s.items : DEFAULT_PAGE_DOCK.items;
  const hadLegacy = raw.includes('lighting') || raw.includes('queue');
  const items = raw.filter(
    (id, i, arr) => known.has(id) && arr.indexOf(id) === i
  );
  if (hadLegacy && !items.includes('screen_time')) {
    const sysIdx = items.indexOf('system');
    if (sysIdx >= 0) items.splice(sysIdx + 1, 0, 'screen_time');
    else items.push('screen_time');
  }
  if (hadLegacy && !items.includes('notifications')) {
    const clipIdx = items.indexOf('clipboard');
    if (clipIdx >= 0) items.splice(clipIdx + 1, 0, 'notifications');
    else items.push('notifications');
  }
  return {
    enabled: s.enabled !== false,
    items,
    show_quick_settings: s.show_quick_settings !== false,
    show_collapse: s.show_collapse !== false,
    open_by_default: s.open_by_default !== false,
  };
}

/** Integrated top dock height inside the open Dynamic Island container. */
export const TOP_DOCK_HEIGHT = 36;
export const DOCK_CHEVRON_H = 0;
export const DOCK_ROW_H = TOP_DOCK_HEIGHT;
export const DOCK_GAP = 0;
export const pageDockExtraHeight = (_open: boolean) => 0;

interface IslandPageDockProps {
  settings: IslandPageDockSettings;
  open?: boolean;
  onToggle?: () => void;
  activePage: NotchHubPage;
  onSelectPage: (page: NotchHubPage) => void;
  onToggleQuickSettings: () => void;
  onCollapse: () => void;
  onActivity?: () => void;
  variant?: GlassMaterialVariant;
  themeId?: IslandThemeId;
  tone?: 'dark' | 'light' | 'adaptive';
  accentHex?: string;
  quickActiveColor?: string;
  isDesktopOverlay?: boolean;
  placement?: 'top' | 'preview';
}

export function IslandPageDock({
  settings,
  activePage,
  onSelectPage,
  onToggleQuickSettings,
  onCollapse,
  onActivity,
  variant = 'regular',
  themeId,
  tone = 'dark',
  quickActiveColor,
  placement = 'top',
}: IslandPageDockProps) {
  const { t } = useI18n();
  const normalized = normalizePageDock(settings);
  const theme = resolveAccessoryThemeOverrides(themeId);
  const previewGlass = useResolvedGlassMaterial({
    preset: variant,
    appearance: theme?.toneOverride ?? tone,
    borderRadius: 16,
  });
  if (!normalized.enabled) return null;

  const byId = new Map(NAV_ITEMS.map((item) => [item.id, item]));
  const items = normalized.items
    .map((id) => byId.get(id as NotchHubPage))
    .filter((x): x is (typeof NAV_ITEMS)[number] => Boolean(x));

  const hasAnyItem =
    items.length > 0 || normalized.show_quick_settings || normalized.show_collapse;
  if (!hasAnyItem) return null;

  // Inherit semantic foreground tokens from enclosing DynamicIslandGlass (when `placement === 'top'`),
  // or bind resolved preview glass tokens when rendered standalone in Studio preview.
  const defaultActiveColor = 'var(--foreground-primary)';
  const customActiveColor = quickActiveColor ? getQuickActiveTone(quickActiveColor).hex : defaultActiveColor;
  const inactiveColor = 'var(--foreground-icon-muted)';

  const row = (
    <div
      data-island-hit
      data-island-page-dock
      onClick={(e) => {
        e.stopPropagation();
        onActivity?.();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      style={placement === 'preview' ? (previewGlass.foregroundCssVars as React.CSSProperties) : undefined}
      className={
        placement === 'preview'
          ? 'flex w-full max-w-full items-center justify-center rounded-2xl border border-glass-border bg-glass-subtle px-3 py-1.5 backdrop-blur-md'
          : 'flex h-[36px] w-full shrink-0 items-center justify-center px-3 pt-2 pb-1'
      }
    >
      <div className="no-scrollbar flex max-w-full items-center gap-0.5 overflow-x-auto">
        {items.map(({ id, icon: Icon, labelKey }) => {
          const active = activePage === id;
          const itemActiveColor = id === 'utilities' ? defaultActiveColor : customActiveColor;
          const label = t(labelKey);
          return (
            <button
              key={id}
              type="button"
              data-dock-page={id}
              title={label}
              aria-label={label}
              aria-current={active ? 'page' : undefined}
              onClick={(e) => {
                e.stopPropagation();
                onActivity?.();
                onSelectPage(id);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-glass-hover"
              style={{ color: active ? itemActiveColor : inactiveColor }}
            >
              <Icon
                className={`h-[15px] w-[15px] transition-transform ${
                  active ? '-translate-y-[1.5px]' : 'hover:scale-105'
                }`}
                strokeWidth={active ? 1.9 : 1.6}
              />
              {active && (
                <span
                  aria-hidden
                  className="absolute bottom-[1.5px] left-1/2 h-[3.5px] w-[3.5px] -translate-x-1/2 rounded-full"
                  style={{ backgroundColor: itemActiveColor }}
                />
              )}
            </button>
          );
        })}

        {(normalized.show_quick_settings || normalized.show_collapse) && items.length > 0 && (
          <div className="mx-1 h-3.5 w-[1px] shrink-0 bg-glass-border" />
        )}

        {normalized.show_quick_settings && (
          <button
            type="button"
            title={t('lighting:quickSettings.tooltip')}
            aria-label={t('lighting:quickSettings.tooltip')}
            onClick={(e) => {
              e.stopPropagation();
              onActivity?.();
              onToggleQuickSettings();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-glass-hover hover:text-fg-interactive-hover"
            style={{ color: inactiveColor }}
          >
            <Palette className="h-[14.5px] w-[14.5px]" strokeWidth={1.6} />
          </button>
        )}

        {normalized.show_collapse && (
          <button
            type="button"
            title={t('media:controls.collapse')}
            aria-label={t('media:controls.collapse')}
            onClick={(e) => {
              e.stopPropagation();
              onActivity?.();
              onCollapse();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-glass-hover hover:text-fg-interactive-hover"
            style={{ color: inactiveColor }}
          >
            <ChevronsUp className="h-[15px] w-[15px]" strokeWidth={1.6} />
          </button>
        )}
      </div>
    </div>
  );

  return row;
}
