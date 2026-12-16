import { useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Disc3, ListMusic } from 'lucide-react';
import { useMotionEngine } from '../../animations/motion-provider';
import { useForegroundTransition, useGlassSurface } from '../../design-system/liquid-glass';
import { useI18n } from '../../localization';
import { useNextUpTrack, useQueueArtwork } from '../../stores/useQueueStore';

interface UpNextHoverChipProps {
  visible: boolean;
  accentHex?: string;
  tone?: 'dark' | 'light' | 'adaptive';
  compact?: boolean;
  isDesktopOverlay?: boolean;
  onOpenQueue?: () => void;
  onActivity?: () => void;
}

/**
 * Displays the next upcoming track (artwork thumbnail + title) while hovering the Dynamic Island
 * and provides 1-click access to the full Playback Queue Panel. Uses the shared LiquidGlassEngine.
 */
export function UpNextHoverChip({
  visible,
  accentHex = '#38BDF8',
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
  const glass = useGlassSurface({
    role: 'floating-pill',
    appearance: tone && tone !== 'adaptive' ? tone : undefined,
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
            ...glass.surfaceStyle,
            color: 'var(--foreground-primary)',
          }}
          className={`lg-surface group relative flex min-w-0 items-center gap-2 overflow-hidden text-left text-fg-primary transition ${
            compact ? 'px-2 py-0.5' : 'px-2.5 py-1'
          }`}
        >
          {glass.renderSpecularLayer && (
            <div aria-hidden className="lg-specular-layer" style={glass.specularStyle} />
          )}
          {glass.renderEdgeRing && (
            <div aria-hidden className="lg-edge-ring" style={glass.edgeRingStyle} />
          )}
          <div className="relative z-10 h-4 w-4 shrink-0 overflow-hidden rounded-md bg-glass-subtle ring-1 ring-glass-border">
            {artwork ? (
              <img src={artwork} alt={nextTrack.title} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <Disc3 className="h-2.5 w-2.5 opacity-80" style={{ color: accentHex }} />
              </div>
            )}
          </div>
          <span className="relative z-10 shrink-0 text-[9px] font-semibold uppercase tracking-wider text-fg-muted">
            {t('media:queue.upNext')}
          </span>
          <span className="relative z-10 min-w-0 truncate text-[10px] font-semibold text-fg-primary">
            {nextTrack.title}
          </span>
          {!compact && nextTrack.artist && (
            <span className="relative z-10 hidden truncate text-[9.5px] text-fg-secondary sm:inline">
              · {nextTrack.artist}
            </span>
          )}
          {totalUpcoming > 1 && (
            <span className="relative z-10 shrink-0 rounded-full bg-glass-subtle px-1.5 py-0 font-tabular text-[9px] text-fg-secondary">
              +{totalUpcoming - 1}
            </span>
          )}
          <ListMusic className="relative z-10 h-3 w-3 shrink-0 text-fg-icon transition group-hover:text-fg-primary" />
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
