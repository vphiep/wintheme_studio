import { useEffect, useRef } from 'react';
import { I18nEngine } from '../../localization';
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
  return (
    <div
      aria-hidden
      className="island-vinyl relative z-10 shrink-0 rounded-full shadow-[0_2px_8px_rgba(0,0,0,0.45)]"
      style={{
        width: sizePx,
        height: sizePx,
        background:
          'repeating-radial-gradient(circle at 50% 50%, #0b0b0d 0px, #0b0b0d 1.4px, #1c1c21 1.8px, #0b0b0d 2.6px)',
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
        {media.artwork_data_url && (
          <img src={media.artwork_data_url} alt="" className="h-full w-full object-cover" draggable={false} />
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

  useEffect(() => {
    let timer: number | null = null;
    let lastSecond = -1;
    const tick = () => {
      timer = null;
      const snap = engine.getSnapshot(performance.now());
      const ratio = Math.max(0, Math.min(1, snap.ratio));
      if (fillRef.current) fillRef.current.style.transform = `scaleX(${ratio})`;
      const sec = Math.floor(snap.positionSeconds);
      if (sec !== lastSecond) {
        lastSecond = sec;
        if (elapsedRef.current) elapsedRef.current.textContent = I18nEngine.formatMediaTime(snap.positionSeconds);
      }
      if (snap.isPlaying && !document.hidden) timer = window.setTimeout(tick, 500);
    };
    const onVisibility = () => {
      if (!document.hidden && timer === null) tick();
    };
    tick();
    if (totalRef.current) totalRef.current.textContent = duration > 0 ? I18nEngine.formatMediaTime(duration) : '--:--';
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [engine, duration, media.is_playing, media.position_seconds, media.progress_seconds, media.track_id]);

  return (
    <div className="flex items-center gap-1.5 font-tabular text-[9.5px] leading-none text-white/60">
      <span ref={elapsedRef} className="w-[26px] text-right">0:00</span>
      <span className="relative h-[3px] min-w-0 flex-1 overflow-hidden rounded-full bg-white/18">
        <span
          ref={fillRef}
          className="absolute inset-0 origin-left rounded-full"
          style={{ background: `linear-gradient(90deg, ${tint}, #ffffff)`, transform: 'scaleX(0)' }}
        />
      </span>
      <span ref={totalRef} className="w-[26px]">--:--</span>
    </div>
  );
}
