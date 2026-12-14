export interface TodoLike {
  id: string;
  title: string;
  timeRange: string;
  completed: boolean;
}

export interface DueTodoAlert {
  todo: TodoLike;
  dueMinutes: number;
  formattedTime: string;
  fireToken: string;
}

/**
 * Parses a todo's `timeRange` string into local minute-of-day (0..1439), or `null` when untimed.
 * Supports `"18:00"`, `"8:30"`, `"18:00-19:00"`, `"18h30"`, `"18h"`, and `"6:30 PM"`.
 */
export function parseTodoDueMinutes(timeRange: string | null | undefined): number | null {
  const raw = (timeRange ?? '').trim();
  if (!raw) return null;

  const lower = raw.toLowerCase();
  if (lower === 'anytime' || lower === 'today') return null;

  // For ranges like "18:00-19:00" or "6:30 PM - 7:30 PM", take the start time.
  const firstSegment = raw.split(/\s*[-–]\s*/)[0]?.trim() ?? '';
  if (!firstSegment) return null;

  // Match 12-hour format ("6:30 PM", "12:05 am", "7 PM")
  const match12 = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i.exec(firstSegment);
  if (match12) {
    const h12 = Number(match12[1]);
    const mins = match12[2] !== undefined ? Number(match12[2]) : 0;
    const meridiem = match12[3].toLowerCase();
    if (h12 < 1 || h12 > 12 || mins < 0 || mins > 59) return null;
    const h24 = (h12 % 12) + (meridiem === 'pm' ? 12 : 0);
    return h24 * 60 + mins;
  }

  // Match 24-hour format ("18:00", "8:05", "18h30", "18h")
  const match24 = /^(\d{1,2})(?:[:hH](\d{2})?)$/.exec(firstSegment);
  if (!match24) return null;
  const h24 = Number(match24[1]);
  const mins = match24[2] !== undefined ? Number(match24[2]) : 0;
  if (h24 < 0 || h24 > 23 || mins < 0 || mins > 59) return null;
  return h24 * 60 + mins;
}

export function formatMinutes24h(minuteOfDay: number): string {
  const clamped = ((Math.floor(minuteOfDay) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Finds uncompleted todos whose scheduled start time matches the current local minute
 * and have not yet fired for the current day+minute token.
 */
export function collectDueTodoNotifications(
  todos: readonly TodoLike[],
  nowMs: number,
  firedByTodoId: Readonly<Record<string, string>>
): { due: DueTodoAlert[]; nextFired: Record<string, string>; changed: boolean } {
  const d = new Date(nowMs);
  const minuteOfDay = d.getHours() * 60 + d.getMinutes();
  const dayKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
  const fireToken = `${dayKey}@${minuteOfDay}`;

  // Prune stale entries from prior days so persisted storage stays bounded.
  const nextFired: Record<string, string> = {};
  let changed = false;
  for (const [id, token] of Object.entries(firedByTodoId)) {
    if (typeof token === 'string' && token.startsWith(`${dayKey}@`)) {
      nextFired[id] = token;
    } else {
      changed = true;
    }
  }

  const due: DueTodoAlert[] = [];
  for (const todo of todos) {
    if (todo.completed) continue;
    const dueMin = parseTodoDueMinutes(todo.timeRange);
    if (dueMin === null || dueMin !== minuteOfDay) continue;
    if (nextFired[todo.id] === fireToken) continue;
    nextFired[todo.id] = fireToken;
    changed = true;
    due.push({
      todo,
      dueMinutes: dueMin,
      formattedTime: formatMinutes24h(dueMin),
      fireToken,
    });
  }

  return { due, nextFired, changed };
}
