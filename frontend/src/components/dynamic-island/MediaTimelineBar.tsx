import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';
import { I18nEngine, useI18n } from '../../localization';
import { useMediaTimeline } from '../../media/useMediaTimeline';
import type { MediaSessionInfo } from '../../types/liquidGlass';

interface MediaTimelineBarProps {
  media: MediaSessionInfo;
  accentColor: string;
  glowActive?: boolean;
  showThumb?: boolean;
  rightFormat?: 'duration' | 'remaining';
  trackHeightClass?: string;
  timelineStyle?: 'bar' | 'wavy';
  fillGradient?: string;
  layout?: 'stacked' | 'inline';
  showRemaining?: boolean;
  /** Thickness of the line in pixels, instead of `trackHeightClass`. */
  thickness?: number;
  /** False: only the line, no times under it. */
  showTimes?: boolean;
  footerCenterSlot?: ReactNode;
  onSeek?: (positionSeconds: number) => Promise<boolean> | void;
  onActivity?: () => void;
}

const WAVY_SVG_PATH = (() => {
  const step = 16;
  const count = 20;
  let d = 'M 0 7';
  for (let i = 0; i < count; i++) {
    const midX = i * step + step / 2;
    const endX = (i + 1) * step;
    const peakY = i % 2 === 0 ? 2.5 : 11.5;
    d += ` Q ${midX} ${peakY} ${endX} 7`;
  }
  return d;
})();

/**
 * Isolated smooth media timeline progress bar.
 * Updates DOM fill transform (scaleX or wavy clipPath) & tabular elapsed text
 * with zero React re-renders during playback.
 */
export function MediaTimelineBar({
  media,
  accentColor,
  glowActive = false,
  showThumb = true,
  rightFormat = 'duration',
  trackHeightClass = 'h-1.5',
  timelineStyle = 'bar',
  fillGradient,
  layout = 'stacked',
  showRemaining = true,
  thickness,
  showTimes = true,
  footerCenterSlot,
  onSeek,
  onActivity,
}: MediaTimelineBarProps) {
  const { t } = useI18n();
  const engine = useMediaTimeline(media);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const waveFillRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLSpanElement | null>(null);
  const elapsedRef = useRef<HTMLSpanElement | null>(null);
  const remainingRef = useRef<HTMLSpanElement | null>(null);

  const [draggingRatio, setDraggingRatio] = useState<number | null>(null);
  const [seeking, setSeeking] = useState(false);

  const duration = Math.max(
    0,
    media.duration_precise_seconds ?? media.duration_seconds ?? 0
  );
  const isLive = media.has_session && (media.timeline_available === false || duration <= 0);
  const initialPos = Math.max(0, media.position_seconds ?? media.progress_seconds ?? 0);
  const initialRatio =
    !isLive && duration > 0 ? Math.max(0, Math.min(1, initialPos / duration)) : 0;
  const initialHideRightPct = ((1 - initialRatio) * 100).toFixed(2);
  const initialElapsedText =
    media.has_session && media.timeline_available === false
      ? '--:--'
      : I18nEngine.formatMediaTime(initialPos);

  // Subscribe to the single window-wide centralized timeline ticker (no per-component timer).
  useEffect(() => {
    let lastShownSecond = -1;

    const paint = (snapPos: number, snapRatio: number) => {
      const effectiveRatio = draggingRatio !== null ? draggingRatio : snapRatio;
      const effectivePos =
        draggingRatio !== null && duration > 0
          ? draggingRatio * duration
          : snapPos;

      const clamped = Math.max(0, Math.min(1, effectiveRatio));
      if (fillRef.current) {
        fillRef.current.style.transform = `scaleX(${clamped})`;
      }
      if (waveFillRef.current) {
        const hideRightPct = ((1 - clamped) * 100).toFixed(2);
        waveFillRef.current.style.clipPath = `inset(0 ${hideRightPct}% 0 0)`;
      }
      if (thumbRef.current) {
        const clampedPct = clamped * 100;
        thumbRef.current.style.left = `${clampedPct}%`;
      }

      const wholeSec = Math.floor(effectivePos);
      if (wholeSec !== lastShownSecond || draggingRatio !== null) {
        lastShownSecond = wholeSec;
        if (elapsedRef.current) {
          elapsedRef.current.textContent =
            media.has_session && media.timeline_available === false
              ? '--:--'
              : I18nEngine.formatMediaTime(effectivePos);
        }
        if (remainingRef.current && !isLive) {
          if (rightFormat === 'remaining' && duration > 0) {
            const rem = Math.max(0, duration - effectivePos);
            remainingRef.current.textContent = `-${I18nEngine.formatMediaTime(rem)}`;
          } else {
            remainingRef.current.textContent = I18nEngine.formatMediaTime(duration);
          }
        }
      }
    };

    if (draggingRatio !== null) {
      paint(duration > 0 ? draggingRatio * duration : 0, draggingRatio);
      return undefined;
    }

    return engine.subscribe((snap) => {
      paint(snap.positionSeconds, snap.ratio);
    });
  }, [engine, duration, isLive, draggingRatio, rightFormat]);

  const computeRatioFromPointer = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const commitSeekRatio = async (ratio: number) => {
    if (duration <= 0 || !onSeek) return;
    const targetSeconds = ratio * duration;
    setSeeking(true);
    try {
      const ok = await onSeek(targetSeconds);
      if (ok !== false) {
        engine.confirmSeek(targetSeconds, performance.now());
      }
    } finally {
      setSeeking(false);
    }
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (isLive || duration <= 0 || !onSeek) return;
    e.stopPropagation();
    onActivity?.();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingRatio(computeRatioFromPointer(e.clientX));
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (draggingRatio === null) return;
    e.stopPropagation();
    setDraggingRatio(computeRatioFromPointer(e.clientX));
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (draggingRatio === null) return;
    e.stopPropagation();
    const finalRatio = computeRatioFromPointer(e.clientX);
    setDraggingRatio(null);
    void commitSeekRatio(finalRatio);
  };

  const sliderElement = (
    <div
      ref={trackRef}
      role="slider"
      aria-label={t('media:controls.seekSlider')}
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(engine.getEstimatedPosition())}
      tabIndex={isLive ? -1 : 0}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => setDraggingRatio(null)}
      className={`group relative flex h-3 w-full items-center ${
        isLive || !onSeek ? 'cursor-default' : 'cursor-pointer'
      }`}
    >
      {timelineStyle === 'wavy' ? (
        <div className="relative flex h-4 w-full items-center">
          <div className="h-[2px] w-full rounded-full bg-glass-track" style={thickness ? { height: thickness * 0.6 } : undefined} />
          <div
            ref={waveFillRef}
            aria-hidden
            className="pointer-events-none absolute inset-0 flex items-center"
            style={{ clipPath: `inset(0 ${initialHideRightPct}% 0 0)` }}
          >
            <svg
              viewBox="0 0 320 14"
              preserveAspectRatio="none"
              className="h-3.5 w-full"
              style={{
                filter: glowActive ? `drop-shadow(0 0 5px ${accentColor})` : undefined,
              }}
            >
              <path
                d={WAVY_SVG_PATH}
                fill="none"
                stroke={seeking ? 'var(--foreground-primary)' : accentColor}
                strokeWidth={thickness ? Math.min(6, thickness * 0.7) : 2.5}
                strokeLinecap="round"
              />
            </svg>
          </div>
          {showThumb && !isLive && duration > 0 && (
            <span
              ref={thumbRef}
              aria-hidden
              className="pointer-events-none absolute top-1/2 h-3.5 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-fg-primary shadow will-change-[left]"
              style={{ left: `${(initialRatio * 100).toFixed(2)}%` }}
            />
          )}
        </div>
      ) : (
        <div
          className={`relative ${trackHeightClass} w-full rounded-full bg-glass-track`}
          style={thickness ? { height: thickness } : undefined}
        >
          {fillGradient ? (
            <div
              ref={waveFillRef}
              className="h-full w-full rounded-full"
              style={{
                clipPath: `inset(0 ${initialHideRightPct}% 0 0)`,
                background: fillGradient,
                boxShadow: glowActive ? `0 0 8px ${accentColor}` : undefined,
              }}
            />
          ) : (
            <div
              ref={fillRef}
              className="h-full w-full origin-left rounded-full will-change-transform"
              style={{
                transform: `scaleX(${initialRatio})`,
                backgroundColor: seeking ? accentColor : 'currentColor',
                opacity: 0.94,
                boxShadow: glowActive ? `0 0 8px ${accentColor}` : undefined,
              }}
            />
          )}
          {showThumb && !isLive && duration > 0 && (
            <span
              ref={thumbRef}
              aria-hidden
              className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-fg-primary shadow-sm will-change-[left]"
              style={{ left: `${(initialRatio * 100).toFixed(2)}%` }}
            />
          )}
        </div>
      )}
    </div>
  );

  const rightTimestampText = isLive
    ? t('media:liveStream')
    : rightFormat === 'remaining' && duration > 0
    ? `-${I18nEngine.formatMediaTime(Math.max(0, duration - initialPos))}`
    : I18nEngine.formatMediaTime(duration);

  if (layout === 'inline') {
    return (
      <div className="relative z-10 flex items-center gap-2 font-tabular">
        <span ref={elapsedRef} style={TYPOGRAPHY_TOKENS.caption} className="shrink-0 opacity-75">
          {initialElapsedText}
        </span>
        <div className="min-w-0 flex-1">{sliderElement}</div>
        {showRemaining && (
          <span ref={remainingRef} style={TYPOGRAPHY_TOKENS.caption} className="shrink-0 opacity-75">
            {rightTimestampText}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="relative z-10 space-y-1.5 pt-1">
      {sliderElement}

      {showTimes && <div
        style={TYPOGRAPHY_TOKENS.caption}
        className="flex items-center justify-between gap-2 font-tabular"
      >
        <span ref={elapsedRef} className="opacity-75">
          {initialElapsedText}
        </span>
        {footerCenterSlot && <div className="min-w-0 flex-1 px-2">{footerCenterSlot}</div>}
        {showRemaining && (
          <span ref={remainingRef} className="opacity-75">
            {rightTimestampText}
          </span>
        )}
      </div>}
    </div>
  );
}
