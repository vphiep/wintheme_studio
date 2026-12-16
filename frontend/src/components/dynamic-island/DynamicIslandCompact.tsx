import { Film, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useAmbientColor } from '../../design-system/ambient-color';
import type { ReactNode } from 'react';
import { useI18n } from '../../localization';
import type { MediaContentType } from '../../media/MediaTypeClassifier';
import type { AudioSpectrumFrame, DynamicIslandState } from '../../types/liquidGlass';
import { CompactTimeline, VinylArtwork } from './CompactVinylTimeline';
import { MediaArtworkThumb } from './MediaArtworkThumb';
import { resolveEffectiveMediaArtwork } from '../../media/mediaSiteBranding';
import { NetworkIcon } from './NetworkIcon';
import { MarqueeText } from './MarqueeText';
import { UpNextHoverChip } from '../queue/UpNextHoverChip';
import { useNextUpTrack } from '../../stores/useQueueStore';

import { useNotchWeatherCity } from './notch/useNotchTodos';
import { useWeather, weatherKind } from './notch/useWeather';
import { useLiveTelemetry } from './useLiveTelemetry';
import {
  BatteryBadge,
  MiniGauge,
  WEATHER_ICONS,
  weatherIconColorClass,
} from './compactTelemetryWidgets';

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
  spectrum: _spectrum,
  accentHex: _accentHex,
  clockText,
  vizEnabled: _vizEnabled,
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
      className="rounded-full p-1 text-fg-interactive transition hover:bg-glass-hover hover:text-fg-interactive-hover active:scale-90"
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
              {artist ? <span className="font-medium text-fg-secondary">{` • ${artist}`}</span> : null}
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
    const artInfo = resolveEffectiveMediaArtwork(state.media);
    const distinctSiteName =
      artInfo.siteDisplayName &&
      artInfo.siteDisplayName.trim().toLowerCase() !== state.media.title.trim().toLowerCase()
        ? artInfo.siteDisplayName
        : '';
    const subtitle = [state.media.artist, distinctSiteName, state.media.source_app_name]
      .filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i)
      .join(' · ');
    const isLive = contentType === 'livestream';

    return (
      <div
        data-entrance-slot="media"
        className="relative flex h-full cursor-pointer items-center gap-2.5 pl-2.5 pr-3"
      >
        {/* Thumbnail (16:9 poster for Video/YouTube/Netflix, crisp rounded square for other active media) */}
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
          <MediaArtworkThumb
            media={state.media}
            alt={state.media.title}
            fallbackKind="film"
            tintHex={artInfo.siteBrand?.accentHex ?? tint}
            badgeSize="sm"
          />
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
            {subtitle ? <span className="font-medium text-fg-secondary">{` • ${subtitle}`}</span> : null}
          </MarqueeText>
          {isLive ? (
            <div className="flex items-center gap-1.5 text-[9.5px] font-semibold tracking-wide text-fg-danger">
              <span
                className={`h-1.5 w-1.5 rounded-full bg-fg-danger ${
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
            <span className="mr-0.5 inline-flex items-center rounded-full bg-glass-subtle p-1 text-fg-info">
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
  return (
    <IdleIslandContent
      state={state}
      clockText={clockText}
      hovered={hovered}
    />
  );
}

function IdleIslandContent({
  state,
  clockText,
  hovered,
}: {
  state: DynamicIslandState;
  clockText: string;
  hovered: boolean;
}) {
  const { locale, formatDate } = useI18n();
  const { city } = useNotchWeatherCity(locale === 'vi-VN' ? 'Hồ Chí Minh' : 'London');
  const weather = useWeather(city, locale.startsWith('vi') ? 'vi' : 'en');
  const telemetry = useLiveTelemetry(state.telemetry);

  const weatherReady = weather.status === 'ok';
  const kind = weatherReady ? weatherKind(weather.data.code) : 'partlyCloudy';
  const WeatherIcon = WEATHER_ICONS[kind];
  const tempText = weatherReady ? `${weather.data.temperature}°` : null;
  const idleWidth = state.config.idle_width ?? 264;
  const showDate = hovered || idleWidth >= 300;
  const showRam = hovered || idleWidth >= 336;
  const showCpu = hovered || idleWidth >= 236;
  const dateText = formatDate(new Date(), {
    weekday: 'short',
    day: 'numeric',
    month: 'numeric',
  });

  return (
    <div className="flex h-full w-full cursor-pointer items-center justify-between gap-2.5 px-3.5 font-tabular">
      <div className="flex min-w-0 items-center gap-2">
        {weatherReady && (
          <span
            data-entrance-slot="weather"
            title={`${city} · ${tempText}`}
            className="inline-flex shrink-0 items-center gap-1"
          >
            <WeatherIcon
              className={`h-3.5 w-3.5 ${weatherIconColorClass(kind, weatherReady)}`}
            />
            <span className="text-[11.5px] font-semibold leading-none opacity-90">
              {tempText}
            </span>
          </span>
        )}
        {weatherReady && <span className="h-3 w-px shrink-0 bg-current opacity-15" />}
        <div
          data-entrance-slot="clock"
          className="flex min-w-0 items-baseline gap-1.5 whitespace-nowrap"
        >
          <span className="text-[12.5px] font-bold leading-none tracking-tight">
            {clockText}
          </span>
          {showDate && (
            <span className="truncate text-[10.5px] font-medium leading-none opacity-55">
              {dateText}
            </span>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {telemetry.mic_in_use && (
          <span
            aria-hidden
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400 shadow-[0_0_6px_#F59E0B]"
          />
        )}
        {showCpu && (
          <MiniGauge pct={telemetry.cpu_usage_percent} label="CPU" hideLabel={!hovered} />
        )}
        {showRam && <MiniGauge pct={telemetry.memory_usage_percent} label="RAM" />}
        {telemetry.battery_percent !== undefined && telemetry.battery_percent !== null && (
          <BatteryBadge pct={telemetry.battery_percent} charging={telemetry.on_ac_power} />
        )}
        <NetworkIcon telemetry={telemetry} className="h-3.5 w-3.5" onlineClassName="opacity-85" />
      </div>
    </div>
  );
}
