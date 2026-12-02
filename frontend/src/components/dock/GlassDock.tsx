import { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  Activity,
  AppWindow,
  FileText,
  Folder,
  Globe,
  Grid,
  Music2,
  Settings,
  Terminal,
} from 'lucide-react';
import { buildGlassSurfaceStyle } from '../../design-system/materials';
import type { DockConfig, DockShortcutItem } from '../../types/liquidGlass';
import { getSpringTransition } from '../animations/motionPresets';

interface GlassDockProps {
  config: DockConfig;
  accentHex?: string;
  onLaunchShortcut?: (shortcut: DockShortcutItem) => void;
  onOpenLauncher?: () => void;
}

function getIconComponent(iconKey: string) {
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

export function GlassDock({
  config,
  accentHex = '#0A84FF',
  onLaunchShortcut,
  onOpenLauncher,
}: GlassDockProps) {
  const reducedMotion = Boolean(useReducedMotion());
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [activeIds, setActiveIds] = useState<Record<string, boolean>>({ explorer: true, terminal: true });

  const dockStyle = buildGlassSurfaceStyle(config.material, {
    radius: 'xl',
    elevated: true,
    reflection: true,
    adaptiveTintHex: accentHex,
  });

  const shortcuts = config.shortcuts ?? [];

  return (
    <div className="flex justify-center">
      <div
        style={{
          ...dockStyle,
          gap: `${config.icon_spacing}px`,
        }}
        className="flex items-end px-4 py-2.5"
      >
        {onOpenLauncher && (
          <div className="relative flex flex-col items-center border-r border-white/15 pr-3">
            <motion.button
              onClick={onOpenLauncher}
              whileHover={reducedMotion ? undefined : { scale: 1.12, y: -3 }}
              whileTap={reducedMotion ? undefined : { scale: 0.92 }}
              transition={getSpringTransition('snappy', reducedMotion)}
              style={{
                width: config.icon_size,
                height: config.icon_size,
                background: `linear-gradient(155deg, ${accentHex}44, rgba(255,255,255,0.08))`,
              }}
              className="flex items-center justify-center rounded-2xl border border-white/20 shadow-lg"
              title="App Launcher"
            >
              <Grid className="h-5 w-5 text-white" />
            </motion.button>
            <span className="mt-1 h-1 w-1 rounded-full opacity-0" />
          </div>
        )}

        {shortcuts.map((app, idx) => {
          const Icon = getIconComponent(app.icon_key);
          const dist = hoveredIdx === null ? 99 : Math.abs(hoveredIdx - idx);
          const scale =
            reducedMotion || hoveredIdx === null
              ? 1
              : dist === 0
              ? config.magnification_scale
              : dist === 1
              ? 1 + (config.magnification_scale - 1) * 0.45
              : 1;

          return (
            <div key={app.id} className="relative flex flex-col items-center">
              {hoveredIdx === idx && (
                <div className="pointer-events-none absolute -top-8 whitespace-nowrap rounded-lg border border-white/15 bg-black/80 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-md">
                  {app.label}
                </div>
              )}
              <motion.button
                onHoverStart={() => setHoveredIdx(idx)}
                onHoverEnd={() => setHoveredIdx(null)}
                onClick={() => {
                  setActiveIds((prev) => ({ ...prev, [app.id]: true }));
                  onLaunchShortcut?.(app);
                }}
                animate={{
                  scale,
                  y: scale > 1 ? -(scale - 1) * 14 : 0,
                }}
                whileTap={reducedMotion ? undefined : { scale: 0.92 }}
                transition={getSpringTransition('snappy', reducedMotion)}
                style={{
                  width: config.icon_size,
                  height: config.icon_size,
                  background: `linear-gradient(155deg, ${app.accent}33, rgba(255,255,255,0.08))`,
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
      </div>
    </div>
  );
}
