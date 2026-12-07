import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import {
  FastForward,
  Headphones,
  Heart,
  LayoutTemplate,
  Minus,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Rewind,
  Shuffle,
  Sparkles,
} from 'lucide-react';
import { I18nEngine, useI18n } from '../../localization';
import { useMediaTimeline } from '../../media/useMediaTimeline';
import { useShuffleRepeat } from '../../media/useShuffleRepeat';
import type { DynamicIslandState } from '../../types/liquidGlass';
import { deepTone } from './pillTone';
import { MarqueeText } from './MarqueeText';
import { NOTCH_EAR_PX } from './notch/notchGeometry';

interface VinylDeckViewProps {
  state: DynamicIslandState;
  silhouette: 'notch' | 'dynamic_island';
  activeColor: string;
  liked: boolean;
  canSeek: boolean;
  quickSettingsOpen: boolean;
  volumePercent?: number;
  onStepPlayback: (action: 'previous' | 'toggle' | 'next') => void;
  onSeekMedia?: (positionSeconds: number) => Promise<boolean> | void;
  onSetVolume?: (percent: number) => void;
  onSelectSession?: (sessionId: string | null) => void;
  onToggleLike: () => void;
  onToggleMusicViewMode?: () => void;
  onToggleQuickSettings: () => void;
  onCollapse: () => void;
  onActivity: () => void;
}

// Card geometry (must match resolveIslandCardDimensions 'vinyl_deck').
export const VINYL_DECK_SIZE = { width: 680, height: 236 } as const;
const W = VINYL_DECK_SIZE.width;
const H = VINYL_DECK_SIZE.height;
// Big record whose centre sits near the left edge, so only its right half shows.
const CX = 34;
const CY = H / 2;
const DISC_R = 150;
// Timeline arc hugs the record's right edge, running bottom (start) → top (end).
const ARC_R = DISC_R + 18;
const ARC_START_DEG = 40;
const ARC_END_DEG = -40;
const ARC_SWEEP_DEG = ARC_START_DEG - ARC_END_DEG;
const ARC_LEN = (ARC_R * ARC_SWEEP_DEG * Math.PI) / 180;

const polar = (deg: number, r = ARC_R) => {
  const rad = (deg * Math.PI) / 180;
  return { x: CX + r * Math.cos(rad), y: CY + r * Math.sin(rad) };
};
const ARC_A = polar(ARC_START_DEG);
const ARC_B = polar(ARC_END_DEG);
// sweep-flag 0 = counter-clockwise on screen (bottom → top through the right side).
const ARC_PATH = `M ${ARC_A.x.toFixed(2)} ${ARC_A.y.toFixed(2)} A ${ARC_R} ${ARC_R} 0 0 0 ${ARC_B.x.toFixed(
  2
)} ${ARC_B.y.toFixed(2)}`;

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

/**
 * "Vinyl Deck" – landscape take on a turntable player: a large spinning record bleeding off the
 * left edge with a curved seek arc around it, centred track info + transport, and a utility
 * column with a vertical volume fader on the right. Works for both island and notch silhouettes.
 */
export function VinylDeckView({
  state,
  silhouette,
  activeColor,
  liked,
  canSeek,
  quickSettingsOpen,
  volumePercent,
  onStepPlayback,
  onSeekMedia,
  onSetVolume,
  onSelectSession,
  onToggleLike,
  onToggleMusicViewMode,
  onToggleQuickSettings,
  onCollapse,
  onActivity,
}: VinylDeckViewProps) {
  const { t } = useI18n();
  const media = state.media;
  const accent = activeColor && activeColor.toLowerCase() !== '#ffffff' ? activeColor : '#7FB2E5';
  const sessions = media.sessions ?? [];
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
  const sr = useShuffleRepeat(media);
  const repeatLabel = t(`media:controls.repeat_${sr.repeat}`);

  const sourceLabel =
    media.source_app_name || media.browser_context?.host || t('media:windowsMediaSession');

  const fullBleedInset =
    silhouette === 'notch'
      ? { left: -NOTCH_EAR_PX, right: -NOTCH_EAR_PX, top: 0, bottom: 0 }
      : { left: 0, right: 0, top: 0, bottom: 0 };

  return (
    <div
      className={`relative h-full w-full select-none text-white ${
        silhouette === 'notch' ? 'overflow-visible' : 'overflow-hidden'
      }`}
      onClick={(e) => {
        stop(e);
        setSessionMenuOpen(false);
        onActivity();
      }}
    >
      {/* Full-bleed blurred artwork + tinted scrim extending cleanly into both Notch curved ears */}
      {media.artwork_data_url && (
        <div
          aria-hidden
          className="pointer-events-none absolute overflow-hidden"
          style={fullBleedInset}
        >
          <img
            src={media.artwork_data_url}
            alt=""
            draggable={false}
            className="h-full w-full scale-125 object-cover opacity-70"
            style={{ filter: 'blur(28px) saturate(140%)' }}
          />
        </div>
      )}
      <div
        aria-hidden
        className="pointer-events-none absolute opacity-[0.80]"
        style={{
          ...fullBleedInset,
          background: `linear-gradient(100deg, rgb(3,6,14) 0%, ${deepTone(accent, 0.24)} 48%, rgb(4,8,18) 100%)`,
        }}
      />

      {/* Record */}
      <div
        aria-hidden
        className="pointer-events-none absolute"
        style={{ left: CX - DISC_R, top: CY - DISC_R, width: DISC_R * 2, height: DISC_R * 2 }}
      >
        <div
          className="island-vinyl absolute inset-0 rounded-full shadow-[0_0_40px_rgba(0,0,0,0.65)]"
          style={{
            animationDuration: '9s',
            animationPlayState: media.is_playing ? 'running' : 'paused',
            background:
              'repeating-radial-gradient(circle at 50% 50%, #0a0a0c 0px, #0a0a0c 2px, #17171b 2.6px, #0a0a0c 3.4px)',
          }}
        >
          <span
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full ring-2 ring-black/70"
            style={{ width: 112, height: 112, background: `${accent}66` }}
          >
            {media.artwork_data_url && (
              <img
                src={media.artwork_data_url}
                alt=""
                className="h-full w-full object-cover"
                draggable={false}
              />
            )}
          </span>
          <span className="absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black ring-1 ring-white/25" />
        </div>
        {/* Fixed light sheen: stays put while the grooves spin underneath, like a real record */}
        <span
          className="absolute inset-0 rounded-full"
          style={{
            background:
              'conic-gradient(from 20deg, transparent 0deg, rgba(255,255,255,0.10) 28deg, transparent 62deg, transparent 180deg, rgba(255,255,255,0.07) 208deg, transparent 240deg)',
          }}
        />
      </div>

      <SeekArc media={media} accent={accent} canSeek={canSeek} onSeek={onSeekMedia} onActivity={onActivity} />

      {/* Grabber → collapse */}
      <button
        type="button"
        onClick={(e) => {
          stop(e);
          onCollapse();
        }}
        onPointerDown={stop}
        aria-label={t('media:controls.collapse')}
        title={t('media:controls.collapse')}
        className={`absolute left-1/2 z-20 flex h-4 w-16 -translate-x-1/2 items-center justify-center ${
          silhouette === 'notch' ? 'top-1.5' : 'top-1'
        }`}
      >
        <span className="h-[4px] w-10 rounded-full bg-white/35 transition hover:bg-white/60" />
      </button>

      {/* Centre: track info, like/source pill, transport */}
      <div className="absolute inset-y-0 z-10 flex flex-col items-center justify-center gap-2.5" style={{ left: 214, right: 104 }}>
        <div className="w-full min-w-0 text-center">
          <p className="truncate text-[12px] font-semibold text-white/65">
            {media.artist || sourceLabel}
          </p>
          <MarqueeText className="text-[20px] font-extrabold uppercase leading-tight tracking-[0.02em]">
            {media.title || t('media:noActiveMedia')}
          </MarqueeText>
        </div>

        <div className="relative flex items-center rounded-full bg-black/30 px-1 py-0.5 ring-1 ring-white/10">
          <button
            type="button"
            onClick={(e) => {
              stop(e);
              onActivity();
              onToggleLike();
            }}
            onPointerDown={stop}
            aria-pressed={liked}
            aria-label={t('media:controls.favorite')}
            title={t('media:controls.favorite')}
            className="rounded-full p-1.5 transition hover:bg-white/10"
          >
            <Heart className={`h-4 w-4 ${liked ? 'fill-rose-400 text-rose-400' : 'text-white/85'}`} />
          </button>
          <span className="mx-1 h-4 w-px bg-white/20" />
          <button
            type="button"
            onClick={(e) => {
              stop(e);
              onActivity();
              if (sessions.length > 0 && onSelectSession) setSessionMenuOpen((v) => !v);
            }}
            onPointerDown={stop}
            aria-label={sourceLabel}
            title={sourceLabel}
            className="rounded-full p-1.5 text-white/85 transition hover:bg-white/10"
          >
            <Headphones className="h-4 w-4" />
          </button>

          {sessionMenuOpen && sessions.length > 0 && onSelectSession && (
            <div
              className="absolute bottom-full left-1/2 z-30 mb-1.5 w-48 -translate-x-1/2 rounded-xl bg-slate-950/90 p-1 text-[11px] shadow-xl ring-1 ring-white/12"
              onClick={stop}
            >
              {sessions.map((sess) => (
                <button
                  key={sess.session_id}
                  type="button"
                  onClick={() => {
                    onSelectSession(sess.session_id);
                    setSessionMenuOpen(false);
                  }}
                  className={`block w-full truncate rounded-lg px-2 py-1 text-left ${
                    sess.session_id === media.active_session_id
                      ? 'bg-white/15 font-semibold text-white'
                      : 'text-white/75 hover:bg-white/10'
                  }`}
                >
                  {sess.source_app_name || sess.title}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 rounded-[22px] bg-black/30 p-1.5 ring-1 ring-white/10">
          <TransportButton
            label={t('media:controls.previous')}
            onPress={() => onStepPlayback('previous')}
          >
            <Rewind className="h-5 w-5 fill-current" />
          </TransportButton>
          <button
            type="button"
            onClick={(e) => {
              stop(e);
              onStepPlayback('toggle');
            }}
            onPointerDown={stop}
            aria-label={media.is_playing ? t('media:controls.pause') : t('media:controls.play')}
            className="flex h-12 w-14 items-center justify-center rounded-[16px] text-slate-950 shadow-lg transition hover:brightness-110 active:scale-95"
            style={{ background: accent, boxShadow: `0 6px 22px ${accent}55` }}
          >
            {media.is_playing ? (
              <Pause className="h-5 w-5 fill-current" />
            ) : (
              <Play className="h-5 w-5 translate-x-[1px] fill-current" />
            )}
          </button>
          <TransportButton label={t('media:controls.next')} onPress={() => onStepPlayback('next')}>
            <FastForward className="h-5 w-5 fill-current" />
          </TransportButton>
        </div>
      </div>

      {/* Right utility column */}
      <div className="absolute inset-y-0 z-10 flex flex-col items-center justify-center gap-2.5" style={{ right: 52 }}>
        {onToggleMusicViewMode && (
          <UtilityButton
            label={t('media:controls.switchView')}
            onPress={() => {
              onActivity();
              onToggleMusicViewMode();
            }}
          >
            <LayoutTemplate className="h-4 w-4" />
          </UtilityButton>
        )}
        <UtilityButton
          label={t('media:controls.lightingQuickSettings')}
          active={quickSettingsOpen}
          onPress={() => {
            onActivity();
            onToggleQuickSettings();
          }}
        >
          <Sparkles className="h-4 w-4" style={{ color: accent }} />
        </UtilityButton>
        <UtilityButton
          label={sr.canShuffle ? t('media:controls.shuffle') : t('media:controls.notSupported')}
          active={sr.shuffle}
          disabled={!sr.canShuffle}
          onPress={() => {
            onActivity();
            sr.toggleShuffle();
          }}
        >
          <Shuffle className="h-4 w-4" />
        </UtilityButton>
        <UtilityButton
          label={sr.canRepeat ? repeatLabel : t('media:controls.notSupported')}
          active={sr.repeat !== 'none'}
          disabled={!sr.canRepeat}
          onPress={() => {
            onActivity();
            sr.cycleRepeat();
          }}
        >
          {sr.repeat === 'track' ? <Repeat1 className="h-4 w-4" /> : <Repeat className="h-4 w-4" />}
        </UtilityButton>
      </div>

      <VolumeFader
        value={Math.round(volumePercent ?? state.telemetry.volume_percent ?? 50)}
        label={t('media:volume')}
        onChange={(v) => {
          onActivity();
          onSetVolume?.(v);
        }}
      />

    </div>
  );
}

function TransportButton({
  label,
  onPress,
  children,
}: {
  label: string;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        stop(e);
        onPress();
      }}
      onPointerDown={stop}
      aria-label={label}
      title={label}
      className="flex h-10 w-11 items-center justify-center rounded-[14px] text-white/90 transition hover:bg-white/10 hover:text-white active:scale-90"
    >
      {children}
    </button>
  );
}

function UtilityButton({
  label,
  active = false,
  disabled = false,
  onPress,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        stop(e);
        onPress();
      }}
      onPointerDown={stop}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={`flex h-8 w-8 items-center justify-center rounded-full transition disabled:cursor-not-allowed disabled:opacity-35 ${
        active ? 'bg-white/20 text-white' : 'text-white/65 hover:bg-white/10 hover:text-white'
      }`}
    >
      {children}
    </button>
  );
}

/** Curved seek bar around the record. DOM updated via refs at 4 Hz — no React re-renders. */
function SeekArc({
  media,
  accent,
  canSeek,
  onSeek,
  onActivity,
}: {
  media: DynamicIslandState['media'];
  accent: string;
  canSeek: boolean;
  onSeek?: (positionSeconds: number) => Promise<boolean> | void;
  onActivity: () => void;
}) {
  const engine = useMediaTimeline(media);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const fillRef = useRef<SVGPathElement | null>(null);
  const thumbRef = useRef<SVGCircleElement | null>(null);
  const elapsedRef = useRef<SVGTextElement | null>(null);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const duration = Math.max(0, media.duration_precise_seconds ?? media.duration_seconds ?? 0);

  const paint = (ratio: number, position: number) => {
    const r = Math.max(0, Math.min(1, ratio));
    fillRef.current?.setAttribute('stroke-dasharray', `${(ARC_LEN * r).toFixed(2)} ${ARC_LEN.toFixed(2)}`);
    const p = polar(ARC_START_DEG - ARC_SWEEP_DEG * r);
    thumbRef.current?.setAttribute('cx', p.x.toFixed(2));
    thumbRef.current?.setAttribute('cy', p.y.toFixed(2));
    if (elapsedRef.current) elapsedRef.current.textContent = I18nEngine.formatMediaTime(position);
  };

  useEffect(() => {
    if (dragRatio !== null) {
      paint(dragRatio, dragRatio * duration);
      return;
    }
    let timer: number | null = null;
    const tick = () => {
      timer = null;
      const snap = engine.getSnapshot(performance.now());
      paint(snap.ratio, snap.positionSeconds);
      if (snap.isPlaying && !document.hidden) timer = window.setTimeout(tick, 250);
    };
    const onVisibility = () => {
      if (!document.hidden && timer === null) tick();
    };
    tick();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (timer !== null) window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, dragRatio, duration, media.is_playing, media.position_seconds, media.progress_seconds, media.track_id]);

  const ratioFromPointer = (e: ReactPointerEvent) => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return 0;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    const deg = (Math.atan2(pt.y - CY, pt.x - CX) * 180) / Math.PI;
    const clamped = Math.max(ARC_END_DEG, Math.min(ARC_START_DEG, deg));
    return (ARC_START_DEG - clamped) / ARC_SWEEP_DEG;
  };

  const seekable = canSeek && duration > 0 && Boolean(onSeek);

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${W} ${H}`}
      className="pointer-events-none absolute inset-0 z-[5] h-full w-full"
      aria-hidden={!seekable}
    >
      <defs>
        <linearGradient id="vinyl-arc-fill" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor={accent} stopOpacity="0.85" />
          <stop offset="100%" stopColor="#ffffff" />
        </linearGradient>
      </defs>
      <path d={ARC_PATH} fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth={3} strokeLinecap="round" />
      <path
        ref={fillRef}
        d={ARC_PATH}
        fill="none"
        stroke="url(#vinyl-arc-fill)"
        strokeWidth={3.5}
        strokeLinecap="round"
        strokeDasharray={`0 ${ARC_LEN}`}
        style={{ filter: `drop-shadow(0 0 4px ${accent}99)` }}
      />
      <circle ref={thumbRef} cx={ARC_A.x} cy={ARC_A.y} r={dragRatio !== null ? 7 : 5.5} fill="#fff" />
      <text
        ref={elapsedRef}
        x={ARC_A.x + 14}
        y={ARC_A.y - 2}
        fill="rgba(255,255,255,0.7)"
        fontSize="10.5"
        fontWeight={600}
        style={{ fontVariantNumeric: 'tabular-nums' }}
      >
        0:00
      </text>
      <text
        x={ARC_B.x + 14}
        y={ARC_B.y + 10}
        fill="rgba(255,255,255,0.7)"
        fontSize="10.5"
        fontWeight={600}
        style={{ fontVariantNumeric: 'tabular-nums' }}
      >
        {duration > 0 ? I18nEngine.formatMediaTime(duration) : '--:--'}
      </text>
      {/* Wide invisible hit area for click / drag seeking */}
      {seekable && (
        <path
          d={ARC_PATH}
          fill="none"
          stroke="transparent"
          strokeWidth={22}
          className="cursor-pointer"
          style={{ pointerEvents: 'stroke' }}
          onClick={stop}
          onPointerDown={(e) => {
            stop(e);
            onActivity();
            (e.currentTarget as Element).setPointerCapture(e.pointerId);
            setDragRatio(ratioFromPointer(e));
          }}
          onPointerMove={(e) => {
            if (dragRatio === null) return;
            setDragRatio(ratioFromPointer(e));
          }}
          onPointerUp={(e) => {
            if (dragRatio === null) return;
            const ratio = ratioFromPointer(e);
            setDragRatio(null);
            void onSeek?.(ratio * duration);
          }}
          onPointerCancel={() => setDragRatio(null)}
        />
      )}
    </svg>
  );
}

/** Vertical volume fader with +/- steppers (right edge). */
function VolumeFader({
  value,
  label,
  onChange,
}: {
  value: number;
  label: string;
  onChange: (value: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [local, setLocal] = useState<number | null>(null);
  const shown = Math.max(0, Math.min(100, local ?? value));

  const fromPointer = (clientY: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return shown;
    return Math.round(Math.max(0, Math.min(1, (rect.bottom - clientY) / rect.height)) * 100);
  };
  const commit = (v: number) => {
    setLocal(v);
    onChange(v);
  };

  return (
    <div
      className="absolute inset-y-0 right-3 z-10 flex w-7 flex-col items-center justify-center gap-1.5 py-6"
      onClick={stop}
      onPointerDown={stop}
    >
      <button
        type="button"
        aria-label={`${label} +`}
        onClick={() => commit(Math.min(100, shown + 5))}
        className="rounded-full p-0.5 text-white/70 hover:text-white"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
      <div
        ref={trackRef}
        role="slider"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={shown}
        aria-orientation="vertical"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') commit(Math.min(100, shown + 2));
          if (e.key === 'ArrowDown') commit(Math.max(0, shown - 2));
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          commit(fromPointer(e.clientY));
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          commit(fromPointer(e.clientY));
        }}
        onPointerUp={() => setLocal(null)}
        className="relative w-[5px] flex-1 cursor-pointer rounded-full bg-white/18"
      >
        <span
          className="absolute inset-x-0 bottom-0 rounded-full bg-white"
          style={{ height: `${shown}%` }}
        />
      </div>
      <button
        type="button"
        aria-label={`${label} -`}
        onClick={() => commit(Math.max(0, shown - 5))}
        className="rounded-full p-0.5 text-white/70 hover:text-white"
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
