import { ChevronDown, Palette, ChevronsUp } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useMotionEngine } from '../../../animations/motion-provider';
import { accessibleSpring } from '../../../animations/reduced-motion';
import { useResolvedGlassMaterial } from '../../../design-system/liquid-glass';
import { useI18n } from '../../../localization';
import type { GlassMaterialVariant, IslandPageDockSettings, IslandThemeId } from '../../../types/liquidGlass';
import { NOTCH_HUB_PAGES, type NotchHubPage } from './NotchChrome';
import { NAV_ITEMS } from './NotchIconNavBar';
import { resolveAccessoryThemeOverrides } from '../islandThemes';

export const DEFAULT_PAGE_DOCK: IslandPageDockSettings = {
  enabled: true,
  items: [...NOTCH_HUB_PAGES],
  show_quick_settings: true,
  show_collapse: true,
  open_by_default: false,
};

/** Keeps only known pages, without duplicates, in the user's order. */
export function normalizePageDock(v?: Partial<IslandPageDockSettings> | null): IslandPageDockSettings {
  const s = { ...DEFAULT_PAGE_DOCK, ...(v ?? {}) };
  const known = new Set<string>(NOTCH_HUB_PAGES);
  const items = (Array.isArray(s.items) ? s.items : DEFAULT_PAGE_DOCK.items).filter(
    (id, i, arr) => known.has(id) && arr.indexOf(id) === i
  );
  return {
    enabled: s.enabled !== false,
    items,
    show_quick_settings: s.show_quick_settings !== false,
    show_collapse: s.show_collapse !== false,
    open_by_default: Boolean(s.open_by_default),
  };
}

/** Chevron (22) + gap; the open dock adds DOCK_ROW_H + gap. Used for the overlay window bounds. */
export const DOCK_CHEVRON_H = 22;
export const DOCK_ROW_H = 32;
export const DOCK_GAP = 6;
export const pageDockExtraHeight = (open: boolean) =>
  DOCK_GAP + DOCK_CHEVRON_H + 4 + (open ? DOCK_GAP + DOCK_ROW_H : 0) + 4;

interface IslandPageDockProps {
  settings: IslandPageDockSettings;
  open: boolean;
  onToggle: () => void;
  activePage: NotchHubPage | null;
  onSelectPage: (page: NotchHubPage) => void;
  onToggleQuickSettings?: () => void;
  onCollapse?: () => void;
  onActivity?: () => void;
  variant: GlassMaterialVariant;
  themeId?: IslandThemeId;
  tone: 'dark' | 'light' | 'adaptive';
  accentHex: string;
  isDesktopOverlay?: boolean;
}

/**
 * Page dock below the island: a small Liquid Glass chevron right under the island toggles a
 * glass dock with the pages chosen in settings. Both enter / leave with springs.
 */
export function IslandPageDock({
  settings,
  open,
  onToggle,
  activePage,
  onSelectPage,
  onToggleQuickSettings,
  onCollapse,
  onActivity,
  variant,
  themeId,
  tone,
  accentHex,
  isDesktopOverlay,
}: IslandPageDockProps) {
  const { t } = useI18n();
  const { getSpring, reducedMotion } = useMotionEngine();
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);
  const themeOverride = resolveAccessoryThemeOverrides(themeId);
  const glass = useResolvedGlassMaterial({
    preset: variant,
    appearance: themeOverride.toneOverride ?? tone,
    borderRadius: 999,
    tint: accentHex,
    opacity: isDesktopOverlay ? 0.4 : undefined,
    highlightIntensity: 0.72,
    reflectionIntensity: 0.56,
    borderOpacity: 0.42,
    shadowIntensity: 0.42,
  });
  const items = NAV_ITEMS.filter((it) => settings.items.includes(it.id) || it.id === 'queue').sort(
    (a, b) => {
      const ia = settings.items.indexOf(a.id);
      const ib = settings.items.indexOf(b.id);
      if (ia === -1 && ib === -1) return 0;
      if (ia === -1) return a.id === 'queue' ? -1 : 1;
      if (ib === -1) return b.id === 'queue' ? 1 : -1;
      return ia - ib;
    }
  );
  const showQuick = settings.show_quick_settings && Boolean(onToggleQuickSettings);
  const showCollapse = settings.show_collapse && Boolean(onCollapse);
  const stop = (e: { stopPropagation(): void }) => e.stopPropagation();
  const iconBtn = 'flex h-[24px] w-[24px] items-center justify-center rounded-full transition';

  return (
    <motion.div
      data-page-dock={open ? 'open' : 'closed'}
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
      transition={spring}
      data-island-hit
      // Starts flush with the island (gap = padding) so the pointer never "leaves" on the way down.
      className="pointer-events-auto absolute left-1/2 z-30 flex flex-col items-center"
      style={{ top: '100%', paddingTop: DOCK_GAP, gap: DOCK_GAP, x: '-50%' }}
      onClick={stop}
    >
      <motion.button
        type="button"
        data-page-dock-toggle
        aria-expanded={open}
        aria-label={open ? t('dynamic-island:pageDock.hide') : t('dynamic-island:pageDock.show')}
        title={open ? t('dynamic-island:pageDock.hide') : t('dynamic-island:pageDock.show')}
        onPointerDown={stop}
        onClick={(e) => {
          e.stopPropagation();
          onActivity?.();
          onToggle();
        }}
        whileHover={reducedMotion ? undefined : { scale: 1.12 }}
        whileTap={reducedMotion ? undefined : { scale: 0.88 }}
        transition={spring}
        // Hit area 56×30 around a 38×22 glass pill: easy to hit without looking bigger.
        style={{ width: 56, height: DOCK_CHEVRON_H + 8, margin: -4, color: glass.textColor }}
        className="pointer-events-auto relative flex items-center justify-center"
      >
        <span
          style={{ ...glass.containerStyle, ...themeOverride.style, width: 38, height: DOCK_CHEVRON_H }}
          className="relative flex items-center justify-center overflow-hidden shadow-md"
        >
          {glass.renderSpecularLayer && !themeOverride.isMatte && (
            <div aria-hidden className="lg-specular-layer" style={glass.specularStyle} />
          )}
          <motion.span className="relative z-10 flex" animate={{ rotate: open ? 180 : 0 }} transition={spring}>
            <ChevronDown className="h-3.5 w-3.5 opacity-90" />
          </motion.span>
        </span>
      </motion.button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="dock"
            data-page-dock-row
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -10, scaleX: 0.6, scaleY: 0.7 }}
            animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scaleX: 1, scaleY: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -10, scaleX: 0.6, scaleY: 0.7 }}
            transition={spring}
            style={{
              ...glass.containerStyle,
              ...themeOverride.style,
              height: DOCK_ROW_H,
              color: themeOverride.style?.color ?? glass.textColor,
              transformOrigin: 'top center',
            }}
            className="pointer-events-auto relative flex items-center gap-0.5 overflow-hidden px-1.5 shadow-xl"
          >
            {glass.renderSpecularLayer && !themeOverride.isMatte && (
              <div aria-hidden className="lg-specular-layer" style={glass.specularStyle} />
            )}
            {items.map(({ id, icon: Icon, labelKey }, i) => {
              const active = activePage === id;
              return (
                <motion.button
                  key={id}
                  type="button"
                  data-dock-item={id}
                  initial={reducedMotion ? false : { opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ ...spring, delay: reducedMotion ? 0 : 0.02 * i }}
                  onPointerDown={stop}
                  onClick={(e) => {
                    e.stopPropagation();
                    onActivity?.();
                    onSelectPage(id);
                  }}
                  title={t(labelKey)}
                  aria-label={t(labelKey)}
                  aria-current={active ? 'page' : undefined}
                  className={`${iconBtn} relative z-10 ${
                    active ? 'bg-white/22 ring-1 ring-white/25' : 'opacity-60 hover:bg-white/12 hover:opacity-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </motion.button>
              );
            })}
            {(showQuick || showCollapse) && items.length > 0 && (
              <span className="relative z-10 mx-0.5 h-3.5 w-px bg-current opacity-20" aria-hidden />
            )}
            {showQuick && (
              <button
                type="button"
                data-dock-item="quick_settings"
                onPointerDown={stop}
                onClick={(e) => {
                  e.stopPropagation();
                  onActivity?.();
                  onToggleQuickSettings?.();
                }}
                title={t('lighting:quickSettings.tooltip')}
                aria-label={t('lighting:quickSettings.tooltip')}
                className={`${iconBtn} relative z-10 opacity-65 hover:bg-white/14 hover:opacity-100`}
              >
                <Palette className="h-3.5 w-3.5" />
              </button>
            )}
            {showCollapse && (
              <button
                type="button"
                data-dock-item="collapse"
                onPointerDown={stop}
                onClick={(e) => {
                  e.stopPropagation();
                  onCollapse?.();
                }}
                title={t('media:controls.collapse')}
                aria-label={t('media:controls.collapse')}
                className={`${iconBtn} relative z-10 opacity-65 hover:bg-white/14 hover:opacity-100`}
              >
                <ChevronsUp className="h-3.5 w-3.5" />
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
