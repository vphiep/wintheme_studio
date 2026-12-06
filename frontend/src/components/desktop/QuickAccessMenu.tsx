import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  AppWindow,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  RefreshCw,
  Settings,
  Sliders,
  Sparkles,
} from 'lucide-react';
import { useMotionEngine } from '../../animations/motion-provider';
import {
  menuItemVariants,
  popoverVariants,
  staggerContainerVariants,
} from '../../animations/motion-variants';
import { accessibleSpring } from '../../animations/reduced-motion';
import { useResolvedGlassMaterial } from '../../design-system/liquid-glass';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';
import { useI18n } from '../../localization';
import type { NavSection } from '../../types/settings';

export type QuickMenuAction =
  | { kind: 'navigate'; section: NavSection }
  | { kind: 'restart-desktop' }
  | { kind: 'exit-desktop' };

interface QuickAccessMenuProps {
  accentHex?: string;
  onAction: (action: QuickMenuAction) => void;
}

const MENU_ITEMS: Array<{
  id: string;
  labelKey: string;
  icon: typeof LayoutDashboard;
  action: QuickMenuAction;
  danger?: boolean;
}> = [
  { id: 'dashboard', labelKey: 'common:desktop.menuItems.dashboard', icon: LayoutDashboard, action: { kind: 'navigate', section: 'dashboard' } },
  { id: 'desktop', labelKey: 'common:desktop.menuItems.desktop', icon: AppWindow, action: { kind: 'navigate', section: 'liquid-glass' } },
  { id: 'themes', labelKey: 'common:desktop.menuItems.themes', icon: Layers, action: { kind: 'navigate', section: 'themes' } },
  { id: 'widgets', labelKey: 'common:desktop.menuItems.widgets', icon: LayoutGrid, action: { kind: 'navigate', section: 'liquid-glass' } },
  { id: 'island', labelKey: 'common:desktop.menuItems.island', icon: Sparkles, action: { kind: 'navigate', section: 'dynamic-island' } },
  { id: 'animations', labelKey: 'common:desktop.menuItems.animations', icon: Sliders, action: { kind: 'navigate', section: 'animations' } },
  { id: 'perf', labelKey: 'common:desktop.menuItems.perf', icon: Activity, action: { kind: 'navigate', section: 'liquid-glass' } },
  { id: 'settings', labelKey: 'common:desktop.menuItems.settings', icon: Settings, action: { kind: 'navigate', section: 'settings' } },
  { id: 'restart', labelKey: 'common:desktop.menuItems.restartDesktop', icon: RefreshCw, action: { kind: 'restart-desktop' } },
  { id: 'exit', labelKey: 'common:desktop.menuItems.exit', icon: LogOut, action: { kind: 'exit-desktop' }, danger: true },
];

export function QuickAccessMenu({ accentHex = '#00E5FF', onAction }: QuickAccessMenuProps) {
  const { t } = useI18n();
  const { getSpring, reducedMotion } = useMotionEngine();
  const [open, setOpen] = useState(false);
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);

  const triggerGlass = useResolvedGlassMaterial({
    preset: 'regular',
    borderRadius: 12,
    tint: accentHex,
    shadowIntensity: open ? 0.5 : 0.28,
  });
  const menuGlass = useResolvedGlassMaterial({
    preset: 'thick',
    borderRadius: 22,
    tint: accentHex,
    shadowIntensity: 0.55,
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="relative z-40">
      {/* Persistent Top-Left WinTheme Studio Quick Icon */}
      <motion.button
        onClick={() => setOpen((v) => !v)}
        aria-label={t('common:desktop.quickMenuTitle')}
        aria-expanded={open}
        whileHover={reducedMotion ? undefined : { scale: 1.06 }}
        whileTap={reducedMotion ? undefined : { scale: 0.94 }}
        transition={spring}
        style={{
          ...triggerGlass.containerStyle,
          willChange: 'transform',
        }}
        className="lg-surface relative flex h-9 w-9 items-center justify-center overflow-hidden shadow-lg outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/70"
      >
        {triggerGlass.renderEdgeRing && (
          <span aria-hidden className="lg-edge-ring" style={triggerGlass.edgeRingStyle} />
        )}
        {/* Original WinTheme Studio Geometric Liquid-Prism Logo */}
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
          <rect
            x="3.5"
            y="3.5"
            width="17"
            height="17"
            rx="5"
            stroke="rgba(255,255,255,0.45)"
            strokeWidth="1.4"
          />
          <path
            d="M7.5 14.5L12 7.5L16.5 14.5H7.5Z"
            fill={accentHex}
            fillOpacity="0.88"
          />
          <circle cx="12" cy="12.6" r="1.4" fill="#FFFFFF" />
        </svg>

        <span
          className="absolute -bottom-0.5 right-1 h-1.5 w-1.5 rounded-full transition-opacity"
          style={{
            backgroundColor: accentHex,
            opacity: open ? 1 : 0.65,
            boxShadow: `0 0 8px ${accentHex}`,
          }}
        />
      </motion.button>

      <AnimatePresence>
        {open && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
            <motion.div
              variants={popoverVariants}
              initial={reducedMotion ? false : 'initial'}
              animate="animate"
              exit="exit"
              transition={spring}
              style={{
                ...menuGlass.containerStyle,
                willChange: 'transform, opacity',
              }}
              className="lg-surface absolute left-0 top-11 z-40 w-60 overflow-hidden p-2 shadow-2xl"
            >
              {menuGlass.renderSpecularLayer && (
                <div aria-hidden className="lg-specular-layer" style={menuGlass.specularStyle} />
              )}
              {menuGlass.renderEdgeRing && (
                <div aria-hidden className="lg-edge-ring" style={menuGlass.edgeRingStyle} />
              )}
              <div className="relative z-10">
              <div className="mb-1.5 flex items-center justify-between border-b border-white/10 px-2.5 pb-2">
                <span style={TYPOGRAPHY_TOKENS['micro-label']} className="text-slate-300">
                  {t('common:appName')}
                </span>
                <span style={TYPOGRAPHY_TOKENS.caption} className="text-slate-400">
                  {t('common:desktop.quickMenu')}
                </span>
              </div>

              <motion.div
                variants={staggerContainerVariants}
                initial="initial"
                animate="animate"
                className="space-y-0.5"
              >
                {MENU_ITEMS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <motion.button
                      key={item.id}
                      variants={menuItemVariants}
                      whileHover={reducedMotion ? undefined : { x: 2 }}
                      whileTap={reducedMotion ? undefined : { scale: 0.98 }}
                      transition={spring}
                      onClick={() => {
                        setOpen(false);
                        onAction(item.action);
                      }}
                      style={TYPOGRAPHY_TOKENS['body-medium']}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                        item.danger
                          ? 'text-rose-300 hover:bg-rose-500/20'
                          : 'text-slate-100 hover:bg-white/10'
                      }`}
                    >
                      <Icon
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: item.danger ? undefined : accentHex }}
                      />
                      <span>{t(item.labelKey)}</span>
                    </motion.button>
                  );
                })}
              </motion.div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
