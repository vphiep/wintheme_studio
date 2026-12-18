import { useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import {
  INITIAL_LIVE_LENS_DIAGNOSTICS,
  MAX_CAPTURE_FAILURES,
  RECOVER_RETRY_MS,
  stepCaptureFailure,
  type LiveLensDiagnostics,
} from './captureRecovery.ts';
import { interactionTracer } from './interactionTrace.ts';
import {
  adjustCapturedRectForViewportResize,
  BACKDROP_READY_EVENT,
  classifyCaptureRectChange,
  computeCaptureEnvelope,
  ENVELOPE_SHRINK_TRIM_MS,
  EVENT_DRIVEN_HEARTBEAT_MS,
  FALLBACK_ACTIVE_MS,
  FALLBACK_IDLE_MS,
  stepFallbackCadence,
  type BackdropRect,
} from './backdropScheduler.ts';

export {
  INITIAL_LIVE_LENS_DIAGNOSTICS,
  MAX_CAPTURE_FAILURES,
  RECOVER_RETRY_MS,
  stepCaptureFailure,
  type LiveLensDiagnostics,
};

/** Physical pixels are downsampled on fallback 2D path; WebGL2 overrides to 1. */
const CAPTURE_SCALE = 0.5;

export interface LiveLensOptions {
  /**
   * Receives each new frame (RGBA, top row first) before it is drawn into the canvas; return
   * true when it was taken (a WebGL lens), and the 2D canvas is left alone.
   */
  onFrame?: (
    pixels: Uint8Array,
    width: number,
    height: number,
    capturedRect?: BackdropRect,
    viewportWidth?: number
  ) => boolean;
  /** Capture resolution, as a share of physical pixels (default 0.5). */
  scale?: number;
  /**
   * Asked before each capture: true when the consumer lost its pixels (a restored WebGL
   * context) and needs a full frame even if the desktop did not change.
   */
  wantsFreshFrame?: () => boolean;
  /** Optional ref updated in place (0 React re-renders) for runtime diagnostics. */
  diagnosticsRef?: MutableRefObject<LiveLensDiagnostics>;
  /**
   * Destination glass+margin size (CSS px) of the active spring animation. When WebGL2 UV
   * sub-cropping (`useEnvelopeCropping`) is active, growth transitions capture ONE quantized
   * envelope upfront and collapse transitions defer trimming until the spring settles —
   * eliminating mid-animation `CaptureTarget` storms while keeping refraction pixel-exact.
   */
  targetSize?: { width: number; height: number } | null;
  /** Enables envelope capture + UV `uTexRect` cropping (true when WebGL2 lens is supported). */
  useEnvelopeCropping?: boolean;
}

/**
 * Live Liquid Glass lens for the desktop overlay: receives desktop pixels directly BEHIND
 * `canvasRef` from the asynchronous native DXGI Desktop Duplication (or reusable-DIB GDI
 * fallback) capture worker, using event-driven `island:backdrop-ready` wakeups, animation-aware
 * quantized capture envelopes, and strict latest-frame-wins semantics (0 idle polling when
 * static, 0 mid-spring resize churn, up to 120 Hz zero-stall sync during live desktop motion).
 *
 * Returns true once frames are flowing; false when disabled, hidden, or unsupported (the
 * surface then falls back to the sampled-palette look).
 */
export function useLiveBackdropLens(
  enabled: boolean,
  canvasRef: RefObject<HTMLCanvasElement | null>,
  options: LiveLensOptions = {}
): boolean {
  const [active, setActive] = useState(false);
  const onFrameRef = useRef(options.onFrame);
  onFrameRef.current = options.onFrame;
  const wantsFreshRef = useRef(options.wantsFreshFrame);
  wantsFreshRef.current = options.wantsFreshFrame;
  const targetSizeRef = useRef(options.targetSize ?? null);
  targetSizeRef.current = options.targetSize ?? null;
  const useEnvelopeRef = useRef(Boolean(options.useEnvelopeCropping));
  useEnvelopeRef.current = Boolean(options.useEnvelopeCropping);
  const syncTargetRef = useRef<(() => void) | null>(null);
  const diagRef = options.diagnosticsRef;
  const scale = options.scale ?? CAPTURE_SCALE;

  useEffect(() => {
    const setDiag = (d: LiveLensDiagnostics) => {
      if (diagRef) diagRef.current = d;
    };
    if (!enabled) {
      setActive(false);
      setDiag({ ...INITIAL_LIVE_LENS_DIAGNOSTICS });
      syncTargetRef.current = null;
      return;
    }
    let cancelled = false;
    let timer = 0;
    let shrinkTrimTimer = 0;
    let inFlight = false;
    let readyPending = false;
    let pendingTargetRect: BackdropRect | null = null;
    let eventDriven = false;
    let failures = 0;
    let shown = false;
    let interval = FALLBACK_ACTIVE_MS;
    let fresh = true;
    let unlistenReady: UnlistenFn | null = null;
    /** Exact viewport-local rect currently held in the native capture worker & GPU texture. */
    let activeCapture: { rect: BackdropRect; viewportWidth: number } | null = null;

    setDiag({
      status: 'starting',
      failureCount: 0,
      retryState: 'idle',
      retryIntervalMs: FALLBACK_ACTIVE_MS,
    });

    const clearScheduled = () => {
      if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
    };

    const clearShrinkTrim = () => {
      if (shrinkTrimTimer) {
        window.clearTimeout(shrinkTrimTimer);
        shrinkTrimTimer = 0;
      }
    };

    const getAdjustedActiveRect = (): BackdropRect | null => {
      if (!activeCapture) return null;
      return adjustCapturedRectForViewportResize(
        activeCapture.rect,
        activeCapture.viewportWidth,
        window.innerWidth
      );
    };

    const readLiveRect = (): BackdropRect | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const r = canvas.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return null;
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    };

    const draw = (
      buf: ArrayBuffer,
      capturedRect: BackdropRect,
      viewportWidth: number
    ): boolean => {
      const canvas = canvasRef.current;
      if (!canvas || buf.byteLength < 8) return false;
      if (buf.byteLength === 8) {
        return false;
      }
      const dv = new DataView(buf);
      const w = dv.getUint32(0, true);
      const h = dv.getUint32(4, true);
      if (!w || !h || buf.byteLength < 8 + w * h * 4) return false;
      // A WebGL lens takes the pixels straight into its single-slot latest-frame-wins buffer;
      // the 2D canvas stays empty.
      const consumed =
        onFrameRef.current?.(
          new Uint8Array(buf, 8, w * h * 4),
          w,
          h,
          useEnvelopeRef.current ? capturedRect : undefined,
          viewportWidth
        ) ?? false;
      if (consumed) {
        if (!shown) {
          shown = true;
          setActive(true);
        }
        return true;
      }
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return false;
      ctx.putImageData(new ImageData(new Uint8ClampedArray(buf, 8, w * h * 4), w, h), 0, 0);
      if (!shown) {
        shown = true;
        setActive(true);
      }
      return true;
    };

    const schedule = (ms: number) => {
      if (cancelled) return;
      clearScheduled();
      timer = window.setTimeout(() => pullFrame(), Math.max(0, ms));
    };

    const scheduleShrinkTrim = () => {
      if (cancelled || !useEnvelopeRef.current) return;
      clearShrinkTrim();
      shrinkTrimTimer = window.setTimeout(() => {
        shrinkTrimTimer = 0;
        if (cancelled || document.visibilityState !== 'visible') return;
        const live = readLiveRect();
        if (!live) return;
        const ts = targetSizeRef.current;
        const trimmed = computeCaptureEnvelope(live, ts?.width, ts?.height, 1);
        const adjusted = getAdjustedActiveRect();
        if (classifyCaptureRectChange(live, adjusted) === 'shrink_defer') {
          if (inFlight) {
            pendingTargetRect = trimmed;
            readyPending = true;
          } else {
            clearScheduled();
            pullFrame(trimmed);
          }
        }
      }, ENVELOPE_SHRINK_TRIM_MS);
    };

    const evaluateGeometryChange = (fromTargetProp: boolean) => {
      if (cancelled || document.visibilityState !== 'visible') return;
      const live = readLiveRect();
      if (!live) return;
      if (!useEnvelopeRef.current) {
        // Legacy 2D fallback path without UV cropping: follow live rect directly.
        if (inFlight) {
          readyPending = true;
        } else {
          clearScheduled();
          pullFrame(live);
        }
        return;
      }

      const adjusted = getAdjustedActiveRect();
      const ts = targetSizeRef.current;
      // When React commits a larger targetSize (e.g. hover expand), preemptively check whether
      // the destination rect overflows our current capture envelope so we perform ONE upfront
      // growth capture instead of waiting for intermediate ResizeObserver ticks.
      const probeRect: BackdropRect =
        fromTargetProp && ts && (ts.width > live.width + 2 || ts.height > live.height + 2)
          ? {
              x: live.x + (live.width - ts.width) * 0.5,
              y: live.y,
              width: Math.max(live.width, ts.width),
              height: Math.max(live.height, ts.height),
            }
          : live;

      const action = classifyCaptureRectChange(probeRect, adjusted);
      if (action === 'grow') {
        clearShrinkTrim();
        const env = computeCaptureEnvelope(live, ts?.width, ts?.height);
        if (inFlight) {
          pendingTargetRect = env;
          readyPending = true;
        } else {
          clearScheduled();
          pullFrame(env);
        }
      } else if (action === 'shrink_defer') {
        scheduleShrinkTrim();
      }
      // action === 'none': live rect is fully covered inside the current GPU texture -> 0 IPC!
    };

    syncTargetRef.current = () => evaluateGeometryChange(true);

    const pullFrame = (overrideRect?: BackdropRect) => {
      timer = 0;
      if (cancelled || inFlight) return;
      if (document.visibilityState !== 'visible') {
        schedule(EVENT_DRIVEN_HEARTBEAT_MS);
        return;
      }
      const live = readLiveRect();
      if (!live) {
        schedule(FALLBACK_IDLE_MS);
        return;
      }

      let reqRect: BackdropRect;
      if (overrideRect) {
        reqRect = overrideRect;
      } else if (useEnvelopeRef.current) {
        const adjusted = getAdjustedActiveRect();
        if (adjusted && classifyCaptureRectChange(live, adjusted) !== 'grow') {
          // Steady-state motion or heartbeat: keep the exact stable capture rect so Rust hits
          // the zero-blocking `try_fetch_latest_frame_fast` path instead of triggering resize waits!
          reqRect = adjusted;
        } else {
          const ts = targetSizeRef.current;
          reqRect = computeCaptureEnvelope(live, ts?.width, ts?.height);
        }
      } else {
        reqRect = live;
      }

      const reqVpW = window.innerWidth;
      if (wantsFreshRef.current?.()) fresh = true;
      inFlight = true;
      readyPending = false;
      pendingTargetRect = null;
      const startedAt = performance.now();
      let frameChanged = false;
      const doneBackdropTrace = overrideRect
        ? interactionTracer.markBackdropGrowStart()
        : null;

      invoke<ArrayBuffer>('capture_island_backdrop', {
        x: reqRect.x,
        y: reqRect.y,
        width: reqRect.width,
        height: reqRect.height,
        scale,
        fresh,
      })
        .then((buf) => {
          doneBackdropTrace?.(buf.byteLength);
          failures = 0;
          activeCapture = { rect: reqRect, viewportWidth: reqVpW };
          if (buf.byteLength > 8) {
            fresh = false;
          }
          if (!cancelled) {
            frameChanged = draw(buf, reqRect, reqVpW);
            setDiag({
              status: shown ? 'active' : 'starting',
              failureCount: 0,
              retryState: 'idle',
              retryIntervalMs: eventDriven ? EVENT_DRIVEN_HEARTBEAT_MS : interval,
            });
          }
        })
        .catch((err: unknown) => {
          eventDriven = false;
          const decision = stepCaptureFailure(failures, String(err), interval);
          failures = decision.failures;
          if (!cancelled) {
            setDiag(decision.diagnostics);
            if (decision.deactivate) {
              setActive(false);
              shown = false;
              fresh = true;
              activeCapture = null;
            }
            if (decision.stopPermanently) {
              cancelled = true;
              clearScheduled();
              clearShrinkTrim();
            }
          }
        })
        .finally(() => {
          inFlight = false;
          if (cancelled) return;
          if (failures >= MAX_CAPTURE_FAILURES) {
            schedule(RECOVER_RETRY_MS);
            return;
          }
          // Latest-frame-wins: if a newer DXGI frame or envelope target arrived while in flight,
          // pull it immediately with zero artificial sleep!
          if (readyPending) {
            const nextRect = pendingTargetRect ?? undefined;
            readyPending = false;
            pendingTargetRect = null;
            clearScheduled();
            pullFrame(nextRect);
            return;
          }
          if (eventDriven) {
            schedule(EVENT_DRIVEN_HEARTBEAT_MS);
            return;
          }
          const elapsed = performance.now() - startedAt;
          const step = stepFallbackCadence(interval, elapsed, frameChanged);
          interval = step.nextIntervalMs;
          schedule(step.delayMs);
        });
    };

    // Subscribe to single-shot native DXGI frame-ready wakeups (0 idle polling when static!).
    void listen<number>(BACKDROP_READY_EVENT, () => {
      if (cancelled) return;
      eventDriven = true;
      if (document.visibilityState !== 'visible') return;
      if (inFlight) {
        readyPending = true;
      } else {
        clearScheduled();
        pullFrame();
      }
    })
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlistenReady = fn;
        }
      })
      .catch(() => {
        // Non-Tauri / browser preview: fallback polling stays in charge.
      });

    // Animation-aware ResizeObserver: only captures when live bounds overflow the active envelope;
    // spring shrinks and sub-2px residuals are handled at 0 IPC cost via WebGL2 UV cropping.
    let ro: ResizeObserver | null = null;
    const canvasEl = canvasRef.current;
    if (canvasEl && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => evaluateGeometryChange(false));
      ro.observe(canvasEl);
    }

    const onVisibility = () => {
      if (cancelled) return;
      if (document.visibilityState === 'visible') {
        fresh = true;
        if (!inFlight) {
          clearScheduled();
          pullFrame();
        } else {
          readyPending = true;
        }
      } else {
        clearScheduled();
        clearShrinkTrim();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    schedule(0);

    return () => {
      cancelled = true;
      syncTargetRef.current = null;
      clearScheduled();
      clearShrinkTrim();
      ro?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      if (unlistenReady) {
        unlistenReady();
        unlistenReady = null;
      }
      setActive(false);
      setDiag({ ...INITIAL_LIVE_LENS_DIAGNOSTICS });
      // Show the island in screenshots / screen sharing again and park the capture worker.
      void invoke('release_island_backdrop').catch(() => undefined);
    };
  }, [enabled, canvasRef, scale, diagRef]);

  // React cleanly when the Island's spring target dimensions change (hover expand / collapse /
  // Page Dock switch) so we capture ONE upfront growth envelope instead of per-frame resizes.
  useEffect(() => {
    if (!enabled) return;
    syncTargetRef.current?.();
  }, [enabled, options.targetSize?.width, options.targetSize?.height]);

  return active;
}
