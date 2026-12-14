import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectDueTodoNotifications,
  parseTodoDueMinutes,
} from './todoReminderHelpers.ts';

test('parseTodoDueMinutes handles 24h, ranges, compact h notation, and 12h AM/PM strings', () => {
  assert.equal(parseTodoDueMinutes('18:00'), 18 * 60);
  assert.equal(parseTodoDueMinutes('8:05'), 8 * 60 + 5);
  assert.equal(parseTodoDueMinutes('09:30-10:45'), 9 * 60 + 30);
  assert.equal(parseTodoDueMinutes('23h15'), 23 * 60 + 15);
  assert.equal(parseTodoDueMinutes('7h'), 7 * 60);
  assert.equal(parseTodoDueMinutes('6:30 PM'), 18 * 60 + 30);
  assert.equal(parseTodoDueMinutes('12:00 AM'), 0);
  assert.equal(parseTodoDueMinutes('12:00 PM'), 12 * 60);
  assert.equal(parseTodoDueMinutes('Anytime'), null);
  assert.equal(parseTodoDueMinutes('Today'), null);
  assert.equal(parseTodoDueMinutes('25:00'), null);
});

test('collectDueTodoNotifications fires once at matching local minute, ignores completed/untimed, and prunes stale days', () => {
  const nowMs = new Date(2026, 11, 14, 18, 30, 12).getTime();
  const todos = [
    { id: 't1', title: 'Standup', timeRange: '18:30', completed: false },
    { id: 't2', title: 'Done task', timeRange: '18:30', completed: true },
    { id: 't3', title: 'Later', timeRange: '19:00', completed: false },
    { id: 't4', title: 'Anytime', timeRange: 'Anytime', completed: false },
  ];

  const first = collectDueTodoNotifications(todos, nowMs, {
    oldTask: '2026-12-13@500',
  });
  assert.equal(first.due.length, 1);
  assert.equal(first.due[0].todo.id, 't1');
  assert.equal(first.due[0].formattedTime, '18:30');
  assert.equal(first.changed, true);
  assert.equal('oldTask' in first.nextFired, false);

  // Same minute on subsequent 1s ticks must NOT fire again
  const second = collectDueTodoNotifications(todos, nowMs + 15_000, first.nextFired);
  assert.equal(second.due.length, 0);
  assert.equal(second.changed, false);
});
