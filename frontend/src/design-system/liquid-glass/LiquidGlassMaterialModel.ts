/**
 * LiquidGlassMaterialModel — the single canonical optical material contract for WinTheme Studio.
 *
 * Every rendering backend (WebGL2 `liquidGlassLens`, SVG/CSS overlay optics `LiquidGlassOptics`,
 * and component CSS surfaces `LiquidGlassEngine`) consumes this ONE material model.
 *
 * Four foundational material families express distinct physical glass behaviors using the same
 * optical parameters rather than separate ad-hoc blur implementations:
 * - `clear`   — High transmission, minimal diffusion, subtle rim refraction, delicate highlights.
 * - `regular` — Balanced transmission & diffusion, moderate optical depth, controlled highlights.
 * - `frosted` — Stronger diffusion & wide-area scatter, softer edges, calm controlled translucency.
 * - `tinted`  — Controlled chromatic tint contribution with preserved transparency & contrast.
 *
 * Core invariant: `environmentAdaptation` is OFF by default so the glass preserves its visual
 * identity across light and dark apps; Adaptive Typography adapts independently.
 */

export type GlassMaterialFamily = 'clear' | 'regular' | 'frosted' | 'tinted';

export const GLASS_MATERIAL_FAMILIES: readonly GlassMaterialFamily[] = [
  'clear',
  'regular',
  'frosted',
  'tinted',
] as const;

export interface LiquidGlassEnvironmentAdaptation {
  /** Whether the material's own dimming/lifting veil reacts to backdrop brightness (default false). */
  enabled: boolean;
  /** 0..1 strength when enabled (0 = strictly invariant material across all backdrops). */
  intensity: number;
}

export interface LiquidGlassMaterial {
  /** Stable identifier (e.g. `'clear'`, `'regular'`, `'frosted'`, `'tinted'`, or custom id). */
  id: string;
  /** Foundational material family governing optical character. */
  family: GlassMaterialFamily;

  /** 0..1 — Background light passed through the glass (higher = clearer, lower = denser). */
  transmission: number;
  /** 0..1 — Optical bezel refraction / edge distortion strength. */
  refraction: number;
  /** 0..1 — Frosting & wide-area light diffusion strength. */
  diffusion: number;
  /** 0..1 — Specular reflection and edge highlight intensity. */
  specular: number;
  /** #RRGGBB — Material color tint (neutral white/slate or chromatic for `tinted`). */
  tint: string;
  /** 0..1 — Controlled tint contribution (bounded so glass never becomes opaque paint). */
  tintStrength: number;
  /** 0..1 — Perceived optical depth (bevel thickness, inner shadow, rim light, subtle elevation). */
  depth: number;

  /** Optional brightness-driven material veil adaptation (independent of Adaptive Typography). */
  environmentAdaptation: LiquidGlassEnvironmentAdaptation;
}

export type PartialLiquidGlassMaterial = Partial<
  Omit<LiquidGlassMaterial, 'environmentAdaptation'>
> & {
  environmentAdaptation?: Partial<LiquidGlassEnvironmentAdaptation>;
};

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export function isValidHexColor(hex: unknown): hex is string {
  return typeof hex === 'string' && HEX_COLOR_RE.test(hex);
}

export const isValidMaterialHex = isValidHexColor;

export function hexToRgbTuple(hex: string): [number, number, number] {
  if (!isValidHexColor(hex)) return [255, 255, 255];
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return [r, g, b];
}

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * Four foundational Liquid Glass material families — all configurations of the same engine.
 * Calibrated for luminous clarity on both WebGL2 and CSS fallback without dark cloudy surfaces.
 */
export const MATERIAL_FAMILY_PRESETS: Record<GlassMaterialFamily, LiquidGlassMaterial> = {
  clear: {
    id: 'clear',
    family: 'clear',
    transmission: 0.92,
    refraction: 0.78,
    diffusion: 0.12,
    specular: 0.84,
    tint: '#FFFFFF',
    tintStrength: 0.03,
    depth: 0.48,
    environmentAdaptation: { enabled: false, intensity: 0 },
  },
  regular: {
    id: 'regular',
    family: 'regular',
    transmission: 0.78,
    refraction: 0.62,
    diffusion: 0.36,
    specular: 0.76,
    tint: '#FFFFFF',
    tintStrength: 0.07,
    depth: 0.62,
    environmentAdaptation: { enabled: false, intensity: 0 },
  },
  frosted: {
    id: 'frosted',
    family: 'frosted',
    transmission: 0.56,
    refraction: 0.3,
    diffusion: 0.78,
    specular: 0.54,
    tint: '#FAFAFA',
    tintStrength: 0.12,
    depth: 0.74,
    environmentAdaptation: { enabled: false, intensity: 0 },
  },
  tinted: {
    id: 'tinted',
    family: 'tinted',
    transmission: 0.74,
    refraction: 0.56,
    diffusion: 0.42,
    specular: 0.74,
    tint: '#60A5FA',
    tintStrength: 0.24,
    depth: 0.64,
    environmentAdaptation: { enabled: false, intensity: 0 },
  },
};

export const MATERIAL_FAMILY_META: Record<
  GlassMaterialFamily,
  { label: string; shortLabel: string; summary: string; recommendedFor: string }
> = {
  clear: {
    label: 'Clear Glass',
    shortLabel: 'Clear',
    summary: 'High transmission, minimal diffusion, subtle rim refraction, delicate highlights.',
    recommendedFor: 'Compact Dynamic Island, floating pills, minimal controls',
  },
  regular: {
    label: 'Regular Glass',
    shortLabel: 'Regular',
    summary: 'Balanced transmission and diffusion with moderate optical depth and crisp readability.',
    recommendedFor: 'Expanded Dynamic Island, Control Center, docks, popovers',
  },
  frosted: {
    label: 'Frosted Glass',
    shortLabel: 'Frosted',
    summary: 'Stronger wide-area diffusion, reduced background detail, calm controlled translucency.',
    recommendedFor: 'Large panels, Settings surfaces, information-dense interfaces',
  },
  tinted: {
    label: 'Tinted Glass',
    shortLabel: 'Tinted',
    summary: 'Controlled chromatic tint with preserved transparency and environment-aware contrast.',
    recommendedFor: 'Themed surfaces, Media experiences, Lighting Studio',
  },
};

/**
 * Normalizes any family id, legacy GlassMaterialVariant, or surfaceStyle into one of the
 * four canonical foundational families.
 */
export function normalizeMaterialFamily(
  variantOrFamily?: string | null,
  surfaceStyle?: string | null
): GlassMaterialFamily {
  if (surfaceStyle === 'frosted') return 'frosted';
  switch ((variantOrFamily ?? '').toLowerCase()) {
    case 'clear':
    case 'ultra-thin':
    case 'ultra_thin':
    case 'thin':
    case 'dark':
    case 'light':
      return 'clear';
    case 'frosted':
    case 'thick':
    case 'frosted-slate':
      return 'frosted';
    case 'tinted':
    case 'aurora-prism':
      return 'tinted';
    case 'regular':
    case 'adaptive':
    default:
      return 'regular';
  }
}

/**
 * Validates and clamps any partial material input against its family preset defaults.
 * Prevents NaN, out-of-range optical values, invalid hex strings, or opaque paint overrides.
 */
export function validateLiquidGlassMaterial(
  raw?: PartialLiquidGlassMaterial | null,
  fallback?: LiquidGlassMaterial
): LiquidGlassMaterial {
  const family: GlassMaterialFamily =
    raw?.family && raw.family in MATERIAL_FAMILY_PRESETS
      ? raw.family
      : fallback?.family ?? 'regular';
  const base = fallback ?? MATERIAL_FAMILY_PRESETS[family];
  const adaptRaw = raw?.environmentAdaptation;
  const adaptEnabled =
    typeof adaptRaw?.enabled === 'boolean' ? adaptRaw.enabled : base.environmentAdaptation.enabled;
  const adaptIntensity = clamp(
    adaptRaw?.intensity ?? base.environmentAdaptation.intensity,
    0,
    1,
    base.environmentAdaptation.intensity
  );

  return {
    id: typeof raw?.id === 'string' && raw.id.trim().length > 0 ? raw.id.trim() : base.id,
    family,
    transmission: clamp(raw?.transmission ?? base.transmission, 0.08, 1, base.transmission),
    refraction: clamp(raw?.refraction ?? base.refraction, 0, 1, base.refraction),
    diffusion: clamp(raw?.diffusion ?? base.diffusion, 0, 1, base.diffusion),
    specular: clamp(raw?.specular ?? base.specular, 0, 1, base.specular),
    tint: isValidMaterialHex(raw?.tint) ? raw.tint.toUpperCase() : base.tint,
    // Keep tint bounded so Tinted Glass never turns into an opaque painted background.
    tintStrength: clamp(raw?.tintStrength ?? base.tintStrength, 0, 0.65, base.tintStrength),
    depth: clamp(raw?.depth ?? base.depth, 0, 1, base.depth),
    environmentAdaptation: {
      enabled: adaptEnabled,
      intensity: adaptEnabled ? adaptIntensity : 0,
    },
  };
}

/**
 * Returns a fresh validated material preset for the given family, optionally patched with
 * partial overrides.
 */
export function createGlassMaterial(
  family: GlassMaterialFamily,
  overrides?: PartialLiquidGlassMaterial | null
): LiquidGlassMaterial {
  const base = MATERIAL_FAMILY_PRESETS[family];
  if (!overrides) {
    return {
      ...base,
      environmentAdaptation: { ...base.environmentAdaptation },
    };
  }
  return validateLiquidGlassMaterial(
    {
      ...overrides,
      family: overrides.family ?? family,
    },
    base
  );
}
