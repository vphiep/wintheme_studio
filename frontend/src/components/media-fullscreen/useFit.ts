import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * Sizes the view inside a box by the user's scale, and smaller where it would not fit: whatever is
 * combined (large cover, wide gaps, big buttons, a low window), the controls stay on the screen.
 * The view reads the result from `--fs-fit`.
 *
 * `look` is whatever else changes the size of things: the view is measured anew with it.
 *
 * Returns the ref for the box. A callback, because a new view's box only appears once the old one
 * has left: an effect would still be looking at the old one.
 */
export function useFit(scale: number, look: unknown) {
  const wanted = useRef(scale);
  const refit = useRef<((fresh: boolean) => void) | null>(null);
  const stop = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    wanted.current = scale;
    refit.current?.(true);
  }, [scale, look]);

  return useCallback((el: HTMLElement | null) => {
    stop.current?.();
    stop.current = refit.current = null;
    const view = el?.firstElementChild as HTMLElement | null | undefined;
    if (!el || !view) return;
    let shown = 0;
    let size = '';
    // Once made to fit the width, a view no longer tells how wide it wanted to be.
    let narrow = Infinity;
    const fit = (fresh: boolean) => {
      const now = `${el.clientWidth}x${el.clientHeight}`;
      if (fresh || now !== size) {
        size = now;
        shown = wanted.current;
        narrow = Infinity;
        el.style.setProperty('--fs-fit', String(shown));
      }
      const css = getComputedStyle(el);
      const room = el.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
      // These count in the zoomed element's own pixels.
      const height = Math.max(view.offsetHeight, view.scrollHeight);
      if (room <= 0 || !height) return;
      if (view.scrollWidth > view.clientWidth + 4) narrow = Math.min(narrow, (shown * view.clientWidth) / view.scrollWidth);
      const next = Math.max(0.35, Math.min(wanted.current, narrow, room / height));
      if (Math.abs(next - shown) < 0.004) return;
      shown = next;
      el.style.setProperty('--fs-fit', next.toFixed(3));
    };
    fit(true);
    refit.current = fit;
    // In the next frame: changing a size inside the observer's own round makes it report a loop.
    let frame = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fit(false));
    });
    ro.observe(el);
    ro.observe(view);
    stop.current = () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, []);
}
