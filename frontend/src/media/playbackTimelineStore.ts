import { createContext } from 'react';
import type { MediaSessionInfo } from '../types/liquidGlass.ts';
import {
  MediaTimelineEngine,
  mediaSessionToPlaybackState,
  type TimelineSnapshot,
} from './MediaTimelineEngine.ts';

export type TimelineListener = (snapshot: TimelineSnapshot) => void;

export interface TimelineEngineHandle {
  getSnapshot(nowMs?: number): TimelineSnapshot;
  getEstimatedPosition(nowMs?: number): number;
  confirmSeek(confirmedPositionSeconds: number, nowMs?: number): void;
  subscribe(listener: TimelineListener): () => void;
}

const TICK_INTERVAL_MS = 250;

/**
 * Single authoritative playback timeline controller for an entire WebView window.
 * Every visible component (Dynamic Island compact/expanded/media, Media Panel, Fullscreen,
 * Lyrics) reads from and subscribes to this single monotonic clock rather than spawning
 * independent per-component timers or stale snapshots.
 */
export class CentralizedPlaybackTimeline implements TimelineEngineHandle {
  private readonly engine = new MediaTimelineEngine();
  private readonly listeners = new Set<TimelineListener>();
  private timerId: number | null = null;
  private visibilityBound = false;

  private readonly onVisibilityChange = () => {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      this.stopTicker();
    } else {
      const snap = this.getSnapshot();
      this.emit(snap);
      this.ensureTicker(snap);
    }
  };

  private now(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  private bindVisibility(): void {
    if (this.visibilityBound || typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.visibilityBound = true;
  }

  private unbindVisibilityIfIdle(): void {
    if (!this.visibilityBound || this.listeners.size > 0 || typeof document === 'undefined') {
      return;
    }
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.visibilityBound = false;
  }

  private emit(snap: TimelineSnapshot): void {
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private stopTicker(): void {
    if (this.timerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.timerId);
    }
    this.timerId = null;
  }

  private ensureTicker(snap?: TimelineSnapshot): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (this.listeners.size === 0 || document.hidden) {
      this.stopTicker();
      return;
    }
    const current = snap ?? this.getSnapshot();
    if (!current.hasSession || !current.isPlaying || !current.timelineAvailable) {
      this.stopTicker();
      return;
    }
    if (this.timerId !== null) return;
    this.timerId = window.setTimeout(() => {
      this.timerId = null;
      const latest = this.getSnapshot();
      this.emit(latest);
      this.ensureTicker(latest);
    }, TICK_INTERVAL_MS);
  }

  public syncFromBackend(media: MediaSessionInfo, nowMs = this.now()): void {
    const changed = this.engine.syncFromNative(
      mediaSessionToPlaybackState(media, nowMs),
      nowMs
    );
    const snap = this.getSnapshot(nowMs);
    if (changed) {
      this.emit(snap);
    }
    this.ensureTicker(snap);
  }

  public confirmSeek(confirmedPositionSeconds: number, nowMs = this.now()): void {
    this.engine.confirmSeek(confirmedPositionSeconds, nowMs);
    const snap = this.getSnapshot(nowMs);
    this.emit(snap);
    this.ensureTicker(snap);
  }

  public getSnapshot(nowMs = this.now()): TimelineSnapshot {
    return this.engine.getSnapshot(nowMs);
  }

  public getEstimatedPosition(nowMs = this.now()): number {
    return this.engine.getEstimatedPosition(nowMs);
  }

  public subscribe(listener: TimelineListener): () => void {
    this.bindVisibility();
    this.listeners.add(listener);
    const snap = this.getSnapshot();
    listener(snap);
    this.ensureTicker(snap);
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.stopTicker();
        this.unbindVisibilityIfIdle();
      }
    };
  }

  public reset(): void {
    this.stopTicker();
    this.engine.reset();
    this.emit(this.getSnapshot());
  }
}

export const playbackTimelineStore = new CentralizedPlaybackTimeline();

/**
 * Reconciles an incoming DynamicIslandState against the previous state using monotonic
 * `snapshot_seq` so out-of-order async IPC responses cannot overwrite newer timeline state,
 * and synchronously updates the window's centralized `playbackTimelineStore`.
 */
export function acceptNewestIslandState<
  T extends { media: MediaSessionInfo } | null | undefined,
>(prev: T, next: NonNullable<T>): NonNullable<T> {
  const prevSeq = prev?.media?.snapshot_seq ?? 0;
  const nextSeq = next.media?.snapshot_seq ?? 0;
  if (prev && prevSeq > 0 && nextSeq > 0 && nextSeq < prevSeq) {
    return prev as NonNullable<T>;
  }
  if (next.media) {
    playbackTimelineStore.syncFromBackend(next.media);
  }
  return next;
}

/**
 * Isolated mode context used ONLY by Studio preview cards rendering synthetic sample tracks
 * so mockup previews never overwrite the live Windows/local media playback timeline.
 */
export const TimelineIsolationContext = createContext<boolean>(false);
