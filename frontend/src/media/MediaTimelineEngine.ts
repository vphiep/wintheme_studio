import type { MediaSessionInfo } from '../types/liquidGlass.ts';

export interface MediaPlaybackState {
  hasSession: boolean;
  activeSessionId: string;
  trackId: string;
  title: string;
  artist: string;
  artwork: string;
  positionSeconds: number;
  durationSeconds: number;
  playbackRate: number;
  isPlaying: boolean;
  isPaused: boolean;
  timelineAvailable: boolean;
  snapshotSeq: number;
  timestamp: number;
}

export interface TimelineSnapshot {
  hasSession: boolean;
  trackId: string;
  activeSessionId: string;
  positionSeconds: number;
  durationSeconds: number;
  remainingSeconds: number;
  ratio: number;
  isPlaying: boolean;
  isLiveStream: boolean;
  timelineAvailable: boolean;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

export function mediaSessionToPlaybackState(
  media: MediaSessionInfo,
  monotonicMs = typeof performance !== 'undefined' ? performance.now() : 0
): MediaPlaybackState {
  const durationSeconds = Math.max(
    0,
    media.duration_precise_seconds ?? media.duration_seconds ?? 0
  );
  const rawPos = Math.max(
    0,
    media.position_seconds ?? media.progress_seconds ?? 0
  );
  const positionSeconds =
    durationSeconds > 0 ? clamp(rawPos, 0, durationSeconds) : rawPos;
  const activeSessionId = media.active_session_id ?? '';
  const trackId =
    media.track_id || `${media.title}::${media.artist}::${media.album}`;
  // Treat explicit `timeline_available: false` as unavailable (never fabricate elapsed time);
  // keep legacy fixtures without `timeline_available` working cleanly.
  const timelineAvailable = media.timeline_available !== false;

  return {
    hasSession: media.has_session,
    activeSessionId,
    trackId,
    title: media.title,
    artist: media.artist,
    artwork: media.artwork_data_url ?? '',
    positionSeconds: timelineAvailable ? positionSeconds : 0,
    durationSeconds: timelineAvailable ? durationSeconds : 0,
    playbackRate:
      media.playback_rate && media.playback_rate > 0.05
        ? media.playback_rate
        : 1.0,
    isPlaying: media.is_playing,
    isPaused: media.is_paused ?? !media.is_playing,
    timelineAvailable,
    snapshotSeq: media.snapshot_seq ?? 0,
    timestamp: monotonicMs,
  };
}

/**
 * Continuous monotonic timeline interpolator using performance.now() + drift correction.
 * Keeps visual playback butter-smooth at 60/120/144Hz without native polling overhead.
 */
export class MediaTimelineEngine {
  private hasSession = false;
  private activeSessionId = '';
  private trackId = '';
  private anchorPosition = 0;
  private anchorMonotonicMs = 0;
  private durationSeconds = 0;
  private playbackRate = 1.0;
  private isPlaying = false;
  private timelineAvailable = true;
  private lastSnapshotSeq = 0;
  private initialized = false;

  public getEstimatedPosition(
    nowMs = typeof performance !== 'undefined' ? performance.now() : 0
  ): number {
    if (!this.hasSession || !this.timelineAvailable) return 0;
    const maxBound =
      this.durationSeconds > 0 ? this.durationSeconds : Number.POSITIVE_INFINITY;
    if (!this.isPlaying) {
      return clamp(this.anchorPosition, 0, maxBound);
    }
    const elapsedSeconds = Math.max(0, (nowMs - this.anchorMonotonicMs) / 1000);
    return clamp(
      this.anchorPosition + elapsedSeconds * this.playbackRate,
      0,
      maxBound
    );
  }

  public syncFromNative(
    state: MediaPlaybackState,
    nowMs = typeof performance !== 'undefined' ? performance.now() : 0
  ): boolean {
    if (state.snapshotSeq > 0 && state.snapshotSeq <= this.lastSnapshotSeq) {
      return false;
    }
    if (state.snapshotSeq > 0) {
      this.lastSnapshotSeq = state.snapshotSeq;
    }

    if (!state.hasSession) {
      const wasActive = this.hasSession;
      this.hasSession = false;
      this.activeSessionId = '';
      this.trackId = '';
      this.anchorPosition = 0;
      this.anchorMonotonicMs = nowMs;
      this.durationSeconds = 0;
      this.isPlaying = false;
      this.playbackRate = 1.0;
      this.timelineAvailable = false;
      this.initialized = true;
      return wasActive;
    }

    const sessionChanged = state.activeSessionId !== this.activeSessionId;
    const trackChanged =
      !this.initialized || !this.hasSession || sessionChanged || state.trackId !== this.trackId;
    const playStateChanged = state.isPlaying !== this.isPlaying;
    const rateChanged = Math.abs(state.playbackRate - this.playbackRate) > 0.01;
    const timelineAvailabilityChanged = state.timelineAvailable !== this.timelineAvailable;
    const durationChanged = Math.abs(state.durationSeconds - this.durationSeconds) > 0.5;

    this.hasSession = true;
    this.timelineAvailable = state.timelineAvailable;
    this.durationSeconds = state.timelineAvailable ? Math.max(0, state.durationSeconds) : 0;

    // Track change / session switch / initial sync / pause / resume / rate change / availability transition -> fresh authoritative anchor
    if (trackChanged || playStateChanged || rateChanged || timelineAvailabilityChanged || durationChanged) {
      this.activeSessionId = state.activeSessionId;
      this.trackId = state.trackId;
      this.anchorPosition = state.timelineAvailable ? state.positionSeconds : 0;
      this.anchorMonotonicMs = nowMs;
      this.playbackRate = state.playbackRate;
      this.isPlaying = state.isPlaying;
      this.initialized = true;
      return true;
    }

    if (!this.timelineAvailable) {
      return false;
    }

    if (!state.isPlaying) {
      // Paused/stopped: freeze accurately if authoritative position differs (e.g. external seek while paused)
      if (Math.abs(state.positionSeconds - this.anchorPosition) > 0.2) {
        this.anchorPosition = state.positionSeconds;
        this.anchorMonotonicMs = nowMs;
        return true;
      }
      return false;
    }

    // Same track playing continuously: apply controlled drift policy
    const estimated = this.getEstimatedPosition(nowMs);
    const drift = state.positionSeconds - estimated;
    const absDrift = Math.abs(drift);

    // 1. Small drift (<0.35s): ignore so display refresh interpolation stays undisturbed
    if (absDrift < 0.35) {
      return false;
    }

    // 2. Unexpected slight backwards jitter (-1.5s .. -0.35s): ignore unless player actually rewound
    if (drift < 0 && drift > -1.5) {
      return false;
    }

    // 3. Moderate forward drift (0.35s .. 2.0s): blend smoothly instead of jumping
    if (drift > 0 && drift <= 2.0) {
      this.anchorPosition = estimated + drift * 0.35;
      this.anchorMonotonicMs = nowMs;
      return true;
    }

    // 4. Large drift (>2.0s) or explicit backward seek (drift <= -1.5s): resync authoritatively
    this.anchorPosition = state.positionSeconds;
    this.anchorMonotonicMs = nowMs;
    return true;
  }

  public confirmSeek(
    confirmedPositionSeconds: number,
    nowMs = typeof performance !== 'undefined' ? performance.now() : 0
  ): void {
    const maxBound =
      this.durationSeconds > 0 ? this.durationSeconds : Number.POSITIVE_INFINITY;
    this.anchorPosition = clamp(confirmedPositionSeconds, 0, maxBound);
    this.anchorMonotonicMs = nowMs;
  }

  public reset(): void {
    this.hasSession = false;
    this.activeSessionId = '';
    this.trackId = '';
    this.anchorPosition = 0;
    this.anchorMonotonicMs = typeof performance !== 'undefined' ? performance.now() : 0;
    this.durationSeconds = 0;
    this.playbackRate = 1.0;
    this.isPlaying = false;
    this.timelineAvailable = true;
    this.lastSnapshotSeq = 0;
    this.initialized = false;
  }

  public getSnapshot(
    nowMs = typeof performance !== 'undefined' ? performance.now() : 0
  ): TimelineSnapshot {
    const pos = this.getEstimatedPosition(nowMs);
    const dur = this.durationSeconds;
    const isLive = this.hasSession && (!this.timelineAvailable || dur <= 0);
    const ratio = !this.timelineAvailable ? 0 : dur > 0 ? clamp(pos / dur, 0, 1) : isLive ? 1 : 0;

    return {
      hasSession: this.hasSession,
      trackId: this.trackId,
      activeSessionId: this.activeSessionId,
      positionSeconds: pos,
      durationSeconds: dur,
      remainingSeconds: dur > 0 ? Math.max(0, dur - pos) : 0,
      ratio,
      isPlaying: this.isPlaying,
      isLiveStream: isLive,
      timelineAvailable: this.timelineAvailable,
    };
  }
}
