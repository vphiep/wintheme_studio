import type { SystemProcessEntry } from '../../../types/liquidGlass';

/** Formats bytes/sec cleanly as B/s, KB/s, MB/s, or GB/s matching the System Monitor cards. */
export function formatThroughputBps(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 KB/s';
  if (bps < 1024) return `${Math.round(bps)} B/s`;
  const kb = bps / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB/s`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB/s`;
  const gb = mb / 1024;
  return `${gb.toFixed(1)} GB/s`;
}

/** Formats duration in seconds like "2 h 49 min", "55 min", or "< 1 min". */
export function formatDurationCompact(totalSecs: number): string {
  const secs = Math.max(0, Math.floor(totalSecs));
  if (secs === 0) return '0 min';
  const totalMins = Math.floor(secs / 60);
  if (totalMins === 0) return '< 1 min';
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs === 0) return `${mins} min`;
  if (mins === 0) return `${hrs} h`;
  return `${hrs} h ${mins} min`;
}

/** Filters & sorts process rows by CPU % or Memory MB cleanly without mutating input array. */
export function filterAndSortProcesses(
  processes: readonly SystemProcessEntry[],
  query: string,
  sortBy: 'cpu' | 'memory',
  limit = 20
): SystemProcessEntry[] {
  const q = query.trim().toLowerCase();
  const filtered = q
    ? processes.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.key.toLowerCase().includes(q)
      )
    : [...processes];

  filtered.sort((a, b) => {
    if (sortBy === 'memory') {
      return b.memory_mb - a.memory_mb || b.cpu_percent - a.cpu_percent;
    }
    return b.cpu_percent - a.cpu_percent || b.memory_mb - a.memory_mb;
  });

  return filtered.slice(0, limit);
}

/** Formats ISO date `YYYY-MM-DD` to header style like "Chủ Nhật 13 Tháng Mười Hai" or "Sunday, 13 December". */
export function formatScreenTimeDayTitle(dateKey: string, locale: 'en-US' | 'vi-VN'): string {
  const parts = dateKey.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateKey;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  if (locale === 'vi-VN') {
    const weekdays = [
      'Chủ Nhật',
      'Thứ Hai',
      'Thứ Ba',
      'Thứ Tư',
      'Thứ Năm',
      'Thứ Sáu',
      'Thứ Bảy',
    ];
    const months = [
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
    ];
    return `${weekdays[d.getDay()] ?? ''} ${d.getDate()} ${months[d.getMonth()] ?? ''}`.trim();
  }
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(d);
}
