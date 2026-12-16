import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { useReducedMotion } from 'framer-motion';
import { ForegroundTransition, FOREGROUND_TRANSITION_MS } from './foregroundTransition.ts';

/**
 * Owns the adaptive foreground CSS variables (`--foreground-*`, `--glass-*`, `--text-*`) of one
 * glass surface and moves them smoothly to each new target from the foreground resolver.
 *
 * The variables are written straight onto `ref`'s element: React does not re-render per frame,
 * and the element's `style` prop must NOT also set these variables (it would snap them back).
 * Use `color: var(--foreground-primary)` there instead of a literal colour.
 *
 * Reduced motion: the colours switch at once.
 */
export function useForegroundTransition(
  ref: RefObject<HTMLElement | null>,
  vars: Record<string, string>,
  settleMs = FOREGROUND_TRANSITION_MS
): void {
  const reduced = Boolean(useReducedMotion());
  const ctrlRef = useRef<ForegroundTransition | null>(null);
  const rafRef = useRef(0);
  const appliedRef = useRef<HTMLElement | null>(null);

  // Layout effect: the first colours are on the element before the first paint.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const now = performance.now();
    const write = (values: Record<string, string>) => {
      for (const [k, v] of Object.entries(values)) el.style.setProperty(k, v);
    };
    let ctrl = ctrlRef.current;
    if (!ctrl || appliedRef.current !== el) {
      ctrl = new ForegroundTransition(vars, settleMs);
      ctrlRef.current = ctrl;
      appliedRef.current = el;
      write(vars);
      return;
    }
    const changed = ctrl.retarget(vars, now, reduced);
    if (reduced) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
      if (changed) write(ctrl.sample(now).values);
      return;
    }
    // One loop per surface; a retarget mid-flight just changes where the loop is heading.
    if (rafRef.current || ctrl.sample(now).settled) return;
    const step = () => {
      const c = ctrlRef.current;
      const target = appliedRef.current;
      if (!c || !target) {
        rafRef.current = 0;
        return;
      }
      const { values, settled } = c.sample(performance.now());
      for (const [k, v] of Object.entries(values)) target.style.setProperty(k, v);
      rafRef.current = settled ? 0 : requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  }, [ref, vars, reduced, settleMs]);

  useEffect(
    () => () => {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    },
    []
  );
}
