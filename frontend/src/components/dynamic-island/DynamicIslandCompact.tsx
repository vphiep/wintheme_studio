import { Film, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useAmbientColor } from '../../design-system/ambient-color';
import type { ReactNode } from 'react';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';
import { useI18n } from '../../localization';
import type { MediaContentType } from '../../media/MediaTypeClassifier';
import type { AudioSpectrumFrame, DynamicIslandState } from '../../types/liquidGlass';
import { CompactTimeline, VinylArtwork } from './CompactVinylTimeline';
import { NetworkIcon } from './NetworkIcon';
import { MarqueeText } from './MarqueeText';
import { UpNextHoverChip } from '../queue/UpNextHoverChip';
import { useNextUpTrack } from '../../stores/useQueueStore';

interface DynamicIslandCompactProps {
  state: DynamicIslandState;
  silhouette?: 'notch' | 'dynamic_island';
  contentType: MediaContentType;
  spectrum?: AudioSpectrumFrame;
  accentHex: string;
  clockText: string;
  vizEnabled: boolean;
  hovered?: boolean;
  /** Fallback tint when ambient colour is off. */
  lightingPrimary?: string;
  onMediaAction?: (action: 'play' | 'pause' | 'toggle' | 'next' | 'previous') => void;
  onOpenQueue?: () => void;
}

/** Compact shows the vinyl pill (spinning disc + timeline) whenever a music session exists. */
export function isCompactMusicPill(state: DynamicIslandState, contentType: MediaContentType) {
  return state.media.has_session && contentType === 'music';
}

export function DynamicIslandCompact({
  state,
  silhouette = 'dynamic_island',
  contentType,
  spectrum,
  accentHex,
  clockText,
  vizEnabled,
  hovered = false,
  lightingPrimary = '#38BDF8',
  onMediaAction,
  onOpenQueue,
}: DynamicIslandCompactProps) {
  const { t } = useI18n();
  const ambient = useAmbientColor({ scopeId: 'dynamic-island' });
  const { nextTrack } = useNextUpTrack();

  const isNotch = silhouette === 'notch';
  const hasSession = state.media.has_session;
  const tint = ambient.enabled ? ambient.palette.primary : lightingPrimary;

  const renderCompactControl = (
    action: 'previous' | 'toggle' | 'next',
    label: string,
    node: ReactNode
  ) => (
    <button
      type="button"
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onMediaAction?.(action);
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      className="rounded-full p-1 opacity-90 transition hover:bg-white/15 hover:opacity-100 active:scale-90"
    >
      {node}
    </button>
  );

  if (isCompactMusicPill(state, contentType)) {
    const artist = state.media.artist || state.media.source_app_name;
    const iconSize = isNotch ? 'h-3.5 w-3.5' : 'h-4 w-4';
    return (
      <div
        data-entrance-slot="media"
        className="relative flex h-full cursor-pointer items-center gap-2.5 pl-2.5 pr-3"
      >
        <VinylArtwork media={state.media} tint={tint} sizePx={isNotch ? 36 : 40} />
        <div className="relative z-10 flex min-w-0 flex-1 flex-col justify-center gap-[5px]">
          {hovered && nextTrack ? (
            <UpNextHoverChip
              visible
              compact
              accentHex={tint}
              onOpenQueue={onOpenQueue}
            />
          ) : (
            <MarqueeText
              title={artist ? `${state.media.title} • ${artist}` : state.media.title}
              speed={24}
              className={`min-w-0 leading-tight ${
                isNotch ? 'text-[12px] font-semibold' : 'text-[13px] font-bold'
              }`}
            >
              {state.media.title}
              {artist ? <span className="font-medium text-white/60">{` • ${artist}`}</span> : null}
            </MarqueeText>
          )}
          <CompactTimeline media={state.media} tint={tint} />
        </div>
        {onMediaAction && (
          <div className="relative z-10 flex shrink-0 items-center gap-0.5">
            {!isNotch &&
              renderCompactControl(
                'previous',
                t('media:controls.previous'),
                <SkipBack className="h-4 w-4 fill-current" />
              )}
            {renderCompactControl(
              'toggle',
              state.media.is_playing ? t('media:controls.pause') : t('media:controls.play'),
              state.media.is_playing ? (
                <Pause className={`${iconSize} fill-current`} />
              ) : (
                <Play className={`${iconSize} translate-x-[1px] fill-current`} />
              )
            )}
            {renderCompactControl(
              'next',
              t('media:controls.next'),
              <SkipForward className={`${iconSize} fill-current`} />
            )}
          </div>
        )}
      </div>
    );
  }

  if (hasSession) {
    const iconSize = isNotch ? 'h-3.5 w-3.5' : 'h-4 w-4';
    const subtitle = [state.media.artist, state.media.source_app_name]
      .filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i)
      .join(' · ');
    const isLive = contentType === 'livestream';

    return (
      <div
        data-entrance-slot="media"
        className="relative flex h-full cursor-pointer items-center gap-2.5 pl-2.5 pr-3"
      >
        {/* Thumbnail (16:9 poster for Video/YouTube, crisp rounded square for other active media) */}
        <div
          className={`relative z-10 shrink-0 overflow-hidden shadow-sm ring-1 ring-white/20 ${
            contentType === 'video'
              ? isNotch
                ? 'h-8 w-12 rounded-[8px]'
                : 'h-9 w-14 rounded-[10px]'
              : isNotch
              ? 'h-8 w-8 rounded-[9px]'
              : 'h-9 w-9 rounded-[10px]'
          }`}
        >
          {state.media.artwork_data_url ? (
            <img
              src={state.media.artwork_data_url}
              alt={state.media.title}
              className="h-full w-full object-cover"
            />
          ) : (
            <div
              className="flex h-full w-full items-center justify-center"
              style={{ background: `${tint}44` }}
            >
              <Film className="h-4 w-4 text-white/80" />
            </div>
          )}
        </div>

        {/* Full-width scrolling Title • Channel/Source + Live Timeline */}
        <div className="relative z-10 flex min-w-0 flex-1 flex-col justify-center gap-[5px]">
          <MarqueeText
            title={subtitle ? `${state.media.title} • ${subtitle}` : state.media.title}
            speed={24}
            className={`min-w-0 leading-tight ${
              isNotch ? 'text-[12px] font-semibold' : 'text-[13px] font-bold'
            }`}
          >
            {state.media.title}
            {subtitle ? <span className="font-medium text-white/60">{` • ${subtitle}`}</span> : null}
          </MarqueeText>
          {isLive ? (
            <div className="flex items-center gap-1.5 text-[9.5px] font-semibold tracking-wide text-rose-300">
              <span
                className={`h-1.5 w-1.5 rounded-full bg-rose-400 ${
                  state.media.is_playing ? 'animate-pulse' : ''
                }`}
              />
              <span>{t('media:liveStream')}</span>
            </div>
          ) : (
            <CompactTimeline media={state.media} tint={tint} />
          )}
        </div>

        {/* Transport & Type Badge */}
        <div className="relative z-10 flex shrink-0 items-center gap-0.5">
          {contentType === 'video' && (
            <span className="mr-0.5 hidden items-center rounded-full bg-white/10 p-1 text-sky-300 sm:inline-flex">
              <Film className="h-3 w-3" />
            </span>
          )}
          {!isNotch &&
            !isLive &&
            renderCompactControl(
              'previous',
              t('media:controls.previous'),
              <SkipBack className="h-4 w-4 fill-current" />
            )}
          {renderCompactControl(
            'toggle',
            state.media.is_playing ? t('media:controls.pause') : t('media:controls.play'),
            state.media.is_playing ? (
              <Pause className={`${iconSize} fill-current`} />
            ) : (
              <Play className={`${iconSize} translate-x-[1px] fill-current`} />
            )
          )}
          {!isLive &&
            renderCompactControl(
              'next',
              t('media:controls.next'),
              <SkipForward className={`${iconSize} fill-current`} />
            )}
        </div>
      </div>
    );
  }
  const hasRealAudio =
    vizEnabled &&
    state.media.is_playing &&
    Boolean(spectrum?.playing || (spectrum?.amplitude ?? 0) > 0.01);

  const bands = hasRealAudio
    ? [
        spectrum?.spectrum[1] ?? 0.22,
        spectrum?.spectrum[4] ?? 0.28,
        spectrum?.spectrum[8] ?? 0.32,
        spectrum?.spectrum[13] ?? 0.25,
        spectrum?.spectrum[18] ?? 0.18,
      ]
    : [0.22, 0.32, 0.24, 0.36, 0.22];

  const showWaveform =
    state.media.has_session &&
    contentType === 'music' &&
    state.media.is_playing &&
    vizEnabled;

  return (
    <div className="flex h-full cursor-pointer items-center justify-between gap-2.5 px-3.5">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {state.media.artwork_data_url && state.media.has_session ? (
          <img
            src={state.media.artwork_data_url}
            alt=""
            className="h-6 w-6 shrink-0 rounded-full object-cover ring-1 ring-white/25 shadow-sm"
          />
        ) : (
          <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/15 ring-1 ring-white/25">
            <span
              className="h-2 w-2 rounded-full"
              style={{
                backgroundColor:
                  contentType === 'livestream' && state.media.has_session
                    ? '#F43F5E'
                    : state.media.is_playing
                    ? '#67E8F9'
                    : accentHex,
              }}
            />
          </div>
        )}

        <span data-entrance-slot={state.media.has_session ? 'media' : 'clock'} className="min-w-0 flex-1">
          <MarqueeText
            as="span"
            style={TYPOGRAPHY_TOKENS['body-small']}
            className="min-w-0 flex-1 font-medium font-tabular"
          >
            {state.media.has_session ? state.media.title : clockText}
          </MarqueeText>
        </span>
      </div>

      {/* Media-type aware right indicator */}
      {state.media.has_session && contentType === 'livestream' ? (
        <div className="flex items-center gap-1 rounded-full bg-rose-500/20 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-rose-300 ring-1 ring-rose-400/40">
          <span
            className={`h-1.5 w-1.5 rounded-full bg-rose-400 ${
              state.media.is_playing ? 'animate-pulse' : ''
            }`}
          />
          {t('media:liveStream')}
        </div>
      ) : state.media.has_session && contentType === 'video' ? (
        <div className="flex items-center gap-1 rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] opacity-90">
          <Film className="h-3 w-3 text-sky-300" />
          {state.media.is_playing ? (
            <Play className="h-2.5 w-2.5 fill-current" />
          ) : (
            <Pause className="h-2.5 w-2.5" />
          )}
        </div>
      ) : showWaveform ? (
        <div className="flex h-3.5 items-center gap-[2.5px]">
          {bands.map((val, idx) => (
            <span
              key={idx}
              className="w-[2.5px] rounded-full bg-cyan-200/90"
              style={{
                height: '12px',
                transform: `scaleY(${Math.max(0.24, Math.min(1, val))})`,
                transformOrigin: 'center',
                transition: 'transform 70ms linear',
              }}
            />
          ))}
        </div>
      ) : state.media.has_session ? (
        <div className="flex h-5 w-5 items-center justify-center rounded-full bg-white/10 opacity-85">
          {state.media.is_playing ? (
            <Play className="h-2.5 w-2.5 translate-x-[0.5px] fill-current" />
          ) : (
            <Pause className="h-2.5 w-2.5" />
          )}
        </div>
      ) : (
        <div className="flex items-center gap-2 opacity-80">
          <NetworkIcon telemetry={state.telemetry} />
          {state.telemetry.battery_percent !== undefined && (
            <span data-entrance-slot="battery" style={TYPOGRAPHY_TOKENS.caption} className="font-tabular">
              {state.telemetry.battery_percent}%
            </span>
          )}
        </div>
      )}
    </div>
  );
}
