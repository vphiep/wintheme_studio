/**
 * IslandVisibilityController — the single owner of the island's temporary-dismiss lifecycle.
 *
 *   VISIBLE ⇄ HOVERED ─dismiss→ DISMISSING ─exit done→ TEMPORARILY_HIDDEN ─restore→ RESTORING ─entrance done→ VISIBLE
 *
 * The restore deadline is owned by the native side (Rust `hide_temporarily`, one generation
 * counter, so it can never fire twice). This controller only keeps a local deadline when the
 * native scheduler is unavailable (browser preview), and a safety net that never leaves the
 * island stuck mid-animation. No React component owns any of these timers.
 */
export type IslandVisibilityState =
  | 'VISIBLE'
  | 'HOVERED'
  | 'DISMISSING'
  | 'TEMPORARILY_HIDDEN'
  | 'RESTORING';

export type RestoreReason = 'timeout' | 'manual' | 'activity';

export interface IslandVisibilityEffects {
  /** Play the exit animation; call `exitFinished()` when it is done. */
  playExit(): void;
  /** Hide the window natively for `durationMs`. Resolves true when the native side owns the deadline. */
  hideWindow(durationMs: number): Promise<boolean>;
  /** Restore before the native deadline (manual restore). */
  requestNativeRestore(): Promise<boolean>;
  /** Play the restore entrance; call `restoreFinished()` when it is done. */
  playRestore(reason: RestoreReason): void;
  setTimeout?(fn: () => void, ms: number): unknown;
  clearTimeout?(handle: unknown): void;
}

/** Longest an exit / restore animation may take before the controller moves on anyway. */
export const VISIBILITY_ANIMATION_GUARD_MS = 4_000;

export class IslandVisibilityController {
  private current: IslandVisibilityState = 'VISIBLE';
  private readonly listeners = new Set<(s: IslandVisibilityState) => void>();
  private readonly effects: IslandVisibilityEffects;
  private localDeadline: unknown = null;
  private guard: unknown = null;
  private durationMs = 15_000;
  private nativeOwnsDeadline = false;
  /** Bumped on every dismiss; async results from an older dismiss are ignored. */
  private cycle = 0;

  constructor(effects: IslandVisibilityEffects) {
    this.effects = effects;
  }

  get state(): IslandVisibilityState {
    return this.current;
  }

  /** True while the island is not interactive (leaving, hidden or coming back). */
  get isAway(): boolean {
    return this.current === 'DISMISSING' || this.current === 'TEMPORARILY_HIDDEN' || this.current === 'RESTORING';
  }

  subscribe(fn: (s: IslandVisibilityState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  setHovered(hovered: boolean) {
    if (hovered && this.current === 'VISIBLE') this.set('HOVERED');
    else if (!hovered && this.current === 'HOVERED') this.set('VISIBLE');
  }

  /** Hover-button activation. Ignored unless the island is visible (no double dismiss). */
  dismiss(durationMs: number): boolean {
    if (this.current !== 'VISIBLE' && this.current !== 'HOVERED') return false;
    this.cycle += 1;
    this.durationMs = Math.min(600_000, Math.max(1_000, Math.round(durationMs)));
    this.set('DISMISSING');
    this.armGuard(() => this.exitFinished());
    this.effects.playExit();
    return true;
  }

  /** The exit animation finished (or its guard fired): hide the window and arm the deadline. */
  exitFinished() {
    if (this.current !== 'DISMISSING') return;
    this.clearGuard();
    this.set('TEMPORARILY_HIDDEN');
    const cycle = this.cycle;
    this.nativeOwnsDeadline = false;
    void this.effects.hideWindow(this.durationMs).then(
      (native) => this.onHidden(cycle, native),
      () => this.onHidden(cycle, false)
    );
  }

  private onHidden(cycle: number, native: boolean) {
    if (cycle !== this.cycle || this.current !== 'TEMPORARILY_HIDDEN') return;
    this.nativeOwnsDeadline = native;
    if (!native) {
      // No native scheduler (browser preview): this is the one and only deadline.
      this.localDeadline = this.schedule(() => {
        this.localDeadline = null;
        this.restore('timeout');
      }, this.durationMs);
    }
  }

  /**
   * Restore now. Called by the native deadline event (`timeout` / `manual` hotkey), or locally
   * (`manual` / `activity`), which also cancels the native deadline. Idempotent.
   */
  restore(reason: RestoreReason, opts: { fromNative?: boolean } = {}): boolean {
    if (this.current === 'DISMISSING') {
      // Restored while still animating out: stop hiding and come straight back.
      this.cycle += 1;
      this.clearGuard();
    } else if (this.current !== 'TEMPORARILY_HIDDEN') {
      return false;
    }
    this.cancelLocalDeadline();
    if (!opts.fromNative && this.nativeOwnsDeadline) {
      void this.effects.requestNativeRestore().catch(() => undefined);
    }
    this.nativeOwnsDeadline = false;
    this.set('RESTORING');
    this.armGuard(() => this.restoreFinished());
    this.effects.playRestore(reason);
    return true;
  }

  restoreFinished() {
    if (this.current !== 'RESTORING') return;
    this.clearGuard();
    this.set('VISIBLE');
  }

  /**
   * The window was closed / parked by the app (tray, settings) while dismissed: the native side
   * already dropped its deadline, so just forget the dismiss without animating.
   */
  reset() {
    this.cycle += 1;
    this.cancelLocalDeadline();
    this.clearGuard();
    this.nativeOwnsDeadline = false;
    this.set('VISIBLE');
  }

  dispose() {
    this.cancelLocalDeadline();
    this.clearGuard();
    this.listeners.clear();
  }

  private set(next: IslandVisibilityState) {
    if (next === this.current) return;
    this.current = next;
    for (const fn of [...this.listeners]) fn(next);
  }

  private schedule(fn: () => void, ms: number): unknown {
    return (this.effects.setTimeout ?? ((f: () => void, t: number) => setTimeout(f, t)))(fn, ms);
  }

  private unschedule(handle: unknown) {
    if (handle === null) return;
    (this.effects.clearTimeout ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>)))(handle);
  }

  private cancelLocalDeadline() {
    this.unschedule(this.localDeadline);
    this.localDeadline = null;
  }

  private armGuard(fn: () => void) {
    this.clearGuard();
    this.guard = this.schedule(() => {
      this.guard = null;
      fn();
    }, VISIBILITY_ANIMATION_GUARD_MS);
  }

  private clearGuard() {
    this.unschedule(this.guard);
    this.guard = null;
  }
}
