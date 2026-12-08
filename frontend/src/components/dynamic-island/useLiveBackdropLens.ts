import { useEffect, useState, type RefObject } from 'react';
import { invoke } from '@tauri-apps/api/core';

/** ~30 fps while the desktop behind the island moves; a frosted lens needs no more. */
const FRAME_MS = 33;
/** Static desktop: back off step by step to ~6 fps (the backend skips unchanged frames). */
const IDLE_FRAME_MS = 160;
const IDLE_STEP_MS = 32;
/** Physical pixels are downsampled; the lens frosts them anyway. */
const CAPTURE_SCALE = 0.5;
const MAX_FAILURES = 4;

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
  canvasRef: RefObject<HTMLCanvasElement | null>
): boolean {
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setActive(false);
      return;
    }
    let cancelled = false;
    let raf = 0;
    let inFlight = false;
    let last = 0;
    let failures = 0;
    let shown = false;
    let interval = FRAME_MS;
    let fresh = true;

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

    const frame = (ts: number) => {
      if (cancelled) return;
      raf = requestAnimationFrame(frame);
      if (inFlight || ts - last < interval || document.visibilityState !== 'visible') return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const r = canvas.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return;
      inFlight = true;
      last = ts;
      invoke<ArrayBuffer>('capture_island_backdrop', {
        x: r.left,
        y: r.top,
        width: r.width,
        height: r.height,
        scale: CAPTURE_SCALE,
        fresh,
      })
        .then((buf) => {
          failures = 0;
          fresh = false;
          if (!cancelled) draw(buf);
        })
        .catch(() => {
          failures += 1;
          if (failures >= MAX_FAILURES && !cancelled) {
            // Unsupported (older Windows) or capture denied: stop and fall back.
            cancelled = true;
            cancelAnimationFrame(raf);
            setActive(false);
          }
        })
        .finally(() => {
          inFlight = false;
        });
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      setActive(false);
      // Show the island in screenshots / screen sharing again.
      void invoke('release_island_backdrop').catch(() => undefined);
    };
  }, [enabled, canvasRef]);

  return active;
}
