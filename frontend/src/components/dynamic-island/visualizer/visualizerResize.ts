/**
 * Pure layout-resizing, backing-buffer bucketing, and refresh-rate-independent smoothing helpers
 * for the Dynamic Island Three.js Audio Visualizer.
 *
 * Kept free of Three.js and DOM imports so every resize/continuity invariant can be unit-tested
 * deterministically.
 */

/** Device-pixel quantization step for the WebGL drawing buffer. */
export const VISUALIZER_BACKING_BUCKET = 128;

/** Ignore sub-quarter-pixel layout noise on settled frames. */
export const VIEWPORT_RESIZE_EPSILON_PX = 0.25;

export interface BackingBucketPlan {
  /** Quantized drawing buffer width in device pixels (multiple of `bucket`). */
  capWidthPx: number;
  /** Quantized drawing buffer height in device pixels (multiple of `bucket`). */
  capHeightPx: number;
  /** Exact visible WebGL viewport width in device pixels (`<= capWidthPx`). */
  viewportWidthPx: number;
  /** Exact visible WebGL viewport height in device pixels (`<= capHeightPx`). */
  viewportHeightPx: number;
  /** True only when `canvas.width` / `canvas.height` must actually be reallocated via `setSize`. */
  reallocate: boolean;
}

/**
 * Computes a hysteresis-bucketed WebGL drawing buffer size so container hover/unhover spring
 * transitions (e.g. 448x186 <-> 448x224) reuse the exact same GPU framebuffer with ZERO
 * reallocations and ZERO HTML5 canvas buffer clears.
 *
 * - Grows immediately whenever the visible viewport exceeds the current bucket.
 * - Shrinks only when the current bucket is larger than `2 * bucket` AND more than 2x larger
 *   than the visible viewport, preventing rapid grow/shrink thrashing.
 */
export function computeBackingBucket(
  cssWidth: number,
  cssHeight: number,
  pixelRatio: number,
  curCapWidthPx: number,
  curCapHeightPx: number,
  bucket = VISUALIZER_BACKING_BUCKET
): BackingBucketPlan {
  const safePr = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  const safeW = Number.isFinite(cssWidth) && cssWidth > 0 ? cssWidth : 1;
  const safeH = Number.isFinite(cssHeight) && cssHeight > 0 ? cssHeight : 1;
  const safeBucket = Math.max(16, Math.round(bucket));

  // Ceil covers any fractional CSS pixel edge cleanly with zero transparent 0.5px gap.
  const rawVpW = Math.max(1, Math.ceil(safeW * safePr));
  const rawVpH = Math.max(1, Math.ceil(safeH * safePr));
  // Reserve modest hover-dock headroom (32x48 CSS px) when allocating a new bucket so even on
  // fractional DPIs like 125% Windows scaling the first hover expansion (+38px Page Dock) never
  // crosses a bucket boundary mid-animation.
  const padW = Math.ceil(32 * safePr);
  const padH = Math.ceil(48 * safePr);

  const uninitialized = curCapWidthPx <= 0 || curCapHeightPx <= 0;
  const needsGrow = uninitialized || rawVpW > curCapWidthPx || rawVpH > curCapHeightPx;
  const needsShrink =
    !uninitialized &&
    ((curCapWidthPx > safeBucket * 2 && (rawVpW + padW) * 2 < curCapWidthPx) ||
      (curCapHeightPx > safeBucket * 2 && (rawVpH + padH) * 2 < curCapHeightPx));

  const reallocate = needsGrow || needsShrink;
  const capWidthPx = reallocate
    ? Math.max(safeBucket, Math.ceil((rawVpW + padW) / safeBucket) * safeBucket)
    : curCapWidthPx;
  const capHeightPx = reallocate
    ? Math.max(safeBucket, Math.ceil((rawVpH + padH) / safeBucket) * safeBucket)
    : curCapHeightPx;

  return {
    capWidthPx,
    capHeightPx,
    viewportWidthPx: Math.min(capWidthPx, rawVpW),
    viewportHeightPx: Math.min(capHeightPx, rawVpH),
    reallocate,
  };
}

/**
 * Returns false for no-op / sub-quarter-pixel layout reads when the pixel ratio is unchanged
 * and the backing buffer is already initialized.
 */
export function shouldApplyViewportResize(
  prevCssW: number,
  prevCssH: number,
  nextCssW: number,
  nextCssH: number,
  prevPr: number,
  nextPr: number,
  backingInitialized: boolean
): boolean {
  if (!Number.isFinite(nextCssW) || !Number.isFinite(nextCssH) || nextCssW <= 0 || nextCssH <= 0) {
    return false;
  }
  if (!backingInitialized) return true;
  if (Math.abs(nextPr - prevPr) >= 1e-3) return true;
  return (
    Math.abs(nextCssW - prevCssW) >= VIEWPORT_RESIZE_EPSILON_PX ||
    Math.abs(nextCssH - prevCssH) >= VIEWPORT_RESIZE_EPSILON_PX
  );
}

/**
 * Exact refresh-rate-independent exponential smoothing factor for rate `k` (1/s) over `dtSec`.
 * Identical trajectory across 24 Hz, 60 Hz, 120 Hz, 200 Hz, and variable frame intervals.
 */
export function expSmoothAlpha(ratePerSec: number, dtSec: number): number {
  if (!Number.isFinite(ratePerSec) || ratePerSec <= 0) return 0;
  if (!Number.isFinite(dtSec) || dtSec <= 0) return 0;
  const a = 1 - Math.exp(-ratePerSec * dtSec);
  return a < 0 ? 0 : a > 1 ? 1 : a;
}

export interface VisualizerLifecycleMetrics {
  rendererCreations: number;
  backingResizes: number;
  viewportUpdates: number;
  resizeRenders: number;
  framesRendered: number;
  rafLoopsActive: number;
  lastFrameIntervalMs: number;
  avgFrameIntervalMs: number;
  lastRafDurationMs: number;
  lastRenderDurationMs: number;
  lastAudioStepMs: number;
  cssWidth: number;
  cssHeight: number;
  backingWidthPx: number;
  backingHeightPx: number;
  pixelRatio: number;
  mode: string;
}

export function createVisualizerMetrics(mode: string): VisualizerLifecycleMetrics {
  return {
    rendererCreations: 1,
    backingResizes: 0,
    viewportUpdates: 0,
    resizeRenders: 0,
    framesRendered: 0,
    rafLoopsActive: 0,
    lastFrameIntervalMs: 0,
    avgFrameIntervalMs: 0,
    lastRafDurationMs: 0,
    lastRenderDurationMs: 0,
    lastAudioStepMs: 0,
    cssWidth: 0,
    cssHeight: 0,
    backingWidthPx: 0,
    backingHeightPx: 0,
    pixelRatio: 1,
    mode,
  };
}
