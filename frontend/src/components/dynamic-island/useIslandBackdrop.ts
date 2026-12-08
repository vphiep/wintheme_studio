import { useEffect, useState } from 'react';
import { tauriClient } from '../../services/tauriClient';
import type { BackdropProbe } from '../../design-system/liquid-glass';

const POLL_MS = 1600;

const toHex = (c: [number, number, number]) =>
  `#${c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;

/**
 * Environmental probe for the shared LiquidGlassMaterial engine: samples the real desktop
 * pixels beside the overlay window (native GDI, a few microseconds) at a low rate. Updates
 * only when the backdrop meaningfully changes, so React re-renders stay rare. Paused while
 * the document is hidden or when disabled.
 */
export function useIslandBackdrop(enabled: boolean): BackdropProbe | null {
  const [probe, setProbe] = useState<BackdropProbe | null>(null);

  useEffect(() => {
    if (!enabled) {
      setProbe(null);
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    let last: { l: number; c: [number, number, number] } | null = null;

    const tick = async () => {
      if (cancelled) return;
      if (document.visibilityState === 'visible') {
        try {
          const s = await tauriClient.sampleIslandBackdrop();
          if (!cancelled && s.valid) {
            const moved =
              !last ||
              Math.abs(last.l - s.luminance) > 0.03 ||
              s.color.some((v, i) => Math.abs(v - last!.c[i]) > 10);
            if (moved) {
              last = { l: s.luminance, c: s.color };
              setProbe({ luminance: s.luminance, color: toHex(s.color), contrast: s.contrast });
            }
          }
        } catch {
          /* sampling is best-effort */
        }
      }
      if (!cancelled) timer = window.setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [enabled]);

  return probe;
}
