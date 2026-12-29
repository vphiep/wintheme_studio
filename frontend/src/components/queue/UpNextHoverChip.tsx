import { useRef } from 'react';
import { AnimatePresence, motion, type MotionStyle } from 'framer-motion';
import { Disc3, ListMusic } from 'lucide-react';
import { useMotionEngine } from '../../animations/motion-provider';
import { useForegroundTransition, useGlassSurface } from '../../design-system/liquid-glass';
import { useI18n } from '../../localization';
import { useNextUpTrack, useQueueArtwork } from '../../stores/useQueueStore';
import type { IslandThemeId } from '../../types/liquidGlass';
import {
  formatNotificationCount,
  resolveAccessoryThemeOverrides,
} from '../dynamic-island/islandThemes';

interface UpNextHoverChipProps {
  visible: boolean;
  accentHex?: string;
  themeId?: IslandThemeId;
  tone?: 'dark' | 'light' | 'adaptive';
  compact?: boolean;
  isDesktopOverlay?: boolean;
  onOpenQueue?: () => void;
  onActivity?: () => void;
}

/**
 * Displays the next upcoming track (artwork thumbnail + title) while hovering the Dynamic Island
 * and provides 1-click access to the full Playback Queue Panel. Uses the shared LiquidGlassEngine
 * and adapts its surface, borders, highlight, and count badge to the active Surface Profile.
 */
export function UpNextHoverChip({
  visible,
  accentHex = '#38BDF8',
  themeId,
  tone,
  compact = false,
  isDesktopOverlay = false,
  onOpenQueue,
  onActivity,
}: UpNextHoverChipProps) {
  const { t } = useI18n();
  const { reducedMotion } = useMotionEngine();
  const surfaceRef = useRef<HTMLButtonElement | null>(null);
  const { nextTrack, totalUpcoming } = useNextUpTrack();
  const artwork = useQueueArtwork(nextTrack, visible && Boolean(nextTrack?.artwork_key));
  const themeOverride = resolveAccessoryThemeOverrides(themeId, { tone, accentHex });
  const ctrl = themeOverride.controlTokens;
  const glass = useGlassSurface({
    role: 'floating-pill',
    appearance:
      themeOverride.toneOverride ?? (tone && tone !== 'adaptive' ? tone : undefined),
    borderRadius: 999,
    tint: accentHex,
    isDesktopOverlay,
  });
  useForegroundTransition(
    surfaceRef,
    glass.foregroundCssVars,
    undefined,
    reducedMotion,
    Boolean(visible && nextTrack)
  );

  return (
    <AnimatePresence>
      {visible && nextTrack && (
        <motion.button
          ref={surfaceRef}
          key="up-next-hover-chip"
          type="button"
          data-up-next-chip
          data-island-theme={ctrl.themeId}
          data-foreground-scheme={glass.appearanceInfo.foregroundScheme}
          data-glass-material={glass.family}
          data-glass-backend={glass.backend}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
          animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
          transition={{ duration: reducedMotion ? 0.01 : 0.16 }}
          onClick={(e) => {
            e.stopPropagation();
            onActivity?.();
            onOpenQueue?.();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          title={`${t('media:queue.upNext')}: ${nextTrack.title} — ${nextTrack.artist}`}
          style={{
            ...(ctrl.cssVars as MotionStyle),
            borderRadius: glass.surfaceStyle.borderRadius ?? 999,
          }}
          className={`lg-surface island-adaptive-control island-adaptive-control--secondary group relative flex min-w-0 items-center gap-2 overflow-hidden text-left transition ${
            compact ? 'px-2 py-0.5' : 'px-2.5 py-1'
          }`}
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
          <div className="relative z-10 h-4 w-4 shrink-0 overflow-hidden rounded-md bg-glass-subtle ring-1 ring-glass-border">
            {artwork ? (
              <img src={artwork} alt={nextTrack.title} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <Disc3 className="h-2.5 w-2.5 opacity-90" style={{ color: ctrl.controlIconAccent }} />
              </div>
            )}
          </div>
          <span
            className="relative z-10 shrink-0 text-[9px] font-semibold uppercase tracking-wider"
            style={{ color: ctrl.controlMutedText }}
          >
            {t('media:queue.upNext')}
          </span>
          <span
            className="relative z-10 min-w-0 truncate text-[10px] font-semibold"
            style={{ color: ctrl.controlText }}
          >
            {nextTrack.title}
          </span>
          {!compact && nextTrack.artist && (
            <span
              className="relative z-10 hidden truncate text-[9.5px] sm:inline"
              style={{ color: ctrl.controlMutedText }}
            >
              · {nextTrack.artist}
            </span>
          )}
          {totalUpcoming > 1 && (
            <span
              data-island-control-badge
              className="island-adaptive-badge relative z-10 shrink-0 rounded-full px-1.5 py-[1px] font-tabular text-[9px] font-bold leading-tight whitespace-nowrap"
            >
              {formatNotificationCount(totalUpcoming - 1, { prefixPlus: true })}
            </span>
          )}
          <ListMusic
            className="relative z-10 h-3 w-3 shrink-0 transition"
            style={{ color: ctrl.controlIcon }}
          />
        </motion.button>
      )}
    </AnimatePresence>
  );
}

export function QueueShortcutButton({
  accentHex = '#38BDF8',
  onOpenQueue,
  onActivity,
}: {
  accentHex?: string;
  onOpenQueue?: () => void;
  onActivity?: () => void;
}) {
  const { t } = useI18n();
  const { totalUpcoming } = useNextUpTrack();
  if (!onOpenQueue) return null;

  return (
    <button
      type="button"
      data-island-open-queue
      onClick={(e) => {
        e.stopPropagation();
        onActivity?.();
        onOpenQueue();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      title={t('media:queue.openQueue')}
      aria-label={t('media:queue.openQueue')}
      className="relative rounded-full bg-glass-subtle p-1.5 text-fg-icon transition-colors hover:bg-glass-hover hover:text-fg-primary"
    >
      <ListMusic className="h-3.5 w-3.5" />
      {totalUpcoming > 0 && (
        <span
          aria-hidden
          className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full"
          style={{ backgroundColor: accentHex, boxShadow: `0 0 6px ${accentHex}` }}
        />
      )}
    </button>
  );
}
