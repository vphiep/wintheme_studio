/**
 * liquidGlassLens — the central optical definition of WinTheme's Liquid Glass.
 *
 * The WebGL lens (LiquidGlassLensRenderer) draws a real background input — the desktop behind
 * the overlay, captured natively with the island excluded, or a canvas in the Glass Test Lab —
 * through four optical layers: transmission (what passes through, in linear light), refraction
 * (a rounded bevel that squeezes the scene into the rim), reflection (edge shine, rim light,
 * top reflection, caustic) and adaptation (veil, tint and saturation that follow the measured
 * brightness and colourfulness of the backdrop). There are three material families with their
 * own optics — Clear, Regular and Frosted — not one material with a bigger blur. This module
 * turns the shared material settings, the family and the surface's geometry into the shader's
 * inputs; it is pure, so it is unit-tested.
 *
 * Optics follow two references:
 * - Apple's HIG (Materials / Liquid Glass): glass has no colour of its own and stays clear; a
 *   dimming layer (~35 %) only where bright content would hurt legibility; labels flip dark /
 *   light with what is behind; Reduce Transparency gets a near-opaque surface.
 * - Liquid Glass UI (MIT, github.com/bilalgursen/liquid-glass) and its bezel after Glisse: a
 *   circular bevel profile that pulls the backdrop in, a white line brightest on the very edge,
 *   inner shading just inside the rim, a fresnel lift and a caustic in the bottom of the bevel.
 *   The constants are adapted to a small desktop island, not copied.
 */

import type { LiquidGlassMaterialConfig, OpticalSurfaceProfile } from './LiquidGlassOptics.ts';
import {
  hexToRgbTuple,
  isValidHexColor,
  MATERIAL_FAMILY_PRESETS,
  validateLiquidGlassMaterial,
  type GlassMaterialFamily,
  type LiquidGlassMaterial,
} from './LiquidGlassMaterialModel.ts';
import {
  resolveGlassAppearance,
  type ForegroundScheme,
  type ResolvedGlassForegroundBundle,
} from './foregroundContrast.ts';
import { clarityAxisToOptics } from './materialQuickAdjust.ts';

export type Rgb = [number, number, number];

/** A rounded box: centre, half size and corner radius, in CSS px of the surface. */
export interface LensBox {
  cx: number;
  cy: number;
  hx: number;
  hy: number;
  r: number;
}

/**
 * The island's outline as two boxes the shader blends by `attach`: floating Dynamic Island
 * (a pill / rounded rect) and the Notch attached to the top of the screen (no top rim, the
 * box runs up past the edge). Mirrors `buildUnifiedSilhouettePaths`.
 */
export interface LensShape {
  island: LensBox;
  notch: LensBox;
  /** The notch's concave ears: softness of its melt into the screen's top edge (CSS px). */
  notchFillet: number;
  attach: number;
}

/**
 * Four foundational material families (each is a configuration of the same engine, not a
 * separate renderer):
 * - clear:   maximum transmission, sharp face, strong but restrained bevel; Dynamic Island and
 *            small floating controls over rich backdrops.
 * - regular: balanced transmission and diffusion, moderate optical depth; expanded Island,
 *            Control Center, docks, popovers.
 * - frosted: diffuse transmission (light scattered from a wide area, not a dark/white coat),
 *            soft wide bevel with gentle bend and fine frost grain; panels & settings.
 * - tinted:  controlled chromatic tint with preserved transparency, subtle reflections and
 *            environment-aware contrast; themed surfaces, media & Lighting Studio.
 */
export type GlassFamily = GlassMaterialFamily;

export interface GlassFamilyOptics {
  /** Frost at the default blur setting (CSS px gaussian deviation) and its cap. */
  blurPx: number;
  blurMaxPx: number;
  /** Bevel width as a share of the short side, and its pull (share of the bevel). */
  bevelShare: number;
  pull: number;
  /** Diffuse transmission: share of light gathered from a wide area (0 = clear lens). */
  scatter: number;
  /** Environment tint: share of the backdrop's own average colour the glass takes on. */
  envTint: number;
  /** Controlled chromatic tint wash baseline for tinted materials (0 for neutral clear/frosted). */
  tintMix: number;
  /** Legibility veil over a backdrop that already contrasts with the labels / that does not. */
  veilBaseDark: number;
  veilBaseLight: number;
  veilMax: number;
  saturation: number;
  /** Edge shine, rim light, top reflection. */
  shine: number;
  rim: number;
  specular: number;
  /** Frost micro-texture (0..~0.02). */
  grain: number;
}

export const GLASS_FAMILY_OPTICS: Record<GlassFamily, GlassFamilyOptics> = {
  clear: {
    blurPx: 1.2,
    blurMaxPx: 4,
    bevelShare: 0.2,
    pull: 0.82,
    scatter: 0,
    envTint: 0.03,
    tintMix: 0.02,
    veilBaseDark: 0.02,
    veilBaseLight: 0.04,
    // HIG: clear glass over bright content takes a ~35 % dimming layer ONLY when opted in.
    veilMax: 0.35,
    saturation: 1.08,
    shine: 0.9,
    rim: 0.5,
    specular: 1,
    grain: 0,
  },
  regular: {
    blurPx: 4,
    blurMaxPx: 10,
    bevelShare: 0.18,
    pull: 0.62,
    scatter: 0.1,
    envTint: 0.06,
    tintMix: 0.05,
    veilBaseDark: 0.06,
    veilBaseLight: 0.08,
    veilMax: 0.28,
    saturation: 1.12,
    shine: 0.75,
    rim: 0.42,
    specular: 0.85,
    grain: 0.004,
  },
  frosted: {
    blurPx: 10,
    blurMaxPx: 20,
    bevelShare: 0.22,
    pull: 0.3,
    scatter: 0.32,
    envTint: 0.09,
    tintMix: 0.07,
    veilBaseDark: 0.08,
    veilBaseLight: 0.1,
    veilMax: 0.3,
    saturation: 1.06,
    shine: 0.5,
    rim: 0.34,
    specular: 0.6,
    grain: 0.014,
  },
  tinted: {
    blurPx: 4.8,
    blurMaxPx: 12,
    bevelShare: 0.19,
    pull: 0.56,
    scatter: 0.14,
    envTint: 0.08,
    tintMix: 0.18,
    veilBaseDark: 0.05,
    veilBaseLight: 0.07,
    veilMax: 0.26,
    saturation: 1.14,
    shine: 0.78,
    rim: 0.44,
    specular: 0.86,
    grain: 0.004,
  },
};

/**
 * The family a surface uses. Dark / Light are appearances of Clear glass (the label polarity is
 * resolved separately); Thick is Frosted; Tinted is Tinted; a theme whose surface style is frosted
 * is Frosted.
 */
export function glassFamilyFor(variant?: string | null, surfaceStyle?: string | null): GlassFamily {
  if (surfaceStyle === 'frosted') return 'frosted';
  switch (variant) {
    case 'regular':
      return 'regular';
    case 'thick':
    case 'frosted':
      return 'frosted';
    case 'tinted':
      return 'tinted';
    default:
      return 'clear';
  }
}

export interface LensParams {
  family: GlassFamily;
  /** Frost: gaussian deviation in CSS px (strongest in the middle, light in the bevel). */
  blurPx: number;
  /** Width of the rounded bevel along the rim, in CSS px. */
  bevelPx: number;
  /** How far the bevel pulls the scene in at the very edge (CSS px, never past the bevel). */
  pullPx: number;
  /** Colour split of the pull (share of it). */
  dispersion: number;
  /** Saturation lift for dull backdrops (eased off as the backdrop gets colourful). */
  saturation: number;
  brightness: number;
  /** Diffuse transmission (linear light gathered from a wide area). */
  scatter: number;
  /** Share of the backdrop's own average colour the glass takes on. */
  envTint: number;
  /**
   * Legibility veil (HIG: a dimming layer only where the backdrop would hurt legibility). Dark
   * glass (light labels) dims bright backdrops; light glass (dark labels) lifts dark ones.
   * Over a backdrop that already contrasts with the labels the glass stays clear: `veilBase`.
   */
  veil: Rgb;
  veilBase: number;
  veilMax: number;
  /** 1: dim what is bright (dark glass); -1: lift what is dark (light glass). */
  veilMode: 1 | -1;
  /** Ambient (artwork / lighting) colour and how much of it washes the glass. */
  ambient: Rgb;
  ambientMix: number;
  /** Unit vector from the surface to the light, screen space (y down). */
  light: [number, number];
  /** White line on the very edge (iOS bezel shine). */
  shine: number;
  /** Rim light just inside the edge. */
  rimIntensity: number;
  /** Top reflection and fresnel lift. */
  specular: number;
  /** Dark band just inside the rim and the ring deeper in the bevel. */
  innerShadow: number;
  /** Light gathered in the bottom of the bevel. */
  caustic: number;
  /** Frost micro-texture amplitude. */
  grain: number;
}

export interface LensEnvironment {
  isLightSurface: boolean;
  /** Material family; defaults to the one `surfaceVariant` maps to. */
  family?: GlassFamily;
  /** Legacy variant id (`'regular'`, `'clear'`, `'dark'`…), used when `family` is not given. */
  surfaceVariant?: string;
  /** Tint colour from the media artwork / lighting, or null for neutral glass. */
  ambientHex?: string | null;
  hovered?: boolean;
  pressed?: boolean;
  /** `prefers-reduced-transparency`: near-opaque surface, no bend. */
  reducedTransparency?: boolean;
  edgeAlphaScale?: number;
  specularAlphaScale?: number;
  dispersionBoost?: number;
  /**
   * Test-lab tuning. transmission 0..1 (1 = the family's own clarity, 0 = twice its veil and
   * scatter).
   *
   * adaptation 0..2: how strongly a dimming veil follows the brightness of what is behind the
   * glass. OFF (0) by default: with it on, the same material went from clear over a dark
   * wallpaper to ~35 % dimmed over a bright title bar, i.e. the glass changed its identity as
   * soon as another app was open. The material stays constant; label legibility comes from the
   * adaptive foreground (typography) system instead. Opt in only for experiments in the lab.
   */
  transmission?: number;
  adaptation?: number;
  /**
   * Optional Material Mode overrides (`clarity` 0=Frosted..1=Clear, direct independent blur px,
   * and direct independent veilBase). When omitted/null, legacy discrete family optics apply.
   */
  clarity?: number | null;
  directBlurPx?: number | null;
  directVeilBase?: number | null;
  /** Optional specialty optical profile (e.g. Opaline Milk) mapped onto the shared WebGL2 shader. */
  opticalProfile?: OpticalSurfaceProfile;
}

const clamp = (n: number, lo: number, hi: number) =>
  Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
const clamp01 = (n: number) => clamp(n, 0, 1);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Same ear width as the Notch silhouette (`NOTCH_EAR_PX`). */
export const LENS_EAR_PX = 18;

/** Room captured around the glass so the rim can bend in the scene just beyond its edge. */
export const LENS_MARGIN_PX = 16;

/** Outline of the island for the shader, from the same inputs as the SVG silhouette. */
export function lensShapeFor(
  outerWidth: number,
  height: number,
  radius: number,
  attach: number,
  earPad = LENS_EAR_PX
): LensShape {
  const W = Math.max(6, outerWidth);
  const H = Math.max(2, height);
  const a = clamp01(attach);
  const islandR = Math.max(0.5, Math.min(radius, H * 0.5, W * 0.5));
  const ear = Math.min(earPad, W * 0.34) * a;
  const bodyW = Math.max(2, W - ear * 2);
  const curveE = a > 0.001 ? Math.min(earPad, H * 0.5, Math.max(Math.min(8, earPad), H * 0.42)) : 0;
  const notchBottomR = Math.max(
    Math.min(4, H * 0.25),
    Math.min(radius, Math.max(0.5, H - curveE - 0.5), bodyW * 0.48)
  );
  return {
    island: { cx: W / 2, cy: H / 2, hx: W / 2, hy: H / 2, r: islandR },
    // The notch hangs from the top of the screen: its box runs a full height above it, so the
    // top edge is never a rim; only the sides and the rounded bottom bend and catch light.
    notch: { cx: W / 2, cy: 0, hx: bodyW / 2, hy: H, r: Math.min(lerp(islandR, notchBottomR, a), H) },
    notchFillet: Math.max(1, curveE * 1.6),
    attach: a,
  };
}

/** Signed distance to a rounded box (negative inside), as in the shader. */
export function roundBoxDistance(px: number, py: number, b: LensBox): number {
  const r = Math.min(b.r, b.hx, b.hy);
  const qx = Math.abs(px - b.cx) - b.hx + r;
  const qy = Math.abs(py - b.cy) - b.hy + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  return outside + Math.min(Math.max(qx, qy), 0) - r;
}

/** Polynomial smooth minimum: unions two distances with a rounded (concave) seam `k` wide. */
export function smoothUnion(a: number, b: number, k: number): number {
  const h = clamp01(0.5 + (0.5 * (a - b)) / k);
  return lerp(a, b, h) - k * h * (1 - h);
}

/** Signed distance to the island outline (the shader's `shape`). */
export function lensShapeDistance(px: number, py: number, s: LensShape): number {
  const island = roundBoxDistance(px, py, s.island);
  if (s.attach <= 0) return island;
  // The notch melts into a strip above the screen's top edge: that seam is its concave ears.
  const W = s.island.hx * 2;
  const strip = roundBoxDistance(px, py, { cx: W / 2, cy: -50, hx: W / 2, hy: 50, r: 0 });
  const notch = smoothUnion(roundBoxDistance(px, py, s.notch), strip, s.notchFillet);
  return lerp(island, notch, s.attach);
}

/**
 * The shader's inputs from the shared material config and family. `shortSidePx` is the
 * surface's short side in CSS px: the bevel never takes more than about a quarter of it, so a
 * 36 px pill keeps a clear middle. `cfg` should come without a variant applied: the family
 * carries the variant's character (applying both would count it twice).
 */
export function resolveLensParams(
  cfg: LiquidGlassMaterialConfig,
  env: LensEnvironment,
  shortSidePx: number
): LensParams {
  const isLight = env.isLightSurface;
  const family = env.family ?? glassFamilyFor(env.surfaceVariant);
  const f = GLASS_FAMILY_OPTICS[family];
  const hover = env.hovered ? 1 : 0;
  const press = env.pressed ? 1 : 0;
  const reduced = !!env.reducedTransparency;
  const short = Math.max(8, shortSidePx);
  // 1 at the family's own clarity; lower values add veil and scatter.
  const opaque = 1 + (1 - clamp01(env.transmission ?? 1));
  const adapt = clamp(env.adaptation ?? 0, 0, 2);
  const clarityOptics =
    typeof env.clarity === 'number' && Number.isFinite(env.clarity)
      ? clarityAxisToOptics(env.clarity)
      : null;

  // Settings modulate around their defaults (blur 18, thickness 0.65, refraction 0.72).
  // When Material Mode provides directBlurPx / clarity, blur stays strictly independent of clarity.
  const op = env.opticalProfile;
  const rawBlurPx =
    typeof env.directBlurPx === 'number' && Number.isFinite(env.directBlurPx)
      ? clamp(env.directBlurPx, 0, 20)
      : clamp(f.blurPx * (clamp(cfg.blur, 0, 40) / 18), 0, f.blurMaxPx);
  const blurPx = op
    ? clamp(op.webglBlurPx * (0.55 + (clamp(cfg.blur, 0, 40) / 18) * 0.45), 3, 18)
    : rawBlurPx;
  // Never more than a quarter of the short side: a small pill keeps a clear, undistorted middle.
  const bevelShare = clarityOptics ? clarityOptics.bevelShare : f.bevelShare;
  const basePull = clarityOptics ? clarityOptics.pullFactor : f.pull;
  const bevelPx = Math.max(3, Math.min(short * bevelShare + 2, 4 + cfg.thickness * 14, short * 0.25));
  const pullFactor = clarityOptics
    ? clamp(basePull * (1 + press * 0.05), 0, 0.95)
    : clamp(basePull * (0.55 + cfg.refraction * 0.62) * (1 + press * 0.05), 0, 0.95);
  const pullPx = reduced ? 0 : bevelPx * pullFactor * (op?.refractionScale ?? 1);
  const dispClarityScale = clarityOptics ? lerp(0.35, 1.15, clamp01(env.clarity!)) : (family === 'frosted' ? 0.4 : 1);
  const dispersion = reduced
    ? 0
    : clamp(cfg.dispersion * 0.28 * dispClarityScale * (env.dispersionBoost ?? 1), 0, 0.45);

  const ambientOk = !!env.ambientHex && isValidHexColor(env.ambientHex);
  const ambient = ambientOk ? (hexToRgbTuple(env.ambientHex!).map((c) => c / 255) as Rgb) : ([0, 0, 0] as Rgb);
  const ambientMix = ambientOk
    ? clamp(
        clamp01(cfg.ambientTint) *
          (family === 'clear' ? 0.04 : family === 'tinted' ? f.tintMix * 1.25 : 0.08),
        0,
        family === 'tinted' ? 0.24 : 0.12
      )
    : 0;

  // Opacity setting 0.34 by default: it nudges the veil, it is never a fixed coat of paint.
  // Specialty milky profiles (e.g. Opaline Milk) set a luminous optical veil that thins gracefully
  // over the curved bevel rim while keeping the center creamy across all wallpapers.
  const opacityK = clamp01(cfg.opacity) / 0.34;
  const veilBase = reduced
    ? 0.92
    : op
    ? clamp(op.webglVeilBase + (clamp01(cfg.opacity) - 0.34) * 0.28 + press * 0.02, 0.38, 0.64)
    : typeof env.directVeilBase === 'number' && Number.isFinite(env.directVeilBase)
    ? clamp(env.directVeilBase, 0, 0.68)
    : clamp((isLight ? f.veilBaseLight : f.veilBaseDark) * opacityK * opaque, 0, 0.5);
  const veilMax = reduced || op ? 0 : clamp(f.veilMax * adapt, 0, 0.6);
  const rawScatter = reduced
    ? 0
    : clarityOptics
    ? clamp(clarityOptics.scatter * opaque, 0, 0.7)
    : clamp(f.scatter * opaque, 0, 0.7);
  const scatter = reduced
    ? 0
    : op
    ? clamp(op.scatter * clamp(0.75 + (clamp(cfg.blur, 0, 40) / 18) * 0.25, 0.62, 1.35), 0.12, 0.46)
    : rawScatter;

  const rimScale = env.edgeAlphaScale ?? 1;
  const specScale = env.specularAlphaScale ?? 1;
  const len = Math.hypot(cfg.lightDirection.x, cfg.lightDirection.y) || 1;
  const baseSpec = clarityOptics ? clarityOptics.specular : f.specular;
  const baseShine = clarityOptics ? clarityOptics.shine : f.shine;
  const baseRim = clarityOptics ? clarityOptics.rim : f.rim;
  const spec = clamp(
    (clarityOptics ? baseSpec : cfg.specularIntensity * baseSpec) * specScale * (1 + hover * 0.2 + press * 0.1),
    0,
    1.45
  );
  const veilRgb: Rgb = op
    ? [op.baseRgb[0] / 255, op.baseRgb[1] / 255, op.baseRgb[2] / 255]
    : isLight
    ? [0.985, 0.985, 0.985]
    : [0.045, 0.045, 0.048];

  return {
    family: clarityOptics ? clarityOptics.family : family,
    blurPx,
    bevelPx,
    pullPx,
    dispersion,
    saturation: op ? 1.10 : clarityOptics ? clarityOptics.webglSaturation : f.saturation,
    brightness: op ? 1.07 + hover * 0.02 + press * 0.02 : 1.02 + hover * 0.03 + press * 0.04,
    scatter,
    envTint: reduced ? 0 : op ? 0.068 : clarityOptics ? clarityOptics.envTint : f.envTint,
    veil: veilRgb,
    veilBase,
    veilMax,
    veilMode: isLight ? -1 : 1,
    ambient,
    ambientMix,
    light: [cfg.lightDirection.x / len, cfg.lightDirection.y / len],
    shine: clamp(
      (clarityOptics ? baseShine : baseShine * cfg.edgeLightingIntensity) * rimScale * (op ? 1.22 : 1) * (1 + hover * 0.1),
      0,
      1
    ),
    rimIntensity: clamp(
      (clarityOptics ? baseRim : baseRim * cfg.edgeLightingIntensity) * rimScale * (op ? 1.28 : 1),
      0,
      1
    ),
    specular: spec,
    innerShadow: op ? clamp(cfg.innerShadowIntensity * 0.28, 0, 0.14) : clamp01(cfg.innerShadowIntensity),
    caustic: clamp((op ? 0.36 : 0.3) * spec, 0, 0.52),
    grain: reduced ? 0 : op ? 0.003 : clarityOptics ? clarityOptics.grain : f.grain,
  };
}

export interface LensMaterialEnvironment {
  isLightSurface: boolean;
  /** Optional dynamic ambient colour (e.g., artwork / lighting); overrides neutral tint gently. */
  ambientHex?: string | null;
  hovered?: boolean;
  pressed?: boolean;
  reducedTransparency?: boolean;
  lightDirection?: { x: number; y: number };
  dispersion?: number;
  edgeAlphaScale?: number;
  specularAlphaScale?: number;
  dispersionBoost?: number;
  clarity?: number | null;
  directBlurPx?: number | null;
  directVeilBase?: number | null;
}

/**
 * Resolves WebGL2 shader `LensParams` directly from the canonical `LiquidGlassMaterial` model.
 * Keeps WebGL2 optics and CSS fallback strictly synchronized on the same optical parameters.
 */
export function resolveLensParamsFromMaterial(
  rawMaterial: LiquidGlassMaterial,
  env: LensMaterialEnvironment,
  shortSidePx: number
): LensParams {
  const m = validateLiquidGlassMaterial(rawMaterial);
  const f = GLASS_FAMILY_OPTICS[m.family];
  const preset = MATERIAL_FAMILY_PRESETS[m.family];
  const isLight = env.isLightSurface;
  const hover = env.hovered ? 1 : 0;
  const press = env.pressed ? 1 : 0;
  const reduced = !!env.reducedTransparency;
  const short = Math.max(8, shortSidePx);
  const clarityOptics =
    typeof env.clarity === 'number' && Number.isFinite(env.clarity)
      ? clarityAxisToOptics(env.clarity)
      : null;

  // Diffusion 0..1 scales blur around the family's optical character without collapsing clear/frosted.
  // When Material Mode provides directBlurPx, blur stays strictly independent of clarity.
  const diffRatio = m.diffusion / Math.max(0.08, preset.diffusion);
  const blurPx =
    typeof env.directBlurPx === 'number' && Number.isFinite(env.directBlurPx)
      ? clamp(env.directBlurPx, 0, 20)
      : clamp(f.blurPx * clamp(diffRatio, 0, 2.2), 0, f.blurMaxPx);

  // Depth drives bevel thickness (never > 25% of short side so labels stay undistorted).
  const bevelShare = clarityOptics ? clarityOptics.bevelShare : f.bevelShare;
  const bevelPx = Math.max(3, Math.min(short * bevelShare + 2, 4 + m.depth * 14, short * 0.25));
  const refRatio = m.refraction / Math.max(0.1, preset.refraction);
  const pullFactor = clarityOptics
    ? clamp(clarityOptics.pullFactor * (1 + press * 0.05), 0, 0.95)
    : clamp(f.pull * clamp(0.45 + refRatio * 0.55, 0, 1.35) * (1 + press * 0.05), 0, 0.95);
  const pullPx = reduced ? 0 : bevelPx * pullFactor;

  const baseDisp = env.dispersion ?? 0.48;
  const dispClarityScale = clarityOptics ? lerp(0.35, 1.15, clamp01(env.clarity!)) : (m.family === 'frosted' ? 0.4 : 1);
  const dispersion = reduced
    ? 0
    : clamp(baseDisp * 0.28 * dispClarityScale * clamp(m.refraction / 0.72, 0.2, 1.4) * (env.dispersionBoost ?? 1), 0, 0.45);

  // Transmission 1 -> clearest glass; lower transmission adds controlled veil & scatter (never solid).
  const densityK = 1 + (1 - clamp01(m.transmission)) * 1.4;
  const adapt = m.environmentAdaptation.enabled ? clamp(m.environmentAdaptation.intensity * 1.2, 0, 2) : 0;

  const veilBase = reduced
    ? 0.92
    : typeof env.directVeilBase === 'number' && Number.isFinite(env.directVeilBase)
    ? clamp(env.directVeilBase, 0, 0.68)
    : clamp((isLight ? f.veilBaseLight : f.veilBaseDark) * densityK, 0, 0.42);
  const veilMax = reduced ? 0 : clamp(f.veilMax * adapt, 0, 0.6);
  const scatter = reduced
    ? 0
    : clarityOptics
    ? clamp(clarityOptics.scatter, 0, 0.65)
    : clamp((f.scatter + m.diffusion * 0.14) * clamp(1 + (1 - m.transmission) * 0.6, 0.75, 1.65), 0, 0.65);

  // Controlled tint contribution: Tinted Glass uses material.tint directly; neutral families use
  // tint only if chromatic or when dynamic ambientHex is provided, bounded <= 0.28.
  const tintHex =
    env.ambientHex && isValidHexColor(env.ambientHex)
      ? env.ambientHex
      : isValidHexColor(m.tint)
      ? m.tint
      : null;
  const isNeutralTint =
    tintHex === '#FFFFFF' ||
    tintHex === '#F8FAFC' ||
    tintHex === '#FAFAFA' ||
    tintHex === '#0F172A' ||
    tintHex === '#141418';
  const ambient = tintHex ? (hexToRgbTuple(tintHex).map((c) => c / 255) as Rgb) : ([0, 0, 0] as Rgb);
  const rawTintMix =
    m.family === 'tinted'
      ? m.tintStrength * 0.68
      : isNeutralTint
      ? 0
      : m.tintStrength * (m.family === 'clear' ? 0.18 : 0.3);
  const ambientMix = tintHex ? clamp(rawTintMix, 0, 0.24) : 0;

  const rimScale = env.edgeAlphaScale ?? 1;
  const specScale = env.specularAlphaScale ?? 1;
  const lightDir = env.lightDirection ?? { x: -0.5736, y: -0.8192 };
  const len = Math.hypot(lightDir.x, lightDir.y) || 1;
  const baseSpec = clarityOptics ? clarityOptics.specular : m.specular * f.specular;
  const spec = clamp(baseSpec * specScale * (1 + hover * 0.2 + press * 0.1), 0, 1.4);

  return {
    family: clarityOptics ? clarityOptics.family : m.family,
    blurPx,
    bevelPx,
    pullPx,
    dispersion,
    saturation: clarityOptics ? clarityOptics.webglSaturation : f.saturation,
    brightness: 1.02 + hover * 0.03 + press * 0.04,
    scatter,
    envTint: reduced ? 0 : clarityOptics ? clarityOptics.envTint : f.envTint,
    veil: isLight ? [0.985, 0.985, 0.985] : [0.045, 0.045, 0.048],
    veilBase,
    veilMax,
    veilMode: isLight ? -1 : 1,
    ambient,
    ambientMix,
    light: [lightDir.x / len, lightDir.y / len],
    shine: clamp(
      (clarityOptics ? clarityOptics.shine : f.shine * (0.45 + m.specular * 0.65)) * rimScale * (1 + hover * 0.1),
      0,
      1
    ),
    rimIntensity: clamp(
      (clarityOptics ? clarityOptics.rim : f.rim * (0.4 + m.specular * 0.7)) * rimScale,
      0,
      1
    ),
    specular: spec,
    innerShadow: clamp01(0.14 + m.depth * 0.36),
    caustic: clamp(0.3 * spec, 0, 0.5),
    grain: reduced ? 0 : clarityOptics ? clarityOptics.grain : clamp(f.grain * (0.6 + m.diffusion * 0.8), 0, 0.022),
  };
}

/**
 * Light that passed through the glass and lands just below its bottom edge (drawn by CSS outside
 * the clipped glass, so it can spill). Shared by the island and the Glass Test Lab.
 */
export function lensSpillStyle(params: Pick<LensParams, 'specular' | 'family'>): {
  background: string;
  opacity: number;
} {
  const k =
    params.family === 'frosted'
      ? 0.5
      : params.family === 'regular' || params.family === 'tinted'
      ? 0.75
      : 1;
  return {
    background:
      'radial-gradient(50% 100% at 50% 0%, rgba(248, 248, 250, 0.48) 0%, rgba(248, 248, 250, 0.15) 45%, rgba(248, 248, 250, 0) 100%)',
    opacity: Math.min(1, params.specular * 0.72 * k),
  };
}

/** Labels on the glass: a soft shadow that keeps them readable over any backdrop. */
export function lensLabelShadow(isLightSurface: boolean): string {
  return isLightSurface ? '0 1px 1px rgba(255, 255, 255, 0.35)' : '0 1px 2px rgba(0, 0, 0, 0.38)';
}

/** Rate (s^-1) for exponential WebGL2 lens optical interpolation (~95% settled in ~215ms). */
export const LENS_PARAMS_LERP_RATE = 14;

/** Deep copy of a LensParams snapshot so callers can mutate an active buffer in place. */
export function cloneLensParams(p: LensParams): LensParams {
  return {
    ...p,
    veil: [p.veil[0], p.veil[1], p.veil[2]],
    ambient: [p.ambient[0], p.ambient[1], p.ambient[2]],
    light: [p.light[0], p.light[1]],
  };
}

/**
 * Advances `current` toward `target` using refresh-rate-independent exponential smoothing so
 * hover, press, mode-resize, theme, and track-artwork transitions glide optically instead of
 * snapping in a single WebGL2 frame. Pass `out = current` for zero-allocation rAF updates.
 */
export function stepLensParams(
  current: LensParams,
  target: LensParams,
  dtSec: number,
  out: LensParams = cloneLensParams(current)
): { params: LensParams; settled: boolean } {
  const dt = Number.isFinite(dtSec) ? Math.max(0, dtSec) : 0;
  const k = dt >= 1 ? 1 : 1 - Math.exp(-LENS_PARAMS_LERP_RATE * dt);

  let maxDiff = 0;
  const stepScalar = (a: number, b: number) => {
    const next = a + (b - a) * k;
    const rem = Math.abs(b - next);
    if (rem > maxDiff) maxDiff = rem;
    return rem < 1e-4 ? b : next;
  };

  out.family = target.family;
  out.veilMode = target.veilMode;
  out.blurPx = stepScalar(current.blurPx, target.blurPx);
  out.bevelPx = stepScalar(current.bevelPx, target.bevelPx);
  out.pullPx = stepScalar(current.pullPx, target.pullPx);
  out.dispersion = stepScalar(current.dispersion, target.dispersion);
  out.saturation = stepScalar(current.saturation, target.saturation);
  out.brightness = stepScalar(current.brightness, target.brightness);
  out.scatter = stepScalar(current.scatter, target.scatter);
  out.envTint = stepScalar(current.envTint, target.envTint);
  out.veil[0] = stepScalar(current.veil[0], target.veil[0]);
  out.veil[1] = stepScalar(current.veil[1], target.veil[1]);
  out.veil[2] = stepScalar(current.veil[2], target.veil[2]);
  out.veilBase = stepScalar(current.veilBase, target.veilBase);
  out.veilMax = stepScalar(current.veilMax, target.veilMax);
  out.ambient[0] = stepScalar(current.ambient[0], target.ambient[0]);
  out.ambient[1] = stepScalar(current.ambient[1], target.ambient[1]);
  out.ambient[2] = stepScalar(current.ambient[2], target.ambient[2]);
  out.ambientMix = stepScalar(current.ambientMix, target.ambientMix);
  const lx = stepScalar(current.light[0], target.light[0]);
  const ly = stepScalar(current.light[1], target.light[1]);
  const lLen = Math.hypot(lx, ly) || 1;
  out.light[0] = lx / lLen;
  out.light[1] = ly / lLen;
  out.shine = stepScalar(current.shine, target.shine);
  out.rimIntensity = stepScalar(current.rimIntensity, target.rimIntensity);
  out.specular = stepScalar(current.specular, target.specular);
  out.innerShadow = stepScalar(current.innerShadow, target.innerShadow);
  out.caustic = stepScalar(current.caustic, target.caustic);
  out.grain = stepScalar(current.grain, target.grain);

  const settled = maxDiff < 1e-4;
  if (settled) {
    out.blurPx = target.blurPx;
    out.bevelPx = target.bevelPx;
    out.pullPx = target.pullPx;
    out.dispersion = target.dispersion;
    out.saturation = target.saturation;
    out.brightness = target.brightness;
    out.scatter = target.scatter;
    out.envTint = target.envTint;
    out.veil[0] = target.veil[0];
    out.veil[1] = target.veil[1];
    out.veil[2] = target.veil[2];
    out.veilBase = target.veilBase;
    out.veilMax = target.veilMax;
    out.ambient[0] = target.ambient[0];
    out.ambient[1] = target.ambient[1];
    out.ambient[2] = target.ambient[2];
    out.ambientMix = target.ambientMix;
    out.light[0] = target.light[0];
    out.light[1] = target.light[1];
    out.shine = target.shine;
    out.rimIntensity = target.rimIntensity;
    out.specular = target.specular;
    out.innerShadow = target.innerShadow;
    out.caustic = target.caustic;
    out.grain = target.grain;
  }

  return { params: out, settled };
}

/**
 * Resolves full semantic foreground tokens + contrast telemetry for a WebGL2 lens surface.
 * Shared by Glass Test Lab and overlay lens containers.
 */
export function resolveLensForeground(opts: {
  family: GlassFamily;
  isLightSurface: boolean;
  veilAlpha: number;
  veilColor?: string | null;
  backgroundLuminance: number;
  backgroundColor?: string | null;
  tintColor?: string | null;
  tintMix?: number;
  hovered?: boolean;
  active?: boolean;
  previousScheme?: ForegroundScheme;
}): ResolvedGlassForegroundBundle {
  const customVeil =
    opts.veilColor && isValidHexColor(opts.veilColor) ? opts.veilColor : null;
  const surfaceColor =
    customVeil ??
    (opts.family === 'tinted' && opts.tintColor && isValidHexColor(opts.tintColor)
      ? opts.tintColor
      : opts.isLightSurface
      ? '#F4F7FC'
      : '#121826');
  // Match actual WebGL2 optical transmission (veilBase <= 0.11 + diffuse scatter, no opaque slab)
  // so Frosted glass over bright apps flips accurately to dark-content instead of locking white ink.
  const surfaceAlpha = customVeil
    ? Math.max(0.18, Math.min(0.86, opts.veilAlpha))
    : opts.family === 'clear'
    ? 0.06
    : opts.family === 'frosted'
    ? 0.14
    : opts.family === 'tinted'
    ? Math.max(0.1, Math.min(0.24, opts.tintMix ?? 0.16))
    : 0.12;
  return resolveGlassAppearance({
    material: opts.family,
    explicitSurfaceMode: opts.isLightSurface ? 'light' : 'dark',
    backgroundLuminance: opts.backgroundLuminance,
    backgroundColor: opts.backgroundColor,
    surfaceColor,
    surfaceAlpha,
    veilColor: customVeil ?? (opts.isLightSurface ? '#FAFBFC' : '#0A0C10'),
    veilAlpha: opts.veilAlpha,
    hovered: opts.hovered,
    active: opts.active,
    previousScheme: opts.previousScheme,
  });
}

/**
 * The veil the shader lays over the glass at a point (mirrors the shader's adaptation step), for
 * a backdrop of perceptual lightness `backdropLightness` (0..1) under it. `prof` is the bevel
 * profile there (0 across the face, 1 at the rim). With the default params (adaptation off) it
 * does not depend on the backdrop at all.
 */
export function lensVeilAmount(
  params: Pick<LensParams, 'veilBase' | 'veilMax' | 'veilMode'>,
  backdropLightness: number,
  prof = 0
): number {
  const smooth = (e0: number, e1: number, x: number) => {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
  };
  const lm = clamp01(backdropLightness);
  const need = params.veilMode > 0 ? smooth(0.3, 0.85, lm) : smooth(0.7, 0.15, lm);
  return clamp01(params.veilBase + need * params.veilMax) * (1 - 0.55 * clamp01(prof));
}

/** What the glass is drawing and with what, for diagnosing appearance changes at runtime. */
export interface GlassRenderDiagnostics {
  /** Persisted island material variant and the optical family it maps to. */
  materialVariant: string;
  family: GlassFamily;
  themeId: string;
  surfacePolarity: 'light' | 'dark';
  foregroundScheme: string;
  /** Whether the overlay window has focus (it is non-activating: normally false). */
  windowActive: boolean;
  /** webgl-lens | canvas-lens | css-fallback | matte */
  renderPath: 'webgl-lens' | 'canvas-lens' | 'css-fallback' | 'matte';
  backgroundSource: 'desktop-capture' | 'perimeter-probe' | 'none';
  fallbackActive: boolean;
  /** Live backdrop capture lifecycle telemetry. */
  captureStatus: 'disabled' | 'starting' | 'active' | 'retrying' | 'unsupported';
  captureFailureCount: number;
  retryState: 'idle' | 'backoff' | 'stopped';
  retryIntervalMs: number;
  /** WebGL2 renderer lifecycle status. */
  webglStatus: 'disabled' | 'active' | 'context-lost' | 'unavailable';
  /** Active material settings snapshot. */
  materialConfig: {
    opacity: number;
    blur: number;
    thickness: number;
    refraction: number;
    adaptiveBackdrop: boolean;
    backdropLensing: boolean;
  };
  /** Resolved material (constant for a given material, whatever is behind the glass). */
  veilBase: number;
  veilMax: number;
  blurPx: number;
  saturation: number;
  brightness: number;
  scatter: number;
  /** The veil actually laid over the face for the current backdrop. */
  veilApplied: number;
  /** Measured backdrop: perimeter probe and the captured frame behind the glass (0..1). */
  probeLuminance: number | null;
  frameLightness: number | null;
  frameColor: string | null;
}

export interface FrameBackdropSample {
  /** Mean perceptual lightness (0..1) of the captured frame. */
  lightness: number;
  /** Mean sRGB hex colour of the captured frame. */
  color: string;
  r: number;
  g: number;
  b: number;
}

/** Mean perceptual lightness + average RGB of an RGBA frame from ~256 evenly spread pixels (cheap). */
export function backdropSampleFromFrame(
  px: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number
): FrameBackdropSample {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  let sumY = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let n = 0;
  const sx = Math.max(1, Math.floor(w / 16));
  const sy = Math.max(1, Math.floor(h / 16));
  for (let y = Math.floor(sy / 2); y < h; y += sy) {
    for (let x = Math.floor(sx / 2); x < w; x += sx) {
      const i = (y * w + x) * 4;
      const r = px[i];
      const g = px[i + 1];
      const b = px[i + 2];
      sumR += r;
      sumG += g;
      sumB += b;
      sumY += 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      n += 1;
    }
  }
  const y = n ? sumY / n : 0;
  const lightness = y <= 0.0031308 ? y * 12.92 : 1.055 * Math.pow(y, 1 / 2.4) - 0.055;
  const mr = n ? Math.round(sumR / n) : 0;
  const mg = n ? Math.round(sumG / n) : 0;
  const mb = n ? Math.round(sumB / n) : 0;
  const toHex = (v: number) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0');
  return {
    lightness,
    color: `#${toHex(mr)}${toHex(mg)}${toHex(mb)}`.toUpperCase(),
    r: mr,
    g: mg,
    b: mb,
  };
}

/** Mean perceptual lightness of an RGBA frame from ~256 evenly spread pixels (cheap). */
export function backdropLightness(px: Uint8Array | Uint8ClampedArray, w: number, h: number): number {
  return backdropSampleFromFrame(px, w, h).lightness;
}
