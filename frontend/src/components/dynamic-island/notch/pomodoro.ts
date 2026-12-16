/** Pomodoro: focus / break phases run on the island's countdown timer. */

export type PomodoroPhase = 'focus' | 'short_break' | 'long_break';

export interface PomodoroState {
  phase: PomodoroPhase;
  /** Focus round 1..POMODORO_ROUNDS (a break belongs to the round it follows). */
  round: number;
}

export const POMODORO_ROUNDS = 4;

const PHASE_MINUTES: Record<PomodoroPhase, number> = {
  focus: 25,
  short_break: 5,
  long_break: 15,
};

export function pomodoroMinutes(phase: PomodoroPhase): number {
  return PHASE_MINUTES[phase];
}

export const POMODORO_START: PomodoroState = { phase: 'focus', round: 1 };

/** The phase after `current` ends; `null` once the long break closes the cycle. */
export function nextPomodoroPhase(current: PomodoroState): PomodoroState | null {
  if (current.phase === 'focus') {
    return current.round >= POMODORO_ROUNDS
      ? { phase: 'long_break', round: current.round }
      : { phase: 'short_break', round: current.round };
  }
  if (current.phase === 'short_break') return { phase: 'focus', round: current.round + 1 };
  return null;
}

/** Accepts only a well-formed persisted value. */
export function normalizePomodoro(value: unknown): PomodoroState | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<PomodoroState>;
  if (v.phase !== 'focus' && v.phase !== 'short_break' && v.phase !== 'long_break') return null;
  const round = Number(v.round);
  if (!Number.isInteger(round) || round < 1 || round > POMODORO_ROUNDS) return null;
  return { phase: v.phase, round };
}
