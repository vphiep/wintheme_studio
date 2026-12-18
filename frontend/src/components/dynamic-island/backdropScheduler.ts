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

/** Settle delay before trimming an oversized captured envelope back to compact dimensions. */
export const ENVELOPE_SHRINK_TRIM_MS = 480;
/** Quantization quantum (CSS px) for growth capture envelopes to absorb spring micro-deltas. */
export const ENVELOPE_QUANTUM_PX = 16;
/** Sub-pixel / micro-jitter tolerance (CSS px) before treating a rect as overflowing its capture. */
export const CAPTURE_OVERFLOW_TOLERANCE_PX = 2;

/** Minimum interval between behind-glass luminance scans for Adaptive Typography. */
export const BACKDROP_SAMPLE_MIN_MS = 140;

/** Viewport-local CSS pixel rectangle of a backdrop capture or glass surface (+ lens margin). */
export interface BackdropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NormalizedTexRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type CaptureRectAction = 'none' | 'grow' | 'shrink_defer';

export interface PendingBackdropFrame {
  pixels: Uint8Array;
  width: number;
  height: number;
  /** Viewport-local CSS rect that this texture covers (for zero-stretch `uTexRect` cropping). */
  capturedRect?: BackdropRect;
  /** Overlay `window.innerWidth` at capture time so symmetric HWND resizes keep alignment exact. */
  viewportWidth?: number;
}

/**
 * Evaluates whether a live glass+margin rect `current` can be served from the already-uploaded
 * `captured` backdrop texture (via UV `uTexRect` sub-cropping), requires an immediate growth /
 * reposition capture, or should schedule a single deferred shrink-trim once the spring settles.
 */
export function classifyCaptureRectChange(
  current: BackdropRect,
  captured: BackdropRect | null,
  tolerancePx = CAPTURE_OVERFLOW_TOLERANCE_PX
): CaptureRectAction {
  if (!captured || captured.width < 4 || captured.height < 4) {
    return 'grow';
  }
  const curRight = current.x + current.width;
  const curBottom = current.y + current.height;
  const capRight = captured.x + captured.width;
  const capBottom = captured.y + captured.height;

  const overflows =
    current.x < captured.x - tolerancePx ||
    current.y < captured.y - tolerancePx ||
    curRight > capRight + tolerancePx ||
    curBottom > capBottom + tolerancePx;
  if (overflows) {
    return 'grow';
  }

  const curArea = Math.max(1, current.width * current.height);
  const capArea = Math.max(1, captured.width * captured.height);
  const maxDimExcess = Math.max(captured.width - current.width, captured.height - current.height);
  if (capArea > curArea * 1.55 && maxDimExcess > 32) {
    return 'shrink_defer';
  }

  return 'none';
}

/**
 * Computes a quantized capture envelope covering both the current live rect and the destination
 * spring target (centered on the current rect's horizontal center, anchored to its top edge), so
 * an entire hover/expand spring completes with ONE upfront capture and ZERO mid-spring IPC churn.
 */
export function computeCaptureEnvelope(
  current: BackdropRect,
  targetWithMarginW?: number,
  targetWithMarginH?: number,
  quantumPx = ENVELOPE_QUANTUM_PX
): BackdropRect {
  const q = Math.max(1, quantumPx);
  const desiredW = Math.max(current.width, targetWithMarginW ?? current.width);
  const desiredH = Math.max(current.height, targetWithMarginH ?? current.height);

  // Only quantize upward when actually growing past current size (or snapping to integer CSS px
  // at rest so sub-pixel spring residuals never flip integer physical targets).
  // When growing near the top screen edge (e.g. notch silhouette whose top overhang shifts a few
  // px between compact and expanded), add a 4 CSS px top cushion so the single upfront capture
  // covers the expanded top edge without firing a second full-frame IPC mid-expansion.
  const growing = desiredW > current.width + 2 || desiredH > current.height + 2;
  const topPad = growing && current.y <= 4 ? 4 : 0;
  const desiredHWithPad = desiredH + topPad;
  const width = growing ? Math.ceil(desiredW / q) * q : Math.ceil(desiredW);
  const height = growing ? Math.ceil(desiredHWithPad / q) * q : Math.ceil(desiredHWithPad);

  const cx = current.x + current.width * 0.5;
  const x = Math.floor(cx - width * 0.5);
  const y = Math.floor(current.y) - topPad;

  // Guarantee the quantized envelope strictly contains `current` even after floor/ceil rounding.
  const right = Math.max(x + width, Math.ceil(current.x + current.width));
  const bottom = Math.max(y + height, Math.ceil(current.y + current.height));
  return {
    x: Math.min(x, Math.floor(current.x)),
    y: Math.min(y, Math.floor(current.y)),
    width: Math.max(4, right - Math.min(x, Math.floor(current.x))),
    height: Math.max(4, bottom - Math.min(y, Math.floor(current.y))),
  };
}

/**
 * Adjusts a viewport-local `capturedRect` when the centered Dynamic Island overlay HWND resizes
 * horizontally (`window.innerWidth` changes while physical desktop position remains fixed).
 */
export function adjustCapturedRectForViewportResize(
  captured: BackdropRect,
  capturedViewportW: number,
  currentViewportW: number
): BackdropRect {
  if (
    !Number.isFinite(capturedViewportW) ||
    !Number.isFinite(currentViewportW) ||
    Math.abs(currentViewportW - capturedViewportW) < 0.5
  ) {
    return captured;
  }
  const dx = (currentViewportW - capturedViewportW) * 0.5;
  return {
    x: captured.x + dx,
    y: captured.y,
    width: captured.width,
    height: captured.height,
  };
}

/**
 * Computes the exact normalized UV sub-rectangle (`uTexRect`) to sample `current` out of an
 * equal-or-larger `captured` backdrop texture with zero stretching or optical drift.
 */
export function computeBackdropTexRect(
  current: BackdropRect,
  captured: BackdropRect | null
): NormalizedTexRect {
  if (!captured || captured.width < 1 || captured.height < 1) {
    return { x: 0, y: 0, w: 1, h: 1 };
  }
  const u0 = Math.max(0, Math.min(1, (current.x - captured.x) / captured.width));
  const v0 = Math.max(0, Math.min(1, (current.y - captured.y) / captured.height));
  const u1 = Math.max(0, Math.min(1, (current.x + current.width - captured.x) / captured.width));
  const v1 = Math.max(0, Math.min(1, (current.y + current.height - captured.y) / captured.height));
  const w = u1 - u0;
  const h = v1 - v0;
  if (w < 0.01 || h < 0.01) {
    return { x: 0, y: 0, w: 1, h: 1 };
  }
  return { x: u0, y: v0, w, h };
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
