import type { GlassPerformanceQuality } from '../../../design-system/liquid-glass/LiquidGlassEngine';
import type { CosmicIslandVisualState } from './cosmicFluidModel';

export type StarryNightVisualState = CosmicIslandVisualState;
export type StarryNightRenderStage = 'neutral' | 'static-3d' | 'animated';

/**
 * Dedicated internal visual calibration profile for *The Starry Night* (never mutates global
 * Liquid Glass tokens or exposes extra user-facing sliders). Calibrates archival scan midtones,
 * cobalt/cerulean sky richness, golden celestial prominence, energy-neutral 3D relief lighting,
 * and restrained artwork-to-glass legibility balance while preserving the dark cypress & village.
 */
export interface StarryNightVisualCalibration {
  /** Gentle overall linear exposure lift to counter low-key museum scan exposure (1.0 = raw). */
  artworkExposure: number;
  /** Bell-shaped midtone lift (peaks at mid-luminance, tapers to 0 in black cypress & bright cores). */
  midtoneLift: number;
  /** Curvature-following impasto local contrast separating adjacent swirling brushstrokes. */
  localContrast: number;
  /** Targeted linear luminance response for ultramarine, cobalt, and cerulean sky regions. */
  blueLuminanceResponse: number;
  /** Targeted chromatic richness for blue/cyan sky paint (restrained — never neon). */
  blueSaturation: number;
  /** Warm cadmium-yellow & ivory luminance lift on painted moon & star brushstrokes. */
  goldenHighlightIntensity: number;
  /** Energy-neutral directional 3D relief lighting gain along curved impasto ridges. */
  reliefLightingIntensity: number;
  /** Restrained radial volumetric breathing glow multiplier for moon & stars. */
  celestialGlowIntensity: number;
  /** Restrained artwork-to-glass scrim scale preventing dark navy veil over the painting. */
  glassScrimScale: number;
}

export const STARRY_NIGHT_VISUAL_CALIBRATION: Readonly<StarryNightVisualCalibration> = {
  artworkExposure: 1.07,
  midtoneLift: 0.13,
  localContrast: 0.24,
  blueLuminanceResponse: 1.11,
  blueSaturation: 1.24,
  goldenHighlightIntensity: 1.15,
  reliefLightingIntensity: 0.72,
  celestialGlowIntensity: 1.18,
  glassScrimScale: 0.45,
};

/**
 * Canonical dimensions of the authoritative public-domain MoMA / Google Art Project reproduction
 * of Vincent van Gogh's *The Starry Night* (1889) bundled at `frontend/src/assets/starry-night-artwork.jpg`.
 */
export const STARRY_NIGHT_WIDTH = 1280;
export const STARRY_NIGHT_HEIGHT = 1014;
export const STARRY_NIGHT_ASPECT = STARRY_NIGHT_WIDTH / STARRY_NIGHT_HEIGHT;

/** Cleanly trims the ~0.5% unpainted canvas edge on the museum scan while preserving >98% of the painting. */
export const STARRY_NIGHT_EDGE_MARGIN_U = 0.010;
export const STARRY_NIGHT_EDGE_MARGIN_V = 0.006;

/** Primary clockwise and interlocking counter-clockwise sky vortex centers measured from the painting. */
export const STARRY_NIGHT_SWIRL_CENTERS = {
  primary: { u: 0.495, v: 0.335 },
  secondary: { u: 0.680, v: 0.460 },
} as const;

export interface StarryNightCelestialAnchor {
  id: string;
  kind: 'moon' | 'star';
  /** Normalized artwork position (0..1, top-down) measured from the reference painting. */
  u: number;
  v: number;
  /** Characteristic halo radius in normalized width units. */
  haloRadius: number;
  /** Irrational phase offset so stars & moon breathe organically without synchronized blinking. */
  phase: number;
}

/**
 * Verified locations of the crescent moon and 11 painted stars measured directly from
 * `starry-night-artwork.jpg` (used for diagnostics, regional tests, and gentle phase staggering).
 */
export const STARRY_NIGHT_CELESTIAL_ANCHORS: readonly StarryNightCelestialAnchor[] = [
  { id: 'crescent-moon', kind: 'moon', u: 0.896, v: 0.170, haloRadius: 0.088, phase: 0.37 },
  { id: 'venus-morning-star', kind: 'star', u: 0.350, v: 0.530, haloRadius: 0.052, phase: 1.49 },
  { id: 'star-left-cypress', kind: 'star', u: 0.129, v: 0.478, haloRadius: 0.028, phase: 2.83 },
  { id: 'star-far-left', kind: 'star', u: 0.043, v: 0.450, haloRadius: 0.022, phase: 4.11 },
  { id: 'star-cypress-shoulder', kind: 'star', u: 0.233, v: 0.175, haloRadius: 0.030, phase: 5.29 },
  { id: 'star-upper-left', kind: 'star', u: 0.106, v: 0.045, haloRadius: 0.028, phase: 0.94 },
  { id: 'star-upper-mid-left', kind: 'star', u: 0.343, v: 0.039, haloRadius: 0.022, phase: 2.17 },
  { id: 'star-upper-center', kind: 'star', u: 0.410, v: 0.063, haloRadius: 0.024, phase: 3.65 },
  { id: 'star-mid-swirl-top', kind: 'star', u: 0.410, v: 0.192, haloRadius: 0.024, phase: 4.78 },
  { id: 'star-upper-right', kind: 'star', u: 0.607, v: 0.084, haloRadius: 0.032, phase: 5.91 },
  { id: 'star-swirl-moon-bridge', kind: 'star', u: 0.695, v: 0.227, haloRadius: 0.030, phase: 1.08 },
  { id: 'star-mid-left', kind: 'star', u: 0.325, v: 0.324, haloRadius: 0.024, phase: 3.19 },
];

export interface StarryNightQualityConfig {
  /** Subdivided 3D relief surface columns. */
  meshCols: number;
  /** Subdivided 3D relief surface rows. */
  meshRows: number;
  /** Fragment impasto micro-normal detail level (0 = low, 0.5 = balanced, 1 = full). */
  detailLevel: number;
}

/**
 * Scales mesh density and impasto micro-relief cleanly across WinTheme Studio quality tiers
 * (`low` for GTX 1050 / Low Power through `high`/`ultra` for RTX 4060).
 */
export function resolveStarryNightQualityConfig(
  quality: GlassPerformanceQuality
): StarryNightQualityConfig {
  if (quality === 'low') {
    return { meshCols: 64, meshRows: 40, detailLevel: 0.0 };
  }
  if (quality === 'balanced') {
    return { meshCols: 96, meshRows: 60, detailLevel: 0.5 };
  }
  return { meshCols: 144, meshRows: 90, detailLevel: 1.0 };
}

export function computeStarryNightTriangleCount(cfg: StarryNightQualityConfig): number {
  return cfg.meshCols * cfg.meshRows * 2;
}

export interface StarryNightCameraSpec {
  fovDeg: number;
  cameraZ: number;
  lookX: number;
  lookY: number;
}

/**
 * Distortion-free perspective camera framing the 3D painted surface.
 * Caps BOTH vertical FOV (<= 34 deg) and horizontal FOV (<= 56 deg) so ultra-wide Compact,
 * Notification, and Notch pills never exhibit fisheye stretching at pill ends.
 */
export function computeStarryNight3DCamera(width: number, height: number): StarryNightCameraSpec {
  const safeW = Math.max(1, Number.isFinite(width) ? width : 264);
  const safeH = Math.max(1, Number.isFinite(height) ? height : 40);
  const aspect = clamp(safeW / safeH, 0.15, 24.0);

  const maxVertFovDeg = 34.0;
  const maxHorizFovRad = (56.0 * Math.PI) / 180;
  const horizLimitedVertFovDeg =
    (2 * Math.atan(Math.tan(maxHorizFovRad * 0.5) / aspect) * 180) / Math.PI;
  const fovDeg = Math.min(maxVertFovDeg, horizLimitedVertFovDeg);
  return { fovDeg, cameraZ: 2.45, lookX: 0, lookY: 0 };
}

export interface StarryNightCameraSpring {
  yaw: number;
  pitch: number;
  shiftX: number;
  shiftY: number;
  velYaw: number;
  velPitch: number;
  velShiftX: number;
  velShiftY: number;
}

export function createStarryNightCameraSpring(): StarryNightCameraSpring {
  return {
    yaw: 0,
    pitch: 0,
    shiftX: 0,
    shiftY: 0,
    velYaw: 0,
    velPitch: 0,
    velShiftX: 0,
    velShiftY: 0,
  };
}

/**
 * Critically damped 2nd-order camera spring giving subtle 3D viewing depth on pointer hover
 * and smooth calm return to neutral perspective on leave.
 */
export function stepStarryNightCameraSpring(
  state: StarryNightCameraSpring,
  pointerX: number,
  pointerY: number,
  engaged: boolean,
  dt: number
): void {
  const safeDt = clamp(Number.isFinite(dt) ? dt : 0.016, 0.001, 0.05);
  const nx = engaged ? clamp(pointerX * 2 - 1, -1, 1) : 0;
  const ny = engaged ? clamp(pointerY * 2 - 1, -1, 1) : 0;

  const targetYaw = nx * 0.088; // ~5.0 deg max
  const targetPitch = -ny * 0.064; // ~3.7 deg max
  const targetShiftX = nx * 0.075;
  const targetShiftY = -ny * 0.050;

  const omega = engaged ? 8.0 : 5.2;
  const stepAxis = (pos: number, vel: number, target: number): [number, number] => {
    const f = 1 + 2 * safeDt * omega;
    const oo = omega * omega;
    const hoo = safeDt * oo;
    const hhoo = safeDt * hoo;
    const detInv = 1 / (f + hhoo);
    const nextPos = (f * pos + safeDt * vel + hhoo * target) * detInv;
    const nextVel = (vel + hoo * (target - pos)) * detInv;
    return [nextPos, nextVel];
  };

  [state.yaw, state.velYaw] = stepAxis(state.yaw, state.velYaw, targetYaw);
  [state.pitch, state.velPitch] = stepAxis(state.pitch, state.velPitch, targetPitch);
  [state.shiftX, state.velShiftX] = stepAxis(state.shiftX, state.velShiftX, targetShiftX);
  [state.shiftY, state.velShiftY] = stepAxis(state.shiftY, state.velShiftY, targetShiftY);
}

export interface StarryNightCompositionTarget {
  /** Target focal center X inside the painting (`0..1`). */
  centerU: number;
  /** Target focal center Y inside the painting (`0..1`). */
  centerV: number;
  /** Fraction of the maximum undistorted cover span used (`0.65..1.0`). */
  coverage: number;
  /** Continuous `0` (compact pill) -> `1` (expanded / tall card) reveal factor. */
  expandFactor: number;
  /** Continuous `0` (expanded) -> `1` (compact wide pill) factor. */
  compactFactor: number;
  /** Continuous `0` (normal) -> `1` (minimal / ultra-short pill) motion-restraint factor. */
  minimalFactor: number;
  /** Continuous state-aware 3D wave amplitude restraint multiplier (`0.46..1.0`). */
  motionScale: number;
}

export interface StarryNightViewport {
  uMin: number;
  uSpan: number;
  vMin: number;
  vSpan: number;
  expandFactor: number;
  centerU: number;
  centerV: number;
  compactFactor: number;
  minimalFactor: number;
  motionScale: number;
}

export interface StarryNightMotionInput {
  visualState: StarryNightVisualState;
  performanceQuality: GlassPerformanceQuality;
  reducedMotion: boolean;
  hidden: boolean;
  documentHidden: boolean;
  offscreen: boolean;
  isPlaying: boolean;
  audioReactivityEnabled: boolean;
  audioBass?: number;
  audioAmplitude?: number;
  audioBeat?: number;
}

export interface StarryNightMotionProfile {
  active: boolean;
  staticOnly: boolean;
  targetFps: number;
  flowSpeed: number;
  celestialGlow: number;
  scrimStrength: number;
  shaderQuality: number;
  dprCap: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Resolves an EXACT uniform-aspect (zero non-uniform scaling) artwork viewport from live
 * container dimensions `(width, height)` and smoothly interpolated focal parameters
 * `(centerU, centerV, coverage)`.
 *
 * Mathematically guarantees:
 * `(uSpan * STARRY_NIGHT_WIDTH) / (vSpan * STARRY_NIGHT_HEIGHT) === width / height`
 * on every steady AND mid-transition animation frame.
 */
export function resolveAspectLockedStarryNightViewport(
  width: number,
  height: number,
  centerU: number,
  centerV: number,
  coverage = 1.0
): { uMin: number; uSpan: number; vMin: number; vSpan: number } {
  const safeW = Math.max(1, Number.isFinite(width) ? width : 264);
  const safeH = Math.max(1, Number.isFinite(height) ? height : 40);
  const aspect = clamp(safeW / safeH, 0.15, 24.0);
  const ratio = aspect / STARRY_NIGHT_ASPECT;
  const maxUSpan = 1 - STARRY_NIGHT_EDGE_MARGIN_U * 2;
  const maxVSpan = 1 - STARRY_NIGHT_EDGE_MARGIN_V * 2;
  const safeCoverage = clamp(Number.isFinite(coverage) ? coverage : 1.0, 0.4, 1.0);

  let uSpan: number;
  let vSpan: number;
  if (ratio >= maxUSpan / maxVSpan) {
    // Container is wider than the 1.26:1 painting (Compact, Media Pill, Notification, Expanded landscape, Notch):
    // horizontal axis spans the balanced full width, vertical axis crops strictly proportionally.
    uSpan = maxUSpan * safeCoverage;
    vSpan = uSpan / ratio;
  } else {
    // Container is taller than the painting (Portrait Artwork Hero `308x458`, square/tall cards):
    // vertical axis preserves the complete sky-to-village composition, horizontal axis crops proportionally.
    vSpan = maxVSpan * safeCoverage;
    uSpan = vSpan * ratio;
  }

  const safeCenterU = Number.isFinite(centerU) ? centerU : 0.5;
  const safeCenterV = Number.isFinite(centerV) ? centerV : 0.48;
  const uMin = clamp(
    safeCenterU - uSpan * 0.5,
    STARRY_NIGHT_EDGE_MARGIN_U,
    1 - STARRY_NIGHT_EDGE_MARGIN_U - uSpan
  );
  const vMin = clamp(
    safeCenterV - vSpan * 0.5,
    STARRY_NIGHT_EDGE_MARGIN_V,
    1 - STARRY_NIGHT_EDGE_MARGIN_V - vSpan
  );

  return { uMin, uSpan, vMin, vSpan };
}

/**
 * Artwork-specific focal composition strategy for *The Starry Night* derived strictly from live
 * container aspect ratio and Island semantic state — never fixed pixel rules or non-uniform stretch.
 *
 * - **Expanded** (`476×316`, `aspect ~1.5`): frames the full sky, crescent moon, stars, cypress,
 *   Alpilles mountains, church steeple, and calm village (`centerV ≈ 0.50`).
 * - **Wide Lyrics / Landscape Media** (`aspect ~2.3–3.2`): smoothly shifts focus gently upward
 *   (`centerV ≈ 0.38–0.44`) to showcase the double sky vortices, moon, Venus, cypress, and steeple.
 * - **Compact / Pill / Notification / Music Compact / Notch** (`aspect >= 4.0`): frames the iconic
 *   swirling night sky, golden crescent moon halo, luminous stars, and dark cypress spire
 *   (`centerV ≈ 0.295`) without squeezing the painting or slicing awkwardly across rooftops.
 * - **Portrait Hero** (`308×458`, `aspect ~0.67`): centers horizontally at `centerU ≈ 0.44` so the
 *   dramatic cypress flame, Venus, central double spiral, Saint-Rémy church steeple, and village
 *   all compose vertically in full height.
 */
export function computeStarryNight3DCompositionTarget(
  width: number,
  height: number,
  visualState?: StarryNightVisualState
): StarryNightCompositionTarget {
  const safeW = Math.max(1, Number.isFinite(width) ? width : 264);
  const safeH = Math.max(1, Number.isFinite(height) ? height : 40);
  const aspect = clamp(safeW / safeH, 0.15, 24.0);

  const expandFactor = 1 - smoothstep(1.65, 4.6, aspect);
  const compactFactor = smoothstep(2.1, 5.2, aspect);
  const minimalByAspect = smoothstep(6.0, 9.5, aspect);
  const minimalByIdlePill = visualState === 'idle' ? compactFactor * 0.55 : 0;
  const minimalFactor = clamp(Math.max(minimalByAspect, minimalByIdlePill), 0, 1);
  const portraitFactor = 1 - smoothstep(0.62, 1.25, aspect);

  // Portrait shifts gently left to 0.44 to keep cypress + double vortex + church steeple together.
  const centerU = 0.5 - 0.06 * portraitFactor;
  // Expanded shows full vertical painting (0.50); wide pills rise smoothly into the swirling sky & moon band (0.295).
  const wideSkyShift = smoothstep(1.55, 4.2, aspect);
  const centerV = 0.50 - 0.205 * wideSkyShift - 0.010 * minimalByAspect;
  const coverage = 1.0;

  const stateFactor =
    visualState === 'expanded'
      ? 1.0
      : visualState === 'media' || visualState === 'hover'
      ? 0.94
      : visualState === 'notification'
      ? 0.84
      : 0.88;
  const shapeFactor = 1.0 - 0.14 * compactFactor - 0.28 * minimalFactor;
  const motionScale = clamp(shapeFactor * stateFactor, 0.46, 1.0);

  return {
    centerU,
    centerV,
    coverage,
    expandFactor,
    compactFactor,
    minimalFactor,
    motionScale,
  };
}

/** Convenience single-shot aspect-preserving viewport calculator for tests and initial mount. */
export function computeStarryNight3DViewport(
  width: number,
  height: number,
  visualState?: StarryNightVisualState
): StarryNightViewport {
  const target = computeStarryNight3DCompositionTarget(width, height, visualState);
  const bounds = resolveAspectLockedStarryNightViewport(
    width,
    height,
    target.centerU,
    target.centerV,
    target.coverage
  );
  return {
    ...bounds,
    expandFactor: target.expandFactor,
    centerU: target.centerU,
    centerV: target.centerV,
    compactFactor: target.compactFactor,
    minimalFactor: target.minimalFactor,
    motionScale: target.motionScale,
  };
}

/**
 * Resolves frame cadence, fluid advection speed, restrained celestial glow, legibility scrim,
 * and power scaling from Dynamic Island state, visibility, reduced motion, and quality tier.
 */
export function resolveStarryNightMotionProfile(
  input: StarryNightMotionInput
): StarryNightMotionProfile {
  const shaderQuality =
    input.performanceQuality === 'low'
      ? 0.0
      : input.performanceQuality === 'balanced'
      ? 0.5
      : 1.0;

  const dprCap =
    input.performanceQuality === 'low'
      ? 1.0
      : input.performanceQuality === 'balanced'
      ? 1.5
      : 2.0;

  const scrimByState: Record<StarryNightVisualState, number> = {
    idle: 0.08,
    hover: 0.10,
    media: 0.14,
    expanded: 0.16,
    notification: 0.20,
  };

  if (input.hidden || input.documentHidden || input.offscreen) {
    return {
      active: false,
      staticOnly: false,
      targetFps: 0,
      flowSpeed: 0,
      celestialGlow: 0,
      scrimStrength: scrimByState[input.visualState],
      shaderQuality,
      dprCap,
    };
  }

  if (input.reducedMotion) {
    return {
      active: false,
      staticOnly: true,
      targetFps: 0,
      flowSpeed: 0,
      celestialGlow: 0.25,
      scrimStrength: scrimByState[input.visualState],
      shaderQuality,
      dprCap,
    };
  }

  const audioEnabled = input.isPlaying && input.audioReactivityEnabled;
  const bass = audioEnabled ? clamp(input.audioBass ?? 0, 0, 1) : 0;
  const amp = audioEnabled ? clamp(input.audioAmplitude ?? 0, 0, 1) : 0;
  const beat = audioEnabled ? clamp(input.audioBeat ?? 0, 0, 1) : 0;

  const audioFlowLift = audioEnabled ? bass * 0.14 + amp * 0.07 : 0;
  const audioGlowLift = audioEnabled ? beat * 0.12 + bass * 0.08 : 0;

  const baseByState: Record<
    StarryNightVisualState,
    { fps: number; flow: number; glow: number }
  > = {
    idle: { fps: 30, flow: 0.54, glow: 0.62 },
    hover: { fps: 60, flow: 0.80, glow: 0.82 },
    media: { fps: 60, flow: 0.88, glow: 0.88 },
    expanded: { fps: 60, flow: 0.96, glow: 0.96 },
    notification: { fps: 60, flow: 0.76, glow: 0.74 },
  };

  const base = baseByState[input.visualState];
  const qualityFpsCap =
    input.performanceQuality === 'low'
      ? 24
      : input.performanceQuality === 'balanced'
      ? Math.min(base.fps, 45)
      : base.fps;

  return {
    active: true,
    staticOnly: false,
    targetFps: qualityFpsCap,
    flowSpeed: clamp(base.flow + audioFlowLift, 0.25, 1.30),
    celestialGlow: clamp(base.glow + audioGlowLift, 0.25, 1.25),
    scrimStrength: scrimByState[input.visualState],
    shaderQuality,
    dprCap,
  };
}
