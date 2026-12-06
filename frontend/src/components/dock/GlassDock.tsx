import { useState } from 'react';
import { motion } from 'framer-motion';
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
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import { useResolvedGlassMaterial } from '../../design-system/liquid-glass';
import { useI18n } from '../../localization';
import type { DockConfig, DockShortcutItem } from '../../types/liquidGlass';
import { useRunningApps } from './useRunningApps';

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
  const { t } = useI18n();
  const { getSpring, reducedMotion } = useMotionEngine();
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [launchedIds, setLaunchedIds] = useState<Record<string, boolean>>({});

  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);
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

  const shortcuts = config.shortcuts ?? [];
  const runningIds = useRunningApps(shortcuts);

  return (
    <div className="flex justify-center">
      <div
        style={{
          ...dockGlass.containerStyle,
          gap: `${config.icon_spacing}px`,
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
              whileHover={reducedMotion ? undefined : { scale: 1.12, y: -3 }}
              whileTap={reducedMotion ? undefined : { scale: 0.92 }}
              transition={spring}
              style={{
                width: config.icon_size,
                height: config.icon_size,
                background: `linear-gradient(155deg, ${accentHex}44, rgba(255,255,255,0.08))`,
              }}
              className="flex items-center justify-center rounded-2xl border border-white/20 shadow-lg"
              title={t('common:desktop.appLauncher')}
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
            <div key={app.id} className="relative z-10 flex flex-col items-center">
              {hoveredIdx === idx && (
                <div
                  style={{
                    ...tooltipGlass.containerStyle,
                    color: tooltipGlass.textColor,
                  }}
                  className="pointer-events-none absolute -top-8 whitespace-nowrap px-2 py-0.5 text-[10px] font-medium"
                >
                  {app.label}
                </div>
              )}
              <motion.button
                onHoverStart={() => setHoveredIdx(idx)}
                onHoverEnd={() => setHoveredIdx(null)}
                onClick={() => {
                  // Brief optimistic dot until the next process poll confirms it.
                  setLaunchedIds((prev) => ({ ...prev, [app.id]: true }));
                  window.setTimeout(
                    () => setLaunchedIds((prev) => ({ ...prev, [app.id]: false })),
                    6000
                  );
                  onLaunchShortcut?.(app);
                }}
                animate={{
                  scale,
                  y: scale > 1 ? -(scale - 1) * 14 : 0,
                }}
                whileTap={reducedMotion ? undefined : { scale: 0.92 }}
                transition={spring}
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
                  opacity: runningIds[app.id] || launchedIds[app.id] ? 1 : 0,
                }}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
