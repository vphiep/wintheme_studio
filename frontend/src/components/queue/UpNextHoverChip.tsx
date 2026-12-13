import { AnimatePresence, motion } from 'framer-motion';
import { Disc3, ListMusic } from 'lucide-react';
import { useI18n } from '../../localization';
import { useNextUpTrack, useQueueArtwork } from '../../stores/useQueueStore';

interface UpNextHoverChipProps {
  visible: boolean;
  accentHex?: string;
  compact?: boolean;
  onOpenQueue?: () => void;
  onActivity?: () => void;
}

/**
 * Displays the next upcoming track (artwork thumbnail + title) while hovering the Dynamic Island
 * and provides 1-click access to the full Playback Queue Panel.
 */
export function UpNextHoverChip({
  visible,
  accentHex = '#38BDF8',
  compact = false,
  onOpenQueue,
  onActivity,
}: UpNextHoverChipProps) {
  const { t } = useI18n();
  const { nextTrack, totalUpcoming } = useNextUpTrack();
  const artwork = useQueueArtwork(nextTrack, visible && Boolean(nextTrack?.artwork_key));

  return (
    <AnimatePresence>
      {visible && nextTrack && (
        <motion.button
          key="up-next-hover-chip"
          type="button"
          data-up-next-chip
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 4 }}
          transition={{ duration: 0.16 }}
          onClick={(e) => {
            e.stopPropagation();
            onActivity?.();
            onOpenQueue?.();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          title={`${t('media:queue.upNext')}: ${nextTrack.title} — ${nextTrack.artist}`}
          className={`group flex min-w-0 items-center gap-2 rounded-full border border-white/15 bg-white/10 text-left backdrop-blur-md transition hover:border-white/30 hover:bg-white/18 ${
            compact ? 'px-2 py-0.5' : 'px-2.5 py-1'
          }`}
        >
          <div className="h-4 w-4 shrink-0 overflow-hidden rounded-md bg-white/10 ring-1 ring-white/20">
            {artwork ? (
              <img src={artwork} alt={nextTrack.title} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <Disc3 className="h-2.5 w-2.5 opacity-80" style={{ color: accentHex }} />
              </div>
            )}
          </div>
          <span className="shrink-0 text-[9px] font-semibold uppercase tracking-wider opacity-65">
            {t('media:queue.upNext')}
          </span>
          <span className="min-w-0 truncate text-[10px] font-semibold text-white">
            {nextTrack.title}
          </span>
          {!compact && nextTrack.artist && (
            <span className="hidden truncate text-[9.5px] text-white/60 sm:inline">
              · {nextTrack.artist}
            </span>
          )}
          {totalUpcoming > 1 && (
            <span className="shrink-0 rounded-full bg-white/14 px-1.5 py-0 text-[9px] font-tabular text-white/80">
              +{totalUpcoming - 1}
            </span>
          )}
          <ListMusic className="h-3 w-3 shrink-0 opacity-75 group-hover:opacity-100" />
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
      className="relative rounded-full bg-white/12 p-1.5 backdrop-blur-md transition-colors hover:bg-white/22"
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
