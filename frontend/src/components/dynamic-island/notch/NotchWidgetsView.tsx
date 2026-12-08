import { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Check,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Laptop,
  Loader2,
  MapPin,
  Moon,
  Plug,
  Plus,
  Sun,
  Zap,
} from 'lucide-react';
import { useI18n } from '../../../localization';
import { tauriClient } from '../../../services/tauriClient';
import type { DynamicIslandState } from '../../../types/liquidGlass';
import type { NotchHubPage } from './NotchChrome';
import { NotchIconNavBar } from './NotchIconNavBar';
import { useNotchTodos, useNotchWeatherCity } from './useNotchTodos';
import { useNotchUtilities } from './useNotchUtilities';
import { useWeather, weatherKind } from './useWeather';
import { useLiveTelemetry } from '../useLiveTelemetry';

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

interface NotchWidgetsViewProps {
  state: DynamicIslandState;
  clockText: string;
  accentHex: string;
  activePage: NotchHubPage;
  onSelectPage: (page: NotchHubPage) => void;
  onToggleQuickSettings?: () => void;
  onCollapse?: () => void;
  onActivity: () => void;
}

/**
 * Notch 2x2 Liquid Glass Bento Dashboard (Image 7):
 * - Top icon dock across top bar
 * - Top-Left: World Clock with localized time, weekday badge, clickable city switcher
 * - Bottom-Left: Weather card with editable city
 * - Top-Right: Compact interactive Todo list with quick add & jump to Calendar/Todo
 * - Bottom-Right: This PC live battery gauge
 * - Center floating Bell notification trigger at grid intersection
 */
export function NotchWidgetsView({
  state,
  accentHex,
  activePage,
  onSelectPage,
  onToggleQuickSettings,
  onCollapse,
  onActivity,
}: NotchWidgetsViewProps) {
  const { locale, t } = useI18n();
  const { todos, remainingCount, toggleTodo, addTodo } = useNotchTodos();
  const { city, setCity } = useNotchWeatherCity(locale === 'vi-VN' ? 'Hồ Chí Minh' : 'London');
  const { worldCity, cycleWorldCity } = useNotchUtilities();

  const [editingCity, setEditingCity] = useState(false);
  const [draftCity, setDraftCity] = useState(city);
  const weather = useWeather(city, locale.startsWith('vi') ? 'vi' : 'en');
  const telemetry = useLiveTelemetry(state.telemetry, 5000);
  const [addingTodo, setAddingTodo] = useState(false);
  const [draftTodo, setDraftTodo] = useState('');
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(id);
  }, []);

  const worldClock = useMemo(() => {
    try {
      const timeStr = new Intl.DateTimeFormat(locale, {
        timeZone: worldCity.timeZone,
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(now);
      const parts = timeStr.split(/\s+/);
      const weekdayShort = new Intl.DateTimeFormat(locale, {
        timeZone: worldCity.timeZone,
        weekday: 'short',
      })
        .format(now)
        .toUpperCase();
      return {
        timeMain: parts[0] ?? timeStr,
        meridiem: parts.slice(1).join(' '),
        weekdayShort,
      };
    } catch {
      return { timeMain: '11:02', meridiem: 'AM', weekdayShort: 'TUE' };
    }
  }, [locale, worldCity.timeZone, now]);

  // Desktops have no battery: show AC power instead of a made-up percentage.
  const hasBattery = typeof telemetry.battery_percent === 'number';
  const battery = hasBattery ? Math.max(0, Math.min(100, Math.round(telemetry.battery_percent!))) : 100;
  const commitCity = () => {
    setEditingCity(false);
    const next = draftCity.trim();
    if (next && next !== city) setCity(next);
    else setDraftCity(city);
  };
  const kind = weather.status === 'ok' ? weatherKind(weather.data.code) : 'partlyCloudy';
  const WeatherIcon =
    weather.status === 'ok' && kind === 'clear' && !weather.data.isDay ? Moon : WEATHER_ICONS[kind];
  const pcLabel =
    locale === 'vi-VN' ? 'Máy tính này' : t('dynamic-island:utilities.thisPc');

  const triggerBellNotification = async () => {
    onActivity();
    await tauriClient.pushIslandNotification(
      t('dynamic-island:notifications.defaultTitle'),
      remainingCount > 0
        ? t('dynamic-island:notchHub.tasksToday', { count: remainingCount })
        : t('dynamic-island:notifications.defaultBody'),
      t('common:appName'),
      'info'
    );
  };

  return (
    <div
      className="flex h-full flex-col justify-between gap-2 px-3.5 pb-2.5 pt-3"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      {/* 2x2 Bento Grid + Floating Center Bell Button */}
      <div className="relative grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-2">
        {/* Top-Left: World Clock */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onActivity();
            cycleWorldCity();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          title={worldCity.label}
          className="flex items-center justify-between rounded-[16px] bg-white/[0.06] px-3 py-2 text-left ring-1 ring-white/12 transition hover:bg-white/[0.11]"
        >
          <div className="flex items-baseline gap-1 font-tabular">
            <span className="text-[20px] font-semibold leading-none tracking-tight text-white">
              {worldClock.timeMain}
            </span>
            {worldClock.meridiem && (
              <span className="text-[10px] font-medium text-white/60">
                {worldClock.meridiem}
              </span>
            )}
          </div>
          <div className="text-right leading-tight">
            <p className="text-[10px] font-semibold text-white/60">
              {worldClock.weekdayShort}
            </p>
            <p className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-white/80">
              <MapPin className="h-2.5 w-2.5 text-sky-400" />
              {worldCity.label}
            </p>
          </div>
        </button>

        {/* Top-Right: Compact To do */}
        <div className="flex flex-col justify-between rounded-[16px] bg-white/[0.06] px-3 py-2 ring-1 ring-white/12">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                onSelectPage('todolist');
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex items-center gap-1.5 text-[11px] font-semibold text-white/90 hover:text-white"
            >
              <span>{t('dynamic-island:utilities.bentoToDo')}</span>
              <span className="rounded-full bg-white/12 px-1.5 py-0.5 font-tabular text-[9.5px] text-white/75">
                {remainingCount}
              </span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                setAddingTodo((v) => !v);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label={t('dynamic-island:notchHub.addTask')}
              className="flex h-5 w-5 items-center justify-center rounded-full bg-white/12 text-white/80 hover:bg-white/25 hover:text-white"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>

          {addingTodo ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!draftTodo.trim()) return;
                addTodo(draftTodo);
                setDraftTodo('');
                setAddingTodo(false);
              }}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex items-center gap-1"
            >
              <input
                value={draftTodo}
                autoFocus
                onChange={(e) => setDraftTodo(e.target.value)}
                onPointerDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Escape') setAddingTodo(false);
                }}
                placeholder={t('dynamic-island:notchHub.taskPlaceholder')}
                className="min-w-0 flex-1 rounded-lg bg-white/10 px-2 py-1 text-[10.5px] text-white placeholder-white/40 outline-none ring-1 ring-white/15"
              />
            </form>
          ) : (
            <div className="space-y-1 overflow-hidden">
              {todos.slice(0, 2).map((todo) => (
                <button
                  key={todo.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onActivity();
                    toggleTodo(todo.id);
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="flex w-full items-center gap-1.5 text-left text-[10.5px] transition hover:opacity-100"
                >
                  <span
                    className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border ${
                      todo.completed
                        ? 'border-emerald-400 bg-emerald-500 text-white'
                        : 'border-white/35 bg-transparent'
                    }`}
                  >
                    {todo.completed && <Check className="h-2 w-2" />}
                  </span>
                  <span
                    className={`truncate ${
                      todo.completed ? 'text-white/40 line-through' : 'text-white/85'
                    }`}
                  >
                    {todo.title}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Bottom-Left: Weather Widget */}
        <div className="flex items-center justify-between rounded-[16px] bg-white/[0.06] px-3 py-2 ring-1 ring-white/12">
          <div className="flex items-center gap-2.5 min-w-0">
            {weather.status === 'loading' ? (
              <Loader2 className="h-6 w-6 shrink-0 animate-spin text-white/60" />
            ) : (
              <WeatherIcon
                className={`h-7 w-7 shrink-0 drop-shadow ${
                  weather.status === 'ok' ? 'text-amber-300' : 'text-white/35'
                }`}
              />
            )}
            <div className="min-w-0">
              <div className="flex items-baseline gap-1.5">
                <span className="font-tabular text-[19px] font-semibold leading-none text-white">
                  {weather.status === 'ok' ? `${weather.data.temperature}°` : '--°'}
                </span>
                {editingCity ? (
                  <input
                    value={draftCity}
                    autoFocus
                    onChange={(e) => setDraftCity(e.target.value)}
                    onBlur={commitCity}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitCity();
                      if (e.key === 'Escape') {
                        setDraftCity(city);
                        setEditingCity(false);
                      }
                    }}
                    onClick={(e) => e.stopPropagation()}
                    className="w-20 rounded bg-white/15 px-1 py-0.5 text-[10px] text-white outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDraftCity(city);
                      setEditingCity(true);
                    }}
                    className="truncate text-[10px] text-white/65 hover:text-white"
                  >
                    {weather.status === 'ok' ? weather.data.city : city}
                  </button>
                )}
              </div>
              <p className="mt-0.5 truncate text-[10px] text-white/55">
                {weather.status === 'ok'
                  ? `${t(`dynamic-island:weather.${kind}`)} · H ${weather.data.high}° L ${weather.data.low}°`
                  : weather.status === 'not_found'
                  ? t('dynamic-island:weather.notFound')
                  : weather.status === 'error'
                  ? t('dynamic-island:weather.offline')
                  : weather.status === 'loading'
                  ? t('dynamic-island:weather.loading')
                  : t('dynamic-island:weather.setCity')}
              </p>
            </div>
          </div>
        </div>

        {/* Bottom-Right: This PC Battery Gauge */}
        <div className="flex flex-col justify-between rounded-[16px] bg-white/[0.06] px-3 py-2 ring-1 ring-white/12">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-white/85">
              <Laptop className="h-3.5 w-3.5 text-white/65" />
              {pcLabel}
            </span>
            <span className="inline-flex items-center gap-1 font-tabular text-[11px] font-semibold text-white/90">
              {hasBattery ? (
                <>
                  {telemetry.on_ac_power && <Zap className="h-3 w-3 text-emerald-300" />}
                  {battery}%
                </>
              ) : (
                <>
                  <Plug className="h-3 w-3 text-emerald-300" />
                  {t('dynamic-island:weather.acPower')}
                </>
              )}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/12">
            <div
              className="h-full rounded-full transition-[width] duration-300"
              style={{
                width: `${battery}%`,
                backgroundColor: !hasBattery ? '#38BDF8' : battery <= 20 ? '#F59E0B' : '#22C55E',
              }}
            />
          </div>
        </div>

        {/* Floating Center Bell Button at Bento Grid Intersection */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void triggerBellNotification();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          title={t('dynamic-island:notifications.defaultTitle')}
          aria-label={t('dynamic-island:notifications.defaultTitle')}
          className="absolute left-1/2 top-1/2 z-20 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-slate-900/80 text-white shadow-lg ring-1 ring-white/25 backdrop-blur-md transition hover:scale-105 hover:bg-slate-800/90"
        >
          <Bell className="h-3.5 w-3.5" />
        </button>
      </div>

      <NotchIconNavBar
        variant="dock"
        activePage={activePage}
        onSelectPage={onSelectPage}
        onTriggerNotification={() => void triggerBellNotification()}
        onOpenQuickSettings={onToggleQuickSettings}
        onCollapse={onCollapse}
        onActivity={onActivity}
        accentHex={accentHex}
      />
    </div>
  );
}
