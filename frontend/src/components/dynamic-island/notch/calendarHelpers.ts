import type { SupportedLocale } from '../../../localization/core/I18nTypes';

export interface CalendarReminder {
  id: string;
  dateKey: string;
  text: string;
  done: boolean;
  createdAt: number;
}

export interface CalendarCell {
  date: Date;
  dateKey: string;
  day: number;
  inCurrentMonth: boolean;
  isToday: boolean;
}

export const CALENDAR_REMINDERS_STORAGE_KEY = 'wintheme.notch.calendarReminders.v1';

const VI_WEEKDAYS = [
  'Chủ Nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
] as const;

const VI_MONTHS = [
  'Tháng Một',
  'Tháng Hai',
  'Tháng Ba',
  'Tháng Tư',
  'Tháng Năm',
  'Tháng Sáu',
  'Tháng Bảy',
  'Tháng Tám',
  'Tháng Chín',
  'Tháng Mười',
  'Tháng Mười Một',
  'Tháng Mười Hai',
] as const;

const VI_SHORT_WEEKDAYS_MON = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;
const EN_SHORT_WEEKDAYS_MON = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;

export function toDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** ISO-8601 week number (Monday = start of week, week 1 contains Jan 4). */
export function getIsoWeekNumber(date: Date): number {
  const target = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil(((target.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

/** Builds a fixed 6-row x 7-column Monday-first calendar grid for viewMonth (month index 0-11). */
export function buildMondayCalendarGrid(viewMonth: Date, today: Date): CalendarCell[] {
  const year = viewMonth.getFullYear();
  const month = viewMonth.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  // Monday-first offset: Sun(0) -> 6, Mon(1) -> 0, Tue(2) -> 1, ...
  const leadingDays = (firstOfMonth.getDay() + 6) % 7;
  const gridStart = new Date(year, month, 1 - leadingDays);

  const cells: CalendarCell[] = [];
  for (let i = 0; i < 42; i++) {
    const cellDate = new Date(
      gridStart.getFullYear(),
      gridStart.getMonth(),
      gridStart.getDate() + i
    );
    cells.push({
      date: cellDate,
      dateKey: toDateKey(cellDate),
      day: cellDate.getDate(),
      inCurrentMonth: cellDate.getMonth() === month && cellDate.getFullYear() === year,
      isToday: isSameDay(cellDate, today),
    });
  }
  return cells;
}

export function getWeekdayHeaders(locale: SupportedLocale): readonly string[] {
  return locale === 'vi-VN' ? VI_SHORT_WEEKDAYS_MON : EN_SHORT_WEEKDAYS_MON;
}

export function formatCalendarWeekday(date: Date, locale: SupportedLocale): string {
  if (locale === 'vi-VN') {
    return VI_WEEKDAYS[date.getDay()] ?? 'Chủ Nhật';
  }
  return new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(date);
}

export function formatCalendarMonthYear(date: Date, locale: SupportedLocale): string {
  if (locale === 'vi-VN') {
    const mName = VI_MONTHS[date.getMonth()] ?? '';
    return `${mName} ${date.getFullYear()}`;
  }
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
  }).format(date);
}

export function formatSelectedShortDate(date: Date, locale: SupportedLocale): string {
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
  }).format(date);
}

export function parseRemindersJson(raw: string | null): Record<string, CalendarReminder[]> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: Record<string, CalendarReminder[]> = {};
    for (const [dateKey, list] of Object.entries(parsed)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !Array.isArray(list)) continue;
      const valid = list.filter(
        (item): item is CalendarReminder =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as CalendarReminder).id === 'string' &&
          typeof (item as CalendarReminder).text === 'string' &&
          (item as CalendarReminder).text.trim().length > 0
      ).map((item) => ({
        id: item.id,
        dateKey,
        text: item.text.trim(),
        done: Boolean(item.done),
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : 0,
      }));
      if (valid.length > 0) clean[dateKey] = valid;
    }
    return clean;
  } catch {
    return {};
  }
}

export function loadCalendarReminders(): Record<string, CalendarReminder[]> {
  if (typeof window === 'undefined') return {};
  try {
    return parseRemindersJson(window.localStorage.getItem(CALENDAR_REMINDERS_STORAGE_KEY));
  } catch {
    return {};
  }
}

export function saveCalendarReminders(map: Record<string, CalendarReminder[]>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CALENDAR_REMINDERS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota/storage failures on restricted contexts
  }
}

export function addReminderToMap(
  map: Record<string, CalendarReminder[]>,
  dateKey: string,
  text: string,
  now = Date.now(),
  id = `rem_${now}_${Math.random().toString(36).slice(2, 7)}`
): Record<string, CalendarReminder[]> {
  const trimmed = text.trim();
  if (!trimmed) return map;
  const existing = map[dateKey] ?? [];
  return {
    ...map,
    [dateKey]: [
      ...existing,
      { id, dateKey, text: trimmed, done: false, createdAt: now },
    ],
  };
}

export function toggleReminderInMap(
  map: Record<string, CalendarReminder[]>,
  dateKey: string,
  id: string
): Record<string, CalendarReminder[]> {
  const list = map[dateKey];
  if (!list) return map;
  return {
    ...map,
    [dateKey]: list.map((item) =>
      item.id === id ? { ...item, done: !item.done } : item
    ),
  };
}

export function removeReminderFromMap(
  map: Record<string, CalendarReminder[]>,
  dateKey: string,
  id: string
): Record<string, CalendarReminder[]> {
  const list = map[dateKey];
  if (!list) return map;
  const next = list.filter((item) => item.id !== id);
  if (next.length === 0) {
    const copy = { ...map };
    delete copy[dateKey];
    return copy;
  }
  return { ...map, [dateKey]: next };
}
