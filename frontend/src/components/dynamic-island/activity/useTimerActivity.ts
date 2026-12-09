import { useEffect, useMemo, useReducer, useState } from 'react';
import { useNotchTimers } from '../notch/notchStores';
import {
  CANCELLED_HOLD_MS,
  resolveTimerActivity,
  type TimerActivity,
  type TimerServiceStatus,
} from './islandActivityCoordinator';

/**
 * Coarse timer activity (kind + status) for layout / priority decisions. Re-renders only when
 * the status changes: on store updates and at the next status boundary (deadline, hold end) —
 * NOT every second. The digits are rendered by leaf components with their own ticker.
 */
export function useTimerActivityStatus(
  completionHoldMs: number
): { kind: TimerActivity['kind']; status: TimerServiceStatus } | null {
  const timers = useNotchTimers();
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const act = resolveTimerActivity(timers, Date.now(), completionHoldMs);

  useEffect(() => {
    let at: number | null = null;
    if (timers.endsAt !== null) at = timers.endsAt;
    else if (timers.outcome && timers.outcomeAt != null) {
      at = timers.outcomeAt + (timers.outcome === 'completed' ? completionHoldMs : CANCELLED_HOLD_MS);
    }
    if (at === null) return;
    const delay = at - Date.now();
    if (delay < -1000) return; // boundary already passed and rendered
    const id = window.setTimeout(bump, Math.max(0, delay) + 30);
    return () => window.clearTimeout(id);
  }, [timers.endsAt, timers.outcome, timers.outcomeAt, completionHoldMs]);

  const kind = act?.kind ?? null;
  const status = act?.status ?? null;
  return useMemo(() => (kind && status ? { kind, status } : null), [kind, status]);
}

/** Full live timer activity for leaf components; ticks on second boundaries while running. */
export function useLiveTimerActivity(completionHoldMs: number): TimerActivity | null {
  const timers = useNotchTimers();
  const [now, setNow] = useState(() => Date.now());
  const running = timers.endsAt !== null || timers.stopwatchStartedAt !== null;
  useEffect(() => {
    if (!running) {
      setNow(Date.now());
      return;
    }
    let id = 0;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      id = window.setTimeout(tick, 1000 - (t % 1000) + 5); // align to the wall-clock second
    };
    tick();
    return () => window.clearTimeout(id);
  }, [running, timers.endsAt, timers.stopwatchStartedAt]);
  void now; // state only drives re-renders; always read the real clock
  return resolveTimerActivity(timers, Date.now(), completionHoldMs);
}
