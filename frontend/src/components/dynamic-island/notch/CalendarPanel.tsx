import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useI18n } from '../../../localization';

interface CalendarPanelProps {
  accentHex: string;
  onActivity: () => void;
}

/** Compact month calendar for the island hub (NotchNook-style). Week starts on Monday. */
export function CalendarPanel({ accentHex, onActivity }: CalendarPanelProps) {
  const { locale } = useI18n();
  const today = new Date();
  const [cursor, setCursor] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));

  const monthLabel = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(cursor);
  const todayLabel = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(today);

  const weekdays = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
    // 2024-01-01 was a Monday.
    return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2024, 0, 1 + i)));
  }, [locale]);

  const cells = useMemo(() => {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const offset = (first.getDay() + 6) % 7;
    return Array.from({ length: 42 }, (_, i) => new Date(cursor.getFullYear(), cursor.getMonth(), 1 - offset + i));
  }, [cursor]);

  const shift = (months: number) => {
    onActivity();
    setCursor((c) => new Date(c.getFullYear(), c.getMonth() + months, 1));
  };

  const isSameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

  return (
    <div className="flex flex-1 gap-3 py-2">
      <div className="flex w-[34%] flex-col justify-center">
        <p className="text-[10px] uppercase tracking-wider opacity-60">{todayLabel.split(',')[0]}</p>
        <p className="text-4xl font-bold leading-none tabular-nums" style={{ color: accentHex }}>
          {today.getDate()}
        </p>
        <p className="mt-1 text-[11px] capitalize opacity-75">{todayLabel}</p>
      </div>

      <div className="flex-1">
        <div className="mb-1 flex items-center justify-between">
          <button type="button" onClick={() => shift(-1)} className="rounded-full p-0.5 hover:bg-white/15">
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="text-[11px] font-semibold capitalize">{monthLabel}</span>
          <button type="button" onClick={() => shift(1)} className="rounded-full p-0.5 hover:bg-white/15">
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-7 gap-y-0.5 text-center text-[9.5px] tabular-nums">
          {weekdays.map((d, i) => (
            <span key={`w${i}`} className="opacity-50">
              {d}
            </span>
          ))}
          {cells.map((d) => {
            const inMonth = d.getMonth() === cursor.getMonth();
            const isToday = isSameDay(d, today);
            return (
              <span
                key={d.toISOString()}
                className={`mx-auto flex h-[17px] w-[17px] items-center justify-center rounded-full ${
                  inMonth ? '' : 'opacity-30'
                } ${isToday ? 'font-bold text-black' : ''}`}
                style={isToday ? { background: accentHex } : undefined}
              >
                {d.getDate()}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}
