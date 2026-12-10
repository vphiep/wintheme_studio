/**
 * Idle garbage sweeps for every webview window.
 *
 * Chromium collects V8/Oilpan garbage only when a heap reaches its growth limit. The island and
 * the Studio previews animate a lot (inline styles, SVG masks, React renders), so a few page
 * switches or entrances left hundreds of MB of dead objects resident until a GC happened to run
 * (measured: one sweep took a churned app from 535 to 400 MB). The webviews are started with
 * `--js-flags=--expose-gc` (see `WEBVIEW_BROWSER_ARGS` in `webview_power.rs`), which gives us
 * `gc()`; this module runs a full "last-resort" collection (all generations, compaction, memory
 * returned to the OS) once things are idle. It costs ~10-50 ms of main thread, so it only runs
 * after a quiet period and at most once per `MIN_GAP_MS`.
 */

type GcOptions = {
  type?: 'major' | 'minor';
  execution?: 'sync' | 'async';
  flavor?: 'regular' | 'last-resort';
};
type GcFn = (options?: GcOptions) => unknown;

/** Background sweep cadence. */
export const SWEEP_INTERVAL_MS = 60_000;
/** Quiet time after a page switch / burst of animation before sweeping. */
export const SETTLE_DELAY_MS = 4_000;
/** Never sweep more often than this (each sweep pauses the page briefly). */
export const MIN_GAP_MS = 15_000;

interface JanitorHost {
  gc: GcFn | null;
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
  whenIdle: (fn: () => void) => void;
}

function defaultHost(): JanitorHost {
  const g = (globalThis as { gc?: unknown }).gc;
  return {
    gc: typeof g === 'function' ? (g as GcFn) : null,
    now: () => performance.now(),
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
    setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
    clearInterval: (id) => globalThis.clearInterval(id as ReturnType<typeof setInterval>),
    whenIdle: (fn) => {
      const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number })
        .requestIdleCallback;
      if (typeof ric === 'function') ric(fn, { timeout: 5_000 });
      else globalThis.setTimeout(fn, 0);
    },
  };
}

export interface MemoryJanitor {
  /** Ask for a sweep once things have been quiet for `delayMs` (debounced). */
  request: (delayMs?: number) => void;
  /** Runs a sweep now unless one ran within `MIN_GAP_MS`. Returns whether it ran. */
  sweep: () => boolean;
  stop: () => void;
}

export function createMemoryJanitor(host: JanitorHost = defaultHost()): MemoryJanitor {
  const gc = host.gc;
  let lastSweep = Number.NEGATIVE_INFINITY;
  let settleTimer: unknown = null;
  let interval: unknown = null;

  const sweep = (): boolean => {
    if (!gc) return false;
    const now = host.now();
    if (now - lastSweep < MIN_GAP_MS) return false;
    lastSweep = now;
    try {
      gc({ type: 'major', execution: 'sync', flavor: 'last-resort' });
    } catch {
      try {
        gc(); // older V8: no options object
      } catch {
        return false;
      }
    }
    return true;
  };

  const request = (delayMs = SETTLE_DELAY_MS) => {
    if (!gc) return;
    if (settleTimer !== null) host.clearTimeout(settleTimer);
    settleTimer = host.setTimeout(() => {
      settleTimer = null;
      host.whenIdle(sweep);
    }, delayMs);
  };

  if (gc) interval = host.setInterval(() => host.whenIdle(sweep), SWEEP_INTERVAL_MS);

  return {
    request,
    sweep,
    stop: () => {
      if (settleTimer !== null) host.clearTimeout(settleTimer);
      if (interval !== null) host.clearInterval(interval);
      settleTimer = null;
      interval = null;
    },
  };
}

let shared: MemoryJanitor | null = null;

/** Starts the per-window janitor (idempotent) and sweeps whenever the window gets hidden. */
export function startMemoryJanitor(): MemoryJanitor {
  if (shared) return shared;
  shared = createMemoryJanitor();
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') shared?.request(1_000);
    });
  }
  return shared;
}

/** Debounced sweep request, e.g. after a Studio page switch. No-op without `gc()`. */
export function requestGarbageSweep(delayMs?: number): void {
  startMemoryJanitor().request(delayMs);
}
