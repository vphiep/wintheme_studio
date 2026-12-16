import { Disc3, Hourglass } from 'lucide-react';
import { motion } from 'framer-motion';
import { useMotionEngine } from '../../../animations/motion-provider';
import { useI18n } from '../../../localization';
import { resolveEffectiveMediaArtwork } from '../../../media/mediaSiteBranding';
import type { DynamicIslandState } from '../../../types/liquidGlass';
import { IslandTimerPillLabel } from '../activity/IslandTimerCompact';

export { SMART_COMPACT_SIZE } from './smartSettings';

interface SmartCompactContentProps {
  state: DynamicIslandState;
  /** The island's current primary activity (timer / media / idle...), unchanged by Smart Island. */
  primary: string;
  clockText: string;
  accentHex: string;
  timerHoldMs: number;
}

/**
 * Minimal presentation used while Smart Island has compacted the island to stay clear of the
 * foreground app's UI. It only changes how the CURRENT activity is drawn: timer, media, pin and
 * notification state are untouched, and hovering the island brings back the full content.
 */
export function SmartCompactContent({
  state,
  primary,
  clockText,
  accentHex,
  timerHoldMs,
}: SmartCompactContentProps) {
  const { reducedMotion } = useMotionEngine();
  const { t } = useI18n();
  const timer = primary === 'timer' || primary === 'timer_alert';
  const media = state.media.has_session && !timer;
  const effectiveArtUrl = media ? resolveEffectiveMediaArtwork(state.media).primaryUrl : undefined;

  return (
    <div
      data-smart-compact
      className="flex h-full w-full items-center gap-2 px-3 text-fg-primary"
      title={t('dynamic-island:smart.compactHint')}
    >
      {timer ? (
        <>
          <Hourglass size={13} strokeWidth={2.2} style={{ color: accentHex }} aria-hidden />
          <span className="min-w-0 flex-1 truncate text-[11px] font-medium opacity-80">
            {t('dynamic-island:smart.timer')}
          </span>
          <IslandTimerPillLabel completionHoldMs={timerHoldMs} />
        </>
      ) : media ? (
        <>
          {effectiveArtUrl ? (
            <motion.img
              src={effectiveArtUrl}
              alt=""
              className="h-[20px] w-[20px] shrink-0 rounded-full object-cover"
              animate={state.media.is_playing && !reducedMotion ? { rotate: 360 } : { rotate: 0 }}
              transition={
                state.media.is_playing && !reducedMotion
                  ? { repeat: Infinity, duration: 6, ease: 'linear' }
                  : { duration: 0.3 }
              }
            />
          ) : (
            <Disc3 size={16} className="shrink-0 opacity-80" aria-hidden />
          )}
          <span className="min-w-0 flex-1 truncate text-[11px] font-medium">
            {state.media.title || state.media.source_app_name}
          </span>
          <span className="flex h-3 items-end gap-[2px]" aria-hidden>
            {[0, 1, 2].map((i) => (
              <motion.span
                key={i}
                className="w-[2px] rounded-full"
                style={{ backgroundColor: accentHex, height: 4 }}
                animate={
                  state.media.is_playing && !reducedMotion
                    ? { height: [4, 11 - i * 2, 5, 9, 4] }
                    : { height: 4 }
                }
                transition={
                  state.media.is_playing && !reducedMotion
                    ? { repeat: Infinity, duration: 1.1 + i * 0.17, ease: 'easeInOut' }
                    : { duration: 0.2 }
                }
              />
            ))}
          </span>
        </>
      ) : (
        <>
          <span
            className="h-[6px] w-[6px] shrink-0 rounded-full"
            style={{ backgroundColor: accentHex, boxShadow: `0 0 8px ${accentHex}` }}
            aria-hidden
          />
          <span className="flex-1 text-center font-tabular text-[12px] font-semibold tracking-wide">
            {clockText}
          </span>
          <span className="w-[6px]" aria-hidden />
        </>
      )}
    </div>
  );
}
