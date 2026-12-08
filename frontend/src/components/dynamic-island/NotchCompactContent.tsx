import {
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Cpu,
  LayoutGrid,
  Sliders,
  Sun,
} from 'lucide-react';
import { NetworkIcon } from './NetworkIcon';
import { useLiveTelemetry } from './useLiveTelemetry';
import { useNotchWeatherCity } from './notch/useNotchTodos';
import { useWeather, weatherKind } from './notch/useWeather';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';
import { useI18n } from '../../localization';
import type { DynamicIslandState } from '../../types/liquidGlass';

const WEATHER_ICONS = {
  clear: Sun,
  partlyCloudy: CloudSun,
  cloudy: Cloud,
  fog: CloudFog,
  drizzle: CloudDrizzle,
  rain: CloudRain,
  snow: CloudSnow,
  storm: CloudLightning,
} as const;

interface NotchCompactContentProps {
  state: DynamicIslandState;
  hovered: boolean;
  clockText: string;
  accentHex: string;
  onOpenWidgets?: () => void;
  onOpenQuickSettings?: () => void;
}

/**
 * MacBook Notch silhouette content:
 * - Idle: weather icon + temperature + clock + date on the left, live CPU / RAM / battery /
 *   network on the right (polled every 3 s only while this view is on screen); amber dot while
 *   the mic is in use. Each element declares a `data-entrance-slot` for staggered reveals.
 * - Hover: reveals contextual clock, Wi-Fi/Battery, Widgets shortcut & Quick Settings button.
 */
export function NotchCompactContent({
  state,
  hovered,
  clockText,
  accentHex,
  onOpenWidgets,
  onOpenQuickSettings,
}: NotchCompactContentProps) {
  const { locale, t } = useI18n();
  const { city } = useNotchWeatherCity(locale === 'vi-VN' ? 'Hồ Chí Minh' : 'London');
  const weather = useWeather(city, locale.startsWith('vi') ? 'vi' : 'en');
  const WeatherIcon =
    weather.status === 'ok' ? WEATHER_ICONS[weatherKind(weather.data.code)] : CloudSun;
  const tempText = weather.status === 'ok' ? `${weather.data.temperature}°` : null;

  if (!hovered) {
    return (
      <NotchIdleStats
        state={state}
        clockText={clockText}
        WeatherIcon={WeatherIcon}
        tempText={tempText}
        weatherReady={weather.status === 'ok'}
      />
    );
  }

  return (
    <div className="flex h-full w-full cursor-pointer items-center justify-between px-4 text-xs">
      <div className="flex items-center gap-2 font-tabular">
        <span data-entrance-slot="weather" className="inline-flex items-center text-amber-300/90">
          <WeatherIcon className="h-3.5 w-3.5" />
        </span>
        {tempText && (
          <span
            data-entrance-slot="temp"
            className="text-[11px] font-semibold opacity-85"
          >
            {tempText}
          </span>
        )}
        <span
          data-entrance-slot="clock"
          style={TYPOGRAPHY_TOKENS['body-small']}
          className="font-semibold"
        >
          {clockText}
        </span>
        <span className="h-3 w-px bg-current opacity-15" />
        <div className="flex items-center gap-1.5 opacity-80">
          <NetworkIcon telemetry={state.telemetry} />
          {state.telemetry.battery_percent !== undefined && (
            <span data-entrance-slot="battery" style={TYPOGRAPHY_TOKENS.caption}>
              {state.telemetry.battery_percent}%
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 font-tabular">
        <div className="flex items-center gap-1 rounded-full bg-current/10 px-2 py-0.5 text-[10px] opacity-85">
          <Cpu className="h-3 w-3" style={{ color: accentHex }} />
          <span>{state.telemetry.cpu_usage_percent.toFixed(0)}%</span>
        </div>
        {onOpenWidgets && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenWidgets();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            style={TYPOGRAPHY_TOKENS.caption}
            className="inline-flex items-center gap-1 rounded-full bg-current/12 px-2 py-0.5 text-[10px] font-medium hover:bg-current/20"
          >
            <LayoutGrid className="h-2.5 w-2.5" />
            {t('dynamic-island:notchHub.widgetsTitle')}
          </button>
        )}
        <button
          type="button"
          onClick={(e) => {
            if (onOpenQuickSettings) {
              e.stopPropagation();
              onOpenQuickSettings();
            }
          }}
          onPointerDown={(e) => e.stopPropagation()}
          style={TYPOGRAPHY_TOKENS.caption}
          className="inline-flex items-center gap-1 rounded-full bg-current/12 px-2 py-0.5 text-[10px] font-medium hover:bg-current/20"
        >
          <Sliders className="h-2.5 w-2.5" />
          {t('common:nav.settings')}
        </button>
      </div>
    </div>
  );
}


const loadColor = (pct: number) => (pct >= 85 ? '#F87171' : pct >= 65 ? '#FBBF24' : '#4ADE80');

/** 12 px ring gauge + percentage. */
function MiniGauge({ pct, label }: { pct: number; label: string }) {
  const value = Math.max(0, Math.min(100, Math.round(pct)));
  const r = 5;
  const c = 2 * Math.PI * r;
  return (
    <span className="flex items-center gap-[3px]" title={`${label} ${value}%`}>
      <span className="relative flex h-[14px] w-[14px] items-center justify-center">
        <svg viewBox="0 0 14 14" className="absolute inset-0 h-full w-full -rotate-90" aria-hidden>
          <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="2" />
          <circle
            cx="7"
            cy="7"
            r={r}
            fill="none"
            stroke={loadColor(value)}
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={`${((c * value) / 100).toFixed(2)} ${c.toFixed(2)}`}
            style={{ transition: 'stroke-dasharray 600ms ease' }}
          />
        </svg>
      </span>
      <span className="text-[10.5px] font-semibold opacity-60">{label}</span>
      <span className="min-w-[26px] text-[11px] font-semibold opacity-95">{value}%</span>
    </span>
  );
}

function BatteryBadge({ pct, charging }: { pct: number; charging: boolean }) {
  const Icon = charging ? BatteryCharging : pct <= 20 ? BatteryLow : pct <= 60 ? BatteryMedium : BatteryFull;
  return (
    <span data-entrance-slot="battery" className="flex items-center gap-1">
      <Icon
        className="h-3.5 w-3.5"
        style={{ color: charging ? '#4ADE80' : pct <= 20 ? '#F87171' : 'currentColor', opacity: charging || pct <= 20 ? 1 : 0.85 }}
      />
      <span className="text-[11px] font-semibold opacity-95">{pct}%</span>
    </span>
  );
}

function NotchIdleStats({
  state,
  clockText,
  WeatherIcon,
  tempText,
  weatherReady,
}: {
  state: DynamicIslandState;
  clockText: string;
  WeatherIcon: typeof Sun;
  tempText: string | null;
  weatherReady: boolean;
}) {
  const { formatDate } = useI18n();
  const telemetry = useLiveTelemetry(state.telemetry);
  const dateText = formatDate(new Date(), { weekday: 'short', day: 'numeric', month: 'numeric' });

  return (
    <div className="flex h-full w-full cursor-pointer items-center gap-2.5 px-3.5 font-tabular">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <span
          data-entrance-slot="weather"
          className={`inline-flex shrink-0 items-center ${
            weatherReady ? 'text-amber-400' : 'opacity-60'
          }`}
        >
          <WeatherIcon className="h-3.5 w-3.5" />
        </span>
        {tempText && (
          <span
            data-entrance-slot="temp"
            className="shrink-0 text-[11px] font-semibold leading-none opacity-90"
          >
            {tempText}
          </span>
        )}
        <div data-entrance-slot="clock" className="flex min-w-0 items-baseline gap-1.5">
          <span className="text-[13px] font-bold leading-none">{clockText}</span>
          <span className="truncate text-[10.5px] font-medium leading-none opacity-60">{dateText}</span>
        </div>
      </div>

      {/* Privacy indicator: only when the microphone is in use */}
      {telemetry.mic_in_use && (
        <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400 shadow-[0_0_6px_#F59E0B]" />
      )}

      <div className="flex shrink-0 items-center gap-2">
        <MiniGauge pct={telemetry.cpu_usage_percent} label="CPU" />
        <MiniGauge pct={telemetry.memory_usage_percent} label="RAM" />
        {telemetry.battery_percent !== undefined && telemetry.battery_percent !== null && (
          <BatteryBadge pct={telemetry.battery_percent} charging={telemetry.on_ac_power} />
        )}
        <NetworkIcon telemetry={telemetry} className="h-3.5 w-3.5" onlineClassName="opacity-80" />
      </div>
    </div>
  );
}
