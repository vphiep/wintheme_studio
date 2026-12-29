/**
 * LiquidGlassOptics — the optical half of the shared LiquidGlassMaterial engine.
 *
 * `LiquidGlassEngine.resolve()` decides the surface polarity / preset; this module turns the
 * shared `LiquidGlassMaterialConfig` + the environment (ambient color, sampled desktop
 * backdrop, interaction state) into ONE set of optical parameters. Both the Notch and the
 * Dynamic Island render from this single result — only their geometry differs.
 *
 * Everything here is pure math (no DOM), so it is unit-testable and cheap to recompute.
 */

import {
  hexToRgbTuple,
  isValidHexColor,
  validateLiquidGlassMaterial,
  type LiquidGlassMaterial,
} from './LiquidGlassMaterialModel.ts';
import {
  resolveGlassAppearance,
  type ResolvedGlassAppearance,
  type SemanticForegroundTokens,
} from './foregroundContrast.ts';

export interface LiquidGlassMaterialConfig {
  thickness: number; // 0..1
  opacity: number; // 0..1
  blur: number; // px 0..40
  refraction: number; // 0..1
  specularIntensity: number; // 0..1
  edgeLightingIntensity: number; // 0..1
  innerShadowIntensity: number; // 0..1
  dispersion: number; // 0..1
  depth: number; // 0..1
  ambientColor: string; // #RRGGBB
  ambientTint: number; // 0..1 strength of environmental absorption
  fluidMotion: number; // 0..1
  lightDirection: { x: number; y: number }; // unit vector pointing FROM the surface TO the light (screen space, y down)
}

/** Persisted (snake_case) form stored in DynamicIslandConfig.glass_material. */
export interface IslandGlassMaterialSettings {
  thickness: number;
  opacity: number;
  blur: number;
  refraction: number;
  specular_intensity: number;
  edge_lighting_intensity: number;
  inner_shadow_intensity: number;
  dispersion: number;
  depth: number;
  ambient_tint: number;
  /** Degrees; 0 = light from the top, 90 = from the right, -90 = from the left. */
  light_angle: number;
  fluid_motion: number;
  adaptive_backdrop: boolean;
  /** Live lens: refract & frost the real desktop behind the overlay (hides it from captures). */
  backdrop_lensing: boolean;
}

export const DEFAULT_ISLAND_GLASS_MATERIAL: IslandGlassMaterialSettings = {
  thickness: 0.65,
  opacity: 0.34,
  blur: 18,
  refraction: 0.72,
  specular_intensity: 0.82,
  edge_lighting_intensity: 0.86,
  inner_shadow_intensity: 0.28,
  dispersion: 0.48,
  depth: 0.62,
  ambient_tint: 0.32,
  light_angle: -35,
  fluid_motion: 0.72,
  adaptive_backdrop: true,
  backdrop_lensing: true,
};

export interface BackdropProbe {
  luminance: number; // 0..1
  color: string; // #RRGGBB
  contrast: number; // 0..1
  /** Optional 4x2 spatial perimeter palette [top(4), bottom(4)] in #RRGGBB. */
  paletteGrid?: string[];
}

export interface OpticalSurfaceProfile {
  /** Primary luminous glass RGB (e.g. [245, 245, 242] = #F5F5F2 for Opaline Milk). */
  baseRgb: [number, number, number];
  /** Soft pearlescent highlight & Fresnel rim RGB. */
  pearlRgb?: [number, number, number];
  /** Soft shaded depth RGB along the away-from-light edge. */
  shadeRgb?: [number, number, number];
  /** Target body translucency on CSS/stage surfaces (0..1). */
  cssOpacity: number;
  /** Target milky diffusion veil on the WebGL2 live lens (0..1; thins naturally over bevel rim). */
  webglVeilBase: number;
  /** Minimum CSS backdrop diffusion blur (px). */
  cssBlurPx: number;
  /** Minimum WebGL2 Gaussian diffusion sigma (px). */
  webglBlurPx: number;
  /** Wide-area optical diffuse scatter (0..0.7). */
  scatter: number;
  /** Multiplier applied to refraction bend (e.g. 0.56 for low-to-medium liquid refraction). */
  refractionScale: number;
  /** Optional layered silhouette shadow for light luminous profiles over bright wallpapers. */
  outerShadow?: { color: string; alpha: number; blur: number; dx: number; dy: number };
  /** Subtle inner-clipped contour hairline to preserve silhouette edge over bright white wallpapers. */
  edgeHairlineColor?: string;
}

export interface OpticsEnvironment {
  isLightSurface: boolean;
  backdrop?: BackdropProbe | null;
  hovered?: boolean;
  pressed?: boolean;
  /** True when Chromium can actually see content behind the surface (in-app preview). */
  canSampleBackdrop?: boolean;
  /**
   * Desktop overlay with the live lens: the real desktop behind the glass is streamed in, so the
   * surface behaves like Apple's Liquid Glass — mostly transmissive, lightly frosted, bent at the
   * rim, and dimmed (not painted over) for legibility.
   */
  liveLens?: boolean;
  /** True when active media artwork or Lighting Studio drives ambient tint; false = neutral/backdrop-only. */
  hasAmbientSource?: boolean;
  quality?: 'low' | 'balanced' | 'high' | 'ultra';
  silhouette?: 'notch' | 'dynamic_island';
  variant?: string;
  /** Whole-island theme surface behavior (default `'glass'`). */
  surfaceStyle?: 'glass' | 'matte' | 'frosted';
  /** Solid RGB base for `'matte'` or `'frosted'` themes. */
  solidColor?: [number, number, number];
  /** Override body opacity for `'matte'` or `'frosted'` themes. */
  solidAlpha?: number;
  edgeAlphaScale?: number;
  specularAlphaScale?: number;
  /** Optional specialty optical profile (e.g. Opaline Milk) resolved within the shared engine. */
  opticalProfile?: OpticalSurfaceProfile;
  /** Label scheme on screen now: gives the light/dark ink decision hysteresis. */
  previousForegroundScheme?: 'light-content' | 'dark-content';
}

export interface ResolvedLiquidGlassOptics {
  light: { x: number; y: number };
  /** Gradient endpoints (objectBoundingBox units) aligned with the light direction. */
  lightAxis: { x1: number; y1: number; x2: number; y2: number };
  body: {
    litColor: string;
    baseColor: string;
    shadeColor: string;
    alpha: number;
    tintColor: string;
    tintAlpha: number;
  };
  backdropFilter: string; // 'none' when there is nothing to sample
  backdrop: { enabled: boolean; blurPx: number; saturation: number; brightness: number };
  refraction: { scale: number; enabled: boolean };
  /** Perimeter glass meniscus ring: sharpens, saturates, and brightens the curved bezel. */
  lensRim: {
    enabled: boolean;
    blurPx: number;
    saturation: number;
    brightness: number;
    widthPx: number;
    causticAlpha: number;
  };
  innerShadow: { color: string; alpha: number; width: number; blur: number };
  specular: { cx: number; cy: number; rx: number; ry: number; color: string; alpha: number; sheenAlpha: number };
  edge: {
    color: string;
    litAlpha: number;
    falloffAlpha: number;
    farAlpha: number;
    innerGlowAlpha: number;
    innerGlowWidth: number;
  };
  dispersion: { enabled: boolean; alpha: number; offset: number };
  outerShadow: { color: string; alpha: number; blur: number; dx: number; dy: number };
  textColor: string;
  appearanceInfo: ResolvedGlassAppearance;
  foregroundTokens: SemanticForegroundTokens;
  foregroundCssVars: Record<string, string>;
  /** Spring tuning shared by geometry, deformation and material interpolation. */
  motion: { deformation: number; stiffnessScale: number };
}

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
const clamp = (n: number, lo: number, hi: number, fb: number) =>
  Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fb;

/**
 * Decides dark vs. light glass polarity for Notch & Dynamic Island.
 * Explicit `light` / `dark` Glass Material presets always win; on the Desktop Overlay,
 * the MacBook Notch stays dark obsidian unless `light` is chosen, while the floating
 * Dynamic Island follows sampled desktop luminance rather than Windows app theme.
 */
export function resolveIslandSurfacePolarity(opts: {
  variant?: string;
  tone: 'dark' | 'light' | 'adaptive';
  silhouette: 'notch' | 'dynamic_island';
  isDesktopOverlay: boolean;
  backdrop?: BackdropProbe | null;
  adaptiveBackdrop?: boolean;
}): 'dark' | 'light' {
  if (opts.variant === 'light') return 'light';
  if (opts.variant === 'dark') return 'dark';
  if (!opts.isDesktopOverlay) {
    return opts.tone === 'light' ? 'light' : 'dark';
  }
  if (opts.silhouette === 'notch') {
    return 'dark';
  }
  if (opts.adaptiveBackdrop && opts.backdrop) {
    return opts.backdrop.luminance > 0.54 ? 'light' : 'dark';
  }
  return 'dark';
}

export function lightDirectionFromAngle(deg: number): { x: number; y: number } {
  const rad = (clamp(deg, -180, 180, -35) * Math.PI) / 180;
  // 0deg = straight up (light above the surface), screen y grows downward.
  return { x: Math.sin(rad), y: -Math.cos(rad) };
}

export function normalizeIslandGlassSettings(
  raw?: Partial<IslandGlassMaterialSettings> | null
): IslandGlassMaterialSettings {
  const d = DEFAULT_ISLAND_GLASS_MATERIAL;
  const r = raw ?? {};
  return {
    thickness: clamp01(r.thickness ?? d.thickness),
    opacity: clamp01(r.opacity ?? d.opacity),
    blur: clamp(r.blur ?? d.blur, 0, 40, d.blur),
    refraction: clamp01(r.refraction ?? d.refraction),
    specular_intensity: clamp01(r.specular_intensity ?? d.specular_intensity),
    edge_lighting_intensity: clamp01(r.edge_lighting_intensity ?? d.edge_lighting_intensity),
    inner_shadow_intensity: clamp01(r.inner_shadow_intensity ?? d.inner_shadow_intensity),
    dispersion: clamp01(r.dispersion ?? d.dispersion),
    depth: clamp01(r.depth ?? d.depth),
    ambient_tint: clamp01(r.ambient_tint ?? d.ambient_tint),
    light_angle: clamp(r.light_angle ?? d.light_angle, -180, 180, d.light_angle),
    fluid_motion: clamp01(r.fluid_motion ?? d.fluid_motion),
    adaptive_backdrop: r.adaptive_backdrop ?? d.adaptive_backdrop,
    backdrop_lensing: r.backdrop_lensing ?? d.backdrop_lensing,
  };
}

/**
 * Modulates base Island glass settings with the selected Glass Material preset
 * (`ultra-thin`, `thin`, `regular`, `thick`, `dark`, `light`) so choosing presets visibly
 * changes translucency, frost blur, and lens thickness.
 */
export function applyVariantToGlassSettings(
  settings: IslandGlassMaterialSettings,
  variant?: string
): IslandGlassMaterialSettings {
  switch (variant) {
    case 'clear':
      return {
        ...settings,
        opacity: clamp01(settings.opacity * 0.36),
        thickness: clamp01(settings.thickness * 0.92),
        blur: clamp(settings.blur * 0.58, 0, 40, settings.blur),
        refraction: clamp01(settings.refraction * 1.24),
        specular_intensity: clamp01(settings.specular_intensity * 1.15),
        edge_lighting_intensity: clamp01(settings.edge_lighting_intensity * 1.16),
        dispersion: clamp01(settings.dispersion * 1.18),
      };
    case 'ultra-thin':
    case 'ultra_thin':
      return {
        ...settings,
        opacity: clamp01(settings.opacity * 0.55),
        thickness: clamp01(settings.thickness * 0.72),
        blur: clamp(settings.blur * 0.78, 0, 40, settings.blur),
        refraction: clamp01(settings.refraction * 1.15),
      };
    case 'thin':
      return {
        ...settings,
        opacity: clamp01(settings.opacity * 0.76),
        thickness: clamp01(settings.thickness * 0.86),
        blur: clamp(settings.blur * 0.9, 0, 40, settings.blur),
        refraction: clamp01(settings.refraction * 1.08),
      };
    case 'thick':
    case 'frosted':
      return {
        ...settings,
        opacity: clamp01(settings.opacity * 1.32 + 0.08),
        thickness: clamp01(settings.thickness * 1.2 + 0.1),
        blur: clamp(settings.blur * 1.3, 0, 40, settings.blur),
      };
    case 'tinted':
      return {
        ...settings,
        opacity: clamp01(settings.opacity * 0.96),
        blur: clamp(settings.blur * 1.05, 0, 40, settings.blur),
        refraction: clamp01(settings.refraction * 0.92),
        ambient_tint: clamp01(Math.max(settings.ambient_tint, 0.72)),
      };
    case 'dark':
      return {
        ...settings,
        opacity: clamp01(settings.opacity * 1.24 + 0.06),
        depth: clamp01(settings.depth * 1.12),
      };
    case 'light':
      return {
        ...settings,
        opacity: clamp01(settings.opacity * 0.9),
        specular_intensity: clamp01(settings.specular_intensity * 1.12),
        edge_lighting_intensity: clamp01(settings.edge_lighting_intensity * 1.1),
      };
    default:
      return settings;
  }
}

export function materialConfigFromSettings(
  settings: Partial<IslandGlassMaterialSettings> | null | undefined,
  ambientColor: string,
  variant?: string
): LiquidGlassMaterialConfig {
  const base = normalizeIslandGlassSettings(settings);
  const s = variant ? applyVariantToGlassSettings(base, variant) : base;
  return {
    thickness: s.thickness,
    opacity: s.opacity,
    blur: s.blur,
    refraction: s.refraction,
    specularIntensity: s.specular_intensity,
    edgeLightingIntensity: s.edge_lighting_intensity,
    innerShadowIntensity: s.inner_shadow_intensity,
    dispersion: s.dispersion,
    depth: s.depth,
    ambientColor: isValidHexColor(ambientColor) ? ambientColor : '#E4E4E7',
    ambientTint: s.ambient_tint,
    fluidMotion: s.fluid_motion,
    lightDirection: lightDirectionFromAngle(s.light_angle),
  };
}

/**
 * Projects the canonical `LiquidGlassMaterial` model into `LiquidGlassMaterialConfig` so the
 * SVG/CSS overlay optics path stays synchronized with the WebGL2 and CSS component backends.
 */
export function materialConfigFromUnified(
  rawMaterial: LiquidGlassMaterial,
  baseSettings?: Partial<IslandGlassMaterialSettings> | null,
  ambientOverride?: string | null
): LiquidGlassMaterialConfig {
  const m = validateLiquidGlassMaterial(rawMaterial);
  const base = normalizeIslandGlassSettings(baseSettings);
  const opacity = clamp(1 - m.transmission * 0.85, 0.06, 0.82, base.opacity);
  const blur = clamp(Math.round(m.diffusion * 36), 0, 40, base.blur);
  const color =
    ambientOverride && isValidHexColor(ambientOverride)
      ? ambientOverride
      : isValidHexColor(m.tint) &&
        m.tint !== '#FFFFFF' &&
        m.tint !== '#F8FAFC' &&
        m.tint !== '#FAFAFA'
      ? m.tint
      : '#E4E4E7';
  const ambientTint =
    m.family === 'tinted'
      ? clamp(Math.max(base.ambient_tint, m.tintStrength * 2.0), 0, 1, 0.56)
      : clamp(m.tintStrength * 1.6, 0, 1, base.ambient_tint);

  return {
    thickness: clamp(0.32 + m.depth * 0.62, 0, 1, base.thickness),
    opacity,
    blur,
    refraction: m.refraction,
    specularIntensity: m.specular,
    edgeLightingIntensity: clamp(0.35 + m.specular * 0.65, 0, 1, base.edge_lighting_intensity),
    innerShadowIntensity: clamp(0.12 + m.depth * 0.42, 0, 1, base.inner_shadow_intensity),
    dispersion: clamp(base.dispersion * (0.45 + m.refraction * 0.75), 0, 1, base.dispersion),
    depth: m.depth,
    ambientColor: color,
    ambientTint,
    fluidMotion: base.fluid_motion,
    lightDirection: lightDirectionFromAngle(base.light_angle),
  };
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number) {
  const k = clamp01(t);
  return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * k)) as [number, number, number];
}
const rgb = (c: [number, number, number]) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;

export function resolveLiquidGlassOptics(
  cfg: LiquidGlassMaterialConfig,
  env: OpticsEnvironment
): ResolvedLiquidGlassOptics {
  const quality = env.quality ?? 'high';
  const lowQ = quality === 'low';
  const isLight = env.isLightSurface;
  const hover = env.hovered ? 1 : 0;
  const press = env.pressed ? 1 : 0;
  const isNotch = env.silhouette === 'notch';
  const surfaceStyle = env.surfaceStyle ?? 'glass';
  const isMatte = surfaceStyle === 'matte';
  const isFrosted = surfaceStyle === 'frosted';
  const opticalProfile = env.opticalProfile;
  const edgeScale = env.edgeAlphaScale ?? 1;
  const specScale = env.specularAlphaScale ?? 1;

  const lx = cfg.lightDirection.x;
  const ly = cfg.lightDirection.y;
  const len = Math.hypot(lx, ly) || 1;
  const light = { x: lx / len, y: ly / len };

  const lum = env.backdrop ? clamp01(env.backdrop.luminance) : 0.22;
  const darkness = 1 - lum;
  // The material (body opacity, dimming) is resolved against a fixed reference backdrop, never
  // the measured one: otherwise the glass turned darker and more opaque as soon as a bright app
  // (browser, Explorer) was behind the island. The measured backdrop still shapes tint, rim light
  // and the label colours.
  const MATERIAL_REF_LUM = 0.22;

  const ambient = hexToRgbTuple(cfg.ambientColor);
  const backdropRgb = env.backdrop ? hexToRgbTuple(env.backdrop.color) : null;
  const hasAmbient = env.hasAmbientSource !== false;
  const neutralGlass: [number, number, number] = isLight ? [246, 246, 248] : [176, 178, 182];

  const envRgb = hasAmbient
    ? backdropRgb
      ? mixRgb(ambient, backdropRgb, 0.42)
      : ambient
    : backdropRgb
    ? mixRgb(backdropRgb, neutralGlass, 0.32)
    : neutralGlass;

  const canSee = Boolean(env.canSampleBackdrop) || Boolean(env.liveLens);
  const live = Boolean(env.liveLens);
  const hasSpatialOverlayBackdrop = !canSee && Boolean(env.backdrop?.paletteGrid?.length);
  const thick = cfg.thickness;

  let litRgb: [number, number, number];
  let baseRgb: [number, number, number];
  let shadeRgb: [number, number, number];
  if (isMatte) {
    const matteBase = env.solidColor ?? [0, 0, 0];
    baseRgb = matteBase;
    litRgb = mixRgb(matteBase, [24, 24, 28], 0.12);
    shadeRgb = matteBase;
  } else if (isFrosted && env.solidColor) {
    baseRgb = mixRgb(env.solidColor, envRgb, 0.08 * cfg.ambientTint);
    litRgb = mixRgb(baseRgb, [110, 112, 118], 0.16);
    shadeRgb = mixRgb(baseRgb, [10, 10, 12], 0.22);
  } else if (opticalProfile) {
    // Milky / opalescent Liquid Glass: warm luminous alabaster base with subtle wallpaper hue
    // pickup, pearlescent lit face, and soft layered depth (translucent glass, not opaque frost).
    baseRgb = mixRgb(opticalProfile.baseRgb, envRgb, (canSee ? 0.09 : 0.11) * cfg.ambientTint);
    litRgb = mixRgb(baseRgb, opticalProfile.pearlRgb ?? [255, 254, 250], 0.68);
    shadeRgb = mixRgb(baseRgb, opticalProfile.shadeRgb ?? [228, 226, 220], 0.34 + thick * 0.18);
  } else if (isLight) {
    const lightBase: [number, number, number] = canSee ? [248, 248, 250] : [242, 242, 245];
    baseRgb = mixRgb(lightBase, envRgb, (canSee ? 0.06 : 0.09) * cfg.ambientTint);
    litRgb = mixRgb(baseRgb, [255, 255, 255], canSee ? 0.72 : 0.6);
    shadeRgb = mixRgb(baseRgb, [206, 208, 212], 0.18 + thick * 0.3);
  } else {
    const lift = darkness * 0.08 + (canSee ? 0.1 : 0.08);
    baseRgb = mixRgb([18, 18, 21], [44, 45, 50], lift);
    baseRgb = mixRgb(baseRgb, envRgb, (canSee ? 0.07 : 0.1) * cfg.ambientTint);
    litRgb = mixRgb(baseRgb, [186, 188, 192], 0.18 + thick * 0.22);
    shadeRgb = mixRgb(baseRgb, [8, 8, 10], 0.24 + thick * 0.3);
  }

  // Apple Liquid Glass stays crystal-clear & light-transmissive rather than opaque paint.
  // Matte / Frosted island themes intentionally raise surface opacity for crisp contrast.
  const notchObsidianLift = isNotch && !isLight ? 0.14 : 0;
  let bodyAlpha: number;
  if (isMatte) {
    bodyAlpha = clamp(env.solidAlpha ?? 1.0, 0.85, 1.0, 1.0);
  } else if (isFrosted) {
    bodyAlpha = clamp((env.solidAlpha ?? 0.86) + press * 0.03, 0.7, 0.96, 0.86);
  } else if (opticalProfile) {
    // Milky opaline Liquid Glass: balanced translucency (42–72%) so diffused desktop shapes &
    // wallpaper hues remain recognizable underneath while preserving its milky-glass identity.
    const liveAdjust = live ? -0.04 : 0;
    const userOpacityDelta = (cfg.opacity - 0.34) * 0.34;
    bodyAlpha = clamp(
      opticalProfile.cssOpacity + liveAdjust + userOpacityDelta + press * 0.025 + hover * 0.015,
      0.42,
      0.72,
      opticalProfile.cssOpacity
    );
  } else {
    if (canSee) {
      bodyAlpha = isLight
        ? 0.06 + cfg.opacity * 0.28 + MATERIAL_REF_LUM * 0.04 + press * 0.03
        : 0.12 + cfg.opacity * 0.34 + MATERIAL_REF_LUM * 0.08 + notchObsidianLift + press * 0.03;
    } else if (hasSpatialOverlayBackdrop) {
      bodyAlpha = isLight
        ? 0.1 + cfg.opacity * 0.3 + MATERIAL_REF_LUM * 0.05 + press * 0.03
        : 0.18 + cfg.opacity * 0.36 + MATERIAL_REF_LUM * 0.08 + notchObsidianLift + press * 0.03;
    } else {
      bodyAlpha = isLight
        ? 0.18 + cfg.opacity * 0.38 + MATERIAL_REF_LUM * 0.06 + press * 0.03
        : 0.26 + cfg.opacity * 0.42 + MATERIAL_REF_LUM * 0.08 + notchObsidianLift + press * 0.03;
    }
    if (live) {
      // Liquid Glass transmits the scene; legibility comes from dimming the lensed backdrop
      // (see `brightness` below), not from paint. Even "thick"/"dark" settings stay see-through.
      bodyAlpha = isLight
        ? 0.05 + cfg.opacity * 0.12 + press * 0.03
        : 0.06 + cfg.opacity * 0.16 + notchObsidianLift * 0.6 + press * 0.03;
    }
    if (env.variant === 'clear') {
      bodyAlpha *= 0.68;
    }
    bodyAlpha = clamp(bodyAlpha, env.variant === 'clear' ? 0.04 : 0.06, 0.78, 0.28);
  }

  const edgeBoost = 1 + (isLight ? lum * 0.12 : darkness * 0.42) + hover * 0.22;
  const e = cfg.edgeLightingIntensity * edgeBoost * edgeScale;
  const s = cfg.specularIntensity * (1 + hover * 0.32 - press * 0.18) * specScale;

  // Highlights stay crisp white/silver (or soft pearlescent for opaline profiles); whisper of environment.
  const highlightBase: [number, number, number] = opticalProfile?.pearlRgb ?? [255, 255, 255];
  const highlightRgb = mixRgb(highlightBase, envRgb, (opticalProfile ? 0.025 : 0.04) * cfg.ambientTint);

  // Live lens: a light frost so shapes and colours of the scene stay recognisable (Apple's
  // "regular" glass), and a luminance-aware dim under dark glass so white text stays legible.
  const blurPx = isMatte
    ? 0
    : opticalProfile
    ? Math.round(
        clamp(
          opticalProfile.cssBlurPx + (cfg.blur - 18) * 0.45,
          10,
          32,
          opticalProfile.cssBlurPx
        ) * (lowQ ? 0.65 : 1)
      )
    : live
    ? Math.round(clamp(cfg.blur * 0.42, 3, 12, 7) * (lowQ ? 0.6 : 1))
    : Math.round(cfg.blur * (lowQ ? 0.5 : 1));
  const saturation = opticalProfile
    ? Math.round(124 + thick * 18)
    : live
    ? Math.round(118 + thick * 20)
    : Math.round(124 + thick * 24);
  const brightness = opticalProfile
    ? Number((1.07 + hover * 0.02).toFixed(2))
    : live
    ? Number((isLight ? 1.05 + (1 - MATERIAL_REF_LUM) * 0.03 : 0.98 - MATERIAL_REF_LUM * 0.3).toFixed(2))
    : Number((isLight ? 1.07 : 1.02).toFixed(2));
  const backdropEnabled = !isMatte && canSee && blurPx > 0;
  const backdropFilter = backdropEnabled
    ? `blur(${blurPx}px) saturate(${saturation}%) brightness(${brightness.toFixed(2)})`
    : 'none';

  const lensRimEnabled =
    !isMatte && !lowQ && cfg.refraction > 0.03 && (canSee || hasSpatialOverlayBackdrop);

  const fgBundle = resolveGlassAppearance({
    material: env.variant,
    surfaceStyle,
    explicitSurfaceMode: isLight ? 'light' : 'dark',
    backgroundLuminance: env.backdrop ? lum : isLight ? 0.82 : 0.18,
    backgroundColor: env.backdrop?.color ?? null,
    surfaceColor: rgb(baseRgb),
    surfaceAlpha: bodyAlpha,
    veilColor: opticalProfile ? rgb(opticalProfile.baseRgb) : isLight ? '#FAFAFB' : '#0B0B0D',
    // The dimming the live path actually applies (constant, see `brightness`).
    veilAlpha: opticalProfile
      ? live
        ? opticalProfile.webglVeilBase
        : 0
      : live
      ? isLight
        ? 0.14
        : Number((MATERIAL_REF_LUM * 0.3).toFixed(3))
      : 0,
    hovered: env.hovered,
    active: env.pressed,
    previousScheme: env.previousForegroundScheme,
  });

  return {
    light,
    lightAxis: {
      x1: 0.5 + light.x * 0.5,
      y1: 0.5 + light.y * 0.5,
      x2: 0.5 - light.x * 0.5,
      y2: 0.5 - light.y * 0.5,
    },
    body: {
      litColor: rgb(litRgb),
      baseColor: rgb(baseRgb),
      shadeColor: rgb(shadeRgb),
      alpha: bodyAlpha,
      tintColor: rgb(mixRgb(envRgb, [255, 255, 255], isLight ? 0.42 : 0.1)),
      tintAlpha: isMatte
        ? 0
        : hasAmbient
        ? clamp(cfg.ambientTint * (isLight ? 0.14 : canSee ? 0.18 : 0.22), 0, 0.28, 0.1)
        : backdropRgb
        ? clamp(cfg.ambientTint * (isLight ? 0.1 : 0.14), 0, 0.14, 0.06)
        : clamp(cfg.ambientTint * 0.1, 0, 0.04, 0.02),
    },
    backdropFilter,
    backdrop: {
      enabled: backdropEnabled,
      blurPx,
      saturation,
      brightness,
    },
    refraction: {
      enabled: !isMatte && !lowQ && cfg.refraction > 0.03,
      // The live lens bends real content, so it gets the full-strength rim refraction.
      scale: isMatte
        ? 0
        : Math.round(
            cfg.refraction *
              (10 + thick * 16) *
              (live ? 1.7 : 1) *
              (opticalProfile?.refractionScale ?? 1) *
              (1 + press * 0.15)
          ),
    },
    lensRim: {
      enabled: lensRimEnabled,
      blurPx: Math.max(2, Math.round(blurPx * (opticalProfile ? 0.26 : 0.24))),
      // Gentle bezel saturation boost keeps refraction lively without neon cyan artifacts.
      saturation: Math.min(180, saturation + (opticalProfile ? 14 : live ? 12 : 20)),
      brightness: Number((brightness + (opticalProfile ? 0.05 : live ? 0.04 : 0.07)).toFixed(2)),
      widthPx: Number((7 + thick * 7 + cfg.refraction * 4).toFixed(1)),
      causticAlpha: clamp(
        cfg.refraction * (0.28 + hover * 0.14) * (opticalProfile ? (opticalProfile.refractionScale ?? 1) * 1.15 : 1),
        0,
        0.58,
        0.22
      ),
    },
    innerShadow: {
      color: opticalProfile ? 'rgb(52, 54, 62)' : isLight ? 'rgb(36, 38, 42)' : 'rgb(8, 8, 10)',
      alpha: isMatte
        ? 0
        : opticalProfile
        ? clamp(cfg.innerShadowIntensity * 0.11, 0, 0.16, 0.08)
        : clamp(cfg.innerShadowIntensity * (isLight ? 0.14 : 0.34), 0, 0.55, 0.16),
      width: 4 + thick * 8,
      blur: lowQ || isMatte ? 0 : 2.5 + thick * 3.5,
    },
    specular: {
      cx: 0.5 + light.x * 0.3,
      cy: 0.5 + light.y * 0.55,
      rx: 0.44 + thick * 0.12,
      ry: 0.38,
      color: rgb(highlightRgb),
      alpha: isMatte ? 0.03 : clamp(s * (opticalProfile ? 0.68 : isLight ? 0.62 : 0.32), 0, 0.78, 0.24),
      sheenAlpha: isMatte ? 0 : clamp(s * (opticalProfile ? 0.42 : isLight ? 0.36 : 0.18), 0, 0.52, 0.14),
    },
    edge: {
      color: rgb(highlightRgb),
      litAlpha: clamp(e * (isLight ? 0.98 : 0.88), 0, 1, 0.72),
      falloffAlpha: clamp(e * (opticalProfile ? 0.40 : isLight ? 0.34 : 0.24), 0, 0.55, 0.22),
      // Strong opposite-corner Fresnel bounce characteristic of Apple Liquid Glass.
      farAlpha: clamp(e * (opticalProfile ? 0.76 : isLight ? 0.68 : 0.56), 0, 0.90, 0.42),
      innerGlowAlpha: lowQ || isMatte ? 0 : clamp(e * (opticalProfile ? 0.58 : isLight ? 0.52 : 0.34), 0, 0.68, 0.24),
      innerGlowWidth: 3.5 + thick * 5.5,
    },
    dispersion: {
      enabled: !isMatte && !lowQ && cfg.dispersion > 0.03,
      alpha: clamp(cfg.dispersion * e * 0.52, 0, 0.48, 0.16),
      offset: 0.75 + cfg.dispersion * 1.35,
    },
    outerShadow: opticalProfile?.outerShadow
      ? {
          color: opticalProfile.outerShadow.color,
          alpha: clamp(opticalProfile.outerShadow.alpha + hover * 0.02, 0, 0.35, 0.14),
          blur: opticalProfile.outerShadow.blur,
          dx: opticalProfile.outerShadow.dx,
          dy: opticalProfile.outerShadow.dy,
        }
      : {
          color: isLight ? 'rgb(15, 23, 42)' : 'rgb(0, 0, 0)',
          alpha: 0,
          blur: 0,
          dx: 0,
          dy: 0,
        },
    textColor: fgBundle.tokens.primary,
    appearanceInfo: fgBundle.appearanceInfo,
    foregroundTokens: fgBundle.tokens,
    foregroundCssVars: fgBundle.cssVars,
    motion: {
      deformation: cfg.fluidMotion,
      stiffnessScale: 0.85 + (1 - cfg.fluidMotion) * 0.3,
    },
  };
}

/** Rounded-rectangle (pill when r >= h/2) path used by the Dynamic Island silhouette. */
export function buildIslandPath(w: number, h: number, r: number): string {
  const W = Math.max(2, w);
  const H = Math.max(2, h);
  const R = Math.max(0.5, Math.min(r, H / 2, W / 2));
  // Cubic corners with 0.5523 handle approximate circles; continuous with straight runs.
  const k = R * 0.4477; // = R - R*0.5523
  const f = (n: number) => n.toFixed(2);
  return [
    `M ${f(R)} 0`,
    `L ${f(W - R)} 0`,
    `C ${f(W - k)} 0 ${f(W)} ${f(k)} ${f(W)} ${f(R)}`,
    `L ${f(W)} ${f(H - R)}`,
    `C ${f(W)} ${f(H - k)} ${f(W - k)} ${f(H)} ${f(W - R)} ${f(H)}`,
    `L ${f(R)} ${f(H)}`,
    `C ${f(k)} ${f(H)} 0 ${f(H - k)} 0 ${f(H - R)}`,
    `L 0 ${f(R)}`,
    `C 0 ${f(k)} ${f(k)} 0 ${f(R)} 0`,
    'Z',
  ].join(' ');
}

/**
 * Convex squircle bezel slope derived from y(u) = (1 - u^4)^(1/4):
 * flat through the inner text window (0..45%), accelerating cleanly into the curved lens meniscus.
 */
export function squircleBezelSlope(edgeDistPx: number, bandPx: number): number {
  const u = clamp01(1 - edgeDistPx / Math.max(1e-4, bandPx));
  if (u <= 0) return 0;
  const raw = (u * u * u) / Math.pow(Math.max(0.2, 1 - 0.55 * u * u * u * u), 0.75);
  return clamp01(raw / 1.81986);
}

/**
 * Builds a refraction displacement map (data URL) for a rounded silhouette: R/G channels
 * encode the surface normal of a convex squircle glass lens, strongest near the curved edge
 * and flat (0x80 = no displacement) in the center. Generated once per target size, never per frame.
 */
export function buildRefractionMap(w: number, h: number, r: number, thickness: number): string | null {
  if (typeof document === 'undefined') return null;
  const scale = 0.5;
  const W = Math.max(8, Math.round(w * scale));
  const H = Math.max(8, Math.round(h * scale));
  const R = Math.max(1, Math.min(r * scale, H / 2, W / 2));
  const band = Math.max(4, Math.min(H / 2, (10 + thickness * 18) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  // CPU-backed canvas: the map is filled pixel by pixel and read back once (toDataURL).
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const img = ctx.createImageData(W, H);
  const hx = W / 2 - R;
  const hy = H / 2 - R;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const px = x + 0.5 - W / 2;
      const py = y + 0.5 - H / 2;
      // Signed distance to rounded rect (negative inside).
      const qx = Math.abs(px) - hx;
      const qy = Math.abs(py) - hy;
      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      const dist = Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - R;
      const inside = -dist; // 0 at edge, grows inward
      const strength = squircleBezelSlope(inside, band);
      // Outward normal of the nearest edge.
      let nx: number;
      let ny: number;
      if (qx > 0 && qy > 0) {
        const l = Math.hypot(ox, oy) || 1;
        nx = (Math.sign(px) * ox) / l;
        ny = (Math.sign(py) * oy) / l;
      } else if (qx > qy) {
        nx = Math.sign(px);
        ny = 0;
      } else {
        nx = 0;
        ny = Math.sign(py);
      }
      const i = (y * W + x) * 4;
      // Convex lens pulls the background inward at the rim (sample from the inside).
      img.data[i] = Math.round(128 - nx * strength * 127);
      img.data[i + 1] = Math.round(128 - ny * strength * 127);
      img.data[i + 2] = 128;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}
