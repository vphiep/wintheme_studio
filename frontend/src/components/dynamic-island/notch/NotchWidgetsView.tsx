import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  CalendarDays,
  Check,
  ChevronRight,
  Clipboard,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Cpu,
  Laptop,
  Loader2,
  MapPin,
  Moon,
  Pause,
  Play,
  Plug,
  Plus,
  Sun,
  Timer as TimerIcon,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { useI18n } from '../../../localization';
import { useNotificationCenterStore } from '../../../stores/useNotificationCenterStore';
import type { DynamicIslandState } from '../../../types/liquidGlass';
import { loadCalendarReminders, toDateKey } from './calendarHelpers';
import type { NotchHubPage } from './NotchChrome';
import { getQuickActiveTone } from './quickColor';
import { useNotchTodos, useNotchWeatherCity } from './useNotchTodos';
import { formatTimerMs, useNotchUtilities } from './useNotchUtilities';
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

function metricBarColor(percent: number, defaultHex: string): string {
  if (percent >= 85) return '#FB7185';
  if (percent >= 65) return '#FBBF24';
  return defaultHex;
}

/**
 * Calm, high-signal 2x2 Bento Dashboard (default Hub view when idle):
 * - Top-Left: Local Date/Time + Live Weather (inline city edit, jump to Calendar)
 * - Top-Right: Today's Tasks (incomplete-first, inline quick add, jump to Todo)
 * - Bottom-Left: System Pulse (CPU, RAM, Network & Power/Battery, jump to System / Quick)
 * - Bottom-Right: Activity & Quick Recall (Latest Notification, 1-click Clipboard recall, Focus Timer)
 */
export function NotchWidgetsView({
  state,
  onSelectPage,
  onActivity,
}: NotchWidgetsViewProps) {
  const { locale, t } = useI18n();
  const activeTone = getQuickActiveTone(state.config.quick_active_color);

  const { todos, remainingCount, toggleTodo, addTodo } = useNotchTodos();
  const { city, setCity } = useNotchWeatherCity(locale === 'vi-VN' ? 'Hồ Chí Minh' : 'London');
  const {
    timerPresetMin,
    timerRemainingMs,
    timerRunning,
    toggleTimer,
    clipboardItems,
    copyItemBack,
  } = useNotchUtilities();

  const notifications = useNotificationCenterStore((s) => s.notifications);
  const unreadCount = useNotificationCenterStore((s) => s.unreadCount);
  const initNotifications = useNotificationCenterStore((s) => s.initialize);

  const [editingCity, setEditingCity] = useState(false);
  const [draftCity, setDraftCity] = useState(city);
  const weather = useWeather(city, locale.startsWith('vi') ? 'vi' : 'en');
  const telemetry = useLiveTelemetry(state.telemetry, 5000);
  const [addingTodo, setAddingTodo] = useState(false);
  const [draftTodo, setDraftTodo] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    void initNotifications();
  }, [initNotifications]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const localClock = useMemo(() => {
    try {
      const timeStr = new Intl.DateTimeFormat(locale, {
        hour: 'numeric',
        minute: '2-digit',
        hour12: locale === 'en-US',
      }).format(now);
      const parts = timeStr.split(/\s+/);
      const dateShort = new Intl.DateTimeFormat(locale, {
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
      }).format(now);
      return {
        timeMain: parts[0] ?? timeStr,
        meridiem: parts.slice(1).join(' '),
        dateShort,
      };
    } catch {
      return { timeMain: '10:15', meridiem: '', dateShort: '' };
    }
  }, [locale, now]);

  const todayRemindersCount = useMemo(() => {
    try {
      const reminders = loadCalendarReminders()[toDateKey(now)] ?? [];
      return reminders.filter((r) => !r.done).length;
    } catch {
      return 0;
    }
  }, [now]);

  const prioritizedTodos = useMemo(() => {
    const pending = todos.filter((item) => !item.completed);
    const done = todos.filter((item) => item.completed);
    return [...pending, ...done].slice(0, 3);
  }, [todos]);

  const commitCity = () => {
    setEditingCity(false);
    const next = draftCity.trim();
    if (next && next !== city) setCity(next);
    else setDraftCity(city);
  };

  const kind = weather.status === 'ok' ? weatherKind(weather.data.code) : 'partlyCloudy';
  const WeatherIcon =
    weather.status === 'ok' && kind === 'clear' && !weather.data.isDay ? Moon : WEATHER_ICONS[kind];

  const cpuPct = Math.max(0, Math.min(100, Math.round(telemetry.cpu_usage_percent ?? 0)));
  const ramPct = Math.max(0, Math.min(100, Math.round(telemetry.memory_usage_percent ?? 0)));
  const hasBattery = typeof telemetry.battery_percent === 'number';
  const batteryPct = hasBattery
    ? Math.max(0, Math.min(100, Math.round(telemetry.battery_percent!)))
    : null;

  const latestNotif = useMemo(
    () => notifications.find((n) => n.readState === 'unread') ?? notifications[0] ?? null,
    [notifications]
  );
  const latestClip = clipboardItems[0] ?? null;

  const handleCopyLatestClip = () => {
    if (!latestClip) {
      onSelectPage('clipboard');
      return;
    }
    onActivity();
    void copyItemBack(latestClip);
    setCopiedId(latestClip.id);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => {
      setCopiedId(null);
      copiedTimerRef.current = null;
    }, 1600);
  };

  const hasActiveCountdown =
    timerRunning || (timerRemainingMs > 0 && timerRemainingMs < timerPresetMin * 60_000);

  return (
    <div
      className="flex h-full flex-col justify-between px-3.5 pb-2.5 pt-2.5"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-2.5">
        {/* Top-Left: Local Date/Time + Live Weather */}
        <div className="flex flex-col justify-between rounded-[17px] bg-white/[0.065] px-3 py-2 ring-1 ring-white/[0.11]">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-baseline gap-1 font-tabular">
              <span className="text-[18px] font-semibold leading-none tracking-tight text-white">
                {localClock.timeMain}
              </span>
              {localClock.meridiem && (
                <span className="text-[9.5px] font-medium text-white/55">
                  {localClock.meridiem}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                onSelectPage('calendar');
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1 rounded-full bg-white/[0.09] px-2 py-0.5 text-[9.5px] font-medium text-white/80 transition hover:bg-white/[0.18] hover:text-white"
            >
              <CalendarDays className="h-2.5 w-2.5" style={{ color: activeTone.hex }} />
              <span className="truncate">{localClock.dateShort}</span>
              {todayRemindersCount > 0 && (
                <span
                  className="ml-0.5 h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: activeTone.hex }}
                />
              )}
            </button>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {weather.status === 'loading' ? (
                <Loader2 className="h-5 w-5 shrink-0 animate-spin text-white/60" />
              ) : (
                <WeatherIcon
                  className={`h-5 w-5 shrink-0 drop-shadow ${
                    weather.status === 'ok' ? 'text-amber-300' : 'text-white/35'
                  }`}
                />
              )}
              <div className="min-w-0">
                <div className="flex items-baseline gap-1.5">
                  <span className="font-tabular text-[15px] font-semibold leading-none text-white">
                    {weather.status === 'ok' ? `${weather.data.temperature}°` : '--°'}
                  </span>
                  {editingCity ? (
                    <input
                      value={draftCity}
                      autoFocus
                      onChange={(e) => setDraftCity(e.target.value)}
                      onBlur={commitCity}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') commitCity();
                        if (e.key === 'Escape') {
                          setDraftCity(city);
                          setEditingCity(false);
                        }
                      }}
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => e.stopPropagation()}
                      className="w-20 rounded bg-white/15 px-1 py-0.5 text-[10px] text-white outline-none"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onActivity();
                        setDraftCity(city);
                        setEditingCity(true);
                      }}
                      onPointerDown={(e) => e.stopPropagation()}
                      title={t('dynamic-island:notchHub.editCityHint')}
                      className="inline-flex min-w-0 items-center gap-0.5 truncate text-[10px] text-white/65 transition hover:text-white"
                    >
                      <MapPin className="h-2.5 w-2.5 shrink-0 text-sky-300/80" />
                      <span className="truncate">
                        {weather.status === 'ok' ? weather.data.city : city}
                      </span>
                    </button>
                  )}
                </div>
                <p className="mt-0.5 truncate text-[9.5px] text-white/55">
                  {weather.status === 'ok'
                    ? `${t(`dynamic-island:weather.${kind}`)} · ${weather.data.high}°/${weather.data.low}°`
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
        </div>

        {/* Top-Right: Today's Tasks (incomplete-first + quick add) */}
        <div className="flex flex-col justify-between rounded-[17px] bg-white/[0.065] px-3 py-2 ring-1 ring-white/[0.11]">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                onSelectPage('todolist');
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex items-center gap-1.5 text-[11px] font-semibold text-white/90 transition hover:text-white"
            >
              <span>{t('dynamic-island:utilities.bentoToDo')}</span>
              <span
                className="rounded-full px-1.5 py-0.5 font-tabular text-[9.5px] font-semibold"
                style={
                  remainingCount > 0
                    ? { backgroundColor: activeTone.softBg, color: activeTone.hex }
                    : { backgroundColor: 'rgba(255,255,255,0.11)', color: 'rgba(255,255,255,0.72)' }
                }
              >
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
              className="flex h-5 w-5 items-center justify-center rounded-full bg-white/12 text-white/80 transition hover:bg-white/25 hover:text-white"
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
          ) : prioritizedTodos.length === 0 ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                setAddingTodo(true);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-white/12 text-[10.5px] text-white/50 transition hover:border-white/25 hover:text-white/80"
            >
              {t('dynamic-island:notchHub.emptyTasks')}
            </button>
          ) : (
            <div className="space-y-1 overflow-hidden">
              {prioritizedTodos.map((todo) => (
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

        {/* Bottom-Left: System Pulse (CPU, RAM, Network & Power) */}
        <div className="flex flex-col justify-between rounded-[17px] bg-white/[0.065] px-3 py-2 ring-1 ring-white/[0.11]">
          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                onSelectPage('system');
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-white/90 transition hover:text-white"
            >
              <Cpu className="h-3 w-3 text-white/65" />
              <span>{t('dynamic-island:notchHub.systemPulse')}</span>
            </button>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onActivity();
                  onSelectPage('quick');
                }}
                onPointerDown={(e) => e.stopPropagation()}
                title={telemetry.network_label || t('dynamic-island:notchHub.offline')}
                className="inline-flex max-w-[82px] items-center gap-1 rounded-full bg-white/[0.08] px-1.5 py-0.5 text-[9.5px] text-white/75 transition hover:bg-white/[0.16] hover:text-white"
              >
                {telemetry.network_connected ? (
                  <Wifi className="h-2.5 w-2.5 shrink-0 text-sky-300" />
                ) : (
                  <WifiOff className="h-2.5 w-2.5 shrink-0 text-white/45" />
                )}
                <span className="truncate">
                  {telemetry.network_connected
                    ? telemetry.network_label || 'Online'
                    : t('dynamic-island:notchHub.offline')}
                </span>
              </button>

              <span className="inline-flex items-center gap-0.5 font-tabular text-[9.5px] font-medium text-white/75">
                {batteryPct !== null ? (
                  <>
                    {telemetry.on_ac_power ? (
                      <Zap className="h-2.5 w-2.5 text-emerald-300" />
                    ) : (
                      <Laptop className="h-2.5 w-2.5 text-white/60" />
                    )}
                    {batteryPct}%
                  </>
                ) : (
                  <Plug className="h-2.5 w-2.5 text-emerald-300/85" />
                )}
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            <div>
              <div className="mb-0.5 flex items-center justify-between text-[9.5px]">
                <span className="font-medium text-white/60">CPU</span>
                <span className="font-tabular font-semibold text-white/90">{cpuPct}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/12">
                <div
                  className="h-full rounded-full transition-[width] duration-300"
                  style={{
                    width: `${cpuPct}%`,
                    backgroundColor: metricBarColor(cpuPct, activeTone.hex),
                  }}
                />
              </div>
            </div>

            <div>
              <div className="mb-0.5 flex items-center justify-between text-[9.5px]">
                <span className="font-medium text-white/60">RAM</span>
                <span className="font-tabular font-semibold text-white/90">{ramPct}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/12">
                <div
                  className="h-full rounded-full transition-[width] duration-300"
                  style={{
                    width: `${ramPct}%`,
                    backgroundColor: metricBarColor(ramPct, '#38BDF8'),
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Bottom-Right: Activity & Quick Recall (Notifications + Clipboard + Focus Timer) */}
        <div className="flex flex-col justify-between rounded-[17px] bg-white/[0.065] px-3 py-2 ring-1 ring-white/[0.11]">
          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                onSelectPage('notifications');
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex items-center gap-1.5 text-[11px] font-semibold text-white/90 transition hover:text-white"
            >
              <span>{t('dynamic-island:notchHub.activityHub')}</span>
              {unreadCount > 0 && (
                <span
                  className="rounded-full px-1.5 py-0.5 font-tabular text-[9px] font-semibold"
                  style={{ backgroundColor: activeTone.hex, color: activeTone.textColor }}
                >
                  {t('dynamic-island:notchHub.unreadCount', { count: unreadCount })}
                </span>
              )}
            </button>

            {/* Live Focus Timer quick pill */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onActivity();
                  toggleTimer();
                }}
                onPointerDown={(e) => e.stopPropagation()}
                title={t('dynamic-island:utilities.timer')}
                className="inline-flex items-center gap-1 rounded-full bg-white/[0.09] px-1.5 py-0.5 font-tabular text-[9.5px] font-medium text-white/85 transition hover:bg-white/[0.18]"
              >
                {timerRunning ? (
                  <Pause className="h-2.5 w-2.5 text-amber-300" />
                ) : hasActiveCountdown ? (
                  <Play className="h-2.5 w-2.5 text-emerald-300" />
                ) : (
                  <TimerIcon className="h-2.5 w-2.5 text-white/65" />
                )}
                <span>
                  {hasActiveCountdown
                    ? formatTimerMs(timerRemainingMs)
                    : t('dynamic-island:notchHub.focusTimer', { mins: timerPresetMin })}
                </span>
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            {/* Latest Notification row */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                onSelectPage('notifications');
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex w-full items-center justify-between gap-1.5 rounded-xl bg-white/[0.06] px-2 py-1 text-left transition hover:bg-white/[0.12]"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <Bell
                  className="h-3 w-3 shrink-0"
                  style={{ color: unreadCount > 0 ? activeTone.hex : 'rgba(255,255,255,0.55)' }}
                />
                <span className="truncate text-[10px] text-white/85">
                  {latestNotif
                    ? `${latestNotif.application.name}: ${latestNotif.title ?? latestNotif.body ?? ''}`.replace(/:\s*$/, '')
                    : t('dynamic-island:notchHub.noNewNotifications')}
                </span>
              </div>
              <ChevronRight className="h-3 w-3 shrink-0 text-white/40" />
            </button>

            {/* Latest Clipboard quick-copy row */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleCopyLatestClip();
                }}
                onPointerDown={(e) => e.stopPropagation()}
                className="flex min-w-0 flex-1 items-center gap-1.5 rounded-xl bg-white/[0.06] px-2 py-1 text-left transition hover:bg-white/[0.12]"
              >
                {copiedId && latestClip && copiedId === latestClip.id ? (
                  <Check className="h-3 w-3 shrink-0 text-emerald-300" />
                ) : (
                  <Clipboard className="h-3 w-3 shrink-0 text-white/55" />
                )}
                <span className="truncate text-[10px] text-white/80">
                  {copiedId && latestClip && copiedId === latestClip.id
                    ? t('dynamic-island:notchHub.copiedFeedback')
                    : latestClip
                    ? latestClip.title
                    : t('dynamic-island:notchHub.emptyClipboard')}
                </span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onActivity();
                  onSelectPage('clipboard');
                }}
                onPointerDown={(e) => e.stopPropagation()}
                aria-label={t('dynamic-island:utilities.clipboard')}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-white/55 transition hover:bg-white/[0.14] hover:text-white"
              >
                <ChevronRight className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
