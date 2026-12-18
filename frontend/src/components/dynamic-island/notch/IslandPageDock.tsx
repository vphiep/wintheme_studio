import { memo, useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react';
import { Palette, ChevronsUp } from 'lucide-react';
import { useI18n } from '../../../localization';
import { useMotionEngine } from '../../../animations/motion-provider';
import { resolveDockMotionProfile } from '../../../animations/spring-physics';
import { useGlassSurface, useLiquidGlass } from '../../../design-system/liquid-glass';
import type { GlassMaterialVariant, IslandPageDockSettings, IslandThemeId } from '../../../types/liquidGlass';
import { NOTCH_HUB_PAGES, type NotchHubPage } from './NotchChrome';
import { NAV_ITEMS } from './NotchIconNavBar';
import { resolveAccessoryThemeOverrides } from '../islandThemes';
import { getQuickActiveTone } from './quickColor';
import { DockSpringController } from './dockSpringController';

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

const NAV_ITEM_BY_ID = new Map(NAV_ITEMS.map((item) => [item.id, item]));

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
  animationSpeed?: number;
  isDesktopOverlay?: boolean;
  placement?: 'top' | 'preview';
}

export const IslandPageDock = memo(function IslandPageDock({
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
  animationSpeed = 1,
  isDesktopOverlay = false,
  placement = 'top',
}: IslandPageDockProps) {
  const { t } = useI18n();
  const { reducedMotion } = useMotionEngine();
  const { theme: glassTheme } = useLiquidGlass();

  const normalized = useMemo(
    () => normalizePageDock(settings),
    [
      settings.enabled,
      settings.show_quick_settings,
      settings.show_collapse,
      settings.open_by_default,
      // eslint-disable-next-line react-hooks/exhaustive-deps
      settings.items?.join(','),
    ]
  );

  const items = useMemo(
    () =>
      normalized.items
        .map((id) => NAV_ITEM_BY_ID.get(id as NotchHubPage))
        .filter((x): x is (typeof NAV_ITEMS)[number] => Boolean(x)),
    [normalized.items]
  );

  const itemIdsKey = useMemo(() => items.map((it) => it.id).join(','), [items]);

  const theme = useMemo(
    () => resolveAccessoryThemeOverrides(themeId, { tone }),
    [themeId, tone]
  );
  const ctrl = theme.controlTokens;
  const previewGlass = useGlassSurface({
    role: 'dock',
    preset: variant,
    appearance: theme?.toneOverride ?? tone,
    borderRadius: 16,
    isDesktopOverlay,
  });

  const motionProfile = useMemo(
    () => resolveDockMotionProfile(glassTheme.performanceQuality, animationSpeed, reducedMotion),
    [glassTheme.performanceQuality, animationSpeed, reducedMotion]
  );

  const railRef = useRef<HTMLDivElement | null>(null);
  const activeIndicatorRef = useRef<HTMLDivElement | null>(null);
  const hoverIndicatorRef = useRef<HTMLDivElement | null>(null);
  const buttonElsRef = useRef<Map<string, HTMLElement>>(new Map());
  const iconElsRef = useRef<Map<string, HTMLElement>>(new Map());
  const controllerRef = useRef<DockSpringController | null>(null);
  const profileRef = useRef(motionProfile);
  profileRef.current = motionProfile;

  const ensureController = (): DockSpringController => {
    if (!controllerRef.current) {
      controllerRef.current = new DockSpringController(profileRef.current);
    }
    return controllerRef.current;
  };

  // Lifecycle: create/restore controller (StrictMode-safe) and dispose cleanly on unmount.
  useLayoutEffect(() => {
    const ctrl = ensureController();
    ctrl.setProfile(profileRef.current);
    return () => {
      ctrl.dispose();
      if (controllerRef.current === ctrl) {
        controllerRef.current = null;
      }
    };
  }, []);

  // Keep controller profile synchronized without remounting or losing active spring velocity.
  useEffect(() => {
    controllerRef.current?.setProfile(motionProfile);
  }, [motionProfile]);

  // Sync item ordering, DOM refs, and batch-measure button geometry on mount, list change, or resize.
  useLayoutEffect(() => {
    if (!normalized.enabled) return;
    const ctrl = ensureController();
    ctrl.setIndicators(activeIndicatorRef.current, hoverIndicatorRef.current);
    ctrl.setItemOrder(items.map((it) => it.id));
    for (const it of items) {
      ctrl.registerItem(
        it.id,
        buttonElsRef.current.get(it.id) ?? null,
        iconElsRef.current.get(it.id) ?? null
      );
    }
    ctrl.setActiveItem(activePage);
    ctrl.measureLayout();

    const rail = railRef.current;
    if (!rail || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      controllerRef.current?.measureLayout();
    });
    ro.observe(rail);
    return () => ro.disconnect();
  }, [normalized.enabled, itemIdsKey, items]);

  // Single authoritative active-page target sync (interruptible, preserves current position & velocity).
  useLayoutEffect(() => {
    if (!normalized.enabled) return;
    controllerRef.current?.setActiveItem(activePage);
  }, [normalized.enabled, activePage]);

  if (!normalized.enabled) return null;

  const hasAnyItem =
    items.length > 0 || normalized.show_quick_settings || normalized.show_collapse;
  if (!hasAnyItem) return null;

  // Inherit semantic foreground tokens from enclosing DynamicIslandGlass (when `placement === 'top'`),
  // or bind resolved preview glass tokens when rendered standalone in Studio preview.
  const defaultActiveColor = 'var(--foreground-primary)';
  const customActiveColor = quickActiveColor ? getQuickActiveTone(quickActiveColor).hex : defaultActiveColor;
  const activeDotColor = activePage === 'utilities' ? defaultActiveColor : customActiveColor;
  const inactiveColor = 'var(--foreground-icon-muted)';

  return (
    <div
      data-island-hit
      data-island-page-dock
      data-dock-quality={motionProfile.quality}
      onClick={(e) => {
        e.stopPropagation();
        onActivity?.();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      style={
        placement === 'preview'
          ? {
              ...(ctrl.cssVars as CSSProperties),
              borderRadius: previewGlass.containerStyle.borderRadius ?? 16,
            }
          : undefined
      }
      data-island-theme={ctrl.themeId}
      data-glass-material={placement === 'preview' ? previewGlass.family : undefined}
      className={
        placement === 'preview'
          ? 'lg-surface island-adaptive-control relative flex w-full max-w-full items-center justify-center overflow-hidden px-3 py-1.5'
          : 'flex h-[36px] w-full shrink-0 items-center justify-center px-3 pt-2 pb-1'
      }
    >
      {placement === 'preview' && !ctrl.isMatte && ctrl.controlHighlightBackground !== 'none' && (
        <div
          aria-hidden
          className="lg-specular-layer"
          style={{ background: ctrl.controlHighlightBackground, borderRadius: 'inherit' }}
        />
      )}
      {placement === 'preview' && previewGlass.renderEdgeRing && !ctrl.isMatte && (
        <div
          aria-hidden
          className="lg-edge-ring"
          style={{ ...previewGlass.edgeRingStyle, borderColor: ctrl.controlBorder }}
        />
      )}
      <div className="no-scrollbar relative z-10 flex max-w-full items-center overflow-x-auto overflow-y-visible">
        <div
          ref={railRef}
          className="relative flex items-center gap-0.5 px-0.5"
          onPointerLeave={() => {
            controllerRef.current?.setHoveredItem(null);
            controllerRef.current?.setPressedItem(null);
          }}
        >
          {/* Single compositor-only gliding hover highlight pill */}
          <div
            ref={hoverIndicatorRef}
            aria-hidden
            data-dock-hover-indicator
            className="pointer-events-none absolute left-0 top-0 h-7 w-7 rounded-lg bg-glass-hover"
            style={{
              opacity: 0,
              transformOrigin: '0% 50%',
              willChange: motionProfile.enableHoverGlide ? 'transform, opacity' : undefined,
            }}
          />

          {/* Single authoritative compositor-only spring active pill + indicator dot */}
          <div
            ref={activeIndicatorRef}
            aria-hidden
            data-dock-active-indicator
            className="pointer-events-none absolute left-0 top-0 h-7 w-7 rounded-lg bg-glass-active/80 ring-1 ring-inset ring-glass-border"
            style={{
              opacity: 0,
              transformOrigin: '0% 50%',
              willChange: 'transform, opacity',
            }}
          >
            <span
              className="absolute bottom-[1.5px] left-1/2 h-[3.5px] w-[3.5px] -translate-x-1/2 rounded-full transition-colors duration-150"
              style={{ backgroundColor: activeDotColor }}
            />
          </div>

          {items.map(({ id, icon: Icon, labelKey }) => {
            const active = activePage === id;
            const itemActiveColor = id === 'utilities' ? defaultActiveColor : customActiveColor;
            const label = t(labelKey);
            return (
              <button
                key={id}
                ref={(el) => {
                  const iconEl = el?.firstElementChild as HTMLElement | null;
                  if (el) buttonElsRef.current.set(id, el);
                  else buttonElsRef.current.delete(id);
                  if (iconEl) iconElsRef.current.set(id, iconEl);
                  else iconElsRef.current.delete(id);
                  controllerRef.current?.registerItem(id, el, iconEl);
                }}
                type="button"
                data-dock-page={id}
                title={label}
                aria-label={label}
                aria-current={active ? 'page' : undefined}
                onPointerEnter={() => controllerRef.current?.setHoveredItem(id)}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  controllerRef.current?.setPressedItem(id);
                }}
                onPointerUp={() => controllerRef.current?.setPressedItem(null)}
                onPointerCancel={() => controllerRef.current?.setPressedItem(null)}
                onFocus={() => controllerRef.current?.setHoveredItem(id)}
                onBlur={() => controllerRef.current?.setHoveredItem(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  onActivity?.();
                  // Retarget spring immediately on the input frame (zero effect lag).
                  controllerRef.current?.setPressedItem(null);
                  controllerRef.current?.setActiveItem(id);
                  onSelectPage(id);
                }}
                className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-glass-border-strong"
                style={{ color: active ? itemActiveColor : inactiveColor }}
              >
                <span className="pointer-events-none flex items-center justify-center">
                  <Icon
                    className="h-[15px] w-[15px]"
                    strokeWidth={active ? 1.9 : 1.6}
                  />
                </span>
              </button>
            );
          })}
        </div>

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
            className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 hover:bg-glass-hover hover:text-fg-interactive-hover active:scale-95"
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
            className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 hover:bg-glass-hover hover:text-fg-interactive-hover active:scale-95"
            style={{ color: inactiveColor }}
          >
            <ChevronsUp className="h-[15px] w-[15px]" strokeWidth={1.6} />
          </button>
        )}
      </div>
    </div>
  );
});
