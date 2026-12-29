/**
 * How the user has tuned the visualizer. Every number is a factor on the design (1 = as designed)
 * and can change while a scene runs; only `ribbons` needs the scene to be built again.
 */
export interface VizTuning {
  /** Pace of the picture, and how far the music moves it. */
  speed: number;
  amplitude: number;
  /** Silk: number of ribbons (null = as designed), their width, course in depth, distance from
   *  each other, light off the surface, and how slowly the air answers. */
  ribbons: number | null;
  width: number;
  depth: number;
  spread: number;
  sheen: number;
  smooth: number;
  /** Sensitivity: everything, and per part of the spectrum. */
  gain: number;
  bass: number;
  mid: number;
  treble: number;
  /** Seconds a band takes to rise and to fall. */
  attack: number;
  release: number;
  /** Bloom, and how far the light is lowered behind text. */
  glow: number;
  shield: number;
}

export const NEUTRAL_TUNING: Readonly<VizTuning> = {
  speed: 1,
  amplitude: 1,
  ribbons: null,
  width: 1,
  depth: 1,
  spread: 1,
  sheen: 1,
  smooth: 1,
  gain: 1,
  bass: 1,
  mid: 1,
  treble: 1,
  attack: 0.016,
  release: 0.15,
  glow: 1,
  shield: 1,
};
