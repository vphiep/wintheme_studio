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

import { hexToRgbTuple, isValidHexColor } from './LiquidGlassEngine.ts';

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
}

export const DEFAULT_ISLAND_GLASS_MATERIAL: IslandGlassMaterialSettings = {
  thickness: 0.6,
  opacity: 0.78,
  blur: 18,
  refraction: 0.45,
  specular_intensity: 0.6,
  edge_lighting_intensity: 0.65,
  inner_shadow_intensity: 0.5,
  dispersion: 0.25,
  depth: 0.6,
  ambient_tint: 0.45,
  light_angle: -35,
  fluid_motion: 0.6,
  adaptive_backdrop: true,
};

export interface BackdropProbe {
  luminance: number; // 0..1
  color: string; // #RRGGBB
  contrast: number; // 0..1
}

export interface OpticsEnvironment {
  isLightSurface: boolean;
  backdrop?: BackdropProbe | null;
  hovered?: boolean;
  pressed?: boolean;
  /** True when Chromium can actually see content behind the surface (in-app preview). */
  canSampleBackdrop?: boolean;
  /** True when active media artwork or Lighting Studio drives ambient tint; false = neutral/backdrop-only. */
  hasAmbientSource?: boolean;
  quality?: 'low' | 'balanced' | 'high' | 'ultra';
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
    return opts.backdrop.luminance > 0.64 ? 'light' : 'dark';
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
  };
}

export function materialConfigFromSettings(
  settings: Partial<IslandGlassMaterialSettings> | null | undefined,
  ambientColor: string
): LiquidGlassMaterialConfig {
  const s = normalizeIslandGlassSettings(settings);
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
    ambientColor: isValidHexColor(ambientColor) ? ambientColor : '#38BDF8',
    ambientTint: s.ambient_tint,
    fluidMotion: s.fluid_motion,
    lightDirection: lightDirectionFromAngle(s.light_angle),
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

  const lx = cfg.lightDirection.x;
  const ly = cfg.lightDirection.y;
  const len = Math.hypot(lx, ly) || 1;
  const light = { x: lx / len, y: ly / len };

  // Backdrop-aware adaptation: bright desktops need more body (readability, no wash-out),
  // dark desktops need a brighter rim + lifted body so the glass doesn't vanish into black.
  const lum = env.backdrop ? clamp01(env.backdrop.luminance) : 0.22;
  const darkness = 1 - lum;

  const ambient = hexToRgbTuple(cfg.ambientColor);
  const backdropRgb = env.backdrop ? hexToRgbTuple(env.backdrop.color) : null;
  const hasAmbient = env.hasAmbientSource !== false;
  const neutralGlass: [number, number, number] = isLight ? [232, 238, 246] : [148, 163, 184];
  // Active media/studio drives ambient color; idle glass follows real desktop backdrop or stays neutral obsidian.
  const envRgb = hasAmbient
    ? backdropRgb
      ? mixRgb(ambient, backdropRgb, 0.35)
      : ambient
    : backdropRgb
    ? mixRgb(backdropRgb, neutralGlass, 0.2)
    : neutralGlass;

  const canSee = Boolean(env.canSampleBackdrop);
  const thick = cfg.thickness;
  let litRgb: [number, number, number];
  let baseRgb: [number, number, number];
  let shadeRgb: [number, number, number];
  if (isLight) {
    const lightBase: [number, number, number] = canSee ? [236, 241, 248] : [226, 233, 243];
    baseRgb = mixRgb(lightBase, envRgb, (canSee ? 0.1 : 0.14) * cfg.ambientTint);
    litRgb = mixRgb(baseRgb, [255, 255, 255], canSee ? 0.55 : 0.42);
    shadeRgb = mixRgb(baseRgb, [168, 182, 202], 0.25 + thick * 0.5);
  } else {
    const lift = darkness * 0.06; // keep silhouette legible on pure black
    baseRgb = mixRgb([10, 12, 18], [40, 46, 60], lift + (canSee ? 0.08 : 0.06));
    baseRgb = mixRgb(baseRgb, envRgb, (canSee ? 0.09 : 0.13) * cfg.ambientTint);
    litRgb = mixRgb(baseRgb, [126, 142, 168], 0.13 + thick * 0.24);
    shadeRgb = mixRgb(baseRgb, [0, 0, 0], 0.35 + thick * 0.45);
  }

  // Transparent WebView2 overlays lack CSS backdrop-filter blur, so compensate slightly
  // on dark glass density & tint absorption so unblurred desktop pixels don't wash out depth.
  const overlayBodyBoost = !canSee && !isLight ? 0.08 : 0;
  const bodyAlpha = clamp(
    cfg.opacity * (isLight ? 0.9 + lum * 0.1 : 0.88 + lum * 0.22) + overlayBodyBoost + press * 0.03,
    0.25,
    0.96,
    0.8
  );

  const edgeBoost = 1 + (isLight ? lum * 0.1 : darkness * 0.45) + hover * 0.25;
  const e = cfg.edgeLightingIntensity * edgeBoost;
  const s = cfg.specularIntensity * (1 + hover * 0.35 - press * 0.2) * (!canSee && isLight ? 0.8 : 1);

  // Highlights stay near-neutral; they only pick up a whisper of the environment.
  const highlightRgb = mixRgb([255, 255, 255], envRgb, 0.12 * cfg.ambientTint);

  const blurPx = Math.round(cfg.blur * (lowQ ? 0.5 : 1));
  const saturation = Math.round(150 + thick * 40);
  const brightness = Number((isLight ? 1.06 : 0.92).toFixed(2));
  const backdropEnabled = canSee && blurPx > 0;
  const backdropFilter = backdropEnabled
    ? `blur(${blurPx}px) saturate(${saturation}%) brightness(${brightness.toFixed(2)})`
    : 'none';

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
      tintColor: rgb(mixRgb(envRgb, [255, 255, 255], isLight ? 0.35 : 0)),
      tintAlpha: hasAmbient
        ? clamp(cfg.ambientTint * (isLight ? 0.16 : canSee ? 0.22 : 0.28), 0, 0.34, 0.12)
        : backdropRgb
        ? clamp(cfg.ambientTint * (isLight ? 0.12 : 0.18), 0, 0.16, 0.06)
        : clamp(cfg.ambientTint * 0.12, 0, 0.06, 0.03),
    },
    backdropFilter,
    backdrop: {
      enabled: backdropEnabled,
      blurPx,
      saturation,
      brightness,
    },
    refraction: {
      enabled: !lowQ && cfg.refraction > 0.03,
      scale: Math.round(cfg.refraction * (6 + thick * 10)),
    },
    innerShadow: {
      color: isLight ? 'rgb(30, 41, 59)' : 'rgb(0, 0, 0)',
      alpha: clamp(cfg.innerShadowIntensity * (isLight ? 0.22 : 0.7), 0, 0.85, 0.3),
      width: 6 + thick * 12,
      blur: lowQ ? 0 : 3 + thick * 4,
    },
    specular: {
      cx: 0.5 + light.x * 0.3,
      cy: 0.5 + light.y * 0.55,
      rx: 0.42 + thick * 0.1,
      ry: 0.36,
      color: rgb(highlightRgb),
      alpha: clamp(s * (isLight ? 0.55 : 0.2), 0, 0.6, 0.14),
      sheenAlpha: clamp(s * (isLight ? 0.3 : 0.08), 0, 0.4, 0.06),
    },
    edge: {
      color: rgb(highlightRgb),
      litAlpha: clamp(e * (isLight ? 0.95 : 0.72), 0, 1, 0.5),
      falloffAlpha: clamp(e * (isLight ? 0.3 : 0.08), 0, 0.5, 0.06),
      // Fresnel / internal reflection catches a fainter highlight on the far edge.
      farAlpha: clamp(e * (isLight ? 0.5 : 0.28), 0, 0.7, 0.18),
      innerGlowAlpha: lowQ ? 0 : clamp(e * (isLight ? 0.45 : 0.22), 0, 0.5, 0.12),
      innerGlowWidth: 3 + thick * 5,
    },
    dispersion: {
      enabled: !lowQ && cfg.dispersion > 0.03,
      alpha: clamp(cfg.dispersion * e * 0.45, 0, 0.35, 0.08),
      offset: 0.5 + cfg.dispersion * 0.9,
    },
    outerShadow: {
      color: isLight ? 'rgb(15, 23, 42)' : 'rgb(0, 0, 0)',
      alpha: clamp((isLight ? 0.16 : 0.42) * (0.5 + cfg.depth * 0.7) * (1 + hover * 0.15), 0, 0.7, 0.3),
      blur: Math.round(8 + cfg.depth * 14 + hover * 2),
      dx: Math.round(-light.x * (2 + cfg.depth * 4)),
      dy: Math.round(6 + cfg.depth * 10 + hover * 2 - press * 3),
    },
    textColor: isLight ? '#0F172A' : '#F8FAFC',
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
 * Builds a refraction displacement map (data URL) for a rounded silhouette: R/G channels
 * encode the surface normal of a convex glass lens, strongest near the curved edge and
 * flat (0x80 = no displacement) in the center. Generated once per target size, never per frame.
 */
export function buildRefractionMap(w: number, h: number, r: number, thickness: number): string | null {
  if (typeof document === 'undefined') return null;
  const scale = 0.5;
  const W = Math.max(8, Math.round(w * scale));
  const H = Math.max(8, Math.round(h * scale));
  const R = Math.max(1, Math.min(r * scale, H / 2, W / 2));
  const band = Math.max(3, Math.min(H / 2, (8 + thickness * 14) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  // CPU-backed canvas: the map is filled pixel by pixel and read back once (toDataURL). The
  // default GPU canvas made this call wait synchronously for the GPU channel on the overlay's
  // main thread (~300 ms on a cold start, plus an ~80 ms GPU readback).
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
      const t = clamp01(1 - inside / band); // 1 at edge -> 0 at band end
      const strength = t * t * (3 - 2 * t); // smoothstep: restrained center, strong rim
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
