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
import { buildGlassSurfaceStyle } from '../../design-system/materials';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';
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
  label: string;
  icon: typeof LayoutDashboard;
  action: QuickMenuAction;
  danger?: boolean;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, action: { kind: 'navigate', section: 'dashboard' } },
  { id: 'desktop', label: 'Desktop customization', icon: AppWindow, action: { kind: 'navigate', section: 'liquid-glass' } },
  { id: 'themes', label: 'Theme library', icon: Layers, action: { kind: 'navigate', section: 'themes' } },
  { id: 'widgets', label: 'Widget management', icon: LayoutGrid, action: { kind: 'navigate', section: 'liquid-glass' } },
  { id: 'island', label: 'Dynamic Island settings', icon: Sparkles, action: { kind: 'navigate', section: 'dynamic-island' } },
  { id: 'animations', label: 'Animation settings', icon: Sliders, action: { kind: 'navigate', section: 'animations' } },
  { id: 'perf', label: 'Performance monitor', icon: Activity, action: { kind: 'navigate', section: 'liquid-glass' } },
  { id: 'settings', label: 'General settings', icon: Settings, action: { kind: 'navigate', section: 'settings' } },
  { id: 'restart', label: 'Restart desktop', icon: RefreshCw, action: { kind: 'restart-desktop' } },
  { id: 'exit', label: 'Exit', icon: LogOut, action: { kind: 'exit-desktop' }, danger: true },
];

export function QuickAccessMenu({ accentHex = '#00E5FF', onAction }: QuickAccessMenuProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const [open, setOpen] = useState(false);
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);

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
        aria-label="WinTheme Studio Quick Menu"
        aria-expanded={open}
        whileHover={reducedMotion ? undefined : { scale: 1.06 }}
        whileTap={reducedMotion ? undefined : { scale: 0.94 }}
        transition={spring}
        style={{
          ...buildGlassSurfaceStyle('regular', {
            radius: 'md',
            elevated: open,
            reflection: true,
            adaptiveTintHex: accentHex,
          }),
          borderRadius: '12px',
          willChange: 'transform',
        }}
        className="relative flex h-9 w-9 items-center justify-center shadow-lg outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/70"
      >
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
              initial="initial"
              animate="animate"
              exit="exit"
              transition={spring}
              style={{
                ...buildGlassSurfaceStyle('thick', {
                  radius: 'lg',
                  elevated: true,
                  reflection: true,
                  adaptiveTintHex: accentHex,
                }),
                willChange: 'transform, opacity',
              }}
              className="absolute left-0 top-11 z-40 w-60 p-2 shadow-2xl"
            >
              <div className="mb-1.5 flex items-center justify-between border-b border-white/10 px-2.5 pb-2">
                <span style={TYPOGRAPHY_TOKENS['micro-label']} className="text-slate-300">
                  WinTheme Studio
                </span>
                <span style={TYPOGRAPHY_TOKENS.caption} className="text-slate-400">
                  Quick Menu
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
                      <span>{item.label}</span>
                    </motion.button>
                  );
                })}
              </motion.div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
