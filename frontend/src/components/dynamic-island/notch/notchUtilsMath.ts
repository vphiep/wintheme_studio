export type ClipboardCategory = 'all' | 'text' | 'link' | 'image' | 'file' | 'snippet';

export function classifyClipboardText(text: string): Exclude<ClipboardCategory, 'all'> {
  const trimmed = text.trim();
  if (/^https?:\/\/\S+$/i.test(trimmed)) return 'link';
  if (/^[a-z]:\\|^\/[\w.-]+|\.(png|jpe?g|pdf|json|zip|tsx?|rs)$/i.test(trimmed)) {
    return /\.(png|jpe?g|webp|gif)$/i.test(trimmed) ? 'image' : 'file';
  }
  if (trimmed.includes(';') || trimmed.includes('{') || trimmed.includes('=>')) {
    return 'snippet';
  }
  return 'text';
}

export function formatMinutesAsClock(totalMin: number): string {
  const norm = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}

export function computeSleepDurationMinutes(bedtime: number, wake: number): number {
  let diff = wake - bedtime;
  if (diff <= 0) diff += 1440;
  return diff;
}

export function formatStopwatchMs(ms: number): string {
  const safe = Math.max(0, ms);
  const totalSec = Math.floor(safe / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const cs = Math.floor((safe % 1000) / 10);
  return `${mins}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function formatTimerMs(ms: number): string {
  const safe = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
