import { useEffect, useMemo, useState } from 'react';
import { AppWindow, Trash2 } from 'lucide-react';
import { useI18n } from '../../../localization';
import { tauriClient } from '../../../services/tauriClient';
import type { ScreenTimeReport } from '../../../types/liquidGlass';
import { AppIcon } from './AppIcon';
import { getWeekdayHeaders } from './calendarHelpers';
import { formatDurationCompact, formatScreenTimeDayTitle } from './panelFormatters';
import { getQuickActiveTone, hexWithAlpha } from './quickColor';

export function ScreenTimePanel({
  activeColor,
  onActivity,
}: {
  activeColor?: string;
  onActivity: () => void;
}) {
  const { locale, t } = useI18n();
  const activeTone = getQuickActiveTone(activeColor);
  const [range, setRange] = useState<'today' | 'week'>('today');
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
  const [report, setReport] = useState<ScreenTimeReport>(() => ({
    today_key: new Date().toISOString().slice(0, 10),
    today_total_foreground_secs: 0,
    week_total_foreground_secs: 0,
    days: [],
    week_apps: [],
  }));

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const res = await tauriClient.getScreenTimeReport();
        if (active) setReport(res);
      } catch {
        // Ignore transient failures
      }
    };
    void refresh();
    const id = window.setInterval(refresh, 5000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  const weekdayLabels = getWeekdayHeaders(locale);

  const activeDay = useMemo(() => {
    if (selectedDayKey) {
      const match = report.days.find((d) => d.date_key === selectedDayKey);
      if (match) return match;
    }
    return report.days.find((d) => d.is_today) ?? report.days[report.days.length - 1] ?? null;
  }, [report.days, selectedDayKey]);

  const totalSecs =
    range === 'week'
      ? report.week_total_foreground_secs
      : activeDay?.total_foreground_secs ?? report.today_total_foreground_secs;

  const apps =
    range === 'week' ? report.week_apps : activeDay?.apps ?? [];

  const maxDaySecs = useMemo(
    () => Math.max(1, ...report.days.map((d) => d.total_foreground_secs)),
    [report.days]
  );
  const maxAppSecs = Math.max(1, apps[0]?.foreground_secs ?? 1);

  const handleClear = async () => {
    onActivity();
    await tauriClient.clearScreenTimeData();
    const res = await tauriClient.getScreenTimeReport();
    setReport(res);
    setSelectedDayKey(null);
  };

  const subtitle =
    range === 'week'
      ? t('dynamic-island:screenTime.last7DaysLabel')
      : formatScreenTimeDayTitle(activeDay?.date_key ?? report.today_key, locale);

  return (
    <div
      className="flex h-full w-full items-stretch gap-5 px-5 pb-3.5 pt-1"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      {/* Left column: Today / 7 days toggle + Trash + Total duration + Date + 7-day bar chart */}
      <div className="flex w-[42%] min-w-0 flex-col justify-between">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                setRange('today');
                setSelectedDayKey(null);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className={`rounded-full px-3 py-1 text-[11.5px] font-semibold transition ${
                range === 'today'
                  ? 'bg-glass-active text-fg-primary'
                  : 'text-fg-secondary hover:text-fg-interactive-hover'
              }`}
            >
              {t('dynamic-island:screenTime.today')}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                setRange('week');
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className={`rounded-full px-2.5 py-1 text-[11.5px] font-medium transition ${
                range === 'week'
                  ? 'bg-glass-active text-fg-primary'
                  : 'text-fg-secondary hover:text-fg-interactive-hover'
              }`}
            >
              {t('dynamic-island:screenTime.sevenDays')}
            </button>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void handleClear();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            title={t('dynamic-island:screenTime.clear')}
            aria-label={t('dynamic-island:screenTime.clear')}
            className="rounded-lg p-1.5 text-fg-icon-muted transition hover:bg-glass-hover hover:text-fg-danger"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="my-1">
          <p className="font-tabular text-[26px] font-bold leading-tight tracking-tight text-fg-primary">
            {formatDurationCompact(totalSecs)}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-fg-secondary">{subtitle}</p>
        </div>

        {/* 7-day bar chart */}
        <div className="grid grid-cols-7 items-end gap-1.5 pt-1">
          {weekdayLabels.map((lbl, idx) => {
            const day = report.days[idx];
            const fg = day?.total_foreground_secs ?? 0;
            const ratio = fg > 0 ? Math.max(0.14, fg / maxDaySecs) : 0;
            const barH = fg > 0 ? Math.round(ratio * 56) : 3;
            const isHighlighted =
              range === 'week'
                ? fg > 0
                : day
                  ? day.date_key === activeDay?.date_key
                  : idx === 6;

            return (
              <button
                key={lbl}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onActivity();
                  if (day) {
                    setRange('today');
                    setSelectedDayKey(day.date_key);
                  }
                }}
                onPointerDown={(e) => e.stopPropagation()}
                className="flex flex-col items-center gap-1.5"
              >
                <div className="flex h-[56px] w-full items-end justify-center">
                  <div
                    className="w-[15px] rounded-full transition-all duration-300"
                    style={{
                      height: `${barH}px`,
                      backgroundColor:
                        fg === 0
                          ? 'var(--glass-track-bg)'
                          : isHighlighted
                            ? activeTone.hex
                            : hexWithAlpha(activeTone.hex, 0.42),
                    }}
                  />
                </div>
                <span
                  className={`text-[10px] font-semibold ${
                    isHighlighted && fg > 0
                      ? 'text-fg-primary'
                      : day?.is_today
                        ? 'text-fg-secondary'
                        : 'text-fg-muted'
                  }`}
                >
                  {lbl}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right column: Per-app usage breakdown */}
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {apps.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center">
            <p className="max-w-[210px] text-[11px] leading-relaxed text-fg-muted">
              {t('dynamic-island:screenTime.empty')}
            </p>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {apps.slice(0, 12).map((app) => {
              const barPct = Math.max(4, Math.round((app.foreground_secs / maxAppSecs) * 100));
              const hasBg = app.background_secs >= 60;
              return (
                <li key={app.key} className="flex items-center gap-2.5">
                  <div className="flex h-6 w-6 shrink-0 items-center justify-center">
                    <AppIcon
                      name={app.name}
                      iconUri={app.icon_uri}
                      size={22}
                      className="rounded-md"
                      fallback={<AppWindow className="h-4.5 w-4.5 text-fg-icon-muted" />}
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-[11.5px] font-medium text-fg-primary">
                        {app.name}
                      </span>
                      <span className="shrink-0 font-tabular text-[11px] font-medium text-fg-secondary">
                        {formatDurationCompact(app.foreground_secs)}
                      </span>
                    </div>

                    <div className="mt-1 flex items-center gap-2">
                      <div className="h-[3.5px] flex-1 overflow-hidden rounded-full bg-glass-track">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${barPct}%`,
                            backgroundColor: activeTone.hex,
                          }}
                        />
                      </div>
                      {hasBg && (
                        <span className="shrink-0 font-tabular text-[9.5px] text-fg-muted">
                          +{formatDurationCompact(app.background_secs)}{' '}
                          {t('dynamic-island:screenTime.background')}
                        </span>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
