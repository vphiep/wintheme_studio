import type { SilkStyle } from './fullscreenVisualizerPresets';
import type { RibbonShape } from './silkMotion';

/*
 * The five silks of the `satin` scene. They share the wind, the cloth and the light; a look says
 * how many ribbons there are, how they hang, and how the cloth is woven and dyed.
 */

export interface Ribbon extends RibbonShape {
  /** Out of focus (0 sharp, 1 soft), brightness, and place in the cover's colours. */
  soft: number;
  gain: number;
  hue: number;
  /** Ends: beyond the screen (0), tapered (1), or cut and frayed (2). */
  loose: number;
  /** Loose filaments instead of cloth (0..1). */
  strings: number;
}

export interface SilkLook {
  ribbons: Ribbon[];
  /** Speed of the air. */
  pace: number;
  /** Cover of the cloth seen face-on, how much it hides what is behind it (0 = pure light), and
   *  the face (cosine) at which folds stop getting denser. */
  weave: number;
  veil: number;
  thin: number;
  /** Fine threads, even lines along the cloth, bundles of light in place of an even sheet, and a
   *  mesh of lines both ways. */
  threads: number;
  cords: number;
  streaks: number;
  mesh: number;
  /** One hem lit, the cloth fading to nothing towards the other (0..1). */
  fall: number;
  /** Line of light along the hems and its share of white, light gathering towards them, thin
   *  folds inside the cloth. */
  hem: number;
  white: number;
  rim: number;
  folds: number;
  /** Light through the cloth, light off its surface, and a second light in another colour of the
   *  cover on the far side of the first. */
  glow: number;
  sheen: number;
  spark: number;
  /** Share of white in the dye, how much of the dye's strength is kept, share of the lead colour. */
  pale: number;
  keep: number;
  lead: number;
  /** How far the colour travels along the cloth, across it, over the screen, and with the angle. */
  span: number;
  cross: number;
  wash: number;
  shot: number;
  /** Depth of the pleats, and how quickly things blur away from the middle plane. */
  pleat: number;
  focus: number;
  /** Air: glow in the depth behind the cloth. */
  air: number;
  /** Dust: grains, size, share that clings to the cloth, how far it strays, brightness, share of
   *  the grains that are lights of their own with a halo. */
  dust: { count: number; size: number; cling: number; stray: number; light: number; lamps: number };
  bloom: number;
  quiet: number;
}

/**
 * The ribbons of a look with their number set by the user: fewer keeps the brightest ones, more
 * adds relatives of those, each a little apart from its original and with a course of its own.
 */
export function withRibbons(ribbons: readonly Ribbon[], count: number | null): Ribbon[] {
  if (!count || count === ribbons.length) return [...ribbons];
  const weight = (r: Ribbon) => r.gain * (1 - 0.6 * r.soft);
  const ranked = [...ribbons].sort((a, b) => weight(b) - weight(a));
  const kept = ribbons.filter((r) => ranked.indexOf(r) < count);
  for (let i = 0; kept.length < count; i++) {
    const from = ranked[i % ranked.length];
    const side = i % 2 ? -1 : 1;
    const away = 1 + Math.floor(i / 2) * 0.7;
    kept.push({
      ...from,
      x: from.x + side * (from.whole ? 0.42 : 0.06) * away,
      y: from.y + side * (from.whole ? 0.14 : 0.3) * away,
      z: from.z - 0.22 * away,
      width: from.width * 0.85,
      seed: from.seed + 3.7 * (i + 1),
      hue: from.hue + 0.16 * (i + 1),
      gain: from.gain * 0.75,
    });
  }
  // Far to near, as the ribbons are laid over each other.
  return kept.sort((a, b) => a.z - b.z);
}

const FACING = -Math.PI / 2;
const NO_BEND = { sweep: 0.3, depth: 0.2, bends: 1, light: 1, soft: 0, gain: 1, hue: 0, loose: 0, strings: 0 };

/** Far to near: each ribbon is laid over those before it. */
export const SILK_LOOKS: Record<SilkStyle, SilkLook> = {
  // One broad sheer band that comes in from the side, turns like a belt and leaves again.
  loop: {
    ribbons: [
      { ...NO_BEND, x: -0.74, y: 0.04, z: -0.2, reach: 1, arc: 9.4, fold: Math.PI, turn: 0.24, tilt: 0.5, climb: 0.2, curl: -0.1, sweep: 0.16, depth: 0.1, width: 0.82, twist: 1.5, roll: FACING + 0.1, bends: 1.5, seed: 2.2, waver: 0.45 },
      { ...NO_BEND, x: 0.7, y: -0.82, z: 0.6, reach: 1.7, climb: 0.3, sweep: 0.08, width: 1.3, twist: 0.4, roll: FACING, bends: 0.8, seed: 9.1, light: 0.6, soft: 0.75, gain: 0.5, hue: -0.25 },
    ],
    pace: 0.8,
    weave: 0.034,
    veil: 0.5,
    thin: 0.1,
    threads: 0.15,
    cords: 0.5,
    streaks: 0,
    mesh: 0,
    fall: 0,
    hem: 0.9,
    white: 0.4,
    rim: 1.4,
    folds: 0,
    glow: 2,
    sheen: 1.6,
    spark: 2.6,
    pale: 0.04,
    keep: 1.2,
    lead: 0.1,
    span: 0.06,
    cross: 0.06,
    wash: 0.5,
    shot: 0.1,
    pleat: 0.12,
    focus: 0.28,
    air: 0.9,
    dust: { count: 40, size: 0.8, cling: 0, stray: 0, light: 0.7, lamps: 0 },
    bloom: 0.8,
    quiet: 0.6,
  },
  // Bundles of polished threads on black, swept into one great curve.
  strands: {
    ribbons: [
      { ...NO_BEND, x: 0.1, y: 0.05, z: -0.7, reach: 1.6, climb: 0.05, sweep: 0.8, depth: 0.4, width: 1.7, twist: 0.8, roll: 1.9, bends: 1.05, seed: 5.2, light: 0.8, soft: 0.25, gain: 0.7, hue: 0.5 },
      { ...NO_BEND, x: 0.1, y: 0, z: -0.1, reach: 1.45, climb: 0.05, sweep: 0.82, depth: 0.4, width: 1.15, twist: 1.3, roll: 1.4, bends: 1.05, seed: 5.5, gain: 1, hue: 0 },
      { ...NO_BEND, x: 0.05, y: 0.02, z: 0.1, reach: 1.4, climb: 0.08, sweep: 0.84, depth: 0.45, width: 0.62, twist: 1.8, roll: 1.1, bends: 1.05, seed: 5.9, light: 1.2, gain: 1.05, hue: 0.03 },
      { ...NO_BEND, x: 0.2, y: 0.05, z: 0.35, reach: 1.5, climb: 0.1, sweep: 0.85, depth: 0.4, width: 1.5, twist: 1, roll: 1.7, bends: 1.05, seed: 5.4, light: 1.1, gain: 0.8, hue: 0.5, strings: 1 },
    ],
    pace: 1.1,
    weave: 0.062,
    veil: 0.4,
    thin: 0.07,
    threads: 0.5,
    cords: 0,
    streaks: 1,
    mesh: 0,
    fall: 0,
    hem: 0.7,
    white: 0.3,
    rim: 1.4,
    folds: 0,
    glow: 1.1,
    sheen: 2.8,
    spark: 0.6,
    pale: 0.12,
    keep: 1.35,
    lead: 0.15,
    span: 0.1,
    cross: 0.05,
    wash: 0,
    shot: 0.25,
    pleat: 1,
    focus: 0.12,
    air: 0.2,
    dust: { count: 0, size: 1, cling: 0, stray: 0, light: 0, lamps: 0 },
    bloom: 0.7,
    quiet: 0.65,
  },
  // Many smooth veils woven through each other, drawn by their bright hems, with drifts of dust.
  veils: {
    ribbons: [
      { ...NO_BEND, x: 0.1, y: 0.3, z: -0.9, reach: 1.5, sweep: 0.5, width: 0.8, twist: 1.4, roll: 1.2, bends: 1.3, seed: 1.1, soft: 0.2, gain: 0.5, hue: 0.3, climb: 0.1 },
      { ...NO_BEND, x: 0, y: -0.5, z: -0.7, reach: 1.45, sweep: 0.55, width: 1, twist: 1.2, roll: 2, bends: 1.2, seed: 3.3, gain: 0.55, hue: 0.05, climb: 0.3 },
      { ...NO_BEND, x: 0.1, y: 0.36, z: -0.3, reach: 1.35, sweep: 0.62, width: 0.6, twist: 2, roll: 1.4, bends: 1.6, seed: 6.4, gain: 0.85, hue: 0.22, climb: 0.02 },
      { ...NO_BEND, x: -0.1, y: -0.05, z: -0.1, reach: 1.35, sweep: 0.85, width: 0.66, twist: 2.2, roll: 0.9, bends: 1.5, seed: 8.2, gain: 0.8, hue: 0.3, climb: -0.12 },
      { ...NO_BEND, x: 0, y: -0.42, z: 0.1, reach: 1.35, sweep: 0.6, width: 0.7, twist: 1.8, roll: 1.7, bends: 1.4, seed: 12.6, gain: 0.95, hue: 0, climb: 0.14 },
      { ...NO_BEND, x: 0.1, y: -0.6, z: 0.3, reach: 1.3, sweep: 0.6, width: 0.5, twist: 1.7, roll: 1.2, bends: 1.7, seed: 17.9, light: 1.2, gain: 0.8, hue: 0.12, climb: 0.05 },
    ],
    pace: 0.95,
    weave: 0.055,
    veil: 0.35,
    thin: 0.08,
    threads: 0,
    cords: 0,
    streaks: 0,
    mesh: 0,
    fall: 0,
    hem: 3.2,
    white: 0.55,
    rim: 2.2,
    folds: 0.45,
    glow: 1.25,
    sheen: 0.6,
    spark: 0.3,
    pale: 0.12,
    keep: 0.94,
    lead: 0.1,
    span: 0.3,
    cross: 0.14,
    wash: 0,
    shot: 0.14,
    pleat: 0.6,
    focus: 0.06,
    air: 0.6,
    dust: { count: 1500, size: 0.46, cling: 0.92, stray: 0.13, light: 6, lamps: 0 },
    bloom: 0.6,
    quiet: 0.7,
  },
  // Gauze as fine as mist: wide layers lit along their crests, with small lights among them.
  mist: {
    ribbons: [
      { ...NO_BEND, x: 0.1, y: -0.2, z: -1.3, reach: 1.8, climb: 0.05, sweep: 0.3, width: 1.6, twist: 0.3, roll: FACING, bends: 1.7, seed: 2.4, soft: 0.3, gain: 0.45, hue: 0.1 },
      { ...NO_BEND, x: 0, y: -0.05, z: -0.8, reach: 1.6, climb: 0.1, sweep: 0.4, width: 1.3, twist: 0.4, roll: FACING - 0.2, bends: 1.7, seed: 4.9, gain: 0.6, hue: 0.05 },
      { ...NO_BEND, x: 0, y: -0.02, z: -0.45, reach: 1.5, climb: 0.12, sweep: 0.44, width: 0.95, twist: 0.7, roll: FACING + 0.3, bends: 1.6, seed: 7.3, gain: 0.55, hue: 0.42 },
      { ...NO_BEND, x: 0, y: 0.02, z: -0.15, reach: 1.45, climb: 0.12, sweep: 0.5, width: 0.75, twist: 0.9, roll: FACING - 0.1, bends: 1.6, seed: 10.8, gain: 1, hue: 0 },
      { ...NO_BEND, x: 0, y: -0.12, z: 0.05, reach: 1.4, climb: 0.1, sweep: 0.46, width: 0.6, twist: 1, roll: FACING + 0.2, bends: 1.8, seed: 13.7, gain: 1, hue: 0.12 },
      { ...NO_BEND, x: 0, y: -0.38, z: 0.3, reach: 1.35, climb: 0.08, sweep: 0.36, width: 1.2, twist: 0.3, roll: FACING, bends: 1.3, seed: 16.2, gain: 0.55, hue: 0.05 },
    ],
    pace: 0.7,
    weave: 0.046,
    veil: 0.25,
    thin: 0.1,
    threads: 0.1,
    cords: 0,
    streaks: 0,
    mesh: 0.3,
    fall: 1,
    hem: 1.6,
    white: 0.4,
    rim: 0.8,
    folds: 0,
    glow: 1.5,
    sheen: 0.7,
    spark: 0.25,
    pale: 0.16,
    keep: 1.15,
    lead: 0.4,
    span: 0.1,
    cross: 0.05,
    wash: 0.06,
    shot: 0.2,
    pleat: 0.8,
    focus: 0.1,
    air: 1.6,
    dust: { count: 130, size: 0.7, cling: 0.75, stray: 0.14, light: 0.9, lamps: 0.09 },
    bloom: 1.1,
    quiet: 0.7,
  },
  // A single scarf falling through darkness; its colours part at the hems.
  scarf: {
    ribbons: [
      { ...NO_BEND, x: -0.02, y: 0, z: -0.1, reach: 1, arc: 3.1, whole: true, curl: 2.6, turn: 0.7, climb: -2.8, sweep: 0.2, depth: 0.45, width: 0.62, twist: 2.1, roll: 1.05, bends: 1.1, seed: 6.1, light: 0.5, gain: 0.3, hue: 0.5, loose: 2 },
      { ...NO_BEND, x: 0, y: 0, z: 0, reach: 1, arc: 3.1, whole: true, curl: 2.6, turn: 0.7, climb: -2.8, sweep: 0.2, depth: 0.45, width: 0.5, twist: 2.25, roll: 1.2, bends: 1.1, seed: 6.1, light: 0.58, gain: 1.15, hue: 0, loose: 2 },
    ],
    pace: 1,
    weave: 0.012,
    veil: 0.15,
    thin: 0.045,
    threads: 1.3,
    cords: 0,
    streaks: 0.18,
    mesh: 0,
    fall: 0,
    hem: 2.6,
    white: 0.1,
    rim: 2.6,
    folds: 0.2,
    glow: 1.7,
    sheen: 0.45,
    spark: 0,
    pale: 0,
    keep: 0.95,
    lead: 0,
    span: 0.05,
    cross: 0.3,
    wash: 0,
    shot: 0.1,
    pleat: 1.3,
    focus: 0.05,
    air: 0,
    dust: { count: 0, size: 1, cling: 0, stray: 0, light: 0, lamps: 0 },
    bloom: 0.55,
    quiet: 0.55,
  },
};
