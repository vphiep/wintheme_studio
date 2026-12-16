import assert from 'node:assert/strict';
import test from 'node:test';
import {
  POMODORO_ROUNDS,
  POMODORO_START,
  nextPomodoroPhase,
  normalizePomodoro,
  pomodoroMinutes,
  type PomodoroState,
} from './pomodoro.ts';

test('a full cycle is 4 focus rounds with short breaks, then a long break', () => {
  const phases: string[] = [];
  let p: PomodoroState | null = POMODORO_START;
  while (p) {
    phases.push(`${p.phase}:${p.round}`);
    p = nextPomodoroPhase(p);
  }
  assert.deepEqual(phases, [
    'focus:1',
    'short_break:1',
    'focus:2',
    'short_break:2',
    'focus:3',
    'short_break:3',
    'focus:4',
    'long_break:4',
  ]);
  assert.equal(POMODORO_ROUNDS, 4);
  assert.deepEqual(
    [pomodoroMinutes('focus'), pomodoroMinutes('short_break'), pomodoroMinutes('long_break')],
    [25, 5, 15],
  );
});

test('persisted state is validated', () => {
  assert.deepEqual(normalizePomodoro({ phase: 'focus', round: 2 }), { phase: 'focus', round: 2 });
  assert.equal(normalizePomodoro({ phase: 'nap', round: 1 }), null);
  assert.equal(normalizePomodoro({ phase: 'focus', round: 9 }), null);
  assert.equal(normalizePomodoro(null), null);
  assert.equal(normalizePomodoro('focus'), null);
});
