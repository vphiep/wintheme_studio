import type { PlaybackQueueSnapshot, QueueTrack } from '../types/liquidGlass';

const AUDIO_FILE_RE = /\.(mp3|flac|wav|m4a|aac|ogg|opus|wma|aiff|webm|m3u8?)$/i;

export function isQueueSupportedPath(path: string): boolean {
  return AUDIO_FILE_RE.test(path.trim());
}

export function formatTrackDuration(seconds?: number | null): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '--:--';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Resolves the immediate upcoming track (`next_in_queue` always takes priority over context). */
export function resolveNextUpTrack(queue: PlaybackQueueSnapshot | null | undefined): QueueTrack | null {
  if (!queue) return null;
  if (queue.next_in_queue.length > 0) return queue.next_in_queue[0];
  if (queue.next_from_context.length > 0) return queue.next_from_context[0];
  return null;
}

export interface VirtualWindow {
  start: number;
  end: number;
  offsetTop: number;
  totalHeight: number;
}

/** Pure O(1) slice calculation so queues with 500+ tracks render <20 DOM rows smoothly. */
export function computeVirtualWindow(
  totalCount: number,
  rowHeight: number,
  scrollTop: number,
  viewportHeight: number,
  overscan = 4
): VirtualWindow {
  if (totalCount <= 0 || rowHeight <= 0) {
    return { start: 0, end: 0, offsetTop: 0, totalHeight: 0 };
  }
  const totalHeight = totalCount * rowHeight;
  const clampedScroll = Math.max(0, Math.min(scrollTop, totalHeight));
  const rawStart = Math.floor(clampedScroll / rowHeight) - overscan;
  const start = Math.max(0, rawStart);
  const visibleRows = Math.ceil(Math.max(rowHeight, viewportHeight) / rowHeight) + overscan * 2;
  const end = Math.min(totalCount, start + visibleRows);
  return {
    start,
    end,
    offsetTop: start * rowHeight,
    totalHeight,
  };
}
