import type { GlassPerformanceQuality } from '../../../design-system/liquid-glass/LiquidGlassEngine';
import type { CosmicFluidAnimationMode } from '../../../types/liquidGlass';

export type { CosmicFluidAnimationMode };

/** Canonical dimensions of the predefined reference artwork (`cosmic-fluid-artwork.jpg`). */
export const COSMIC_ARTWORK_WIDTH = 1024;
export const COSMIC_ARTWORK_HEIGHT = 576;
export const COSMIC_ARTWORK_ASPECT = COSMIC_ARTWORK_WIDTH / COSMIC_ARTWORK_HEIGHT;

export const DEFAULT_COSMIC_ANIMATION_MODE: CosmicFluidAnimationMode = '2.5d';

/** Normalizes any persisted or unknown string safely onto `'2.5d'` (default) or `'3d-fluid'`. */
export function normalizeCosmicAnimationMode(value?: string | null): CosmicFluidAnimationMode {
  return value === '3d-fluid' ? '3d-fluid' : '2.5d';
}

export interface Cosmic3DQualityConfig {
  /** Subdivided 3D relief surface columns (horizontal resolution). */
  meshCols: number;
  /** Subdivided 3D relief surface rows (vertical resolution). */
  meshRows: number;
  /** Restrained spatial cosmic dust & warm ember count layered at image-derived depths. */
  dustCount: number;
  /** Active depth-anchored subtle sphere highlight glints (up to 14 matching reference orbs). */
  sphereCount: number;
  /** Fragment contour-relief micro-normal detail level (0 = low, 0.5 = balanced, 1 = full). */
  detailLevel: number;
}

/**
 * Scales image-preserving 3D surface mesh density, restrained particle count, and micro-relief
 * detail smoothly across existing WinTheme Studio performance tiers (`low` / `balanced` / `high` / `ultra`).
 */
export function resolveCosmic3DQualityConfig(
  quality: GlassPerformanceQuality
): Cosmic3DQualityConfig {
  if (quality === 'low') {
    return {
      meshCols: 64,
      meshRows: 38,
      dustCount: 24,
      sphereCount: 8,
      detailLevel: 0.0,
    };
  }
  if (quality === 'balanced') {
    return {
      meshCols: 96,
      meshRows: 56,
      dustCount: 40,
      sphereCount: 12,
      detailLevel: 0.5,
    };
  }
  return {
    meshCols: 144,
    meshRows: 84,
    dustCount: 56,
    sphereCount: 14,
    detailLevel: 1.0,
  };
}

export interface Cosmic3DCameraSpec {
  /** Vertical field of view in degrees (consistent perspective for faithful 1:1 frustum fit). */
  fovDeg: number;
  /** Camera distance along +Z looking squarely at the z = 0 image plane. */
  cameraZ: number;
  /** Horizontal focal offset (0 at neutral so Stage A matches original 1:1). */
  lookX: number;
  /** Vertical focal offset (0 at neutral). */
  lookY: number;
}

/**
 * Computes distortion-free perspective camera parameters for the image-preserving 3D fluid mesh.
 *
 * Caps BOTH vertical FOV (<= 34 deg) and horizontal FOV (<= 56 deg) so:
 * - Expanded and portrait layouts gain clear, natural 3D perspective depth without corner warping.
 * - Ultra-wide Compact, Media, and Notch pills avoid horizontal fisheye stretching at pill ends
 *   and keep the physical world-space scale of the artwork consistent across every state.
 */
export function computeCosmic3DCamera(width: number, height: number): Cosmic3DCameraSpec {
  const safeW = Math.max(1, Number.isFinite(width) ? width : 264);
  const safeH = Math.max(1, Number.isFinite(height) ? height : 40);
  const aspect = clamp(safeW / safeH, 0.15, 24.0);

  const maxVertFovDeg = 34.0;
  const maxHorizFovRad = (56.0 * Math.PI) / 180;
  const horizLimitedVertFovDeg =
    (2 * Math.atan(Math.tan(maxHorizFovRad * 0.5) / aspect) * 180) / Math.PI;
  const fovDeg = Math.min(maxVertFovDeg, horizLimitedVertFovDeg);
  const cameraZ = 2.45;
  return { fovDeg, cameraZ, lookX: 0, lookY: 0 };
}

export interface Cosmic3DCameraSpring {
  yaw: number;
  pitch: number;
  shiftX: number;
  shiftY: number;
  velYaw: number;
  velPitch: number;
  velShiftX: number;
  velShiftY: number;
}

export function createCosmic3DCameraSpring(): Cosmic3DCameraSpring {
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
 * Interruptible critically damped 2nd-order spring driving subtle 3D perspective response to
 * mouse movement and smooth return to neutral viewing position on mouse leave.
 */
export function stepCosmic3DCameraSpring(
  state: Cosmic3DCameraSpring,
  pointerX: number,
  pointerY: number,
  engaged: boolean,
  dt: number
): void {
  const safeDt = clamp(Number.isFinite(dt) ? dt : 0.016, 0.001, 0.05);
  const nx = engaged ? clamp(pointerX * 2 - 1, -1, 1) : 0;
  const ny = engaged ? clamp(pointerY * 2 - 1, -1, 1) : 0;

  // Restrained viewing perspective: subtle depth parallax through glass without distorting borders.
  const targetYaw = nx * 0.095; // ~5.4 deg max
  const targetPitch = -ny * 0.068; // ~3.9 deg max
  const targetShiftX = nx * 0.085;
  const targetShiftY = -ny * 0.055;

  const omega = engaged ? 8.2 : 5.4; // slightly softer, calmer return on pointer leave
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

export type CosmicIslandVisualState =
  | 'idle'
  | 'hover'
  | 'media'
  | 'expanded'
  | 'notification';

export interface CosmicFluidViewport {
  /** Normalized horizontal bounds `[uMin, uMax]` inside the 16:9 artwork. */
  uMin: number;
  uSpan: number;
  /** Normalized vertical bounds `[vMin, vMax]` centered on the warm molten river (`v ≈ 0.49`). */
  vMin: number;
  vSpan: number;
  /** Continuous `0` (compact wide pill) → `1` (full expanded composition) reveal factor. */
  expandFactor: number;
}

export interface CosmicFluidMotionInput {
  visualState: CosmicIslandVisualState;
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

export interface CosmicFluidMotionProfile {
  /** Whether the RAF animation loop should stay active. */
  active: boolean;
  /** Render one equilibrium static frame and pause (e.g. reduced motion). */
  staticOnly: boolean;
  /** Target frame cadence in Hz (`0` when paused/static). */
  targetFps: number;
  /** Continuous flow advection speed multiplier. */
  flowSpeed: number;
  /** Molten core internal breathing luminescence intensity (`0..1.35`). */
  corePulse: number;
  /** Cosmic dust + drifting bubble layer visibility (`0..1`). */
  particleMix: number;
  /** Subtle center readability scrim (`0..0.42`) keeping white Island typography crisp. */
  scrimStrength: number;
  /** Shader quality scalar (`0` low, `0.5` balanced, `1` high/ultra). */
  shaderQuality: number;
  /** Device pixel ratio ceiling to protect older laptop GPUs. */
  dprCap: number;
}

/**
 * Curated floating spherical bubbles & cosmic orbs mapped directly from the supplied artwork's
 * zones (top-down normalized coordinates `0..1`):
 *  - Upper-right warm coral/amber spheres along the rising molten crest
 *  - Right-center incandescent pearl-gold droplets
 *  - Lower-right translucent cyan/glacier-teal bubbles in the ocean basin
 *  - Lower-left soft magenta/lavender orbs in the violet nebula lobe
 *  - Upper-center tiny crimson/cream/blue cosmic planets in the dark navy void
 */
export interface CosmicBubbleSpec {
  id: string;
  /** Anchor position `(x, y)` in artwork normalized coordinates (0..1, top-down). */
  x: number;
  y: number;
  /** Base radius in normalized screen-height units. */
  radius: number;
  /** Depth layer (`0.25` deep background planet → `1.0` foreground glossy bubble). */
  depth: number;
  /** RGB color `0..1` sampled from the reference artwork's exact zone palette. */
  rgb: readonly [number, number, number];
  /** Tangential drift velocity along the fluid stream. */
  driftSpeed: number;
  /** Phase offset (irrational-spaced to prevent synchronized mechanical bobbing). */
  phase: number;
}

export const COSMIC_BUBBLE_SPECS: readonly CosmicBubbleSpec[] = [
  // Upper navy gulf tiny cosmic planets
  { id: 'gulf-crimson', x: 0.255, y: 0.085, radius: 0.011, depth: 0.42, rgb: [0.88, 0.28, 0.24], driftSpeed: 0.18, phase: 0.41 },
  { id: 'gulf-lavender', x: 0.292, y: 0.148, radius: 0.008, depth: 0.36, rgb: [0.56, 0.48, 0.84], driftSpeed: 0.16, phase: 1.73 },
  { id: 'gulf-cream', x: 0.545, y: 0.132, radius: 0.0085, depth: 0.48, rgb: [0.96, 0.90, 0.72], driftSpeed: 0.22, phase: 2.91 },
  { id: 'gulf-amber', x: 0.525, y: 0.210, radius: 0.0075, depth: 0.45, rgb: [0.92, 0.55, 0.34], driftSpeed: 0.20, phase: 4.17 },
  // Left molten vortex & violet nebula lobe
  { id: 'left-ember', x: 0.145, y: 0.385, radius: 0.010, depth: 0.85, rgb: [1.0, 0.82, 0.42], driftSpeed: 0.52, phase: 0.88 },
  { id: 'left-coral', x: 0.215, y: 0.535, radius: 0.009, depth: 0.78, rgb: [0.98, 0.52, 0.34], driftSpeed: 0.44, phase: 2.34 },
  { id: 'violet-orb', x: 0.175, y: 0.705, radius: 0.012, depth: 0.64, rgb: [0.78, 0.46, 0.82], driftSpeed: 0.32, phase: 3.62 },
  // Center golden valley filament droplets
  { id: 'valley-gold-1', x: 0.405, y: 0.525, radius: 0.008, depth: 0.82, rgb: [1.0, 0.76, 0.34], driftSpeed: 0.58, phase: 1.15 },
  { id: 'valley-gold-2', x: 0.585, y: 0.515, radius: 0.0095, depth: 0.88, rgb: [1.0, 0.86, 0.56], driftSpeed: 0.60, phase: 5.04 },
  // Right incandescent champagne-gold & coral-orange rising crest
  { id: 'crest-pearl', x: 0.715, y: 0.365, radius: 0.0115, depth: 0.94, rgb: [1.0, 0.94, 0.76], driftSpeed: 0.64, phase: 2.09 },
  { id: 'crest-coral', x: 0.908, y: 0.215, radius: 0.014, depth: 0.96, rgb: [0.98, 0.44, 0.28], driftSpeed: 0.56, phase: 3.87 },
  { id: 'crest-glow', x: 0.912, y: 0.288, radius: 0.010, depth: 0.90, rgb: [1.0, 0.92, 0.78], driftSpeed: 0.54, phase: 0.52 },
  // Lower-right glacial teal & cyan marbled ocean basin bubbles
  { id: 'teal-bubble-1', x: 0.775, y: 0.665, radius: 0.011, depth: 0.76, rgb: [0.46, 0.84, 0.94], driftSpeed: 0.38, phase: 4.71 },
  { id: 'teal-bubble-2', x: 0.932, y: 0.725, radius: 0.0135, depth: 0.82, rgb: [0.28, 0.62, 0.82], driftSpeed: 0.34, phase: 1.49 },
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Intelligent focal-point composition mapper from Dynamic Island geometry (`width × height`)
 * onto the 16:9 reference artwork.
 *
 * - Compact wide pills (`aspect >= 4.0`) frame the complete iconic warm molten river horizontally
 *   (`u ∈ [0.02, 0.98]`) and a balanced vertical window (`v ∈ [0.21, 0.77]`, centered at `0.49`)
 *   so the left fiery vortex, center navy-bordered golden valley, right champagne-gold surge,
 *   and hints of violet & glacier-teal remain immediately recognizable without stretching.
 * - Expanded cards (`aspect <= 2.1`) smoothly open vertically (`v ∈ [0.02, 0.98]`) to reveal the
 *   entire cosmic sky, crimson top nebula, lower-left purple swirl, and lower-right cyan ocean.
 */
export function computeCosmicFluidViewport(width: number, height: number): CosmicFluidViewport {
  const safeW = Math.max(1, Number.isFinite(width) ? width : 264);
  const safeH = Math.max(1, Number.isFinite(height) ? height : 40);
  const aspect = safeW / safeH;

  // `0` at compact pill (aspect ~5.2+), `1` at expanded card (aspect ~1.75 or taller).
  const expandFactor = 1 - smoothstep(1.85, 5.2, aspect);

  // Vertical window smoothly opens around the glowing central molten spine (`centerV = 0.49`).
  const vSpan = 0.56 + 0.40 * expandFactor;
  const centerV = 0.495 - 0.005 * expandFactor;
  const vMin = clamp(centerV - vSpan * 0.5, 0.01, 1 - vSpan - 0.01);

  // Horizontal window keeps nearly the full left-to-right S-river on wide pills and landscape
  // expanded cards (`aspect >= 1.55`), and gracefully narrows on portrait cards (e.g. Artwork Hero
  // `308×458`) so the flowing ribbons never squash horizontally.
  const wideUSpan = 0.96 - 0.02 * (1 - expandFactor);
  const portraitFactor = 1 - smoothstep(0.65, 1.55, aspect);
  const aspectMatchedUSpan = clamp((aspect / COSMIC_ARTWORK_ASPECT) * vSpan * 1.42, 0.48, wideUSpan);
  const uSpan = wideUSpan + (aspectMatchedUSpan - wideUSpan) * portraitFactor;
  const centerU = 0.5 + 0.04 * portraitFactor;
  const uMin = clamp(centerU - uSpan * 0.5, 0.01, 1 - uSpan - 0.01);

  return {
    uMin,
    uSpan,
    vMin,
    vSpan,
    expandFactor,
  };
}

export interface Cosmic3DCompositionTarget {
  /** Target focal center X inside the 16:9 artwork (`0..1`). */
  centerU: number;
  /** Target focal center Y inside the 16:9 artwork (`0..1`). */
  centerV: number;
  /** Fraction of the maximum undistorted cover span used (`0.65..1.0`). */
  coverage: number;
  /** Continuous `0` (compact pill) -> `1` (expanded / tall card) reveal factor. */
  expandFactor: number;
  /** Continuous `0` (expanded) -> `1` (compact wide pill) factor. */
  compactFactor: number;
  /** Continuous `0` (normal) -> `1` (minimal / ultra-short pill) motion-restraint factor. */
  minimalFactor: number;
  /** Continuous state-aware 3D wave amplitude & particle restraint multiplier (`0.48..1.0`). */
  motionScale: number;
}

export interface Cosmic3DFluidViewport extends CosmicFluidViewport {
  centerU: number;
  centerV: number;
  compactFactor: number;
  minimalFactor: number;
  motionScale: number;
}

const COSMIC_3D_EDGE_MARGIN = 0.002;

/**
 * Resolves an EXACT uniform-aspect (zero non-uniform scaling) artwork viewport from live
 * container dimensions `(width, height)` and smoothly interpolated focal parameters
 * `(centerU, centerV, coverage)`.
 *
 * Mathematically guarantees:
 * `(uSpan * COSMIC_ARTWORK_WIDTH) / (vSpan * COSMIC_ARTWORK_HEIGHT) === width / height`
 * on every steady AND mid-transition animation frame.
 */
export function resolveAspectLockedCosmicViewport(
  width: number,
  height: number,
  centerU: number,
  centerV: number,
  coverage = 1.0
): { uMin: number; uSpan: number; vMin: number; vSpan: number } {
  const safeW = Math.max(1, Number.isFinite(width) ? width : 264);
  const safeH = Math.max(1, Number.isFinite(height) ? height : 40);
  const aspect = clamp(safeW / safeH, 0.15, 24.0);
  const ratio = aspect / COSMIC_ARTWORK_ASPECT;
  const maxSpan = 1 - COSMIC_3D_EDGE_MARGIN * 2;
  const safeCoverage = clamp(Number.isFinite(coverage) ? coverage : 1.0, 0.4, 1.0);

  let uSpan: number;
  let vSpan: number;
  if (ratio >= 1) {
    // Container is wider than 16:9 (Compact, Media Pill, Notification, Wide Lyrics, Notch Strip):
    // horizontal axis spans the balanced full width, vertical axis crops strictly proportionally.
    uSpan = maxSpan * safeCoverage;
    vSpan = uSpan / ratio;
  } else {
    // Container is taller than 16:9 (Expanded default, Utilities, Portrait Artwork Hero):
    // vertical axis preserves the complete upper->central->lower artwork, horizontal axis crops proportionally.
    vSpan = maxSpan * safeCoverage;
    uSpan = vSpan * ratio;
  }

  const safeCenterU = Number.isFinite(centerU) ? centerU : 0.5;
  const safeCenterV = Number.isFinite(centerV) ? centerV : 0.5;
  const uMin = clamp(safeCenterU - uSpan * 0.5, COSMIC_3D_EDGE_MARGIN, 1 - COSMIC_3D_EDGE_MARGIN - uSpan);
  const vMin = clamp(safeCenterV - vSpan * 0.5, COSMIC_3D_EDGE_MARGIN, 1 - COSMIC_3D_EDGE_MARGIN - vSpan);

  return { uMin, uSpan, vMin, vSpan };
}

/**
 * Computes smooth, responsive focal composition & motion-restraint targets for 3D Fluid mode
 * directly from live container aspect ratio and Island semantic state — never fixed pixel rules.
 *
 * - Expanded (`aspect <= ~1.9`): frames the full vertical composition (upper dark cosmic waves,
 *   central warm molten core, lower dark ocean waves) with full 3D wave depth.
 * - Portrait (`aspect < 1.45`): shifts focal X smoothly toward `0.55` to showcase the crimson top
 *   nebula, starry blue gulf, glowing golden S-valley surge, and lower lavender-cyan ocean.
 * - Compact / Pill (`aspect >= 2.6`): selects a balanced focal band around `centerV ≈ 0.488`
 *   with exact 1:1 aspect preservation so the left fiery vortex, upper dark indigo trough,
 *   central golden valley, right champagne flare, and glacier-teal basin remain crisp and unstretched.
 * - Minimal / Ultra-short pill (`aspect >= 6.5` or `idle` pill): restrains wave elevation and
 *   particle clutter while preserving unmistakable living liquid movement.
 */
export function computeCosmic3DCompositionTarget(
  width: number,
  height: number,
  visualState?: CosmicIslandVisualState
): Cosmic3DCompositionTarget {
  const safeW = Math.max(1, Number.isFinite(width) ? width : 264);
  const safeH = Math.max(1, Number.isFinite(height) ? height : 40);
  const aspect = clamp(safeW / safeH, 0.15, 24.0);

  const expandFactor = 1 - smoothstep(1.9, 5.0, aspect);
  const compactFactor = smoothstep(2.4, 6.0, aspect);
  const minimalByAspect = smoothstep(6.2, 9.6, aspect);
  const minimalByIdlePill = visualState === 'idle' ? compactFactor * 0.55 : 0;
  const minimalFactor = clamp(Math.max(minimalByAspect, minimalByIdlePill), 0, 1);
  const portraitFactor = 1 - smoothstep(0.65, 1.45, aspect);

  // Focal framing:
  // - Expanded/landscape stays centered (0.50, 0.50) to reveal all three artwork regions.
  // - Portrait shifts gently right (0.55) to capture the iconic diagonal core + both dark zones.
  // - Compact/pill centers at v = 0.488 so the complete S-valley trough fits without awkward slicing.
  const centerU = 0.5 + 0.05 * portraitFactor;
  const centerV = 0.5 - 0.012 * compactFactor;
  const coverage = 1.0;

  // State-aware 3D motion restraint:
  // Expanded/Media/Hover keep full living depth; Compact moderates gently; Minimal stays calm & clean.
  const stateFactor =
    visualState === 'expanded'
      ? 1.0
      : visualState === 'media' || visualState === 'hover'
      ? 0.94
      : visualState === 'notification'
      ? 0.84
      : 0.88;
  const shapeFactor = 1.0 - 0.14 * compactFactor - 0.28 * minimalFactor;
  const motionScale = clamp(shapeFactor * stateFactor, 0.48, 1.0);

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

/**
 * Convenience single-shot aspect-preserving 3D Fluid viewport calculator for tests and initial mount.
 */
export function computeCosmic3DFluidViewport(
  width: number,
  height: number,
  visualState?: CosmicIslandVisualState
): Cosmic3DFluidViewport {
  const target = computeCosmic3DCompositionTarget(width, height, visualState);
  const bounds = resolveAspectLockedCosmicViewport(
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
 * Resolves frame cadence, fluid energy, particle intensity, legibility scrim, and power scaling
 * from the active Dynamic Island state, visibility, reduced-motion preference, and audio stream.
 */
export function resolveCosmicFluidMotionProfile(
  input: CosmicFluidMotionInput
): CosmicFluidMotionProfile {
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

  const scrimByState: Record<CosmicIslandVisualState, number> = {
    idle: 0.16,
    hover: 0.20,
    media: 0.26,
    expanded: 0.30,
    notification: 0.34,
  };

  if (input.hidden || input.documentHidden || input.offscreen) {
    return {
      active: false,
      staticOnly: false,
      targetFps: 0,
      flowSpeed: 0,
      corePulse: 0,
      particleMix: 0,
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
      corePulse: 0.25,
      particleMix: 0.55,
      scrimStrength: scrimByState[input.visualState],
      shaderQuality,
      dprCap,
    };
  }

  const audioEnabled = input.isPlaying && input.audioReactivityEnabled;
  const bass = audioEnabled ? clamp(input.audioBass ?? 0, 0, 1) : 0;
  const amp = audioEnabled ? clamp(input.audioAmplitude ?? 0, 0, 1) : 0;
  const beat = audioEnabled ? clamp(input.audioBeat ?? 0, 0, 1) : 0;

  // Restrained audio lift: enhances existing fluid flow & molten warmth without distorting artwork.
  const audioFlowLift = audioEnabled ? bass * 0.16 + amp * 0.08 : 0;
  const audioCoreLift = audioEnabled ? beat * 0.14 + bass * 0.10 : 0;

  const baseByState: Record<
    CosmicIslandVisualState,
    { fps: number; flow: number; core: number; particles: number }
  > = {
    idle: { fps: 30, flow: 0.58, core: 0.48, particles: 0.56 },
    hover: { fps: 60, flow: 0.86, core: 0.74, particles: 0.80 },
    media: { fps: 60, flow: 0.94, core: 0.82, particles: 0.86 },
    expanded: { fps: 60, flow: 1.0, core: 0.92, particles: 1.0 },
    notification: { fps: 60, flow: 0.82, core: 0.68, particles: 0.64 },
  };

  const base = baseByState[input.visualState];
  const qualityFpsCap =
    input.performanceQuality === 'low'
      ? 24
      : input.performanceQuality === 'balanced'
      ? Math.min(base.fps, 45)
      : base.fps;
  const qualityParticleScale =
    input.performanceQuality === 'low' ? 0.52 : input.performanceQuality === 'balanced' ? 0.82 : 1.0;

  return {
    active: true,
    staticOnly: false,
    targetFps: qualityFpsCap,
    flowSpeed: clamp(base.flow + audioFlowLift, 0.25, 1.35),
    corePulse: clamp(base.core + audioCoreLift, 0.2, 1.3),
    particleMix: clamp(base.particles * qualityParticleScale, 0.25, 1.0),
    scrimStrength: scrimByState[input.visualState],
    shaderQuality,
    dprCap,
  };
}
