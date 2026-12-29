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
import { spinTiming } from '../../animations/framePacing';
import { useRef } from 'react';
import { motion, type MotionStyle } from 'framer-motion';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import { useForegroundTransition, useGlassSurface } from '../../design-system/liquid-glass';
import type { GlassMaterialVariant, IslandThemeId } from '../../types/liquidGlass';
import type { SecondaryActivityItem } from './IslandStateMachine';
import {
  formatNotificationCount,
  resolveAccessoryThemeOverrides,
} from './islandThemes';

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
  disabled?: boolean;
  onActivate: (item: SecondaryActivityItem) => void;
}

function resolveBadgeText(item: SecondaryActivityItem): string {
  if (typeof item.count === 'number') {
    const prefixPlus = item.kind === 'notification' && item.label.trim().startsWith('+');
    return formatNotificationCount(item.count, { prefixPlus });
  }
  const trimmed = item.label.trim();
  const match = /^(\+?)(\d+)$/.exec(trimmed);
  if (match) {
    const num = Number.parseInt(match[2], 10);
    return formatNotificationCount(num, { prefixPlus: match[1] === '+' });
  }
  return trimmed;
}

/**
 * Secondary Minimal activity capsule shown next to the primary Dynamic Island
 * when multiple concurrent activities are running (multi-session music, queued notifications,
 * pinned shelf items, or live lighting studio). Shares the exact LiquidGlassMaterial Engine
 * and derives its control surface & badge tokens from the active Island Surface Profile.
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
  disabled = false,
  onActivate,
}: MinimalActivityPillProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const spring = accessibleSpring(getSpring('bouncy'), reducedMotion);
  const themeOverride = resolveAccessoryThemeOverrides(themeId, { tone, accentHex });
  const ctrl = themeOverride.controlTokens;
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

  const isCountBadgeKind = item.kind === 'notification' || item.kind === 'shelf';
  const badgeText = isCountBadgeKind ? resolveBadgeText(item) : null;

  return (
    <motion.button
      ref={surfaceRef}
      type="button"
      disabled={disabled}
      aria-disabled={disabled || undefined}
      data-activity-pill={item.kind}
      data-island-theme={ctrl.themeId}
      data-foreground-scheme={glass.appearanceInfo.foregroundScheme}
      data-glass-material={glass.family}
      data-glass-backend={glass.backend}
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.82, x: -8 }}
      animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, x: 0 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.82, x: -8 }}
      whileHover={reducedMotion || disabled ? undefined : { scale: 1.07 }}
      whileTap={reducedMotion || disabled ? undefined : { scale: 0.92 }}
      transition={spring}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onActivate(item);
      }}
      onPointerDown={(e) => e.stopPropagation()}
      title={item.sublabel ? `${item.label} — ${item.sublabel}` : item.label}
      aria-label={item.label}
      style={{
        ...(ctrl.cssVars as MotionStyle),
        borderRadius: glass.surfaceStyle.borderRadius ?? 999,
        height,
        minWidth: height,
      }}
      className="lg-surface island-adaptive-control island-adaptive-control--secondary pointer-events-auto relative flex shrink-0 items-center justify-center gap-1.5 overflow-hidden px-2.5"
    >
      {!ctrl.isMatte && ctrl.controlHighlightBackground !== 'none' && (
        <div
          aria-hidden
          className="lg-specular-layer"
          style={{ background: ctrl.controlHighlightBackground, borderRadius: 'inherit' }}
        />
      )}
      {glass.renderEdgeRing && !ctrl.isMatte && (
        <div
          aria-hidden
          className="lg-edge-ring"
          style={{
            ...glass.edgeRingStyle,
            borderColor: ctrl.controlBorder,
          }}
        />
      )}
      <Icon
        className={`relative z-10 h-3.5 w-3.5 shrink-0 ${
          item.kind === 'media' && item.active ? 'animate-spin' : ''
        }`}
        style={{
          color: item.active ? ctrl.controlIconAccent : ctrl.controlIcon,
          animationDuration: '8s',
          animationTimingFunction: spinTiming(14, 8),
        }}
      />
      {item.kind === 'timer' && <IslandTimerPillLabel completionHoldMs={timerHoldMs} />}
      {item.pinned && (
        <span className="island-adaptive-badge absolute right-1 top-1 z-10 flex h-3 w-3 items-center justify-center rounded-full">
          <Pin className="h-2 w-2 fill-current" />
        </span>
      )}
      {isCountBadgeKind && badgeText && (
        <span
          data-island-control-badge
          className="island-adaptive-badge relative z-10 inline-flex min-w-[18px] max-w-[44px] items-center justify-center truncate rounded-full px-1.5 py-[1px] font-tabular text-[9.5px] font-bold leading-tight whitespace-nowrap"
        >
          {badgeText}
        </span>
      )}
      {(item.kind === 'lighting' ||
        item.kind === 'download' ||
        item.kind === 'clipboard' ||
        item.kind === 'system_task' ||
        item.kind === 'custom') && (
        <span
          className="relative z-10 max-w-[68px] truncate font-tabular text-[10px] font-semibold"
          style={{ color: ctrl.controlText }}
        >
          {item.kind === 'download' && typeof item.progressPercent === 'number'
            ? `${Math.max(0, Math.min(100, Math.round(item.progressPercent)))}%`
            : item.label}
        </span>
      )}
    </motion.button>
  );
}
