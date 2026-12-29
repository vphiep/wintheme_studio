import type { AudioSpectrumFrame } from '../../types/liquidGlass.ts';
import type { VizTuning } from './vizTuning.ts';

export const BANDS = 24;
/** Kicks that can be travelling through a scene at the same time. */
export const WAVES = 4;

/** A band has to swing this much (8 dB) to use its whole range: hiss does not become a show. */
const MIN_SWING = 0.1;
/** Quieter than about -66 dB: nothing to show. */
const SILENT = 0.17;
const NO_HIT_GAP = 0.09;

const clamp01 = (v: number) => (v > 0 ? (v < 1 ? v : 1) : 0);
const ease = (dt: number, seconds: number) => 1 - Math.exp(-dt / seconds);
const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Follows a level's recent quietest and loudest values. */
class Range {
  low = 1;
  high = 0;
  private seen = false;
  private forget: number;

  constructor(forget: number) {
    this.forget = forget;
  }

  /**
   * `v` within the recent range: 0 = as quiet as it gets, 1 = as loud as it gets. `steady` is the
   * place of a level that has not moved at all.
   */
  place(v: number, dt: number, minSwing: number, steady = 0): number {
    if (!this.seen) {
      this.low = this.high = v;
      this.seen = true;
    }
    this.low += (v - this.low) * ease(dt, v < this.low ? 0.06 : this.forget);
    this.high += (v - this.high) * ease(dt, v > this.high ? 0.03 : this.forget * 1.4);
    const swing = this.high - this.low;
    const spare = Math.max(0, minSwing - swing);
    return clamp01((v - this.low + spare * steady) / (swing + spare));
  }

  reset() {
    this.seen = false;
  }
}

/** Sudden rises across a group of bands: a drum hit rather than a held note. */
class Hits {
  private usual = 0;
  private before: number[][] = [];
  private since = 1;
  private from: number;
  private to: number;

  constructor(from: number, to: number) {
    this.from = from;
    this.to = to;
  }

  /** Strength (0..1) of a hit that starts in this frame; 0 without one. */
  feed(levels: ArrayLike<number>, dt: number): number {
    const now = Array.from({ length: this.to - this.from + 1 }, (_, i) => levels[this.from + i] ?? 0);
    const then = this.before[0] ?? now;
    this.before.push(now);
    if (this.before.length > 2) this.before.shift();
    const rise = now.reduce((sum, v, i) => sum + Math.max(0, v - then[i]), 0) / now.length;
    const gate = this.usual * 1.6 + 0.02;
    this.usual += (rise - this.usual) * 0.06;
    this.since += dt;
    if (rise <= gate || this.since < NO_HIT_GAP) return 0;
    this.since = 0;
    return clamp01(0.25 + (rise - gate) * 7);
  }

  reset() {
    this.usual = 0;
    this.before = [];
  }
}

/**
 * Turns the sound into motion. Mastered music is loud all the time, so absolute levels barely
 * change while it plays; what one hears as rhythm is the change. Every value here is therefore
 * relative to what the song did in the last few seconds: each band uses its whole range, drums
 * are picked out as events, and the tune and the song's build-up have signals of their own.
 *
 * `hear` takes the frames as they arrive (about 40 a second), `step` runs at the drawing rate.
 */
export class MusicMotion {
  /** 24 bands, low to high: 0 = that band's quietest of late, 1 = its loudest. */
  readonly bands = new Float32Array(BANDS);
  /** Drum hits: jump up with the hit, then fade (kick slowest, hat fastest). */
  kick = 0;
  snare = 0;
  hat = 0;
  /** Averages of the low, middle and high bands. */
  low = 0;
  mid = 0;
  high = 0;
  /** Loudness against the last few seconds, and against the whole song (verse or chorus). */
  level = 0;
  drive = 0;
  /** Height of the tune (0 low, 1 high), gliding from note to note, and how clear it is. */
  melody = 0.5;
  clarity = 0;
  /** Distance travelled: runs on its own, faster in loud parts, with a push on every kick. */
  travel = 20;
  /** The last kicks, in no particular order: age in seconds and strength. */
  readonly waveAge = new Float32Array(WAVES).fill(60);
  readonly waveStrength = new Float32Array(WAVES);
  private nextWave = 0;

  private goals = new Float32Array(BANDS);
  private ranges = Array.from({ length: BANDS }, () => new Range(3));
  private loudRange = new Range(4);
  private songRange = new Range(45);
  private snares = new Hits(14, 19);
  private hats = new Hits(20, 23);
  private loudGoal = 0;
  private songLoudness = -1;
  private songGoal = 0;
  private melodyGoal = 0.5;
  private clarityGoal = 0;
  private lastBeat = 0;
  private sincePlaying = 0;
  private hits = { kick: 0, snare: 0, hat: 0 };
  /** 0..1.3: how far everything swings (the user's sensitivity). */
  private amount = 1;
  /** What the user has turned up or down: per band, drums, everything; rise, fall and pace. */
  private gains = new Float32Array(BANDS).fill(1);
  private drums = { kick: 1, snare: 1, hat: 1 };
  private gain = 1;
  private attack = 0.016;
  private release = 0.15;
  private speed = 1;

  tune(t: Pick<VizTuning, 'gain' | 'bass' | 'mid' | 'treble' | 'attack' | 'release' | 'speed'>) {
    for (let i = 0; i < BANDS; i++) {
      // Neighbouring parts of the spectrum blend into each other, or a step would show.
      const toMid = smoothstep(5, 8, i);
      const toTreble = smoothstep(14, 17, i);
      this.gains[i] = t.gain * (t.bass * (1 - toMid) + t.mid * (toMid - toTreble) + t.treble * toTreble);
    }
    this.drums = { kick: t.gain * t.bass, snare: t.gain * t.mid, hat: t.gain * t.treble };
    this.gain = t.gain;
    this.attack = t.attack;
    this.release = t.release;
    this.speed = t.speed;
  }

  setSensitivity(sensitivity: number) {
    this.amount = Math.max(0.5, Math.min(1.25, 0.65 + sensitivity * 0.35));
  }

  /** The next analysed frame, `dt` seconds after the one before; `undefined` or silence rests. */
  hear(frame: AudioSpectrumFrame | undefined, audible: boolean, dt: number) {
    if (!frame || !audible) {
      this.rest();
      return;
    }
    const heard = frame.levels?.length ? frame.levels : frame.spectrum;
    let loud = 0;
    for (let i = 0; i < BANDS; i++) {
      const v = heard[i] ?? 0;
      loud += v;
      const place = this.ranges[i].place(v, dt, MIN_SWING);
      // Quiet parts of the range stay quiet, so the peaks stand out against them.
      this.goals[i] = Math.pow(place, 1.5) * smoothstep(SILENT, SILENT + 0.16, v);
    }
    loud /= BANDS;
    this.loudGoal = this.loudRange.place(loud, dt, 0.06);
    this.songLoudness = this.songLoudness < 0 ? loud : this.songLoudness + (loud - this.songLoudness) * ease(dt, 1.6);
    this.songGoal = this.songRange.place(this.songLoudness, dt, 0.08, 0.5);

    const beat = clamp01(frame.beat);
    if (beat > this.lastBeat + 0.05) this.hits.kick = Math.max(this.hits.kick, clamp01(0.35 + beat * 0.75));
    this.lastBeat = beat;
    this.hits.snare = Math.max(this.hits.snare, this.snares.feed(heard, dt));
    this.hits.hat = Math.max(this.hits.hat, this.hats.feed(heard, dt));

    this.clarityGoal = clamp01(frame.melody_clarity ?? 0);
    if (this.clarityGoal > 0.25) this.melodyGoal = clamp01(frame.melody ?? 0.5);
    this.sincePlaying = 0;
  }

  private rest() {
    this.goals.fill(0);
    this.loudGoal = this.songGoal = this.clarityGoal = this.lastBeat = 0;
  }

  /** Advances the motion by `dt` seconds; true when a kick has just landed. */
  step(dt: number): boolean {
    // Frames stopped coming: the output went quiet or the app is busy.
    this.sincePlaying += dt;
    if (this.sincePlaying > 0.4) this.rest();

    const { amount, drums } = this;
    const up = ease(dt, this.attack);
    const down = ease(dt, this.release);
    let low = 0;
    let mid = 0;
    let high = 0;
    for (let i = 0; i < BANDS; i++) {
      const goal = clamp01(this.goals[i] * amount * this.gains[i]);
      this.bands[i] += (goal - this.bands[i]) * (goal > this.bands[i] ? up : down);
      if (i < 7) low += this.bands[i];
      else if (i < 16) mid += this.bands[i];
      else high += this.bands[i];
    }
    this.low = low / 7;
    this.mid = mid / 9;
    this.high = high / 8;

    const fade = (v: number, hit: number, seconds: number) => Math.max(v * Math.exp(-dt / seconds), hit * Math.min(1, amount));
    const landed = this.hits.kick > 0;
    const strength = clamp01(this.hits.kick * drums.kick);
    this.kick = fade(this.kick, strength, 0.2);
    this.snare = fade(this.snare, clamp01(this.hits.snare * drums.snare), 0.15);
    this.hat = fade(this.hat, clamp01(this.hits.hat * drums.hat), 0.08);
    this.hits.kick = this.hits.snare = this.hits.hat = 0;

    const loud = clamp01(this.loudGoal * this.gain);
    this.level += (loud - this.level) * (loud > this.level ? ease(dt, 0.05) : ease(dt, 0.25));
    this.drive += (this.songGoal - this.drive) * ease(dt, 0.9);
    this.clarity += (this.clarityGoal - this.clarity) * ease(dt, 0.2);
    this.melody += (this.melodyGoal - this.melody) * ease(dt, 0.13) * Math.min(1, this.clarity * 1.6);

    for (let i = 0; i < WAVES; i++) this.waveAge[i] = Math.min(60, this.waveAge[i] + dt);
    if (landed) {
      this.waveAge[this.nextWave] = 0;
      this.waveStrength[this.nextWave] = strength;
      this.nextWave = (this.nextWave + 1) % WAVES;
    }
    this.travel += dt * this.speed * (0.3 + this.drive * 0.45 + this.level * 0.5 + this.kick * 1.7);
    return landed;
  }
}
