import type { MotionValue } from 'framer-motion';
import type { ContourDeformMode } from '../../../components/dynamic-island/notch/notchGeometry';
import type {
  EntranceAnimationConfig,
  EntrancePresetId,
  EntranceStage,
} from '../entrance-presets';

export type MaterialChoreographyMode =
  | 'standard'
  | 'liquid_drop'
  | 'liquid_bloom'
  | 'magnetic_snap'
  | 'materialize'
  | 'ink_splash'
  | 'elastic_spring'
  | 'morphing_blob'
  | 'liquid_wave'
  | 'glass_unfold'
  | 'light_sweep'
  | 'top_edge_liquid_reveal'
  | 'liquid_drip'
  | 'gravity_pull'
  | 'tumble_drop'
  | 'loading_dots';

export type ContentChoreographyMode =
  | 'standard'
  | 'impact_settle'
  | 'bloom_emerge'
  | 'magnetic_lock'
  | 'glass_condense'
  | 'center_emerge'
  | 'overshoot_follow'
  | 'morph_fade'
  | 'wave_reveal'
  | 'unfold_reveal'
  | 'scan_reveal'
  | 'slot_stagger'
  | 'drip_merge'
  | 'gravity_settle'
  | 'tumble_land'
  | 'dots_merge';

export type Ease = [number, number, number, number] | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';

export const EASE_OUT: Ease = [0.22, 1, 0.36, 1];
export const EASE_LIQUID: Ease = [0.16, 1, 0.3, 1];
export const EASE_FALL: Ease = [0.55, 0, 0.9, 0.45];

/** Smooth easing helpers for continuous 0..1 analytical choreography. */
export const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / Math.max(1e-4, e1 - e0));
  return t * t * (3 - 2 * t);
};
export const easeOutCubic = (x: number) => {
  const t = clamp01(x);
  return 1 - Math.pow(1 - t, 3);
};
export const easeOutExpo = (x: number) => {
  const t = clamp01(x);
  return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
};
export const easeInOutSine = (x: number) => -(Math.cos(Math.PI * clamp01(x)) - 1) / 2;

export interface EntranceHandles {
  w: MotionValue<number>;
  h: MotionValue<number>;
  r: MotionValue<number>;
  x: MotionValue<number>;
  y: MotionValue<number>;
  sx: MotionValue<number>;
  sy: MotionValue<number>;
  /** Rotation in degrees about the surface centre (entrance only). */
  rot?: MotionValue<number>;
  attach?: MotionValue<number>;
  bulge?: MotionValue<number>;
  deform?: MotionValue<number>;
  deformPhase?: MotionValue<number>;
  revealMask?: MotionValue<number>;
  material: MotionValue<number>;
  content: MotionValue<number>;
  sweep: MotionValue<number>;
  /** Whole-surface opacity; stays 1 except at the very end of an exit. */
  presence?: MotionValue<number>;
  target: () => { w: number; h: number; r: number };
  targetAttach?: () => number;
  topOffset?: () => number;
  setContourMode?: (mode: ContourDeformMode) => void;
  setMaterialMode?: (mode: MaterialChoreographyMode) => void;
  setContentMode?: (mode: ContentChoreographyMode) => void;
}

export interface StrategyContext {
  h: EntranceHandles;
  D: number;
  k: number;
  alive: () => boolean;
  target: () => { w: number; h: number; r: number };
  setStage: (stage: EntranceStage) => void;
  /** Runs one continuous 0 -> 1 frame loop with zero phase hitches. */
  drive: (seconds: number, onFrame: (p: number) => void, ease?: Ease) => Promise<void>;
  tween: (
    mv: MotionValue<number>,
    to: number | number[],
    seconds: number,
    ease?: Ease,
    extra?: { delay?: number; times?: number[] }
  ) => Promise<void>;
  spring: (
    mv: MotionValue<number>,
    to: number,
    cfg: EntranceAnimationConfig,
    delay?: number,
    override?: { stiffness?: number; damping?: number }
  ) => Promise<void>;
  settle: (cfg: EntranceAnimationConfig, delay?: number) => Promise<void>;
  revealContent: (seconds: number, delay?: number, ease?: Ease) => Promise<void>;
}

export interface EntranceStrategy {
  readonly id: EntrancePresetId;
  readonly contourMode: ContourDeformMode;
  readonly materialMode: MaterialChoreographyMode;
  readonly contentMode: ContentChoreographyMode;
  prime(h: EntranceHandles, cfg: EntranceAnimationConfig): void;
  play(ctx: StrategyContext, cfg: EntranceAnimationConfig): Promise<boolean>;
  /**
   * Optional dedicated exit. Without it the controller plays `play` backwards: every `drive`
   * runs p = 1 -> 0, so each `onFrame(p)` must be a pure function of p (no one-way state).
   */
  exit?(ctx: StrategyContext, cfg: EntranceAnimationConfig): Promise<boolean>;
}
