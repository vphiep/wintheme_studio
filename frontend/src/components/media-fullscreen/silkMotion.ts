import { WAVES, type MusicMotion } from './musicMotion.ts';
import type { VizTuning } from './vizTuning.ts';

/*
 * How the `satin` scene moves. The spectrum never touches the shape of the cloth:
 *
 *   bands -> wide overlapping groups -> envelope followers -> damped springs -> wind
 *   wind -> cloth with mass, tension and drag, in fixed steps -> spline between the steps
 *
 * The music only decides how the wind blows. The cloth needs time to give way, swings past its
 * rest position and settles after the sound has gone.
 */

const TAU = Math.PI * 2;
const clamp01 = (v: number) => (v > 0 ? (v < 1 ? v : 1) : 0);

/** Rises and falls at different speeds, like a hand on a fader. */
export class Envelope {
  value = 0;
  private attack: number;
  private release: number;

  /** Time constants in seconds. */
  constructor(attack: number, release: number) {
    this.attack = attack;
    this.release = release;
  }

  step(input: number, dt: number): number {
    this.value += (input - this.value) * (1 - Math.exp(-dt / (input > this.value ? this.attack : this.release)));
    return this.value;
  }
}

/** Critically damped spring: never jumps, never kinks, never overshoots. Exact for any step. */
export class Glide {
  value: number;
  velocity = 0;
  private w: number;

  constructor(hertz: number, value = 0) {
    this.w = TAU * hertz;
    this.value = value;
  }

  step(goal: number, dt: number): number {
    const x = this.value - goal;
    const t = (this.velocity + this.w * x) * dt;
    const e = Math.exp(-this.w * dt);
    this.velocity = (this.velocity - this.w * t) * e;
    this.value = goal + (x + t) * e;
    return this.value;
  }
}

/** Average of the bands around `centre`, fading out to both sides: neighbours always share. */
function group(bands: ArrayLike<number>, centre: number, reach: number): number {
  let sum = 0;
  let weight = 0;
  for (let i = Math.max(0, Math.ceil(centre - reach)); i <= Math.min(bands.length - 1, centre + reach); i++) {
    const w = 0.5 + 0.5 * Math.cos((Math.PI * (i - centre)) / reach);
    sum += bands[i] * w;
    weight += w;
  }
  return weight > 0 ? sum / weight : 0;
}

/** The music as weather: slow, continuous values that the wind and the light are made of. */
export class SilkWind {
  /** Low, middle and high part of the music, 0..1. */
  swell = 0;
  sway = 0;
  shimmer = 0;
  /** The drums as one soft surge each: the light swells with it and the air moves on faster. */
  pulse = 0;
  /** Verse (0) or chorus (1): how far the cloth opens. */
  open = 0;
  /** Height of the tune, 0..1. */
  tune = 0.5;
  /** Way the air has travelled; the wind pattern and the resting shape drift along it. */
  drift = 40;
  /** Set by the user: how slowly the air answers the music, and how fast it moves on (1 = usual). */
  smooth = 1;
  speed = 1;

  private envelopes = [new Envelope(0.1, 0.7), new Envelope(0.14, 0.85), new Envelope(0.07, 0.55)];
  private glides = [new Glide(1.3), new Glide(1.0), new Glide(1.8)];
  private pulseEnvelope = new Envelope(0.015, 0.1);
  private pulseGlide = new Glide(4.5);
  private openGlide = new Glide(0.25);
  private tuneGlide = new Glide(0.55, 0.5);
  private pace: number;

  /** `pace`: how fast the air moves on, 1 being the usual. */
  constructor(pace = 1) {
    this.pace = pace;
  }

  step(music: Pick<MusicMotion, 'bands' | 'kick' | 'drive' | 'melody'>, dt: number) {
    const slow = dt / this.smooth;
    const [low, mid, high] = [group(music.bands, 2, 6), group(music.bands, 10, 7), group(music.bands, 19, 7)].map((v, i) =>
      this.glides[i].step(this.envelopes[i].step(clamp01(v * 1.25), slow), slow)
    );
    this.swell = low;
    this.sway = mid;
    this.shimmer = high;
    this.pulse = this.pulseGlide.step(this.pulseEnvelope.step(music.kick, slow), slow);
    this.open = this.openGlide.step(music.drive, dt);
    this.tune = this.tuneGlide.step(music.melody, dt);
    this.drift += dt * this.pace * this.speed * (0.24 + 0.26 * this.open + 0.26 * low + 0.2 * mid + 1.25 * this.pulse);
  }
}

/** Grid of one ribbon's cloth: along and across. */
export const CLOTH_U = 46;
export const CLOTH_V = 7;
/** The simulation always advances by the same step, whatever the screen does. */
export const CLOTH_STEP = 1 / 60;

/** Seconds a kick's gust needs to build up, and what it does on its way outwards. */
const GUST_RISE = 0.11;
const GUST_SPEED = 1.55;
const GUST_WIDTH = 0.55;
const GUST_LIFE = 0.8;

/** Pull back to the resting shape (radians per second) and the drag of the air (per second). */
const PULL = 1.75;
const DRAG = 1.15;
/** Speed of a wave along the cloth and across it, and the inner friction that smooths it. */
const TENSION_U = 1.5;
const TENSION_V = 1.05;
const FRICTION = 0.075;
/** Displacement at which the pull has doubled: cloth gives easily at first, then holds. */
const SLACK = 0.75;

/** The resting course of a ribbon. Lengths in half screen heights, angles in radians. */
export interface RibbonShape {
  /** Middle of the ribbon, and how far it reaches to both sides; `x`, `reach` in half screen widths. */
  x: number;
  y: number;
  z: number;
  reach: number;
  /** Its general direction, how far it winds to both sides of it, and how far in depth (angles). */
  climb: number;
  sweep: number;
  depth: number;
  width: number;
  /** Half turns from one end to the other, and the angle it starts with. */
  twist: number;
  roll: number;
  /** Bends along its length. */
  bends: number;
  seed: number;
  /** How easily the wind moves it. */
  light: number;
  /** Turns back on itself: in depth like a belt around a roller, or in the plane of the screen
   *  like a C (angles over the whole length), and the share of the length the turn takes. */
  fold?: number;
  curl?: number;
  turn?: number;
  /** Length of a ribbon that turns back, in half screen heights; it cannot be told from `reach`.
   *  Its `x` and `y` are the place where it folds. */
  arc?: number;
  /** Stays whole on the screen, around its middle, instead of growing with the screen's width. */
  whole?: boolean;
  /** Leans the whole ribbon towards the eye, as if seen from above (angle): a fold shows its round
   *  inside instead of a straight edge. */
  tilt?: number;
  /** How much the twist wavers along the cloth (1 by default). */
  waver?: number;
}

/**
 * Ribbons of cloth on a grid of points. Every point is tied to a slowly changing resting shape
 * by a soft spring and to its neighbours by tension, and is pushed by the wind where the cloth
 * faces it. `points` holds x, y, z and the strength of the gust passing through, ready for a
 * texture of `CLOTH_U` x (`CLOTH_V` * ribbons).
 */
export class SilkCloth {
  readonly points: Float32Array;
  readonly shapes: readonly RibbonShape[];
  aspect = 16 / 9;
  /** Set by the user, factors on the shapes: width of the cloth, how far its course leaves the
   *  plane of the screen, distance of the ribbons from each other, and force of the wind. */
  make: Pick<VizTuning, 'width' | 'depth' | 'spread' | 'amplitude'> = { width: 1, depth: 1, spread: 1, amplitude: 1 };

  private middle: { y: number; z: number };
  private rest: Float32Array;
  private normal: Float32Array;
  private offset: Float32Array;
  private before: Float32Array;
  private velocity: Float32Array;
  private velocityBefore: Float32Array;
  private gust: Float32Array;
  /** Fronts of moving air in this step: how far they have come, and their strength. */
  private frontAt = new Float64Array(WAVES);
  private frontPower = new Float64Array(WAVES);
  private spare = 0;
  /** Course, direction and frame of the ribbon being laid out. */
  private course = new Float32Array(CLOTH_U * 3);
  private heading = new Float32Array(CLOTH_U * 3);
  /** Direction across the cloth and its width, point by point. */
  private across = new Float32Array(CLOTH_U * 3);
  private widths = new Float32Array(CLOTH_U);
  /** Distance between neighbouring points along each ribbon. */
  private spacing: Float32Array;

  constructor(shapes: readonly RibbonShape[]) {
    this.shapes = shapes;
    const mean = (of: (s: RibbonShape) => number) => shapes.reduce((sum, s) => sum + of(s), 0) / Math.max(1, shapes.length);
    this.middle = { y: mean((s) => s.y), z: mean((s) => s.z) };
    const n = shapes.length * CLOTH_U * CLOTH_V;
    this.points = new Float32Array(n * 4);
    this.rest = new Float32Array(n * 3);
    this.normal = new Float32Array(n * 3);
    this.offset = new Float32Array(n * 3);
    this.before = new Float32Array(n * 3);
    this.velocity = new Float32Array(n * 3);
    this.velocityBefore = new Float32Array(n * 3);
    this.gust = new Float32Array(n);
    this.spacing = new Float32Array(shapes.length).fill(1);
  }

  /** Lays every ribbon out in its resting shape for the current wind. */
  private layOut(wind: SilkWind) {
    this.shapes.forEach((s, r) => this.layOutOne(s, r, wind));
  }

  private layOutOne(s: RibbonShape, r: number, wind: SilkWind) {
    const { course: c, heading: h, rest, normal, make, middle } = this;
    const sy = middle.y + (s.y - middle.y) * make.spread;
    const sz = middle.z + (s.z - middle.z) * make.spread;
    const t = wind.drift;
    const q = s.seed;
    // The course is laid out by its direction, step by step, like a river: cloth does not
    // stretch, and a line of even speed has no corners however far it winds back on itself.
    let x = 0;
    let y = 0;
    let z = 0;
    let mx = 0;
    let my = 0;
    let mz = 0;
    let left = 0;
    let right = 0;
    let low = 0;
    let high = 0;
    const fold = s.fold ?? 0;
    const curl = s.curl ?? 0;
    const share = s.turn ?? 1;
    // The place where it turns back wanders a little along the cloth.
    const from = 0.5 - share / 2 + 0.045 * Math.sin(t * 0.21 + q);
    for (let i = 0; i < CLOTH_U; i++) {
      const a = (i / (CLOTH_U - 1)) * TAU * s.bends;
      const e = clamp01((i / (CLOTH_U - 1) - from) / share);
      const round = e * e * e * (e * (e * 6 - 15) + 10);
      // Phases run against the length: the bends are carried along by the air.
      const turn = s.climb + curl * round + s.sweep * (Math.sin(a - t * 0.24 + q) + 0.34 * Math.sin(a * 1.9 - t * 0.17 + q * 2.3));
      const dive = fold * (1 - round) + s.depth * (Math.sin(a * 0.8 + t * 0.15 + q * 0.9) + 0.4 * Math.sin(a * 1.7 - t * 0.12 + q * 1.9));
      h[i * 3] = Math.cos(turn) * Math.cos(dive);
      h[i * 3 + 1] = Math.sin(turn) * Math.cos(dive);
      h[i * 3 + 2] = Math.sin(dive);
      if (i > 0) {
        x += (h[i * 3] + h[i * 3 - 3]) / 2;
        y += (h[i * 3 + 1] + h[i * 3 - 2]) / 2;
        z += (h[i * 3 + 2] + h[i * 3 - 1]) / 2;
      }
      c[i * 3] = x;
      c[i * 3 + 1] = y;
      c[i * 3 + 2] = z;
      mx += x / CLOTH_U;
      my += y / CLOTH_U;
      mz += z / CLOTH_U;
      left = Math.min(left, x);
      right = Math.max(right, x);
      low = Math.min(low, y);
      high = Math.max(high, y);
    }
    // As long as it takes to reach from end to end.
    let step = (2 * s.reach * this.aspect) / Math.max(x, CLOTH_U * 0.3);
    if (s.arc && s.whole) {
      const length = s.arc / (CLOTH_U - 1);
      // Small screens get a smaller scarf; one that has stretched out only draws in a little.
      step = Math.min(length, Math.max(length * 0.72, 1.12 / (high - low)), Math.min(1.1 * this.aspect, 1.4 * this.aspect - 0.3) / (right - left));
      mx = (left + right) / 2;
      my = (low + high) / 2;
    } else if (s.arc) {
      step = (s.arc * this.aspect) / 1.78 / (CLOTH_U - 1);
      mx = left;
      my = c[((CLOTH_U - 1) >> 1) * 3 + 1];
    }
    this.spacing[r] = step;
    for (let i = 0; i < CLOTH_U; i++) {
      const lift = (wind.tune - 0.5) * 0.3 * Math.sin((Math.PI * i) / (CLOTH_U - 1)) * s.light;
      c[i * 3] = (c[i * 3] - mx) * step + s.x * this.aspect;
      c[i * 3 + 1] = (c[i * 3 + 1] - my) * step + sy + lift;
      c[i * 3 + 2] = (c[i * 3 + 2] - mz) * step + sz;
    }

    const { across: w, widths } = this;
    let bx = 0;
    let by = 0;
    let bz = 1;
    for (let i = 0; i < CLOTH_U; i++) {
      const p = Math.max(0, i - 1) * 3;
      const n = Math.min(CLOTH_U - 1, i + 1) * 3;
      const tx = h[i * 3];
      const ty = h[i * 3 + 1];
      const tz = h[i * 3 + 2];
      // The frame is carried from point to point, so it never flips where the course turns.
      const along = tx * bx + ty * by + tz * bz;
      bx -= tx * along;
      by -= ty * along;
      bz -= tz * along;
      const bl = 1 / (Math.hypot(bx, by, bz) || 1);
      bx *= bl;
      by *= bl;
      bz *= bl;
      const cx = ty * bz - tz * by;
      const cy = tz * bx - tx * bz;
      const cz = tx * by - ty * bx;

      const u = i / (CLOTH_U - 1);
      const a = u * TAU * s.bends;
      const turn = s.roll + s.twist * Math.PI * (u - 0.5) + 0.75 * (s.waver ?? 1) * Math.sin(a * 0.9 - t * 0.17 + q * 2.7) + (wind.sway - 0.3) * 0.35 * Math.sin(a * 1.3 + q);
      const co = Math.cos(turn);
      const si = Math.sin(turn);
      // Across the cloth, and out of it.
      const wx = bx * co + cx * si;
      const wy = by * co + cy * si;
      const wz = bz * co + cz * si;
      w[i * 3] = wx;
      w[i * 3 + 1] = wy;
      w[i * 3 + 2] = wz;
      // Gathered here, spread out there; a chorus opens the cloth.
      const gather = 0.5 + 0.5 * Math.sin(a * 1.15 - t * 0.14 + q * 4.1);
      const free = s.width * make.width * (0.42 + 0.72 * gather * gather) * (0.88 + 0.26 * wind.open + 0.14 * wind.swell);
      // A bend tighter than the cloth is wide would crumple its inner edge: it gathers instead.
      const bend = ((h[n] - h[p]) * wx + (h[n + 1] - h[p + 1]) * wy + (h[n + 2] - h[p + 2]) * wz) / (2 * step);
      widths[i] = free / Math.sqrt(1 + (free * bend * 0.9) ** 2);
    }
    // Widths change gradually, or a twist would leave a notch in the hem.
    for (let pass = 0; pass < 6; pass++) {
      let last = widths[0];
      for (let i = 1; i < CLOTH_U - 1; i++) {
        const own = widths[i];
        widths[i] = (last + 2 * own + widths[i + 1]) / 4;
        last = own;
      }
    }

    const tiltCos = Math.cos(s.tilt ?? 0);
    const tiltSin = Math.sin(s.tilt ?? 0);
    for (let i = 0; i < CLOTH_U; i++) {
      const tx = h[i * 3];
      const ty = h[i * 3 + 1];
      const tz = h[i * 3 + 2];
      const wx = w[i * 3];
      const wy = w[i * 3 + 1];
      const wz = w[i * 3 + 2];
      const nx = ty * wz - tz * wy;
      const ny = tz * wx - tx * wz;
      const nz = tx * wy - ty * wx;
      const a = (i / (CLOTH_U - 1)) * TAU * s.bends;
      const width = widths[i];
      const cup = width * 0.34 * (s.waver ?? 1) * Math.sin(a * 1.4 + t * 0.12 + q * 5.3);
      const wave = width * 0.15 * Math.sin(a * 2.1 - t * 0.23 + q * 0.7);
      for (let j = 0; j < CLOTH_V; j++) {
        const k = j / (CLOTH_V - 1) - 0.5;
        const out = cup * (4 * k * k - 0.4) + wave * Math.sin(k * TAU);
        const o = ((r * CLOTH_V + j) * CLOTH_U + i) * 3;
        rest[o] = c[i * 3] + wx * k * width + nx * out;
        const up = c[i * 3 + 1] + wy * k * width + ny * out - sy;
        const near = c[i * 3 + 2] + wz * k * width + nz * out - sz;
        rest[o + 1] = sy + up * tiltCos - near * tiltSin;
        rest[o + 2] = sz + (near * tiltCos + up * tiltSin) * make.depth;
        normal[o] = nx;
        normal[o + 1] = ny * tiltCos - nz * tiltSin;
        normal[o + 2] = nz * tiltCos + ny * tiltSin;
      }
    }
  }

  /** One fixed step: wind and tension change the speed, the speed moves the cloth. */
  private advance(h: number, wind: SilkWind, gusts: Pick<MusicMotion, 'waveAge' | 'waveStrength'>, centre: readonly [number, number]) {
    const { rest, normal, offset: d, velocity: v, gust } = this;
    this.before.set(d);
    this.velocityBefore.set(v);
    const t = wind.drift;
    const breeze = 0.5 + 1.5 * wind.swell + 0.4 * wind.open;
    const flutter = 0.12 + 0.95 * wind.sway;
    const keep = Math.exp(-h * DRAG);

    // Each kick is a front of moving air that swells up softly and rolls outwards.
    const { frontAt, frontPower } = this;
    let fronts = 0;
    for (let g = 0; g < gusts.waveAge.length; g++) {
      const age = gusts.waveAge[g];
      const rise = 1 - Math.exp(-(age * age) / (GUST_RISE * GUST_RISE));
      const power = gusts.waveStrength[g] * rise * Math.exp(-age / GUST_LIFE);
      if (power < 0.004) continue;
      frontAt[fronts] = age * GUST_SPEED;
      frontPower[fronts++] = power;
    }

    for (let r = 0; r < this.shapes.length; r++) {
      const { seed, whole } = this.shapes[r];
      // A narrow screen leaves a scarf less room to swing.
      const light = this.shapes[r].light * this.make.amplitude * (whole ? Math.min(1, this.aspect / 1.6) : 1);
      const du = 1 / this.spacing[r] ** 2;
      const dv = 1 / ((this.shapes[r].width * this.make.width * 0.8) / (CLOTH_V - 1)) ** 2;
      // Points that lie close together would swing faster than the steps can follow, and fly apart.
      const pullU = Math.min(TENSION_U * TENSION_U * du, 0.15 / (h * h));
      const pullV = Math.min(TENSION_V * TENSION_V * dv, 0.15 / (h * h));
      const rubU = Math.min(FRICTION * du, 0.2 / h);
      const rubV = Math.min(FRICTION * dv, 0.2 / h);
      for (let j = 0; j < CLOTH_V; j++) {
        for (let i = 0; i < CLOTH_U; i++) {
          const n = (r * CLOTH_V + j) * CLOTH_U + i;
          const o = n * 3;
          const x = rest[o] + d[o];
          const y = rest[o + 1] + d[o + 1];
          const z = rest[o + 2] + d[o + 2];

          // The air: a slow swirl, a finer one on top, and the fronts of the kicks.
          let ax = breeze * (0.35 + 0.8 * Math.sin(y * 1.3 + t * 0.9 + seed)) + flutter * Math.sin(y * 3.4 - t * 2.1 + z * 1.9);
          let ay = breeze * Math.sin(x * 1.1 - t * 1.15 + z * 0.8 + seed * 1.3) + flutter * Math.sin(x * 2.9 - t * 2.5 + seed);
          let az = breeze * Math.cos(x * 0.9 - t * 0.8 + y * 1.2) + flutter * Math.cos(x * 3.1 - t * 2.3 + y * 1.7);
          const fx = x - centre[0];
          const fy = y - centre[1];
          const far = Math.sqrt(fx * fx + fy * fy + 0.06);
          let push = 0;
          for (let g = 0; g < fronts; g++) {
            const e = (far - frontAt[g]) / GUST_WIDTH;
            if (e * e < 9) push += frontPower[g] * Math.exp(-e * e);
          }
          const blow = (push * 7.5) / far;
          ax += fx * blow;
          ay += fy * blow;
          az += push * 5;
          gust[n] = push;

          // Cloth catches the wind where it faces it and lets it slip by where it does not.
          const face = ax * normal[o] + ay * normal[o + 1] + az * normal[o + 2];
          const left = i > 0 ? o - 3 : o;
          const right = i < CLOTH_U - 1 ? o + 3 : o;
          const below = j > 0 ? o - CLOTH_U * 3 : o;
          const above = j < CLOTH_V - 1 ? o + CLOTH_U * 3 : o;
          const stretch = (d[o] * d[o] + d[o + 1] * d[o + 1] + d[o + 2] * d[o + 2]) / (SLACK * SLACK);
          const pull = PULL * PULL * (1 + stretch);
          for (let axis = 0; axis < 3; axis++) {
            const q = o + axis;
            const air = axis === 0 ? ax : axis === 1 ? ay : az;
            const force =
              (face * normal[q] * 0.95 + air * 0.16) * light -
              pull * d[q] +
              pullU * (d[left + axis] + d[right + axis] - 2 * d[q]) +
              pullV * (d[below + axis] + d[above + axis] - 2 * d[q]) +
              rubU * (v[left + axis] + v[right + axis] - 2 * v[q]) +
              rubV * (v[below + axis] + v[above + axis] - 2 * v[q]);
            v[q] = (v[q] + force * h) * keep;
          }
        }
      }
    }
    for (let q = 0; q < d.length; q++) d[q] += v[q] * h;
  }

  /** Advances by `dt` seconds of any length and writes `points`. */
  step(dt: number, wind: SilkWind, gusts: Pick<MusicMotion, 'waveAge' | 'waveStrength'>, centre: readonly [number, number] = [0, 0]) {
    this.layOut(wind);
    this.spare += dt;
    while (this.spare >= CLOTH_STEP) {
      this.advance(CLOTH_STEP, wind, gusts, centre);
      this.spare -= CLOTH_STEP;
    }
    // The screen rarely asks for a moment that was simulated. A quadratic spline through the steps
    // around it keeps the speed even as well, where a straight blend would jolt at every step.
    const f = this.spare / CLOTH_STEP;
    const old = (-(1 - f) * (1 - f) * CLOTH_STEP) / 2;
    const now = (f * f * CLOTH_STEP) / 2;
    const { points, rest, before, velocity, velocityBefore, gust } = this;
    for (let n = 0; n < gust.length; n++) {
      for (let axis = 0; axis < 3; axis++) {
        const q = n * 3 + axis;
        points[n * 4 + axis] = rest[q] + before[q] + velocityBefore[q] * old + velocity[q] * now;
      }
      points[n * 4 + 3] = gust[n];
    }
  }
}
