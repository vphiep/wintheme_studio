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
import {
  BACKDROP_READY_EVENT,
  EVENT_DRIVEN_HEARTBEAT_MS,
  FALLBACK_ACTIVE_MS,
  FALLBACK_IDLE_MS,
  stepFallbackCadence,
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
  onFrame?: (pixels: Uint8Array, width: number, height: number) => boolean;
  /** Capture resolution, as a share of physical pixels (default 0.5). */
  scale?: number;
  /**
   * Asked before each capture: true when the consumer lost its pixels (a restored WebGL
   * context) and needs a full frame even if the desktop did not change.
   */
  wantsFreshFrame?: () => boolean;
  /** Optional ref updated in place (0 React re-renders) for runtime diagnostics. */
  diagnosticsRef?: MutableRefObject<LiveLensDiagnostics>;
}

/**
 * Live Liquid Glass lens for the desktop overlay: receives desktop pixels directly BEHIND
 * `canvasRef` from the asynchronous native DXGI Desktop Duplication (or reusable-DIB GDI
 * fallback) capture worker, using event-driven `island:backdrop-ready` wakeups and strict
 * latest-frame-wins semantics (0 idle polling when static, up to 120 Hz zero-stall sync while
 * dragging windows behind the Island).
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
  const diagRef = options.diagnosticsRef;
  const scale = options.scale ?? CAPTURE_SCALE;

  useEffect(() => {
    const setDiag = (d: LiveLensDiagnostics) => {
      if (diagRef) diagRef.current = d;
    };
    if (!enabled) {
      setActive(false);
      setDiag({ ...INITIAL_LIVE_LENS_DIAGNOSTICS });
      return;
    }
    let cancelled = false;
    let timer = 0;
    let inFlight = false;
    let readyPending = false;
    let eventDriven = false;
    let failures = 0;
    let shown = false;
    let interval = FALLBACK_ACTIVE_MS;
    let fresh = true;
    let unlistenReady: UnlistenFn | null = null;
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

    const draw = (buf: ArrayBuffer): boolean => {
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
      const consumed = onFrameRef.current?.(new Uint8Array(buf, 8, w * h * 4), w, h) ?? false;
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
      timer = window.setTimeout(pullFrame, Math.max(0, ms));
    };

    const pullFrame = () => {
      timer = 0;
      if (cancelled || inFlight) return;
      if (document.visibilityState !== 'visible') {
        schedule(EVENT_DRIVEN_HEARTBEAT_MS);
        return;
      }
      const canvas = canvasRef.current;
      if (!canvas) {
        schedule(FALLBACK_IDLE_MS);
        return;
      }
      const r = canvas.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) {
        schedule(FALLBACK_IDLE_MS);
        return;
      }
      if (wantsFreshRef.current?.()) fresh = true;
      inFlight = true;
      readyPending = false;
      const startedAt = performance.now();
      let frameChanged = false;

      invoke<ArrayBuffer>('capture_island_backdrop', {
        x: r.left,
        y: r.top,
        width: r.width,
        height: r.height,
        scale,
        fresh,
      })
        .then((buf) => {
          failures = 0;
          if (buf.byteLength > 8) {
            fresh = false;
          }
          if (!cancelled) {
            frameChanged = draw(buf);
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
              // Show the lens again with the first good frame after recovering.
              shown = false;
              fresh = true;
            }
            if (decision.stopPermanently) {
              // Older Windows without WDA_EXCLUDEFROMCAPTURE: the CSS glass stays in charge.
              cancelled = true;
              clearScheduled();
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
          // Latest-frame-wins: if the native capture worker signaled a newer frame while this
          // IPC call was in flight, pull it immediately with zero artificial sleep!
          if (readyPending) {
            readyPending = false;
            schedule(0);
            return;
          }
          if (eventDriven) {
            // Event-driven DXGI wakeup handles all motion; keep only a gentle safety heartbeat.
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

    // Immediately sync capture target rect when the Island expands, collapses, or resizes.
    let ro: ResizeObserver | null = null;
    const canvasEl = canvasRef.current;
    if (canvasEl && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        if (cancelled || document.visibilityState !== 'visible') return;
        if (inFlight) {
          readyPending = true;
        } else {
          clearScheduled();
          pullFrame();
        }
      });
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
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    schedule(0);

    return () => {
      cancelled = true;
      clearScheduled();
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

  return active;
}
