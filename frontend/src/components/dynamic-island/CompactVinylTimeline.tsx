import { useEffect, useRef } from 'react';
import { spinTiming } from '../../animations/framePacing';
import { useAlignedSpin } from '../../animations/useAlignedSpin';
import { I18nEngine } from '../../localization';
import { resolveEffectiveMediaArtwork } from '../../media/mediaSiteBranding';
import { useMediaTimeline } from '../../media/useMediaTimeline';
import type { MediaSessionInfo } from '../../types/liquidGlass';

/**
 * Round "vinyl record" artwork for the compact pill. The disc spins with a compositor-only CSS
 * animation that is paused (not removed) when playback pauses, so it resumes from the same angle.
 */
export function VinylArtwork({
  media,
  tint,
  sizePx,
}: {
  media: MediaSessionInfo;
  tint: string;
  sizePx: number;
}) {
  const label = Math.round(sizePx * 0.62);
  const artUrl = resolveEffectiveMediaArtwork(media).primaryUrl;
  const discRef = useAlignedSpin<HTMLDivElement>(media.is_playing);
  return (
    <div
      ref={discRef}
      aria-hidden
      className="island-vinyl relative z-10 shrink-0 rounded-full shadow-[0_2px_8px_rgba(0,0,0,0.45)]"
      style={{
        width: sizePx,
        height: sizePx,
        background:
          'repeating-radial-gradient(circle at 50% 50%, #0b0b0d 0px, #0b0b0d 1.4px, #1c1c21 1.8px, #0b0b0d 2.6px)',
        animationTimingFunction: spinTiming(sizePx, 6),
        animationPlayState: media.is_playing ? 'running' : 'paused',
      }}
    >
      {/* Sheen across the grooves */}
      <span
        className="pointer-events-none absolute inset-0 rounded-full"
        style={{
          background:
            'conic-gradient(from 30deg, transparent 0deg, rgba(255,255,255,0.16) 40deg, transparent 90deg, transparent 200deg, rgba(255,255,255,0.1) 230deg, transparent 280deg)',
        }}
      />
      {/* Centre label = album artwork */}
      <span
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full ring-1 ring-black/60"
        style={{ width: label, height: label, background: `${tint}88` }}
      >
        {artUrl && (
          <img src={artUrl} alt="" className="h-full w-full object-cover" draggable={false} />
        )}
      </span>
      {/* Spindle hole */}
      <span className="absolute left-1/2 top-1/2 h-[4px] w-[4px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-black ring-1 ring-white/30" />
    </div>
  );
}

/**
 * Thin elapsed / total timeline for the compact pill. Updates text + fill through refs at 2 Hz
 * (no React re-renders) and stops entirely while paused or while the window is hidden.
 */
export function CompactTimeline({ media, tint }: { media: MediaSessionInfo; tint: string }) {
  const engine = useMediaTimeline(media);
  const fillRef = useRef<HTMLSpanElement | null>(null);
  const elapsedRef = useRef<HTMLSpanElement | null>(null);
  const totalRef = useRef<HTMLSpanElement | null>(null);
  const duration = Math.max(0, media.duration_precise_seconds ?? media.duration_seconds ?? 0);
  const initialPos = Math.max(0, media.position_seconds ?? media.progress_seconds ?? 0);
  const initialRatio =
    duration > 0 && media.timeline_available !== false
      ? Math.max(0, Math.min(1, initialPos / duration))
      : 0;
  const initialElapsedText =
    media.has_session && media.timeline_available === false
      ? '--:--'
      : I18nEngine.formatMediaTime(initialPos);
  const initialTotalText =
    duration > 0 && media.timeline_available !== false
      ? I18nEngine.formatMediaTime(duration)
      : '--:--';

  useEffect(() => {
    let lastSecond = Math.floor(initialPos);
    if (totalRef.current) {
      totalRef.current.textContent = initialTotalText;
    }
    return engine.subscribe((snap) => {
      const ratio = Math.max(0, Math.min(1, snap.ratio));
      if (fillRef.current) fillRef.current.style.transform = `scaleX(${ratio})`;
      const sec = Math.floor(snap.positionSeconds);
      if (sec !== lastSecond) {
        lastSecond = sec;
        if (elapsedRef.current) {
          elapsedRef.current.textContent = I18nEngine.formatMediaTime(snap.positionSeconds);
        }
      }
    });
  }, [engine, duration, media.timeline_available, initialTotalText]);

  return (
    <div className="flex items-center gap-1.5 font-tabular text-[9.5px] leading-none text-fg-secondary">
      <span ref={elapsedRef} className="w-[26px] text-right">{initialElapsedText}</span>
      <span className="relative h-[3px] min-w-0 flex-1 overflow-hidden rounded-full bg-glass-track">
        <span
          ref={fillRef}
          className="absolute inset-0 origin-left rounded-full"
          style={{
            background: `linear-gradient(90deg, ${tint}, var(--foreground-primary))`,
            transform: `scaleX(${initialRatio})`,
          }}
        />
      </span>
      <span ref={totalRef} className="w-[26px]">{initialTotalText}</span>
    </div>
  );
}
