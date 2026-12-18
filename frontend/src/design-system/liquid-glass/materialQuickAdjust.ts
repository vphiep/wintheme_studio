/**
 * materialQuickAdjust — canonical parameter mapping, presets, and interaction helpers
 * for Liquid Glass Studio – Material Mode.
 *
 * Maps three strictly independent normalized dimensions onto the single canonical
 * `LiquidGlassThemeConfig` / `LiquidGlassMaterial` engine:
 *   - Pad X (`x` ∈ [0, 1]): Frosted (0.0) ↔ Clear (1.0) — continuous optical clarity
 *     (diffuse wide-area scatter, frost micro-grain, bezel refraction, specular crispness).
 *   - Pad Y (`y` ∈ [0, 1]): Transparent (0.0, bottom) ↔ Opaque (1.0, top) — material density
 *     (CSS surface opacity & WebGL2 base veil while preserving `veilMax = 0` invariant).
 *   - Blur (`blur` ∈ [0, 1], displayed 0–100%): independent blur radius across WebGL2
 *     (`0..20 px` gaussian sigma), CSS surfaces (`0..48 px`, quality-capped), and overlay
 *     CSS optics (`0..40 px`).
 *
 * Pure module (zero DOM dependencies) so every mapping, clamp, keyboard step, and
 * draft/applied session transition is unit-tested deterministically.
 */

import type { GlassMaterialFamily } from './LiquidGlassMaterialModel.ts';
import type { LiquidGlassThemeConfig } from './LiquidGlassEngine.ts';

export interface MaterialQuickAdjustValues {
  /** 0.0 = Frosted (left), 1.0 = Clear (right). */
  x: number;
  /** 0.0 = Transparent (bottom), 1.0 = Opaque (top). */
  y: number;
  /** 0.0 = minimum supported blur (0%), 1.0 = maximum supported blur (100%). */
  blur: number;
}

export type MaterialQuickAdjustPresetId = 'crystal' | 'frosted' | 'clear' | 'balanced';

export interface MaterialQuickAdjustPreset {
  id: MaterialQuickAdjustPresetId;
  label: string;
  description: string;
  values: MaterialQuickAdjustValues;
}

export const MATERIAL_QUICK_ADJUST_LIMITS = {
  cssOpacityMin: 0.04,
  cssOpacityMax: 0.78,
  opacityGamma: 1.35,
  cssBlurMaxPx: 48,
  overlayOpticsBlurMaxPx: 40,
  webglBlurMaxPx: 20,
  webglVeilDarkMin: 0.01,
  webglVeilDarkMax: 0.62,
  webglVeilLightMin: 0.02,
  webglVeilLightMax: 0.66,
} as const;

export const MATERIAL_QUICK_ADJUST_PRESETS: readonly MaterialQuickAdjustPreset[] = [
  {
    id: 'crystal',
    label: 'Crystal',
    description: 'High optical clarity, razor bevel refraction, ultra-light transparency',
    values: { x: 0.94, y: 0.1, blur: 0.12 },
  },
  {
    id: 'frosted',
    label: 'Frosted',
    description: 'Deep wide-area diffusion, satin micro-grain, calm readable translucency',
    values: { x: 0.08, y: 0.78, blur: 0.84 },
  },
  {
    id: 'clear',
    label: 'Clear',
    description: 'Luminous transparent glass with subtle edge polish and gentle blur',
    values: { x: 0.86, y: 0.24, blur: 0.28 },
  },
  {
    id: 'balanced',
    label: 'Balanced',
    description: 'Everyday harmony of clarity, depth, blur, and crisp contrast',
    values: { x: 0.5, y: 0.46, blur: 0.5 },
  },
] as const;

export const BALANCED_QUICK_ADJUST_VALUES: MaterialQuickAdjustValues =
  MATERIAL_QUICK_ADJUST_PRESETS.find((p) => p.id === 'balanced')!.values;

export function getMaterialQuickAdjustPreset(
  id: MaterialQuickAdjustPresetId
): MaterialQuickAdjustPreset {
  return (
    MATERIAL_QUICK_ADJUST_PRESETS.find((p) => p.id === id) ??
    MATERIAL_QUICK_ADJUST_PRESETS[3]
  );
}

export function clamp01(n: unknown, fallback = 0.5): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, n));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function roundStep(n: number, decimals = 4): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

export function normalizeQuickAdjustValues(
  raw?: Partial<MaterialQuickAdjustValues> | null,
  fallback: MaterialQuickAdjustValues = BALANCED_QUICK_ADJUST_VALUES
): MaterialQuickAdjustValues {
  return {
    x: roundStep(clamp01(raw?.x, fallback.x)),
    y: roundStep(clamp01(raw?.y, fallback.y)),
    blur: roundStep(clamp01(raw?.blur, fallback.blur)),
  };
}

/**
 * Continuous optical properties driven exclusively by Pad X (`clarity`: 0 = Frosted, 1 = Clear).
 * Independent of Blur radius and Opacity density so horizontal pad dragging never resets or
 * jumps blur/opacity across family boundaries.
 */
export interface ClarityOpticalProfile {
  /** Nominal family label for diagnostics & semantic contrast classification. */
  family: Extract<GlassMaterialFamily, 'frosted' | 'regular' | 'clear'>;
  /** WebGL2 wide-area diffuse light scattering (0.42 frosted -> 0.0 clear). */
  scatter: number;
  /** WebGL2 micro-frost texture grain (0.016 frosted -> 0.0 clear). */
  grain: number;
  /** WebGL2 bevel pull factor (0.28 frosted -> 0.86 clear). */
  pullFactor: number;
  /** WebGL2 bevel width share of short side (0.22 frosted -> 0.19 clear). */
  bevelShare: number;
  /** WebGL2 backdrop environment hue pickup (0.10 frosted -> 0.03 clear). */
  envTint: number;
  /** WebGL2 edge shine (0.48 frosted -> 0.94 clear). */
  shine: number;
  /** WebGL2 inner rim glow (0.32 frosted -> 0.52 clear). */
  rim: number;
  /** WebGL2 top/fresnel specular (0.58 frosted -> 1.06 clear). */
  specular: number;
  /** WebGL2 saturation multiplier (1.04 frosted -> 1.12 clear). */
  webglSaturation: number;
  /** CSS backdrop saturation percentage (114% frosted -> 144% clear). */
  cssSaturation: number;
  /** CSS subtle frosted surface veil alpha (0.16 frosted -> 0.0 clear) — gives frosted feel even at low blur. */
  cssFrostHazeAlpha: number;
  /** Engine-level theme intensity multipliers aligned with clarity. */
  refractionIntensity: number;
  specularIntensity: number;
  depthIntensity: number;
}

export function clarityAxisToOptics(rawX: number): ClarityOpticalProfile {
  const x = clamp01(rawX, 0.5);
  // Smooth ease so mid-range retains balanced optical depth while extremes reach crisp clear/frosted.
  const s = x * x * (3 - 2 * x);
  const family: ClarityOpticalProfile['family'] =
    x < 0.34 ? 'frosted' : x > 0.68 ? 'clear' : 'regular';

  return {
    family,
    scatter: roundStep(lerp(0.42, 0.0, s)),
    grain: roundStep(lerp(0.016, 0.0, s)),
    pullFactor: roundStep(lerp(0.28, 0.86, x)),
    bevelShare: roundStep(lerp(0.22, 0.19, x)),
    envTint: roundStep(lerp(0.1, 0.03, x)),
    shine: roundStep(lerp(0.48, 0.94, x)),
    rim: roundStep(lerp(0.32, 0.52, x)),
    specular: roundStep(lerp(0.58, 1.06, x)),
    webglSaturation: roundStep(lerp(1.04, 1.12, x)),
    cssSaturation: Math.round(lerp(114, 144, x)),
    cssFrostHazeAlpha: roundStep(lerp(0.16, 0.0, s)),
    refractionIntensity: roundStep(lerp(0.42, 1.32, x)),
    specularIntensity: roundStep(lerp(0.64, 1.24, x)),
    depthIntensity: roundStep(lerp(1.2, 0.78, x)),
  };
}

/**
 * Pad Y (`0 = Transparent` bottom .. `1 = Opaque` top) -> CSS surface opacity (`0.04 .. 0.78`).
 * Uses a mild perceptual gamma (`1.35`) for fine control in crystal/translucent ranges while
 * reaching unmistakably dense frosted/opaque glass at `y = 1.0` without turning into flat paint.
 */
export function opacityAxisToCssOpacity(rawY: number): number {
  const y = clamp01(rawY, 0.46);
  const { cssOpacityMin, cssOpacityMax, opacityGamma } = MATERIAL_QUICK_ADJUST_LIMITS;
  const curved = Math.pow(y, opacityGamma);
  return roundStep(lerp(cssOpacityMin, cssOpacityMax, curved));
}

/** Exact mathematical inverse of `opacityAxisToCssOpacity` for lossless round-trip extraction. */
export function cssOpacityToOpacityAxis(opacity: number): number {
  const { cssOpacityMin, cssOpacityMax, opacityGamma } = MATERIAL_QUICK_ADJUST_LIMITS;
  if (typeof opacity !== 'number' || !Number.isFinite(opacity)) {
    return BALANCED_QUICK_ADJUST_VALUES.y;
  }
  const t = clamp01((opacity - cssOpacityMin) / (cssOpacityMax - cssOpacityMin), 0.46);
  return roundStep(Math.pow(t, 1 / opacityGamma));
}

/** Pad Y (`0 = Transparent` .. `1 = Opaque`) -> WebGL2 base veil (`veilBase`, `veilMax` stays 0). */
export function opacityAxisToWebGLVeilBase(rawY: number, isLightSurface: boolean): number {
  const y = clamp01(rawY, 0.46);
  const curved = Math.pow(y, MATERIAL_QUICK_ADJUST_LIMITS.opacityGamma);
  const lo = isLightSurface
    ? MATERIAL_QUICK_ADJUST_LIMITS.webglVeilLightMin
    : MATERIAL_QUICK_ADJUST_LIMITS.webglVeilDarkMin;
  const hi = isLightSurface
    ? MATERIAL_QUICK_ADJUST_LIMITS.webglVeilLightMax
    : MATERIAL_QUICK_ADJUST_LIMITS.webglVeilDarkMax;
  return roundStep(lerp(lo, hi, curved));
}

/** Pad Y -> legacy `materialIntensity` multiplier (`0.15 .. 2.50`, centered ~`1.0` at Balanced). */
export function opacityAxisToMaterialIntensity(rawY: number): number {
  const y = clamp01(rawY, 0.46);
  const opacity = opacityAxisToCssOpacity(y);
  // Reference baseline: Regular Glass opacity ~0.28 -> intensity ~1.0.
  return roundStep(Math.min(2.5, Math.max(0.15, opacity / 0.28)));
}

/** Blur slider (`0.0 .. 1.0`) -> CSS backdrop blur radius (`0 .. 48 px`, quality-capped in engine). */
export function blurAxisToCssBlurPx(rawBlur: number): number {
  const b = clamp01(rawBlur, 0.5);
  return Math.round(b * MATERIAL_QUICK_ADJUST_LIMITS.cssBlurMaxPx);
}

/** Blur slider (`0.0 .. 1.0`) -> WebGL2 gaussian blur sigma (`0.0 .. 20.0 px`). */
export function blurAxisToWebGLBlurPx(rawBlur: number): number {
  const b = clamp01(rawBlur, 0.5);
  return roundStep(b * MATERIAL_QUICK_ADJUST_LIMITS.webglBlurMaxPx, 2);
}

/** Blur slider (`0.0 .. 1.0`) -> overlay CSS optics blur (`0 .. 40 px`). */
export function blurAxisToOverlayBlurPx(rawBlur: number): number {
  const b = clamp01(rawBlur, 0.5);
  return Math.round(b * MATERIAL_QUICK_ADJUST_LIMITS.overlayOpticsBlurMaxPx);
}

/** Blur slider (`0.0 .. 1.0`) -> canonical `LiquidGlassThemeConfig.blurIntensity` (`0.0 .. 2.0`). */
export function blurAxisToBlurIntensity(rawBlur: number): number {
  const b = clamp01(rawBlur, 0.5);
  return roundStep(b * 2.0, 4);
}

/** Inverse of `blurAxisToBlurIntensity`. */
export function blurIntensityToBlurAxis(blurIntensity: number): number {
  if (typeof blurIntensity !== 'number' || !Number.isFinite(blurIntensity)) {
    return BALANCED_QUICK_ADJUST_VALUES.blur;
  }
  return roundStep(clamp01(blurIntensity / 2.0, 0.5));
}

/**
 * Projects normalized Material Mode values (`x`, `y`, `blur`) onto a patch for the canonical
 * `LiquidGlassThemeConfig`. Preserves unrelated theme settings (`appearance`, `accentColor`,
 * `glassTint`, `tintStrength`, `environmentAdaptation`, `performanceQuality`, `transparency`).
 */
export function applyMaterialQuickAdjustToTheme(
  baseTheme: LiquidGlassThemeConfig,
  rawValues: MaterialQuickAdjustValues
): Partial<LiquidGlassThemeConfig> {
  const values = normalizeQuickAdjustValues(rawValues);
  const clarityOptics = clarityAxisToOptics(values.x);
  const cssOpacity = opacityAxisToCssOpacity(values.y);
  const cssBlurPx = blurAxisToCssBlurPx(values.blur);

  return {
    clarity: values.x,
    materialFamily: clarityOptics.family,
    materialIntensity: opacityAxisToMaterialIntensity(values.y),
    blurIntensity: blurAxisToBlurIntensity(values.blur),
    refractionIntensity: clarityOptics.refractionIntensity,
    specularIntensity: clarityOptics.specularIntensity,
    depthIntensity: clarityOptics.depthIntensity,
    globalOverrides: {
      ...baseTheme.globalOverrides,
      opacity: cssOpacity,
      blur: cssBlurPx,
      saturation: clarityOptics.cssSaturation,
    },
  };
}

/**
 * Extracts normalized `(x, y, blur)` values from the canonical `LiquidGlassThemeConfig` so
 * opening `LiquidGlassMaterialQuickAdjust` always reflects the true applied engine state.
 */
export function extractMaterialQuickAdjustFromTheme(
  theme: LiquidGlassThemeConfig
): MaterialQuickAdjustValues {
  // 1. Clarity (X)
  let x: number;
  if (typeof theme.clarity === 'number' && Number.isFinite(theme.clarity)) {
    x = clamp01(theme.clarity, BALANCED_QUICK_ADJUST_VALUES.x);
  } else if (theme.materialFamily === 'frosted') {
    x = 0.08;
  } else if (theme.materialFamily === 'clear') {
    x = 0.86;
  } else {
    x = BALANCED_QUICK_ADJUST_VALUES.x;
  }

  // 2. Opacity / Transparency (Y)
  let y: number;
  if (
    typeof theme.globalOverrides?.opacity === 'number' &&
    Number.isFinite(theme.globalOverrides.opacity)
  ) {
    y = cssOpacityToOpacityAxis(theme.globalOverrides.opacity);
  } else if (
    theme.clarity === null &&
    theme.materialFamily === 'auto' &&
    Math.abs(theme.materialIntensity - 1.0) < 0.01
  ) {
    y = BALANCED_QUICK_ADJUST_VALUES.y;
  } else {
    const inferredOpacity =
      (theme.materialFamily === 'frosted'
        ? 0.34
        : theme.materialFamily === 'clear'
        ? 0.08
        : 0.24) * theme.materialIntensity;
    y = cssOpacityToOpacityAxis(inferredOpacity);
  }

  // 3. Blur Intensity (prefer exact float `blurIntensity` when Material Mode is active so
  //    reopening preserves exact slider percentage without integer-px quantization drift)
  let blur: number;
  if (typeof theme.clarity === 'number' && Number.isFinite(theme.clarity)) {
    blur = blurIntensityToBlurAxis(theme.blurIntensity);
  } else if (
    typeof theme.globalOverrides?.blur === 'number' &&
    Number.isFinite(theme.globalOverrides.blur)
  ) {
    blur = clamp01(
      theme.globalOverrides.blur / MATERIAL_QUICK_ADJUST_LIMITS.cssBlurMaxPx,
      BALANCED_QUICK_ADJUST_VALUES.blur
    );
  } else {
    blur = blurIntensityToBlurAxis(theme.blurIntensity);
  }

  return normalizeQuickAdjustValues({ x, y, blur });
}

/**
 * Returns the built-in preset matching `values` within `tolerance`, or `null` for custom settings.
 */
export function matchMaterialPreset(
  values: MaterialQuickAdjustValues,
  tolerance = 0.025
): MaterialQuickAdjustPresetId | null {
  for (const preset of MATERIAL_QUICK_ADJUST_PRESETS) {
    if (
      Math.abs(values.x - preset.values.x) <= tolerance &&
      Math.abs(values.y - preset.values.y) <= tolerance &&
      Math.abs(values.blur - preset.values.blur) <= tolerance
    ) {
      return preset.id;
    }
  }
  return null;
}

export interface PadRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Maps client pointer coordinates inside the square pad onto normalized `(x, y)` clamped to [0, 1].
 * Horizontal: Left = 0.0 (Frosted), Right = 1.0 (Clear).
 * Vertical:   Top  = 1.0 (Opaque),  Bottom = 0.0 (Transparent).
 * Never mutates `blur`.
 */
export function padPointerToValues(
  clientX: number,
  clientY: number,
  rect: PadRect,
  currentBlur: number
): MaterialQuickAdjustValues {
  const w = Math.max(1, rect.width);
  const h = Math.max(1, rect.height);
  const x = clamp01((clientX - rect.left) / w, 0.5);
  const y = clamp01(1 - (clientY - rect.top) / h, 0.5);
  return normalizeQuickAdjustValues({ x, y, blur: currentBlur });
}

/**
 * Keyboard arrow navigation for the 2D square pad.
 * ArrowLeft/Right adjust X (Frosted <-> Clear); ArrowUp/Down adjust Y (Transparent <-> Opaque).
 * Shift holds fine 0.01 step; default step is 0.05. Never alters `blur`.
 */
export function stepQuickAdjustPadKeyboard(
  current: MaterialQuickAdjustValues,
  key: string,
  shiftKey = false
): MaterialQuickAdjustValues | null {
  const step = shiftKey ? 0.01 : 0.05;
  switch (key) {
    case 'ArrowLeft':
      return normalizeQuickAdjustValues({ ...current, x: current.x - step });
    case 'ArrowRight':
      return normalizeQuickAdjustValues({ ...current, x: current.x + step });
    case 'ArrowUp':
      return normalizeQuickAdjustValues({ ...current, y: current.y + step });
    case 'ArrowDown':
      return normalizeQuickAdjustValues({ ...current, y: current.y - step });
    case 'Home':
      return normalizeQuickAdjustValues({ ...current, x: 0, y: 0 });
    case 'End':
      return normalizeQuickAdjustValues({ ...current, x: 1, y: 1 });
    default:
      return null;
  }
}

/**
 * Computes a dynamic multi-layer visual gradient for the 2D adjustment pad that responds live
 * to `(x, y, blur)` so the pad surface reflects both spatial axes and active optical state.
 */
export function buildDynamicPadSurfaceStyle(
  values: MaterialQuickAdjustValues
): {
  backgroundImage: string;
  thumbLeftPct: number;
  thumbTopPct: number;
} {
  const v = normalizeQuickAdjustValues(values);
  const thumbLeftPct = roundStep(v.x * 100, 2);
  const thumbTopPct = roundStep((1 - v.y) * 100, 2);

  // Subtle responsive intensities: higher blur intensifies frosted mist on the left;
  // higher opacity deepens top density; active cursor carries a refined specular halo.
  const frostStrength = roundStep(0.32 + (1 - v.x) * 0.24 + v.blur * 0.14, 3);
  const clearGlow = roundStep(0.18 + v.x * 0.24 + (1 - v.y) * 0.1, 3);
  const topOpaque = roundStep(0.54 + v.y * 0.24, 3);
  const bottomAir = roundStep(0.1 + (1 - v.y) * 0.14, 3);
  const focusGlow = roundStep(0.22 + v.x * 0.14, 3);

  const backgroundImage = [
    // Luminous specular response following the active control point
    `radial-gradient(circle 120px at ${thumbLeftPct}% ${thumbTopPct}%, rgba(255, 255, 255, ${focusGlow}) 0%, rgba(226, 232, 240, 0.06) 46%, transparent 74%)`,
    // Vertical density axis: Top = Opaque (denser satin slate), Bottom = Transparent (airy)
    `linear-gradient(180deg, rgba(226, 232, 240, ${topOpaque}) 0%, rgba(148, 163, 184, 0.22) 52%, rgba(15, 23, 42, ${bottomAir}) 100%)`,
    // Horizontal clarity axis: Left = Frosted diffusion haze, Right = Crystal clarity sheen
    `linear-gradient(90deg, rgba(241, 245, 249, ${frostStrength}) 0%, rgba(203, 213, 225, 0.16) 48%, rgba(125, 211, 252, ${clearGlow}) 100%)`,
  ].join(', ');

  return { backgroundImage, thumbLeftPct, thumbTopPct };
}

/** Pure Draft/Applied state reducer for Material Quick Adjust sessions. */
export interface MaterialQuickAdjustSessionState {
  appliedTheme: LiquidGlassThemeConfig;
  draft: MaterialQuickAdjustValues;
  dirty: boolean;
}

export type MaterialQuickAdjustSessionAction =
  | { type: 'OPEN'; appliedTheme: LiquidGlassThemeConfig }
  | { type: 'SET_PAD'; x: number; y: number }
  | { type: 'SET_BLUR'; blur: number }
  | { type: 'SELECT_PRESET'; presetId: MaterialQuickAdjustPresetId }
  | { type: 'RESET' }
  | { type: 'COMMIT'; committedTheme: LiquidGlassThemeConfig }
  | { type: 'CANCEL' };

export function createMaterialQuickAdjustSession(
  appliedTheme: LiquidGlassThemeConfig
): MaterialQuickAdjustSessionState {
  return {
    appliedTheme,
    draft: extractMaterialQuickAdjustFromTheme(appliedTheme),
    dirty: false,
  };
}

export function reduceMaterialQuickAdjustSession(
  state: MaterialQuickAdjustSessionState,
  action: MaterialQuickAdjustSessionAction
): MaterialQuickAdjustSessionState {
  switch (action.type) {
    case 'OPEN':
      return createMaterialQuickAdjustSession(action.appliedTheme);
    case 'SET_PAD':
      return {
        ...state,
        draft: normalizeQuickAdjustValues({
          x: action.x,
          y: action.y,
          blur: state.draft.blur,
        }),
        dirty: true,
      };
    case 'SET_BLUR':
      return {
        ...state,
        draft: normalizeQuickAdjustValues({
          x: state.draft.x,
          y: state.draft.y,
          blur: action.blur,
        }),
        dirty: true,
      };
    case 'SELECT_PRESET': {
      const preset = getMaterialQuickAdjustPreset(action.presetId);
      return {
        ...state,
        draft: { ...preset.values },
        dirty: true,
      };
    }
    case 'RESET':
      return {
        ...state,
        draft: { ...BALANCED_QUICK_ADJUST_VALUES },
        dirty: true,
      };
    case 'COMMIT':
      return {
        appliedTheme: action.committedTheme,
        draft: extractMaterialQuickAdjustFromTheme(action.committedTheme),
        dirty: false,
      };
    case 'CANCEL':
      return {
        appliedTheme: state.appliedTheme,
        draft: extractMaterialQuickAdjustFromTheme(state.appliedTheme),
        dirty: false,
      };
  }
}

/**
 * Monotonic cross-window theme synchronization guard.
 * Guarantees that delayed or out-of-order `preview` messages from another WebView can NEVER
 * overwrite a newer committed (`Apply` / `Reset`) configuration or a newer preview sequence.
 */
export interface LiquidGlassSyncMessage {
  sender: string;
  kind: 'preview' | 'commit';
  commitVersion: number;
  seq: number;
  sentAtMs: number;
  theme: Partial<LiquidGlassThemeConfig>;
}

export interface LiquidGlassSyncWatermark {
  commitVersion: number;
  lastCommitAtMs: number;
  lastPreviewSeqBySender: Record<string, number>;
}

export function createLiquidGlassSyncWatermark(
  commitVersion = 0,
  lastCommitAtMs = 0
): LiquidGlassSyncWatermark {
  return {
    commitVersion: Number.isFinite(commitVersion) ? Math.max(0, Math.floor(commitVersion)) : 0,
    lastCommitAtMs: Number.isFinite(lastCommitAtMs) ? Math.max(0, lastCommitAtMs) : 0,
    lastPreviewSeqBySender: {},
  };
}

export function shouldAcceptRemoteThemeSync(
  msg: Partial<LiquidGlassSyncMessage> | null | undefined,
  watermark: LiquidGlassSyncWatermark,
  selfSenderId: string
): boolean {
  if (!msg || !msg.theme || typeof msg.sender !== 'string' || msg.sender === selfSenderId) {
    return false;
  }
  const kind = msg.kind === 'commit' ? 'commit' : 'preview';
  const msgCommitVersion =
    typeof msg.commitVersion === 'number' && Number.isFinite(msg.commitVersion)
      ? Math.max(0, Math.floor(msg.commitVersion))
      : 0;
  const msgSeq =
    typeof msg.seq === 'number' && Number.isFinite(msg.seq) ? Math.max(0, Math.floor(msg.seq)) : 0;
  const msgSentAtMs =
    typeof msg.sentAtMs === 'number' && Number.isFinite(msg.sentAtMs) ? msg.sentAtMs : 0;

  if (kind === 'commit') {
    if (msgCommitVersion < watermark.commitVersion) return false;
    if (msgCommitVersion === watermark.commitVersion && msgSentAtMs < watermark.lastCommitAtMs) {
      return false;
    }
    watermark.commitVersion = msgCommitVersion;
    watermark.lastCommitAtMs = Math.max(watermark.lastCommitAtMs, msgSentAtMs);
    watermark.lastPreviewSeqBySender = {};
    return true;
  }

  // Reject any stale preview derived from an older commit version or predating the latest commit.
  if (msgCommitVersion < watermark.commitVersion) return false;
  if (watermark.lastCommitAtMs > 0 && msgSentAtMs > 0 && msgSentAtMs < watermark.lastCommitAtMs) {
    return false;
  }
  const prevSeq = watermark.lastPreviewSeqBySender[msg.sender] ?? 0;
  if (msgSeq > 0 && msgSeq <= prevSeq) return false;
  if (msgSeq > 0) {
    watermark.lastPreviewSeqBySender[msg.sender] = msgSeq;
  }
  return true;
}
