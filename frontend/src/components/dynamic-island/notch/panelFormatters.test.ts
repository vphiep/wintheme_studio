import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterAndSortProcesses,
  formatDurationCompact,
  formatScreenTimeDayTitle,
  formatThroughputBps,
} from './panelFormatters.ts';
import type { SystemProcessEntry } from '../../../types/liquidGlass.ts';

test('formatThroughputBps scales cleanly across B/s, KB/s, MB/s, GB/s', () => {
  assert.equal(formatThroughputBps(0), '0 KB/s');
  assert.equal(formatThroughputBps(512), '512 B/s');
  assert.equal(formatThroughputBps(424 * 1024), '424 KB/s');
  assert.equal(formatThroughputBps(2.5 * 1024 * 1024), '2.5 MB/s');
  assert.equal(formatThroughputBps(1.5 * 1024 * 1024 * 1024), '1.5 GB/s');
});

test('formatDurationCompact matches screen time formatting', () => {
  assert.equal(formatDurationCompact(0), '0 min');
  assert.equal(formatDurationCompact(25), '< 1 min');
  assert.equal(formatDurationCompact(55 * 60), '55 min');
  assert.equal(formatDurationCompact(2 * 3600), '2 h');
  assert.equal(formatDurationCompact(2 * 3600 + 49 * 60), '2 h 49 min');
});

test('filterAndSortProcesses filters case-insensitively and sorts by CPU or Memory', () => {
  const rows: SystemProcessEntry[] = [
    { key: 'a.exe', name: 'Antigravity', exe_path: null, icon_uri: null, pids: [1], cpu_percent: 7.6, memory_mb: 572, is_admin_or_protected: false },
    { key: 'b.exe', name: 'Brave Browser', exe_path: null, icon_uri: null, pids: [2], cpu_percent: 2.1, memory_mb: 1400, is_admin_or_protected: false },
    { key: 'c.exe', name: 'dwm', exe_path: null, icon_uri: null, pids: [3], cpu_percent: 2.8, memory_mb: 51, is_admin_or_protected: true },
  ];

  const byCpu = filterAndSortProcesses(rows, '', 'cpu');
  assert.deepEqual(byCpu.map((r) => r.name), ['Antigravity', 'dwm', 'Brave Browser']);

  const byMem = filterAndSortProcesses(rows, '', 'memory');
  assert.deepEqual(byMem.map((r) => r.name), ['Brave Browser', 'Antigravity', 'dwm']);

  const filtered = filterAndSortProcesses(rows, 'brave', 'cpu');
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].name, 'Brave Browser');
});

test('formatScreenTimeDayTitle formats Sunday 2026-12-13 cleanly', () => {
  assert.equal(formatScreenTimeDayTitle('2026-12-13', 'vi-VN'), 'Chủ Nhật 13 Tháng Mười Hai');
  assert.match(formatScreenTimeDayTitle('2026-12-13', 'en-US'), /Sunday.*December.*13/);
});
