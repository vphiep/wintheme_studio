import { create } from 'zustand';
import { listen } from '@tauri-apps/api/event';
import { isTauriRuntime, tauriClient } from '../../../services/tauriClient';
import { collectDueTodoNotifications } from './todoReminderHelpers';
import { useNotchTodoStore } from './useNotchTodos';
import { classifyClipboardText, type ClipboardCategory } from './notchUtilsMath';
import {
  POMODORO_START,
  nextPomodoroPhase,
  normalizePomodoro,
  pomodoroMinutes,
  type PomodoroState,
} from './pomodoro';

/**
 * Long-lived notch utility state shared by every view of the island webview.
 *
 * Previously the timer, stopwatch and clipboard history lived inside the Utilities / Clipboard
 * views, so switching tabs unmounted them (timer silently stopped, nothing was recorded while
 * the view was closed). These stores live for the whole webview and persist to localStorage.
 */

// ---------------------------------------------------------------------------------------------
// Clipboard history (filled automatically from the backend `clipboard:changed` watcher)
// ---------------------------------------------------------------------------------------------

export interface ClipboardHistoryItem {
  id: string;
  category: Exclude<ClipboardCategory, 'all'>;
  title: string;
  preview: string;
  content: string;
  meta: string;
  createdAt: number;
  fileCount?: number;
  imageDataUrl?: string;
  imagePath?: string;
  imageWidth?: number;
  imageHeight?: number;
}

interface ClipboardEntryPayload {
  kind: 'text' | 'files' | 'image';
  text: string;
  files: string[];
  image_data_url?: string;
  image_path?: string;
  image_width?: number;
  image_height?: number;
}

const CLIPBOARD_KEY = 'wintheme.notch.clipboard.v2';
const MAX_CLIPBOARD_ITEMS = 30;

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|heic|svg)$/i;

function entryToItem(entry: ClipboardEntryPayload): ClipboardHistoryItem | null {
  const now = Date.now();
  if (entry.kind === 'image' && entry.image_data_url) {
    const dims =
      entry.image_width && entry.image_height
        ? `${entry.image_width}×${entry.image_height}`
        : 'PNG';
    return {
      id: `cb-${now}`,
      category: 'image',
      title: `Screenshot ${dims}`,
      preview: dims,
      content: entry.text || `img:${now}:${dims}`,
      meta: `${dims} px · PNG`,
      createdAt: now,
      imageDataUrl: entry.image_data_url,
      imagePath: entry.image_path,
      imageWidth: entry.image_width,
      imageHeight: entry.image_height,
    };
  }
  if (entry.kind === 'files' && entry.files.length > 0) {
    const first = entry.files[0];
    const allImages = entry.files.every((f) => IMAGE_EXT.test(f));
    return {
      id: `cb-${now}`,
      category: allImages ? 'image' : 'file',
      title: entry.files.length > 1 ? `${entry.files.length} files` : baseName(first),
      preview: entry.files.map(baseName).join(', '),
      content: entry.files.join('\n'),
      meta: entry.files.length > 1 ? baseName(first.replace(/[\\/][^\\/]+$/, '')) : 'File',
      createdAt: now,
      fileCount: entry.files.length,
    };
  }
  const clean = entry.text.trim();
  if (!clean) return null;
  const category = classifyClipboardText(clean);
  const firstLine = clean.split(/\r?\n/)[0];
  return {
    id: `cb-${now}`,
    category,
    title: firstLine.length > 40 ? `${firstLine.slice(0, 40)}…` : firstLine,
    preview: clean.slice(0, 240),
    content: clean,
    meta: category === 'link' ? 'URL' : `${clean.length} chars`,
    createdAt: now,
  };
}

function loadClipboard(): ClipboardHistoryItem[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(CLIPBOARD_KEY) ?? '[]');
    return Array.isArray(parsed) ? (parsed as ClipboardHistoryItem[]) : [];
  } catch {
    return [];
  }
}

interface ClipboardState {
  items: ClipboardHistoryItem[];
  push: (entry: ClipboardEntryPayload) => void;
  remove: (id: string) => void;
  clear: () => void;
}

export const useClipboardHistory = create<ClipboardState>((set, get) => {
  const persist = (items: ClipboardHistoryItem[]) => {
    try {
      window.localStorage.setItem(CLIPBOARD_KEY, JSON.stringify(items));
    } catch {
      // Quota: keep in memory only.
    }
  };
  return {
    items: loadClipboard(),
    push: (entry) => {
      const item = entryToItem(entry);
      if (!item) return;
      const rest = get().items.filter((p) => p.content !== item.content);
      const items = [item, ...rest].slice(0, MAX_CLIPBOARD_ITEMS);
      persist(items);
      set({ items });
    },
    remove: (id) => {
      const items = get().items.filter((p) => p.id !== id);
      persist(items);
      set({ items });
    },
    clear: () => {
      persist([]);
      set({ items: [] });
    },
  };
});

// Other webviews (e.g. Studio preview) write the same key; keep in sync.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === CLIPBOARD_KEY) useClipboardHistory.setState({ items: loadClipboard() });
  });
}

/** Pull the current clipboard once (manual "sync" button / first open). */
export async function captureClipboardNow() {
  const entry = await tauriClient.readClipboardEntry().catch(() => null);
  if (entry) useClipboardHistory.getState().push(entry);
}

// ---------------------------------------------------------------------------------------------
// Timer & stopwatch (timestamp based → keep running while views are closed)
// ---------------------------------------------------------------------------------------------

const TIMER_KEY = 'wintheme.notch.timer.v1';

interface TimerSnapshot {
  presetMin: number;
  /** epoch ms when the running timer ends; null when paused/idle */
  endsAt: number | null;
  /** remaining ms while paused */
  pausedRemainingMs: number;
  stopwatchStartedAt: number | null;
  stopwatchAccumulatedMs: number;
  /** How the last countdown ended (COMPLETED / CANCELLED status); cleared when a new one starts. */
  outcome: 'completed' | 'cancelled' | null;
  outcomeAt: number | null;
  /** Pomodoro phase the countdown is running for; null for a plain timer. */
  pomodoro: PomodoroState | null;
}

const DEFAULT_TIMER: TimerSnapshot = {
  presetMin: 5,
  endsAt: null,
  pausedRemainingMs: 5 * 60_000,
  stopwatchStartedAt: null,
  stopwatchAccumulatedMs: 0,
  outcome: null,
  outcomeAt: null,
  pomodoro: null,
};

function loadTimer(): TimerSnapshot {
  try {
    const t = { ...DEFAULT_TIMER, ...(JSON.parse(window.localStorage.getItem(TIMER_KEY) ?? '{}') as Partial<TimerSnapshot>) };
    t.pomodoro = normalizePomodoro(t.pomodoro);
    // A timer that expired while the app was closed is finished (recorded, not silently reset).
    // A Pomodoro cycle does not carry on unattended across a restart.
    if (t.endsAt !== null && t.endsAt <= Date.now()) {
      t.outcome = 'completed';
      t.outcomeAt = t.endsAt;
      t.endsAt = null;
      t.pausedRemainingMs = t.presetMin * 60_000;
      t.pomodoro = null;
    }
    return t;
  } catch {
    return DEFAULT_TIMER;
  }
}

interface TimerState extends TimerSnapshot {
  stepPreset: (deltaMin: number) => void;
  toggleTimer: () => void;
  resetTimer: () => void;
  finishTimer: () => void;
  /** Clears the COMPLETED / CANCELLED indicator. */
  acknowledgeTimer: () => void;
  toggleStopwatch: () => void;
  resetStopwatch: () => void;
  /** Starts a Pomodoro cycle at focus round 1 (replaces any countdown). */
  startPomodoro: () => void;
  /** Moves a running Pomodoro to its next phase; returns that phase, or null when the cycle ended. */
  advancePomodoro: () => PomodoroState | null;
}

export const useNotchTimers = create<TimerState>((set, get) => {
  const commit = (patch: Partial<TimerSnapshot>) => {
    set(patch);
    const s = get();
    const snap: TimerSnapshot = {
      presetMin: s.presetMin,
      endsAt: s.endsAt,
      pausedRemainingMs: s.pausedRemainingMs,
      stopwatchStartedAt: s.stopwatchStartedAt,
      stopwatchAccumulatedMs: s.stopwatchAccumulatedMs,
      outcome: s.outcome,
      outcomeAt: s.outcomeAt,
      pomodoro: s.pomodoro,
    };
    try {
      window.localStorage.setItem(TIMER_KEY, JSON.stringify(snap));
    } catch {
      // ignore
    }
  };
  return {
    ...loadTimer(),
    stepPreset: (deltaMin) => {
      const s = get();
      const presetMin = Math.max(1, Math.min(120, s.presetMin + deltaMin));
      commit(
        s.endsAt === null
          ? { presetMin, pausedRemainingMs: presetMin * 60_000, outcome: null, outcomeAt: null }
          : { presetMin }
      );
    },
    toggleTimer: () => {
      const s = get();
      if (s.endsAt !== null) {
        commit({ endsAt: null, pausedRemainingMs: Math.max(0, s.endsAt - Date.now()) });
      } else {
        const remaining = s.pausedRemainingMs > 0 ? s.pausedRemainingMs : s.presetMin * 60_000;
        commit({ endsAt: Date.now() + remaining, pausedRemainingMs: remaining, outcome: null, outcomeAt: null });
      }
    },
    resetTimer: () => {
      const s = get();
      const full = s.presetMin * 60_000;
      // Resetting a running / part-run countdown cancels it; resetting an idle one is a no-op.
      const wasActive = s.endsAt !== null || (s.pausedRemainingMs > 0 && s.pausedRemainingMs < full);
      commit({
        endsAt: null,
        pausedRemainingMs: full,
        outcome: wasActive ? 'cancelled' : null,
        outcomeAt: wasActive ? Date.now() : null,
        pomodoro: null,
      });
    },
    finishTimer: () =>
      commit({ endsAt: null, pausedRemainingMs: 0, outcome: 'completed', outcomeAt: Date.now(), pomodoro: null }),
    acknowledgeTimer: () => {
      const s = get();
      commit({
        outcome: null,
        outcomeAt: null,
        pausedRemainingMs: s.endsAt === null && s.pausedRemainingMs === 0 ? s.presetMin * 60_000 : s.pausedRemainingMs,
      });
    },
    toggleStopwatch: () => {
      const s = get();
      if (s.stopwatchStartedAt !== null) {
        commit({
          stopwatchStartedAt: null,
          stopwatchAccumulatedMs: s.stopwatchAccumulatedMs + (Date.now() - s.stopwatchStartedAt),
        });
      } else {
        commit({ stopwatchStartedAt: Date.now() });
      }
    },
    resetStopwatch: () => commit({ stopwatchStartedAt: null, stopwatchAccumulatedMs: 0 }),
    startPomodoro: () => {
      const presetMin = pomodoroMinutes(POMODORO_START.phase);
      commit({
        presetMin,
        endsAt: Date.now() + presetMin * 60_000,
        pausedRemainingMs: presetMin * 60_000,
        outcome: null,
        outcomeAt: null,
        pomodoro: POMODORO_START,
      });
    },
    advancePomodoro: () => {
      const current = get().pomodoro;
      const next = current ? nextPomodoroPhase(current) : null;
      if (!next) return null;
      const presetMin = pomodoroMinutes(next.phase);
      commit({
        presetMin,
        endsAt: Date.now() + presetMin * 60_000,
        pausedRemainingMs: presetMin * 60_000,
        outcome: null,
        outcomeAt: null,
        pomodoro: next,
      });
      return next;
    },
  };
});

export const timerRemainingMs = (s: TimerSnapshot, now = Date.now()) =>
  s.endsAt !== null ? Math.max(0, s.endsAt - now) : s.pausedRemainingMs;
export const stopwatchElapsedMs = (s: TimerSnapshot, now = Date.now()) =>
  s.stopwatchAccumulatedMs + (s.stopwatchStartedAt !== null ? now - s.stopwatchStartedAt : 0);

// ---------------------------------------------------------------------------------------------
// Sleep schedule (bedtime reminder + wake alarm)
// ---------------------------------------------------------------------------------------------

export const SLEEP_KEY = 'wintheme.notch.sleep.v1';

export interface SleepSchedule {
  bedtimeMinutes: number;
  wakeMinutes: number;
  enabled: boolean;
}

const DEFAULT_SLEEP: SleepSchedule = { bedtimeMinutes: 23 * 60 + 15, wakeMinutes: 7 * 60 + 30, enabled: false };

function loadSleep(): SleepSchedule {
  try {
    return { ...DEFAULT_SLEEP, ...(JSON.parse(window.localStorage.getItem(SLEEP_KEY) ?? '{}') as Partial<SleepSchedule>) };
  } catch {
    return DEFAULT_SLEEP;
  }
}

interface SleepState {
  sleep: SleepSchedule;
  setSleep: (next: SleepSchedule | ((prev: SleepSchedule) => SleepSchedule)) => void;
}

export const useSleepSchedule = create<SleepState>((set, get) => ({
  sleep: loadSleep(),
  setSleep: (next) => {
    const value = typeof next === 'function' ? next(get().sleep) : next;
    try {
      window.localStorage.setItem(SLEEP_KEY, JSON.stringify(value));
    } catch {
      // ignore
    }
    set({ sleep: value });
  },
}));

// ---------------------------------------------------------------------------------------------
// Background services (started once per island webview)
// ---------------------------------------------------------------------------------------------

export interface NotchAlarmTexts {
  timerTitle: string;
  timerBody: string;
  /** Pomodoro phase change: title and body for the phase that starts now. */
  pomodoroStarted: (next: PomodoroState) => { title: string; body: string };
  pomodoroCycleDone: { title: string; body: string };
  bedtimeTitle: string;
  bedtimeBody: string;
  wakeTitle: string;
  wakeBody: string;
  todoDueBody: (time: string) => string;
}

let servicesStarted = false;

/** Completion behaviour from `config.timer_activity` (set by the overlay). */
const timerCompletionPrefs = { chime: true, notification: true };
export function setTimerCompletionPrefs(prefs: { chime: boolean; notification: boolean }) {
  timerCompletionPrefs.chime = prefs.chime;
  timerCompletionPrefs.notification = prefs.notification;
}

const timerCompletionListeners = new Set<() => void>();
/** Called once per countdown completion (from the single background checker). */
export function onTimerCompleted(fn: () => void): () => void {
  timerCompletionListeners.add(fn);
  return () => timerCompletionListeners.delete(fn);
}

/**
 * Starts the clipboard listener and the timer / sleep alarm checker. Idempotent.
 * `getTexts` is read lazily so alarms use the current language.
 */
export function startNotchServices(getTexts: () => NotchAlarmTexts, chime: (freq?: number) => void) {
  if (servicesStarted || typeof window === 'undefined') return;
  servicesStarted = true;

  if (isTauriRuntime()) {
    void listen<ClipboardEntryPayload>('clipboard:changed', (ev) => {
      useClipboardHistory.getState().push(ev.payload);
    });
  }

  const firedKey = 'wintheme.notch.sleepFired.v1';
  const todoFiredKey = 'wintheme.notch.todoFired.v1';
  const notify = (title: string, body: string) =>
    void tauriClient.pushIslandNotification(title, body).catch(() => undefined);

  window.setInterval(() => {
    const now = Date.now();

    // Countdown timer completion.
    const timer = useNotchTimers.getState();
    if (timer.endsAt !== null && timer.endsAt <= now) {
      // A Pomodoro moves straight on to its next phase; the cycle's end finishes like a timer.
      const next = timer.pomodoro ? timer.advancePomodoro() : null;
      const cycleDone = timer.pomodoro !== null && next === null;
      if (!next) timer.finishTimer();
      if (timerCompletionPrefs.chime) {
        chime(next?.phase === 'focus' ? 660 : 784);
      }
      if (timerCompletionPrefs.notification) {
        const texts = getTexts();
        const message = next
          ? texts.pomodoroStarted(next)
          : cycleDone
            ? texts.pomodoroCycleDone
            : { title: texts.timerTitle, body: texts.timerBody };
        notify(message.title, message.body);
      }
      for (const fn of [...timerCompletionListeners]) fn();
    }

    // Scheduled todo reminders (runs regardless of Sleep Schedule toggle).
    const todos = useNotchTodoStore.getState().todos;
    if (todos.length > 0) {
      let todoFired: Record<string, string> = {};
      try {
        todoFired = JSON.parse(window.localStorage.getItem(todoFiredKey) ?? '{}');
        if (!todoFired || typeof todoFired !== 'object') todoFired = {};
      } catch {
        todoFired = {};
      }
      const { due, nextFired, changed } = collectDueTodoNotifications(todos, now, todoFired);
      if (changed) {
        try {
          window.localStorage.setItem(todoFiredKey, JSON.stringify(nextFired));
        } catch {
          // Ignore quota errors
        }
      }
      if (due.length > 0) {
        const texts = getTexts();
        for (const alert of due) {
          notify(alert.todo.title, texts.todoDueBody(alert.formattedTime));
        }
      }
    }

    // Bedtime reminder & wake alarm (once per day each).
    const { sleep } = useSleepSchedule.getState();
    if (!sleep.enabled) return;
    const d = new Date(now);
    const minuteOfDay = d.getHours() * 60 + d.getMinutes();
    const dayKey = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    let fired: Record<string, string> = {};
    try {
      fired = JSON.parse(window.localStorage.getItem(firedKey) ?? '{}');
    } catch {
      fired = {};
    }
    const fire = (kind: 'bed' | 'wake') => {
      fired[kind] = dayKey;
      window.localStorage.setItem(firedKey, JSON.stringify(fired));
      const texts = getTexts();
      if (kind === 'bed') notify(texts.bedtimeTitle, texts.bedtimeBody);
      else {
        chime(660);
        window.setTimeout(() => chime(880), 600);
        notify(texts.wakeTitle, texts.wakeBody);
      }
    };
    if (minuteOfDay === sleep.bedtimeMinutes && fired.bed !== dayKey) fire('bed');
    if (minuteOfDay === sleep.wakeMinutes && fired.wake !== dayKey) fire('wake');
  }, 1000);
}
