/**
 * Foreground transition controller for adaptive typography on Liquid Glass.
 *
 * The foreground resolver (`resolveGlassAppearance`) decides WHAT the label / icon colours should
 * be for the current backdrop; it never animates. This module moves the rendered colours toward
 * that target:
 *
 * - every semantic token (primary, secondary, tertiary, muted, icons, chrome fills) moves on the
 *   same clock, so their hierarchy is kept at every frame;
 * - colours are interpolated in OKLab (perceptual), alpha linearly;
 * - motion is a critically damped spring per channel: a new target mid-flight retargets from the
 *   current colour AND keeps its velocity — no restart from the old colour, no waiting;
 * - the spring crosses the low-contrast middle (where light and dark ink are both mid-grey) fast:
 *   ~70 ms between 30 % and 70 % of the way.
 *
 * DOM-free and deterministic (time is passed in), so it can be unit tested.
 */

export type Rgba = [number, number, number, number];
type Lab4 = [number, number, number, number];

/** Reaches ~98 % of the way in about this many ms (fully settled ~1.4× later). */
export const FOREGROUND_TRANSITION_MS = 260;

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

/** Parses #rgb, #rrggbb, #rrggbbaa, rgb(), rgba() and `transparent`. Null if not a colour. */
export function parseCssColor(value: string): Rgba | null {
  const s = value.trim().toLowerCase();
  if (s === 'transparent') return [0, 0, 0, 0];
  if (s.startsWith('#')) {
    const h = s.slice(1);
    if (h.length === 3) {
      return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16), 1];
    }
    if (h.length === 6 || h.length === 8) {
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), a];
    }
    return null;
  }
  const m = s.match(/^rgba?\(([^)]+)\)$/);
  if (!m) return null;
  const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  if (parts.length < 3 || parts.slice(0, 3).some((n) => !Number.isFinite(n))) return null;
  const a = parts.length >= 4 && Number.isFinite(parts[3]) ? parts[3] : 1;
  return [parts[0], parts[1], parts[2], clamp01(a)];
}

export function formatRgba(c: Rgba): string {
  const r = Math.round(Math.min(255, Math.max(0, c[0])));
  const g = Math.round(Math.min(255, Math.max(0, c[1])));
  const b = Math.round(Math.min(255, Math.max(0, c[2])));
  const a = clamp01(c[3]);
  return a >= 0.999 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

const toLin = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
};
const fromLin = (v: number) => {
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.max(0, v), 1 / 2.4) - 0.055;
  return c * 255;
};

function rgbaToLab(c: Rgba): Lab4 {
  const r = toLin(c[0]);
  const g = toLin(c[1]);
  const b = toLin(c[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    c[3],
  ];
}

function labToRgba(p: Lab4): Rgba {
  const l = Math.pow(p[0] + 0.3963377774 * p[1] + 0.2158037573 * p[2], 3);
  const m = Math.pow(p[0] - 0.1055613458 * p[1] - 0.0638541728 * p[2], 3);
  const s = Math.pow(p[0] - 0.0894841775 * p[1] - 1.291485548 * p[2], 3);
  return [
    fromLin(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLin(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLin(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    clamp01(p[3]),
  ];
}

/** Perceptual (OKLab) mix of two colours; a fully transparent end takes the other's hue. */
export function mixColorOklab(a: Rgba, b: Rgba, t: number): Rgba {
  const ca: Rgba = a[3] <= 0 ? [b[0], b[1], b[2], 0] : a;
  const cb: Rgba = b[3] <= 0 ? [a[0], a[1], a[2], 0] : b;
  const la = rgbaToLab(ca);
  const lb = rgbaToLab(cb);
  return labToRgba([
    la[0] + (lb[0] - la[0]) * t,
    la[1] + (lb[1] - la[1]) * t,
    la[2] + (lb[2] - la[2]) * t,
    la[3] + (lb[3] - la[3]) * t,
  ]);
}

/** Critically damped spring stiffness giving ~2 % residual after `settleMs`. */
const omegaFor = (settleMs: number) => 5.8 / Math.max(0.001, settleMs / 1000);

interface Channel {
  /** Target in OKLab+alpha; `raw` is the target's original string (written when settled). */
  target: Lab4;
  raw: string;
  /** Displacement from target and velocity at `t0`, per component. */
  d0: Lab4;
  v0: Lab4;
}

/**
 * Animates a set of named CSS colours (e.g. `--foreground-primary`) together.
 * `retarget` may be called at any time; `sample` gives the colours for a moment in time.
 */
export class ForegroundTransition {
  private channels = new Map<string, Channel>();
  private t0 = 0;
  private omega: number;

  constructor(initial: Record<string, string>, settleMs = FOREGROUND_TRANSITION_MS) {
    this.omega = omegaFor(settleMs);
    for (const [k, v] of Object.entries(initial)) {
      const c = parseCssColor(v);
      if (!c) continue;
      this.channels.set(k, { target: rgbaToLab(c), raw: v, d0: [0, 0, 0, 0], v0: [0, 0, 0, 0] });
    }
  }

  setSettleMs(settleMs: number): void {
    this.omega = omegaFor(settleMs);
  }

  /** Displacement and velocity of a channel at time `now`. */
  private stateAt(ch: Channel, now: number): { d: Lab4; v: Lab4 } {
    const t = Math.max(0, (now - this.t0) / 1000);
    const w = this.omega;
    const e = Math.exp(-w * t);
    const d = [0, 0, 0, 0] as Lab4;
    const v = [0, 0, 0, 0] as Lab4;
    for (let i = 0; i < 4; i++) {
      const c1 = ch.d0[i];
      const c2 = ch.v0[i] + w * c1;
      d[i] = (c1 + c2 * t) * e;
      v[i] = (c2 - w * (c1 + c2 * t)) * e;
    }
    return { d, v };
  }

  /**
   * New target colours. Each channel continues from where it is right now, with its current
   * velocity, so an interrupted transition bends toward the new colour instead of restarting.
   * Returns false when nothing changed.
   */
  retarget(next: Record<string, string>, now: number, instant = false): boolean {
    const parsed: Array<[string, string, Rgba]> = [];
    let changed = false;
    for (const [k, v] of Object.entries(next)) {
      const c = parseCssColor(v);
      if (!c) continue;
      parsed.push([k, v, c]);
      if (this.channels.get(k)?.raw !== v) changed = true;
    }
    if (!changed) return false;
    const zero = (): Lab4 => [0, 0, 0, 0];
    // Re-base every channel on one clock (now) so the semantic hierarchy moves in step.
    const rebased = new Map<string, Channel>();
    for (const [k, ch] of this.channels) {
      const { d, v } = this.stateAt(ch, now);
      rebased.set(k, instant ? { ...ch, d0: zero(), v0: zero() } : { ...ch, d0: d, v0: v });
    }
    for (const [k, v, c] of parsed) {
      const cur = rebased.get(k);
      const target = rgbaToLab(c);
      if (!cur || instant) {
        rebased.set(k, { target, raw: v, d0: zero(), v0: zero() });
        continue;
      }
      if (cur.raw === v) continue;
      // Continue from the colour on screen now, with its velocity.
      // When one endpoint is transparent, keep the opaque endpoint's hue/lightness and animate
      // only alpha so fading a light scrim in/out never passes through muddy black.
      const curPos: Lab4 = [
        cur.target[0] + cur.d0[0],
        cur.target[1] + cur.d0[1],
        cur.target[2] + cur.d0[2],
        cur.target[3] + cur.d0[3],
      ];
      if (curPos[3] <= 0.002 && target[3] > 0.002) {
        rebased.set(k, {
          target,
          raw: v,
          d0: [0, 0, 0, curPos[3] - target[3]],
          v0: [0, 0, 0, cur.v0[3]],
        });
      } else if (target[3] <= 0.002 && curPos[3] > 0.002) {
        const fadeTarget: Lab4 = [curPos[0], curPos[1], curPos[2], 0];
        rebased.set(k, {
          target: fadeTarget,
          raw: v,
          d0: [0, 0, 0, curPos[3]],
          v0: [0, 0, 0, cur.v0[3]],
        });
      } else {
        rebased.set(k, {
          target,
          raw: v,
          d0: [0, 1, 2, 3].map((i) => curPos[i] - target[i]) as Lab4,
          v0: cur.v0,
        });
      }
    }
    this.channels = rebased;
    this.t0 = now;
    return true;
  }

  /** Current colours, and whether every channel has settled on its target. */
  sample(now: number): { values: Record<string, string>; settled: boolean } {
    const values: Record<string, string> = {};
    let settled = true;
    for (const [k, ch] of this.channels) {
      const { d, v } = this.stateAt(ch, now);
      const moving =
        // OKLab L 0.005 is well under a visible step; alpha 0.008 likewise.
        Math.abs(d[0]) > 0.005 || Math.abs(d[1]) > 0.004 || Math.abs(d[2]) > 0.004 ||
        Math.abs(d[3]) > 0.008 || Math.abs(v[0]) > 0.05 || Math.abs(v[3]) > 0.08;
      if (!moving) {
        values[k] = ch.raw;
        continue;
      }
      settled = false;
      values[k] = formatRgba(labToRgba([0, 1, 2, 3].map((i) => ch.target[i] + d[i]) as Lab4));
    }
    return { values, settled };
  }
}
