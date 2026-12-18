/**
 * Pure scheduling, latest-frame-wins buffering, and adaptive foreground-sample gating
 * for the Dynamic Island live Liquid Glass backdrop pipeline.
 *
 * Kept free of React / Tauri imports so every invariant can be unit-tested deterministically.
 */

/** Native event emitted at most once per fetch cycle when DXGI captures a newer backdrop frame. */
export const BACKDROP_READY_EVENT = 'island:backdrop-ready';

/** Fallback polling cadence when event-driven DXGI notifications are unavailable (~60 Hz active). */
export const FALLBACK_ACTIVE_MS = 16;
/** Fallback idle polling cap when the desktop is static (~4 Hz). */
export const FALLBACK_IDLE_MS = 250;
export const FALLBACK_IDLE_STEP_MS = 36;
/** Gentle geometry/recovery heartbeat when event-driven DXGI wakeup is active. */
export const EVENT_DRIVEN_HEARTBEAT_MS = 750;

/** Minimum interval between behind-glass luminance scans for Adaptive Typography. */
export const BACKDROP_SAMPLE_MIN_MS = 140;

export interface PendingBackdropFrame {
  pixels: Uint8Array;
  width: number;
  height: number;
}

/**
 * Bounded single-slot (max depth = 1) latest-frame-wins queue.
 *
 * If a newer frame arrives before the renderer's `requestAnimationFrame` consumes the previous
 * one, the obsolete frame is immediately dropped without uploading it to the GPU.
 */
export class LatestFrameQueue<T = PendingBackdropFrame> {
  private slot: T | null = null;
  private _received = 0;
  private _consumed = 0;
  private _dropped = 0;

  push(frame: T): boolean {
    this._received += 1;
    const droppedPrevious = this.slot !== null;
    if (droppedPrevious) {
      this._dropped += 1;
    }
    this.slot = frame;
    return droppedPrevious;
  }

  take(): T | null {
    const f = this.slot;
    if (f !== null) {
      this.slot = null;
      this._consumed += 1;
    }
    return f;
  }

  clear(): void {
    this.slot = null;
  }

  get size(): number {
    return this.slot === null ? 0 : 1;
  }

  get receivedCount(): number {
    return this._received;
  }

  get consumedCount(): number {
    return this._consumed;
  }

  get droppedCount(): number {
    return this._dropped;
  }
}

export interface FallbackCadenceStep {
  nextIntervalMs: number;
  delayMs: number;
}

/**
 * Computes the next fallback polling interval & timeout delay, subtracting the in-flight
 * capture + IPC duration (`elapsedMs`) so active motion never suffers double-wait stalls
 * (`captureMs + intervalMs`).
 */
export function stepFallbackCadence(
  currentIntervalMs: number,
  elapsedMs: number,
  changed: boolean
): FallbackCadenceStep {
  const nextIntervalMs = changed
    ? FALLBACK_ACTIVE_MS
    : Math.min(FALLBACK_IDLE_MS, Math.max(FALLBACK_ACTIVE_MS, currentIntervalMs) + FALLBACK_IDLE_STEP_MS);
  const safeElapsed = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  const delayMs = changed ? Math.max(0, nextIntervalMs - safeElapsed) : nextIntervalMs;
  return { nextIntervalMs, delayMs };
}

export interface PublishedBackdropSample {
  luminance: number;
  color: string;
  atMs: number;
}

/**
 * Gates React state updates for behind-glass Adaptive Typography so rapidly dragging a colorful
 * window behind the Island does not trigger 10 Hz full React tree re-renders when typography
 * polarity / contrast is unaffected.
 *
 * Uses tighter luminance sensitivity (`0.03`) inside the light/dark polarity transition band
 * (`0.32..0.68`) so dark/light text flips stay prompt and accurate, and coarser sensitivity
 * (`0.08`) deep inside clearly dark or clearly bright regions.
 */
export function shouldPublishBackdropSample(
  prev: PublishedBackdropSample | null,
  nextLuminance: number,
  nowMs: number,
  minIntervalMs = BACKDROP_SAMPLE_MIN_MS
): boolean {
  if (!prev) return true;
  if (nowMs - prev.atMs < minIntervalMs) return false;
  const dl = Math.abs(prev.luminance - nextLuminance);
  const inTransitionBand =
    (nextLuminance >= 0.32 && nextLuminance <= 0.68) ||
    (prev.luminance >= 0.32 && prev.luminance <= 0.68);
  const threshold = inTransitionBand ? 0.03 : 0.08;
  return dl >= threshold;
}
