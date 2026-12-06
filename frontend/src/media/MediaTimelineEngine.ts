import type { MediaSessionInfo } from '../types/liquidGlass.ts';

export interface MediaPlaybackState {
  hasSession: boolean;
  trackId: string;
  title: string;
  artist: string;
  artwork: string;
  positionSeconds: number;
  durationSeconds: number;
  playbackRate: number;
  isPlaying: boolean;
  isPaused: boolean;
  timestamp: number;
}

export interface TimelineSnapshot {
  positionSeconds: number;
  durationSeconds: number;
  remainingSeconds: number;
  ratio: number;
  isPlaying: boolean;
  isLiveStream: boolean;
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
  const trackId =
    media.track_id || `${media.title}::${media.artist}::${media.album}`;

  return {
    hasSession: media.has_session,
    trackId,
    title: media.title,
    artist: media.artist,
    artwork: media.artwork_data_url ?? '',
    positionSeconds,
    durationSeconds,
    playbackRate:
      media.playback_rate && media.playback_rate > 0.05
        ? media.playback_rate
        : 1.0,
    isPlaying: media.is_playing,
    isPaused: media.is_paused ?? !media.is_playing,
    timestamp: monotonicMs,
  };
}

/**
 * Continuous monotonic timeline interpolator using performance.now() + drift correction.
 * Keeps visual playback butter-smooth at 60/120/144Hz without native polling overhead.
 */
export class MediaTimelineEngine {
  private hasSession = false;
  private trackId = '';
  private anchorPosition = 0;
  private anchorMonotonicMs = 0;
  private durationSeconds = 0;
  private playbackRate = 1.0;
  private isPlaying = false;
  private initialized = false;

  public getEstimatedPosition(
    nowMs = typeof performance !== 'undefined' ? performance.now() : 0
  ): number {
    if (!this.hasSession) return 0;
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
  ): void {
    if (!state.hasSession) {
      this.hasSession = false;
      this.trackId = '';
      this.anchorPosition = 0;
      this.anchorMonotonicMs = nowMs;
      this.durationSeconds = 0;
      this.isPlaying = false;
      this.playbackRate = 1.0;
      this.initialized = true;
      return;
    }

    const trackChanged = !this.initialized || !this.hasSession || state.trackId !== this.trackId;
    const playStateChanged = state.isPlaying !== this.isPlaying;
    const rateChanged = Math.abs(state.playbackRate - this.playbackRate) > 0.01;

    this.hasSession = true;
    this.durationSeconds = Math.max(0, state.durationSeconds);

    // Track change / initial sync / pause / resume / rate change -> establish fresh authoritative anchor
    if (trackChanged || playStateChanged || rateChanged) {
      this.trackId = state.trackId;
      this.anchorPosition = state.positionSeconds;
      this.anchorMonotonicMs = nowMs;
      this.playbackRate = state.playbackRate;
      this.isPlaying = state.isPlaying;
      this.initialized = true;
      return;
    }

    if (!state.isPlaying) {
      // Paused/stopped: freeze accurately if authoritative position differs (e.g. external seek while paused)
      if (Math.abs(state.positionSeconds - this.anchorPosition) > 0.2) {
        this.anchorPosition = state.positionSeconds;
        this.anchorMonotonicMs = nowMs;
      }
      return;
    }

    // Same track playing continuously: apply controlled drift policy
    const estimated = this.getEstimatedPosition(nowMs);
    const drift = state.positionSeconds - estimated;
    const absDrift = Math.abs(drift);

    // 1. Small drift (<0.35s): ignore so display refresh interpolation stays undisturbed
    if (absDrift < 0.35) {
      return;
    }

    // 2. Unexpected slight backwards jitter (-1.5s .. -0.35s): ignore unless player actually rewound
    if (drift < 0 && drift > -1.5) {
      return;
    }

    // 3. Moderate forward drift (0.35s .. 2.0s): blend smoothly instead of jumping
    if (drift > 0 && drift <= 2.0) {
      this.anchorPosition = estimated + drift * 0.35;
      this.anchorMonotonicMs = nowMs;
      return;
    }

    // 4. Large drift (>2.0s) or explicit backward seek (drift <= -1.5s): resync authoritatively
    this.anchorPosition = state.positionSeconds;
    this.anchorMonotonicMs = nowMs;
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

  public getSnapshot(
    nowMs = typeof performance !== 'undefined' ? performance.now() : 0
  ): TimelineSnapshot {
    const pos = this.getEstimatedPosition(nowMs);
    const dur = this.durationSeconds;
    const isLive = this.hasSession && dur <= 0;
    const ratio = dur > 0 ? clamp(pos / dur, 0, 1) : isLive ? 1 : 0;

    return {
      positionSeconds: pos,
      durationSeconds: dur,
      remainingSeconds: dur > 0 ? Math.max(0, dur - pos) : 0,
      ratio,
      isPlaying: this.isPlaying,
      isLiveStream: isLive,
    };
  }
}
