/**
 * Endless motion is what keeps an "idle" island busy: a 200 Hz display redraws every layer above
 * the desktop 200 times a second for a spinning icon that moves less than a pixel per redraw.
 * These helpers move decorations in steps, only as often as the movement can be seen, and put all
 * steps on one shared 30 Hz grid: five decorations stepping at unrelated moments would redraw the
 * island five times as often as five that step together.
 */
export const MOTION_GRID_MS = 1000 / 30;

/** Grid ticks per step to choose from; half a tick (60 fps) is for large discs. */
const SPIN_TICKS = [3, 2, 1, 0.5];
/** Wake up this long before the frame is due: timers are late by a few milliseconds. */
const TIMER_LEAD_MS = 6;
const MIN_TIMER_MS = 4;
/** Drawing loops start their frames on multiples of this (half a 60 fps frame). */
const DRAW_GRID_MS = 1000 / 120;
/** Rounding slack when a display frame is compared with a tick. */
const TICK_SLACK_MS = 0.1;
/** On a display about as slow as the loop, a frame this close to a full period is taken as is. */
const PERIOD_SLACK_MS = 0.4;

/** `animation-timing-function` for one endless turn: the rim moves one or two pixels per step. */
export function spinTiming(diameterPx: number, seconds: number): string {
  const ticks = (seconds * 1000) / MOTION_GRID_MS;
  const rim = Math.PI * Math.max(0, diameterPx);
  const perStep =
    SPIN_TICKS.find((t) => rim / (ticks / t) <= 1.5) ?? SPIN_TICKS[SPIN_TICKS.length - 1];
  return `steps(${Math.max(1, Math.round(ticks / perStep))})`;
}

/** Duration and timing function for text gliding `distancePx` at about `speed` px/s. */
export function glideTiming(distancePx: number, speed: number) {
  const ticks = Math.max(1, Math.round((distancePx / Math.max(8, speed)) * (1000 / MOTION_GRID_MS)));
  return { durationMs: ticks * MOTION_GRID_MS, easing: `steps(${ticks})` };
}

/** How long to wait so that the next frame falls on the grid, at least about one tick away. */
export function nextGridWait(now: number): number {
  const wait = MOTION_GRID_MS - (now % MOTION_GRID_MS);
  return (wait < MOTION_GRID_MS / 2 ? wait + MOTION_GRID_MS : wait) + TIMER_LEAD_MS;
}

/** Start of the first period after `now`, on the timeline all loops and animations share. */
export function nextDrawTick(now: number, periodMs: number): { at: number; period: number } {
  const period = Math.max(1, Math.round(periodMs / DRAW_GRID_MS)) * DRAW_GRID_MS;
  return { at: (Math.floor((now + TICK_SLACK_MS) / period) + 1) * period, period };
}

/** Start time moved to the nearest grid tick (an invisible shift of at most half a tick). */
export function snapToGrid(startTime: number): number {
  return Math.round(startTime / MOTION_GRID_MS) * MOTION_GRID_MS;
}

function isStepped(animation: Animation): boolean {
  const effect = animation.effect as KeyframeEffect | null;
  if (!effect) return false;
  return (
    String(effect.getTiming().easing).startsWith('steps') ||
    effect.getKeyframes().some((k) => String(k.easing).startsWith('steps'))
  );
}

/** Puts the stepped animations of one element on the shared grid. */
export function alignSteppedMotion(element: Element) {
  for (const animation of element.getAnimations()) {
    if (!isStepped(animation)) continue;
    void animation.ready
      .then(() => {
        const start = animation.startTime;
        if (typeof start !== 'number' || animation.playState !== 'running') return;
        const snapped = snapToGrid(start);
        if (Math.abs(snapped - start) > 0.5) animation.startTime = snapped;
      })
      .catch(() => undefined);
  }
}

/** Aligns every stepped CSS animation and transition in this window as it starts. */
export function installMotionGrid() {
  const onStart = (event: Event) => {
    if (event.target instanceof Element) alignSteppedMotion(event.target);
  };
  document.addEventListener('animationstart', onStart);
  document.addEventListener('transitionrun', onStart);
}

const frameStarts = new Set<() => void>();
let startedFrame = -1;

/**
 * Runs `fn` once at the start of every display frame in which a `FramePacer` draws, before the
 * first of them: all loops of a frame then see the same input. Costs nothing while none runs.
 */
export function onFrameStart(fn: () => void): () => void {
  // Its own entry: the same `fn` may be registered again before the first one is taken back.
  const entry = () => fn();
  frameStarts.add(entry);
  return () => void frameStarts.delete(entry);
}

/** Exported for tests; `now` is the time stamp all callbacks of one display frame share. */
export function startFrame(now: number) {
  if (now === startedFrame) return;
  startedFrame = now;
  frameStarts.forEach((fn) => fn());
}

/**
 * `requestAnimationFrame` for loops slower than the display: sleeps on a timer, then asks for one
 * frame, instead of waking the page on every refresh only to skip most of them.
 */
export class FramePacer {
  private raf: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  get pending(): boolean {
    return this.raf !== null || this.timer !== null;
  }

  /** Runs `callback` on a display frame about `waitMs` from now (0 = the next one). */
  request(callback: (now: number) => void, waitMs = 0) {
    this.cancel();
    const sleep = waitMs - TIMER_LEAD_MS;
    if (sleep < MIN_TIMER_MS) this.requestFrame(callback);
    else {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.requestFrame(callback);
      }, sleep);
    }
  }

  /**
   * Runs `callback` on the first display frame of the next period. Loops that draw side by side
   * (scene, backdrop, dial) then draw on the same frames: at unrelated moments their rates would
   * add up, and the whole window would be composed anew for each of them.
   */
  requestTick(callback: (now: number) => void, now: number, periodMs: number) {
    const { at, period } = nextDrawTick(now, periodMs);
    const attempt = (t: number) => {
      if (t >= at - TICK_SLACK_MS || t - now >= period - PERIOD_SLACK_MS) callback(t);
      else this.requestFrame(attempt);
    };
    this.request(attempt, at - now);
  }

  cancel() {
    if (this.raf !== null) cancelAnimationFrame(this.raf);
    if (this.timer !== null) clearTimeout(this.timer);
    this.raf = null;
    this.timer = null;
  }

  private requestFrame(callback: (now: number) => void) {
    this.raf = requestAnimationFrame((now) => {
      this.raf = null;
      startFrame(now);
      callback(now);
    });
  }
}
