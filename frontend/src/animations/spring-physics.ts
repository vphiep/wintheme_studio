/**
 * High-refresh, refresh-rate-independent analytical spring physics.
 *
 * Uses the exact closed-form damped harmonic oscillator solution instead of fixed-step Euler
 * integration or integer-millisecond clock rounding. As a result:
 * - Produces identical physical trajectories across 60Hz, 120Hz, 144Hz, 200Hz, and 240Hz displays.
 * - Preserves exact position and velocity on mid-flight interruption / retargeting.
 * - Settles cleanly without micro-jitter or visible tail snapping on High-DPI / Ultra surfaces.
 */

export type MotionQualityTier = 'low' | 'balanced' | 'high' | 'ultra';

export interface AnalyticalSpringConfig {
  stiffness: number;
  damping: number;
  mass: number;
  /** Position threshold (px or unitless) below which the spring may settle. */
  restDelta: number;
  /** Velocity threshold (units/sec) below which the spring may settle. */
  restSpeed: number;
}

export interface SpringState {
  value: number;
  velocity: number;
  settled: boolean;
}

export interface DockMotionProfile {
  quality: MotionQualityTier;
  reducedMotion: boolean;
  /** Gliding active pill + bottom indicator dot spring. */
  activeIndicator: AnalyticalSpringConfig;
  /** Gliding pointer hover highlight spring (critically damped, zero overshoot). */
  hoverIndicator: AnalyticalSpringConfig;
  /** Icon lift/scale & hover opacity spring. */
  itemEmphasis: AnalyticalSpringConfig;
  /** Subtle velocity-coupled liquid stretch on long active-pill travels (Ultra/High). */
  enableLiquidStretch: boolean;
  /** Subtle magnetic scale on adjacent dock icons during pointer sweep (Ultra/High). */
  enableNeighborEmphasis: boolean;
  /** Smooth hover pill tracking (disabled only on Low to keep layer count minimal). */
  enableHoverGlide: boolean;
}

const MAX_DT_SECONDS = 0.05;

const QUALITY_REST_PRECISION: Record<
  MotionQualityTier,
  {
    dockDelta: number;
    dockSpeed: number;
    scaleDelta: number;
    scaleSpeed: number;
    shellDelta: number;
    shellSpeed: number;
  }
> = {
  // Ultra: sub-pixel precision for 120Hz/144Hz/200Hz/240Hz High-DPI displays (no tail snap).
  ultra: {
    dockDelta: 0.02,
    dockSpeed: 0.15,
    scaleDelta: 0.0005,
    scaleSpeed: 0.005,
    shellDelta: 0.05,
    shellSpeed: 0.3,
  },
  high: {
    dockDelta: 0.05,
    dockSpeed: 0.4,
    scaleDelta: 0.001,
    scaleSpeed: 0.01,
    shellDelta: 0.08,
    shellSpeed: 0.5,
  },
  balanced: {
    dockDelta: 0.12,
    dockSpeed: 0.8,
    scaleDelta: 0.0025,
    scaleSpeed: 0.02,
    shellDelta: 0.15,
    shellSpeed: 1.0,
  },
  low: {
    dockDelta: 0.25,
    dockSpeed: 1.5,
    scaleDelta: 0.005,
    scaleSpeed: 0.04,
    shellDelta: 0.3,
    shellSpeed: 2.0,
  },
};

function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1;
  return Math.max(0.5, Math.min(2.0, speed));
}

/**
 * Scales spring stiffness & damping for user `animation_speed` while strictly preserving the
 * spring's damping ratio zeta = c / (2 * sqrt(k * m)) so faster settings stay physically coherent.
 */
export function scaleSpringPreservingDamping(
  base: AnalyticalSpringConfig,
  animationSpeed: number
): AnalyticalSpringConfig {
  const s = clampSpeed(animationSpeed);
  if (Math.abs(s - 1) < 1e-4) return base;
  // Scaling k by s and c by sqrt(s) scales omega_0 by sqrt(s) with invariant zeta.
  return {
    ...base,
    stiffness: Math.round(base.stiffness * s),
    damping: Number((base.damping * Math.sqrt(s)).toFixed(2)),
  };
}

/**
 * Resolves calibrated macOS/iOS-grade spring profiles for the Page Dock based on global
 * performance quality (`low` | `balanced` | `high` | `ultra`), user animation speed, and
 * OS reduced-motion preference.
 */
export function resolveDockMotionProfile(
  quality: MotionQualityTier = 'high',
  animationSpeed = 1,
  reducedMotion = false
): DockMotionProfile {
  const prec = QUALITY_REST_PRECISION[quality] ?? QUALITY_REST_PRECISION.high;

  // Active indicator: zeta ~ 0.84 -> natural acceleration, subtle ~0.8% physical overshoot,
  // crisp deceleration and zero micro-jitter settle.
  const activeIndicator = scaleSpringPreservingDamping(
    {
      stiffness: quality === 'ultra' ? 440 : 420,
      damping: quality === 'ultra' ? 32.5 : 32,
      mass: 0.84,
      restDelta: prec.dockDelta,
      restSpeed: prec.dockSpeed,
    },
    animationSpeed
  );

  // Hover indicator: zeta ~ 0.99 (critically damped) -> instant, fluid pointer tracking with zero wobble.
  const hoverIndicator = scaleSpringPreservingDamping(
    {
      stiffness: 560,
      damping: 40,
      mass: 0.72,
      restDelta: prec.dockDelta,
      restSpeed: prec.dockSpeed,
    },
    animationSpeed
  );

  // Icon lift, scale, and opacity transitions: crisp, slightly damped tactile response.
  const itemEmphasis = scaleSpringPreservingDamping(
    {
      stiffness: 520,
      damping: 36,
      mass: 0.78,
      restDelta: prec.scaleDelta,
      restSpeed: prec.scaleSpeed,
    },
    animationSpeed
  );

  return {
    quality,
    reducedMotion,
    activeIndicator,
    hoverIndicator,
    itemEmphasis,
    enableLiquidStretch: !reducedMotion && (quality === 'ultra' || quality === 'high'),
    enableNeighborEmphasis: !reducedMotion && (quality === 'ultra' || quality === 'high'),
    enableHoverGlide: !reducedMotion && quality !== 'low',
  };
}

/**
 * Resolves the Dynamic Island shell geometry spring (width/height/radius morph during page
 * switching and expand/collapse), calibrated to eliminate 1-second bouncy micro-oscillations
 * while preserving organic macOS/iOS elasticity.
 */
export function resolveIslandShellSpring(
  quality: MotionQualityTier = 'high',
  animationSpeed = 1,
  stiffnessScale = 1
): {
  type: 'spring';
  stiffness: number;
  damping: number;
  mass: number;
  restDelta: number;
  restSpeed: number;
} {
  const prec = QUALITY_REST_PRECISION[quality] ?? QUALITY_REST_PRECISION.high;
  const speed = clampSpeed(animationSpeed);
  const kScale = Math.max(0.6, Math.min(1.4, Number.isFinite(stiffnessScale) ? stiffnessScale : 1));
  const mass = 0.86;
  // Base zeta ~ 0.89: crisp ~0.25% organic settle overshoot, zero protracted wobble.
  const stiffness = Math.round(400 * speed * kScale);
  const damping = Number((33 * Math.sqrt(speed * kScale)).toFixed(2));
  return {
    type: 'spring',
    stiffness,
    damping,
    mass,
    restDelta: prec.shellDelta,
    restSpeed: prec.shellSpeed,
  };
}

/**
 * Advances a 1D spring from `(state.value, state.velocity)` toward `target` over `dtSeconds`
 * using the exact analytical damped harmonic oscillator solution.
 *
 * Strictly refresh-rate independent: stepping 2x by `dt/2` produces the exact same position
 * and velocity as stepping 1x by `dt` (up to floating-point epsilon).
 */
export function stepAnalyticalSpring(
  state: Readonly<SpringState>,
  target: number,
  config: Readonly<AnalyticalSpringConfig>,
  dtSeconds: number
): SpringState {
  if (!Number.isFinite(target) || !Number.isFinite(state.value)) {
    return { value: Number.isFinite(target) ? target : 0, velocity: 0, settled: true };
  }
  const dt = Math.max(0, Math.min(MAX_DT_SECONDS, Number.isFinite(dtSeconds) ? dtSeconds : 0));
  const x0 = state.value - target;
  const v0 = Number.isFinite(state.velocity) ? state.velocity : 0;

  if (Math.abs(x0) <= config.restDelta && Math.abs(v0) <= config.restSpeed) {
    return { value: target, velocity: 0, settled: true };
  }
  if (dt <= 0) {
    return { value: state.value, velocity: v0, settled: false };
  }

  const k = Math.max(1, config.stiffness);
  const m = Math.max(0.05, config.mass);
  const c = Math.max(0.1, config.damping);

  const omega0 = Math.sqrt(k / m);
  const zeta = c / (2 * Math.sqrt(k * m));

  let x: number;
  let v: number;

  if (zeta < 1 - 1e-4) {
    // Underdamped: smooth acceleration, subtle controlled overshoot, exponential decay.
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
    const decay = Math.exp(-zeta * omega0 * dt);
    const cos = Math.cos(omegaD * dt);
    const sin = Math.sin(omegaD * dt);
    const a = x0;
    const b = (v0 + zeta * omega0 * x0) / omegaD;
    x = decay * (a * cos + b * sin);
    v = decay * ((b * omegaD - a * zeta * omega0) * cos - (a * omegaD + b * zeta * omega0) * sin);
  } else if (zeta <= 1 + 1e-4) {
    // Critically damped: fastest non-overshooting settle.
    const decay = Math.exp(-omega0 * dt);
    const b = v0 + omega0 * x0;
    x = decay * (x0 + b * dt);
    v = decay * (v0 - omega0 * b * dt);
  } else {
    // Overdamped: monotonic damped convergence.
    const root = Math.sqrt(zeta * zeta - 1);
    const r1 = -omega0 * (zeta - root);
    const r2 = -omega0 * (zeta + root);
    const c1 = (v0 - r2 * x0) / (r1 - r2);
    const c2 = x0 - c1;
    const e1 = Math.exp(r1 * dt);
    const e2 = Math.exp(r2 * dt);
    x = c1 * e1 + c2 * e2;
    v = c1 * r1 * e1 + c2 * r2 * e2;
  }

  if (Math.abs(x) <= config.restDelta && Math.abs(v) <= config.restSpeed) {
    return { value: target, velocity: 0, settled: true };
  }
  return {
    value: target + x,
    velocity: v,
    settled: false,
  };
}

/**
 * Computes a restrained velocity-coupled horizontal stretch factor (`1.0 .. 1.14`) so the active
 * glass capsule subtly elongates along its direction of travel during long jumps and smoothly
 * relaxes back to `1.0` as velocity decays.
 */
export function computeLiquidStretchScale(velocityPxPerSec: number, enabled: boolean): number {
  if (!enabled || !Number.isFinite(velocityPxPerSec)) return 1;
  const speed = Math.abs(velocityPxPerSec);
  if (speed < 45) return 1;
  const stretch = Math.min(0.14, (speed - 45) / 3800);
  return Math.min(1.14, 1 + stretch);
}
