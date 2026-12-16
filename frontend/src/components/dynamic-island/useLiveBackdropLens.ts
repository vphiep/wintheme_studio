import { useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  INITIAL_LIVE_LENS_DIAGNOSTICS,
  MAX_CAPTURE_FAILURES,
  RECOVER_RETRY_MS,
  stepCaptureFailure,
  type LiveLensDiagnostics,
} from './captureRecovery.ts';

export {
  INITIAL_LIVE_LENS_DIAGNOSTICS,
  MAX_CAPTURE_FAILURES,
  RECOVER_RETRY_MS,
  stepCaptureFailure,
  type LiveLensDiagnostics,
};

/** ~30 fps while the desktop behind the island moves; a frosted lens needs no more. */
const FRAME_MS = 33;
/** Static desktop: back off step by step to ~4 fps (the backend skips unchanged frames). */
const IDLE_FRAME_MS = 250;
const IDLE_STEP_MS = 36;
/** Physical pixels are downsampled; the lens frosts them anyway. */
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
 * Live Liquid Glass lens for the desktop overlay: streams the desktop pixels directly BEHIND
 * `canvasRef` (native capture, the island itself excluded) into that canvas, where CSS/SVG
 * filters refract and frost them. A transparent WebView2 window cannot see the desktop, so this
 * is what gives the overlay real lensing instead of a painted approximation.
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
    let last = 0;
    let failures = 0;
    let shown = false;
    let interval = FRAME_MS;
    let fresh = true;
    setDiag({ status: 'starting', failureCount: 0, retryState: 'idle', retryIntervalMs: FRAME_MS });

    const draw = (buf: ArrayBuffer) => {
      const canvas = canvasRef.current;
      if (!canvas || buf.byteLength < 8) return;
      if (buf.byteLength === 8) {
        // Unchanged frame: keep the current pixels and poll a little less often.
        interval = Math.min(IDLE_FRAME_MS, interval + IDLE_STEP_MS);
        return;
      }
      interval = FRAME_MS;
      const dv = new DataView(buf);
      const w = dv.getUint32(0, true);
      const h = dv.getUint32(4, true);
      if (!w || !h || buf.byteLength < 8 + w * h * 4) return;
      // A WebGL lens takes the pixels straight to its texture; the 2D canvas then stays empty.
      const consumed = onFrameRef.current?.(new Uint8Array(buf, 8, w * h * 4), w, h) ?? false;
      if (consumed) {
        if (!shown) {
          shown = true;
          setActive(true);
        }
        return;
      }
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return;
      ctx.putImageData(new ImageData(new Uint8ClampedArray(buf, 8, w * h * 4), w, h), 0, 0);
      if (!shown) {
        shown = true;
        setActive(true);
      }
    };

    // A timer, not requestAnimationFrame: polling on every display frame woke the overlay's
    // main thread up to 200 times a second (high refresh screens) just to skip most of them.
    const schedule = (ms: number) => {
      if (!cancelled) timer = window.setTimeout(frame, ms);
    };
    const frame = () => {
      if (cancelled) return;
      const now = performance.now();
      if (inFlight) return;
      if (now - last < interval) return schedule(interval - (now - last));
      if (document.visibilityState !== 'visible') return schedule(IDLE_FRAME_MS);
      const canvas = canvasRef.current;
      if (!canvas) return schedule(IDLE_FRAME_MS);
      const r = canvas.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return schedule(IDLE_FRAME_MS);
      if (wantsFreshRef.current?.()) fresh = true;
      inFlight = true;
      last = now;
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
          fresh = false;
          if (!cancelled) {
            draw(buf);
            setDiag({
              status: shown ? 'active' : 'starting',
              failureCount: 0,
              retryState: 'idle',
              retryIntervalMs: interval,
            });
          }
        })
        .catch((err: unknown) => {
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
              window.clearTimeout(timer);
            }
          }
        })
        .finally(() => {
          inFlight = false;
          // A transient run of failures (UAC / lock screen / display change) used to turn the
          // lens off for good, leaving the denser CSS fallback until restart. Keep retrying slowly.
          schedule(failures >= MAX_CAPTURE_FAILURES ? RECOVER_RETRY_MS : interval);
        });
    };
    schedule(0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      setActive(false);
      setDiag({ ...INITIAL_LIVE_LENS_DIAGNOSTICS });
      // Show the island in screenshots / screen sharing again.
      void invoke('release_island_backdrop').catch(() => undefined);
    };
  }, [enabled, canvasRef, scale, diagRef]);

  return active;
}
