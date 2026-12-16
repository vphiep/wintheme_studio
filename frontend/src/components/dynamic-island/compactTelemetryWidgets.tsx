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
  Sun,
} from 'lucide-react';
import type { WeatherKind } from './notch/useWeather';

export const WEATHER_ICONS: Record<WeatherKind, typeof Sun> = {
  clear: Sun,
  partlyCloudy: CloudSun,
  cloudy: Cloud,
  fog: CloudFog,
  drizzle: CloudDrizzle,
  rain: CloudRain,
  snow: CloudSnow,
  storm: CloudLightning,
};

export function weatherIconColorClass(kind: WeatherKind, ready: boolean): string {
  if (!ready) return 'text-fg-muted';
  switch (kind) {
    case 'clear':
    case 'partlyCloudy':
      return 'text-fg-warning';
    case 'rain':
    case 'drizzle':
      return 'text-fg-info';
    case 'snow':
      return 'text-fg-info';
    case 'storm':
      return 'text-fg-interactive';
    case 'cloudy':
    case 'fog':
    default:
      return 'text-fg-secondary';
  }
}

export const telemetryLoadColor = (pct: number) =>
  pct >= 85 ? '#F87171' : pct >= 65 ? '#FBBF24' : '#4ADE80';

/** Compact 14px circular ring gauge + percentage (optional short label). */
export function MiniGauge({
  pct,
  label,
  hideLabel = false,
}: {
  pct: number;
  label: string;
  hideLabel?: boolean;
}) {
  const value = Math.max(0, Math.min(100, Math.round(pct)));
  const r = 5;
  const c = 2 * Math.PI * r;
  return (
    <span className="inline-flex items-center gap-[3.5px]" title={`${label} ${value}%`}>
      <span className="relative flex h-[14px] w-[14px] shrink-0 items-center justify-center">
        <svg viewBox="0 0 14 14" className="absolute inset-0 h-full w-full -rotate-90" aria-hidden>
          <circle
            cx="7"
            cy="7"
            r={r}
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.18"
            strokeWidth="2"
          />
          <circle
            cx="7"
            cy="7"
            r={r}
            fill="none"
            stroke={telemetryLoadColor(value)}
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={`${((c * value) / 100).toFixed(2)} ${c.toFixed(2)}`}
            style={{ transition: 'stroke-dasharray 600ms ease' }}
          />
        </svg>
      </span>
      {!hideLabel && <span className="text-[10.5px] font-semibold opacity-60">{label}</span>}
      <span className="text-[11px] font-semibold opacity-95">{value}%</span>
    </span>
  );
}

export function BatteryBadge({ pct, charging }: { pct: number; charging: boolean }) {
  const Icon = charging
    ? BatteryCharging
    : pct <= 20
    ? BatteryLow
    : pct <= 60
    ? BatteryMedium
    : BatteryFull;
  return (
    <span data-entrance-slot="battery" className="inline-flex items-center gap-1">
      <Icon
        className="h-3.5 w-3.5 shrink-0"
        style={{
          color: charging ? '#4ADE80' : pct <= 20 ? '#F87171' : 'currentColor',
          opacity: charging || pct <= 20 ? 1 : 0.85,
        }}
      />
      <span className="text-[11px] font-semibold opacity-95">{pct}%</span>
    </span>
  );
}
