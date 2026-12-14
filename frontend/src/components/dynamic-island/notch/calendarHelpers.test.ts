import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addReminderToMap,
  buildMondayCalendarGrid,
  formatCalendarMonthYear,
  formatCalendarWeekday,
  getIsoWeekNumber,
  getWeekdayHeaders,
  parseRemindersJson,
  removeReminderFromMap,
  toggleReminderInMap,
  toDateKey,
} from './calendarHelpers.ts';

test('getIsoWeekNumber returns W50 for Sunday 2026-12-13 matching reference layout', () => {
  const dec13 = new Date(2026, 11, 13);
  assert.equal(getIsoWeekNumber(dec13), 50);
  assert.equal(getIsoWeekNumber(new Date(2026, 11, 14)), 51);
});

test('buildMondayCalendarGrid generates 42 Monday-first cells matching Dec 2026 screenshot', () => {
  const dec2026 = new Date(2026, 11, 1);
  const today = new Date(2026, 11, 13);
  const grid = buildMondayCalendarGrid(dec2026, today);

  assert.equal(grid.length, 42);
  // First row starts Monday Nov 30, 2026 and ends Sunday Dec 6, 2026
  assert.equal(grid[0].dateKey, '2026-11-30');
  assert.equal(grid[0].day, 30);
  assert.equal(grid[0].inCurrentMonth, false);

  assert.equal(grid[1].dateKey, '2026-12-01');
  assert.equal(grid[1].inCurrentMonth, true);

  // Sunday Dec 13 is marked today on row 2 col 7 (index 13)
  assert.equal(grid[13].dateKey, '2026-12-13');
  assert.equal(grid[13].isToday, true);

  // Trailing cells into Jan 2027 (ends on Sun Jan 10)
  assert.equal(grid[41].dateKey, '2027-01-10');
  assert.equal(grid[41].inCurrentMonth, false);
});

test('calendar formatting supports both vi-VN and en-US locales cleanly', () => {
  const dec13 = new Date(2026, 11, 13);
  assert.equal(formatCalendarWeekday(dec13, 'vi-VN'), 'Chủ Nhật');
  assert.equal(formatCalendarMonthYear(dec13, 'vi-VN'), 'Tháng Mười Hai 2026');
  assert.deepEqual(getWeekdayHeaders('vi-VN'), ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']);

  assert.equal(formatCalendarWeekday(dec13, 'en-US'), 'Sunday');
  assert.equal(formatCalendarMonthYear(dec13, 'en-US'), 'December 2026');
  assert.deepEqual(getWeekdayHeaders('en-US'), ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']);
  assert.equal(toDateKey(dec13), '2026-12-13');
});

test('reminder helpers safely parse, add, toggle, and remove reminders per date', () => {
  assert.deepEqual(parseRemindersJson(null), {});
  assert.deepEqual(parseRemindersJson('not json'), {});
  assert.deepEqual(
    parseRemindersJson(JSON.stringify({ invalidKey: [], '2026-12-13': [{ id: '1', text: 'Meet team', done: false }] })),
    {
      '2026-12-13': [{ id: '1', dateKey: '2026-12-13', text: 'Meet team', done: false, createdAt: 0 }],
    }
  );

  let map = addReminderToMap({}, '2026-12-13', '   ');
  assert.deepEqual(map, {});

  map = addReminderToMap(map, '2026-12-13', 'Meet Alex', 1000, 'r1');
  assert.equal(map['2026-12-13']?.length, 1);
  assert.equal(map['2026-12-13']?.[0].done, false);

  map = toggleReminderInMap(map, '2026-12-13', 'r1');
  assert.equal(map['2026-12-13']?.[0].done, true);

  map = removeReminderFromMap(map, '2026-12-13', 'r1');
  assert.equal(map['2026-12-13'], undefined);
});
