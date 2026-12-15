import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { useI18n } from '../../../localization';
import {
  addReminderToMap,
  buildMondayCalendarGrid,
  formatCalendarMonthYear,
  formatCalendarWeekday,
  formatSelectedShortDate,
  getIsoWeekNumber,
  getWeekdayHeaders,
  isSameDay,
  loadCalendarReminders,
  removeReminderFromMap,
  saveCalendarReminders,
  toDateKey,
  toggleReminderInMap,
  type CalendarReminder,
} from './calendarHelpers';
import { getQuickActiveTone } from './quickColor';

export function CalendarPanel({
  accentHex: _accentHex,
  activeColor,
  onActivity,
}: {
  accentHex?: string;
  activeColor?: string;
  onActivity: () => void;
}) {
  const { locale, formatTime, t } = useI18n();
  const activeTone = getQuickActiveTone(activeColor);
  const [now, setNow] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState(() => new Date());
  const [viewMonth, setViewMonth] = useState(() => new Date());
  const [remindersMap, setRemindersMap] = useState<Record<string, CalendarReminder[]>>(() =>
    loadCalendarReminders()
  );
  const [draft, setDraft] = useState('');

  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(new Date());
    }, 15_000);
    return () => window.clearInterval(id);
  }, []);

  const updateReminders = (next: Record<string, CalendarReminder[]>) => {
    setRemindersMap(next);
    saveCalendarReminders(next);
  };

  const selectedKey = toDateKey(selectedDate);
  const dayReminders = remindersMap[selectedKey] ?? [];
  const isoWeek = getIsoWeekNumber(selectedDate);
  const isTodaySelected = isSameDay(selectedDate, now);

  const weekdayLabel = formatCalendarWeekday(selectedDate, locale);
  const monthYearLabel = formatCalendarMonthYear(viewMonth, locale);
  const weekdayHeaders = getWeekdayHeaders(locale);
  const cells = useMemo(() => buildMondayCalendarGrid(viewMonth, now), [viewMonth, now]);

  // Match reference compact 12h clock (e.g. "11:06 PM")
  const clockLabel = formatTime(now, {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  const handleAddReminder = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    onActivity();
    updateReminders(addReminderToMap(remindersMap, selectedKey, trimmed));
    setDraft('');
  };

  const shiftMonth = (delta: number) => {
    onActivity();
    setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() + delta, 1));
  };

  const jumpToToday = () => {
    onActivity();
    const fresh = new Date();
    setSelectedDate(fresh);
    setViewMonth(fresh);
  };

  return (
    <div
      className="flex h-full w-full items-stretch gap-5 px-5 pb-3.5 pt-1"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      {/* Left column: Large Day + Weekday / Week / Live Clock + Reminders + Add Reminder Pill */}
      <div className="flex w-[44%] min-w-0 flex-col justify-between">
        <div className="flex items-start gap-3">
          <span className="font-tabular text-[44px] font-semibold leading-[0.94] tracking-tight text-white">
            {selectedDate.getDate()}
          </span>
          <div className="min-w-0 pt-0.5">
            <p
              className="truncate text-[14.5px] font-medium leading-tight"
              style={{ color: activeTone.hex }}
            >
              {weekdayLabel}
            </p>
            <p className="mt-0.5 truncate font-tabular text-[11px] font-medium text-white/55">
              {isTodaySelected
                ? t('dynamic-island:calendar.today')
                : formatSelectedShortDate(selectedDate, locale)}{' '}
              · W{isoWeek}
            </p>
            <p className="mt-0.5 font-tabular text-[12.5px] font-bold leading-tight text-white">
              {clockLabel}
            </p>
          </div>
        </div>

        {/* Selected day's reminder list or calm empty state */}
        <div className="my-2 min-h-0 flex-1 overflow-y-auto pr-1">
          {dayReminders.length === 0 ? (
            <p className="pt-1 text-[11.5px] text-white/50">
              {t('dynamic-island:calendar.emptyDay')}
            </p>
          ) : (
            <ul className="space-y-1">
              {dayReminders.map((rem) => (
                <li
                  key={rem.id}
                  className="group flex items-center gap-1.5 rounded-lg bg-white/[0.06] px-2 py-1 text-[11px] transition hover:bg-white/[0.1]"
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onActivity();
                      updateReminders(toggleReminderInMap(remindersMap, selectedKey, rem.id));
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border transition ${
                      rem.done
                        ? 'border-transparent'
                        : 'border-white/35 hover:border-white/70'
                    }`}
                    style={
                      rem.done
                        ? { backgroundColor: activeTone.hex, color: activeTone.textColor }
                        : undefined
                    }
                    aria-label={rem.text}
                  >
                    {rem.done && <Check className="h-2.5 w-2.5 stroke-[2.5]" />}
                  </button>
                  <span
                    className={`min-w-0 flex-1 truncate ${
                      rem.done ? 'text-white/40 line-through' : 'text-white/90'
                    }`}
                  >
                    {rem.text}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onActivity();
                      updateReminders(removeReminderFromMap(remindersMap, selectedKey, rem.id));
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    aria-label={t('dynamic-island:calendar.removeReminder')}
                    className="shrink-0 rounded p-0.5 text-white/35 opacity-0 transition hover:bg-white/10 hover:text-white/85 group-hover:opacity-100"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Bottom rounded input pill */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            handleAddReminder();
          }}
          className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.09] px-3 py-1.5 transition focus-within:border-white/30 focus-within:bg-white/[0.13]"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" style={{ color: activeTone.hex }} />
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={onActivity}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                (e.currentTarget as HTMLInputElement).blur();
              }
            }}
            placeholder={t('dynamic-island:calendar.reminderPlaceholder')}
            aria-label={t('dynamic-island:calendar.addReminder')}
            className="min-w-0 flex-1 bg-transparent text-[11px] text-white outline-none placeholder:text-white/45"
          />
        </form>
      </div>

      {/* Right column: Month/Year + Arrows & 6-row Monday-first Grid */}
      <div className="flex min-w-0 flex-1 flex-col justify-between">
        <div className="mb-1 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              jumpToToday();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            title={t('dynamic-island:calendar.jumpToToday')}
            className="truncate text-left text-[13px] font-bold tracking-tight text-white transition hover:opacity-80"
          >
            {monthYearLabel}
          </button>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                shiftMonth(-1);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label={t('dynamic-island:calendar.prevMonth')}
              className="rounded-full p-1 text-white/60 transition hover:bg-white/10 hover:text-white"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                shiftMonth(1);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label={t('dynamic-island:calendar.nextMonth')}
              className="rounded-full p-1 text-white/60 transition hover:bg-white/10 hover:text-white"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Monday-first weekday headers */}
        <div className="grid grid-cols-7 text-center text-[10.5px] font-semibold text-white/60">
          {weekdayHeaders.map((wd) => (
            <div key={wd} className="py-0.5">
              {wd}
            </div>
          ))}
        </div>

        {/* Fixed 6x7 date cells */}
        <div className="grid flex-1 grid-cols-7 items-center gap-y-[1px] text-center font-tabular text-[11px]">
          {cells.map((cell) => {
            const selected = isSameDay(cell.date, selectedDate);
            const hasReminder = (remindersMap[cell.dateKey]?.length ?? 0) > 0;
            return (
              <button
                key={cell.dateKey}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onActivity();
                  setSelectedDate(cell.date);
                  if (!cell.inCurrentMonth) {
                    setViewMonth(new Date(cell.date.getFullYear(), cell.date.getMonth(), 1));
                  }
                }}
                onPointerDown={(e) => e.stopPropagation()}
                className={`relative mx-auto flex h-[22px] w-[22px] items-center justify-center rounded-full font-semibold transition ${
                  selected
                    ? 'shadow-sm'
                    : cell.isToday
                      ? 'hover:bg-white/10'
                      : cell.inCurrentMonth
                        ? 'text-white/90 hover:bg-white/12'
                        : 'text-white/30 hover:bg-white/8 hover:text-white/60'
                }`}
                style={
                  selected
                    ? { backgroundColor: activeTone.hex, color: activeTone.textColor }
                    : cell.isToday
                      ? {
                          color: activeTone.hex,
                          boxShadow: `inset 0 0 0 1px ${activeTone.softBorder}`,
                        }
                      : undefined
                }
              >
                {cell.day}
                {hasReminder && (
                  <span
                    className="absolute bottom-[1.5px] left-1/2 h-[2.5px] w-[2.5px] -translate-x-1/2 rounded-full"
                    style={{
                      backgroundColor: selected ? activeTone.textColor : activeTone.hex,
                    }}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
