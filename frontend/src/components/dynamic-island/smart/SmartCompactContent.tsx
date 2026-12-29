import { Disc3, Hourglass } from 'lucide-react';
import { spinTiming } from '../../../animations/framePacing';
import { useAlignedSpin } from '../../../animations/useAlignedSpin';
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

  const artRef = useAlignedSpin<HTMLImageElement>(state.media.is_playing);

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
            <img
              ref={artRef}
              src={effectiveArtUrl}
              alt=""
              className={`h-[20px] w-[20px] shrink-0 rounded-full object-cover ${reducedMotion ? '' : 'island-vinyl'}`}
              style={{
                animationTimingFunction: spinTiming(20, 6),
                animationPlayState: state.media.is_playing ? 'running' : 'paused',
              }}
            />
          ) : (
            <Disc3 size={16} className="shrink-0 opacity-80" aria-hidden />
          )}
          <span className="min-w-0 flex-1 truncate text-[11px] font-medium">
            {state.media.title || state.media.source_app_name}
          </span>
          <span className="flex h-3 items-end gap-[2px]" aria-hidden>
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className={`island-eq-bar h-[11px] w-[2px] rounded-full ${
                  state.media.is_playing && !reducedMotion ? 'island-eq-bar--playing' : ''
                }`}
                style={{ backgroundColor: accentHex, animationDelay: `${i * -400}ms` }}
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
