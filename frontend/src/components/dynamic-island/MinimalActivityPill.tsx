import {
  Activity,
  Bell,
  ClipboardList,
  Disc3,
  Download,
  FolderOpen,
  Hourglass,
  Layers,
  Pin,
  Sparkles,
} from 'lucide-react';
import { IslandTimerPillLabel } from './activity/IslandTimerCompact';
import { useRef } from 'react';
import { motion } from 'framer-motion';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import { useForegroundTransition, useGlassSurface } from '../../design-system/liquid-glass';
import type { GlassMaterialVariant, IslandThemeId } from '../../types/liquidGlass';
import type { SecondaryActivityItem } from './IslandStateMachine';
import { resolveAccessoryThemeOverrides } from './islandThemes';

interface MinimalActivityPillProps {
  item: SecondaryActivityItem;
  variant: GlassMaterialVariant;
  themeId?: IslandThemeId;
  tone: 'dark' | 'light' | 'adaptive';
  accentHex: string;
  height?: number;
  isDesktopOverlay?: boolean;
  /** Completion hold for the live timer capsule. */
  timerHoldMs?: number;
  onActivate: (item: SecondaryActivityItem) => void;
}

/**
 * Secondary Minimal activity capsule shown next to the primary Dynamic Island
 * when multiple concurrent activities are running (multi-session music, queued notifications,
 * pinned shelf items, or live lighting studio). Shares the exact LiquidGlassMaterial Engine.
 */
export function MinimalActivityPill({
  item,
  variant,
  themeId,
  tone,
  accentHex,
  height = 40,
  isDesktopOverlay = false,
  timerHoldMs = 10_000,
  onActivate,
}: MinimalActivityPillProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const spring = accessibleSpring(getSpring('bouncy'), reducedMotion);
  const themeOverride = resolveAccessoryThemeOverrides(themeId);
  const surfaceRef = useRef<HTMLButtonElement | null>(null);

  const glass = useGlassSurface({
    role: 'floating-pill',
    preset: variant,
    appearance: themeOverride.toneOverride ?? tone,
    borderRadius: 999,
    tint: accentHex,
    isDesktopOverlay,
  });
  useForegroundTransition(surfaceRef, glass.foregroundCssVars, undefined, reducedMotion);

  const Icon =
    item.kind === 'notification'
      ? Bell
      : item.kind === 'lighting'
      ? Sparkles
      : item.kind === 'shelf'
      ? FolderOpen
      : item.kind === 'timer'
      ? Hourglass
      : item.kind === 'download'
      ? Download
      : item.kind === 'clipboard'
      ? ClipboardList
      : item.kind === 'system_task'
      ? Activity
      : item.kind === 'custom'
      ? Layers
      : Disc3;

  return (
    <motion.button
      ref={surfaceRef}
      type="button"
      data-foreground-scheme={glass.appearanceInfo.foregroundScheme}
      data-glass-material={glass.family}
      data-glass-backend={glass.backend}
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.82, x: -8 }}
      animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, x: 0 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.82, x: -8 }}
      whileHover={reducedMotion ? undefined : { scale: 1.07 }}
      whileTap={reducedMotion ? undefined : { scale: 0.92 }}
      transition={spring}
      onClick={(e) => {
        e.stopPropagation();
        onActivate(item);
      }}
      onPointerDown={(e) => e.stopPropagation()}
      title={item.sublabel ? `${item.label} — ${item.sublabel}` : item.label}
      aria-label={item.label}
      style={{
        ...glass.surfaceStyle,
        ...themeOverride.style,
        height,
        minWidth: height,
        color: themeOverride.style?.color ?? 'var(--foreground-primary)',
      }}
      className="lg-surface pointer-events-auto relative flex shrink-0 items-center justify-center gap-1.5 overflow-hidden px-2.5"
    >
      {glass.renderSpecularLayer && !themeOverride.isMatte && (
        <div aria-hidden className="lg-specular-layer" style={glass.specularStyle} />
      )}
      {glass.renderEdgeRing && !themeOverride.isMatte && (
        <div aria-hidden className="lg-edge-ring" style={glass.edgeRingStyle} />
      )}
      <Icon
        className={`relative z-10 h-3.5 w-3.5 ${
          item.kind === 'media' && item.active ? 'animate-spin' : ''
        }`}
        style={{
          color: item.active ? accentHex : undefined,
          animationDuration: '8s',
        }}
      />
      {item.kind === 'timer' && <IslandTimerPillLabel completionHoldMs={timerHoldMs} />}
      {item.pinned && (
        <span className="absolute right-1 top-1 z-10 flex h-3 w-3 items-center justify-center rounded-full bg-glass-active text-fg-primary ring-1 ring-glass-border-strong">
          <Pin className="h-2 w-2 fill-current" />
        </span>
      )}
      {(item.kind === 'notification' ||
        item.kind === 'shelf' ||
        item.kind === 'lighting' ||
        item.kind === 'download' ||
        item.kind === 'clipboard' ||
        item.kind === 'system_task' ||
        item.kind === 'custom') && (
        <span className="relative z-10 font-tabular text-[10px] font-semibold">
          {item.kind === 'download' && typeof item.progressPercent === 'number'
            ? `${Math.max(0, Math.min(100, Math.round(item.progressPercent)))}%`
            : item.label}
        </span>
      )}
    </motion.button>
  );
}
