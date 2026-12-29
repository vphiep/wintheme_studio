/** Resolution steps taken when the graphics card cannot keep up. */
const SCALES = [1, 0.8, 0.62, 0.5];
/** Longer gaps are pauses (hidden window, blocked page), not a slow graphics card. */
const PAUSE_MS = 250;
const AVERAGE_MS = 280;
/** Late frames for this long lower the resolution; a hitch while a song changes does not. */
const SLOW_MS = 3000;
/** Punctual frames for this long raise it again, later each time it turned out to be too much. */
const SMOOTH_MS = 8000;
const MAX_SMOOTH_MS = 300_000;
/** A raise that fails this soon was too much. */
const PROBATION_MS = 30_000;
/** Lowering made no difference: the delay is not in the drawing, so leave it alone for a while. */
const POINTLESS_MS = 60_000;

/**
 * Picks the render resolution from how punctual the frames are. Thin lines turn coarse and
 * burnt-out at a low resolution, so it only stays low while that really buys smooth motion.
 */
export class ResolutionGovernor {
  private step = 0;
  private best = 1000;
  private average = 0;
  private slowFor = 0;
  private smoothFor = 0;
  private smoothNeeded = SMOOTH_MS;
  private sinceRaise = Infinity;
  private averageBefore = 0;
  private excused = 0;

  get scale(): number {
    return SCALES[this.step];
  }

  /** Another scene: what was learnt about the last one does not apply. */
  reset() {
    this.step = 0;
    this.average = this.slowFor = this.smoothFor = this.averageBefore = this.excused = 0;
    this.smoothNeeded = SMOOTH_MS;
    this.sinceRaise = Infinity;
  }

  /** Late frames in the next `ms` have a known cause (a new cover is being prepared). */
  excuse(ms: number) {
    this.excused = Math.max(this.excused, ms);
    this.slowFor = 0;
  }

  /** Feed every frame gap; true when `scale` has changed. */
  watch(gapMs: number, frameMs: number): boolean {
    if (gapMs > PAUSE_MS) return false;
    this.best = Math.min(this.best, Math.max(4, gapMs));
    this.average += (gapMs - this.average) * (1 - Math.exp(-gapMs / AVERAGE_MS));
    this.sinceRaise += gapMs;
    const due = Math.max(this.best, frameMs, 1000 / 60);
    this.smoothFor = this.average < due * 1.15 ? this.smoothFor + gapMs : 0;
    if (this.excused > 0) {
      this.excused -= gapMs;
      return false;
    }
    this.slowFor = this.average > due * 1.45 ? this.slowFor + gapMs : 0;
    if (this.slowFor > SLOW_MS) return this.lower();
    if (this.step > 0 && this.smoothFor > this.smoothNeeded) {
      this.step -= 1;
      this.smoothFor = this.sinceRaise = this.averageBefore = 0;
      return true;
    }
    return false;
  }

  private lower(): boolean {
    this.slowFor = 0;
    if (this.sinceRaise < PROBATION_MS) this.smoothNeeded = Math.min(MAX_SMOOTH_MS, this.smoothNeeded * 3);
    this.sinceRaise = Infinity;
    if (this.averageBefore > 0 && this.average > this.averageBefore * 0.9) {
      this.step = 0;
      this.averageBefore = 0;
      this.excused = POINTLESS_MS;
      return true;
    }
    if (this.step === SCALES.length - 1) return false;
    this.averageBefore = this.average;
    this.step += 1;
    return true;
  }
}
