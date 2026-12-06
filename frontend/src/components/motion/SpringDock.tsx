import { useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Activity, AppWindow, FileText, Folder, Globe, Grid, Music2, Settings, Terminal } from 'lucide-react';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import { useResolvedGlassMaterial } from '../../design-system/liquid-glass';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';
import type { DockConfig, DockShortcutItem } from '../../types/liquidGlass';

interface SpringDockProps {
  config: DockConfig;
  accentHex?: string;
  onLaunchShortcut?: (shortcut: DockShortcutItem) => void;
  onOpenLauncher?: () => void;
}

function getIcon(iconKey: string) {
  switch (iconKey) {
    case 'folder':
      return Folder;
    case 'terminal':
      return Terminal;
    case 'notes':
      return FileText;
    case 'settings':
      return Settings;
    case 'activity':
      return Activity;
    case 'browser':
      return Globe;
    case 'music':
      return Music2;
    default:
      return AppWindow;
  }
}

export function SpringDock({
  config,
  accentHex = '#0A84FF',
  onLaunchShortcut,
  onOpenLauncher,
}: SpringDockProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [activeIds, setActiveIds] = useState<Record<string, boolean>>({ explorer: true, terminal: true });
  const [revealed, setRevealed] = useState(true);
  const rafLock = useRef(false);

  const spring = accessibleSpring(getSpring('bouncy'), reducedMotion);
  const dockGlass = useResolvedGlassMaterial({
    preset: config.material,
    borderRadius: 28,
    tint: accentHex,
    shadowIntensity: 0.52,
  });
  const tooltipGlass = useResolvedGlassMaterial({
    preset: 'dark',
    borderRadius: 10,
    shadowIntensity: 0.38,
  });

  const handleHoverIndex = (idx: number | null) => {
    if (rafLock.current && idx !== null) return;
    rafLock.current = true;
    requestAnimationFrame(() => {
      setHoveredIdx(idx);
      rafLock.current = false;
    });
  };

  return (
    <div
      className="flex justify-center"
      onMouseEnter={() => config.auto_hide && setRevealed(true)}
      onMouseLeave={() => {
        handleHoverIndex(null);
        if (config.auto_hide) setRevealed(false);
      }}
    >
      <motion.div
        animate={{
          y: !config.auto_hide || revealed ? 0 : 48,
          opacity: !config.auto_hide || revealed ? 1 : 0.18,
        }}
        transition={spring}
        style={{
          ...dockGlass.containerStyle,
          gap: `${config.icon_spacing}px`,
          willChange: 'transform, opacity',
        }}
        className="lg-surface relative flex items-end overflow-visible px-4 py-2.5"
      >
        {dockGlass.renderSpecularLayer && (
          <div aria-hidden className="lg-specular-layer" style={dockGlass.specularStyle} />
        )}
        {dockGlass.renderEdgeRing && (
          <div aria-hidden className="lg-edge-ring" style={dockGlass.edgeRingStyle} />
        )}
        {onOpenLauncher && (
          <div className="relative z-10 flex flex-col items-center border-r border-white/15 pr-3">
            <motion.button
              onClick={onOpenLauncher}
              whileHover={reducedMotion ? undefined : { scale: 1.15, y: -4 }}
              whileTap={reducedMotion ? undefined : { scale: 0.92 }}
              transition={spring}
              style={{
                width: config.icon_size,
                height: config.icon_size,
                background: `linear-gradient(155deg, ${accentHex}44, rgba(255,255,255,0.08))`,
              }}
              className="flex items-center justify-center rounded-2xl border border-white/20 shadow-lg"
            >
              <Grid className="h-5 w-5 text-white" />
            </motion.button>
            <span className="mt-1 h-1 w-1 rounded-full opacity-0" />
          </div>
        )}

        {(config.shortcuts ?? []).map((app, idx) => {
          const Icon = getIcon(app.icon_key);
          const dist = hoveredIdx === null ? 99 : Math.abs(hoveredIdx - idx);
          const scale =
            reducedMotion || hoveredIdx === null
              ? 1
              : dist === 0
              ? config.magnification_scale
              : dist === 1
              ? 1 + (config.magnification_scale - 1) * 0.45
              : 1;
          const xOffset =
            reducedMotion || hoveredIdx === null || dist === 0
              ? 0
              : idx < hoveredIdx
              ? -dist * 2
              : dist * 2;

          return (
            <div key={app.id} className="relative z-10 flex flex-col items-center">
              {hoveredIdx === idx && (
                <motion.div
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={spring}
                  style={{
                    ...tooltipGlass.containerStyle,
                    ...TYPOGRAPHY_TOKENS.caption,
                    color: tooltipGlass.textColor,
                  }}
                  className="pointer-events-none absolute -top-8 whitespace-nowrap px-2 py-0.5"
                >
                  {app.label}
                </motion.div>
              )}

              <motion.button
                onMouseEnter={() => handleHoverIndex(idx)}
                onClick={() => {
                  setActiveIds((prev) => ({ ...prev, [app.id]: true }));
                  onLaunchShortcut?.(app);
                }}
                animate={{
                  scale,
                  x: xOffset,
                  y: scale > 1 ? -(scale - 1) * 14 : 0,
                }}
                whileTap={reducedMotion ? undefined : { scale: 0.9 }}
                transition={spring}
                style={{
                  width: config.icon_size,
                  height: config.icon_size,
                  background: `linear-gradient(155deg, ${app.accent}36, rgba(255,255,255,0.08))`,
                  willChange: 'transform',
                }}
                className="flex items-center justify-center rounded-2xl border border-white/15 shadow-lg"
              >
                <Icon className="h-5 w-5" style={{ color: app.accent }} />
              </motion.button>

              <span
                className="mt-1 h-1 w-1 rounded-full transition-opacity"
                style={{
                  backgroundColor: accentHex,
                  opacity: activeIds[app.id] ? 1 : 0,
                }}
              />
            </div>
          );
        })}
      </motion.div>
    </div>
  );
}
