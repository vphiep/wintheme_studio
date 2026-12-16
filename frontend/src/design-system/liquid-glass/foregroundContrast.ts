/**
 * foregroundContrast — centralized WCAG contrast calculation, effective glass surface
 * appearance estimation, and semantic foreground token generator.
 *
 * Designed as ONE single source of truth shared across:
 * - LiquidGlassEngine (`LiquidGlassEngine.resolve()`)
 * - LiquidGlassOptics (`resolveLiquidGlassOptics()`)
 * - liquidGlassLens (`resolveLensParams()` & Glass Test Lab)
 * - CSS Custom Properties (`--foreground-*`, `--glass-foreground-*`, `--glass-surface-*`)
 */

export type GlassMaterialCategory = 'clear' | 'regular' | 'frosted' | 'tinted';
export type ForegroundScheme = 'light-content' | 'dark-content';
export type ContrastMode = 'normal' | 'high';
export type RgbTuple = [number, number, number];

export interface ResolvedGlassAppearance {
  material: GlassMaterialCategory;
  appearance: 'light' | 'dark';
  effectiveLuminance: number;
  foregroundScheme: ForegroundScheme;
  contrastMode: ContrastMode;
  primaryContrast: number;
  secondaryContrast: number;
}

export interface SemanticForegroundTokens {
  primary: string;
  secondary: string;
  tertiary: string;
  interactive: string;
  interactiveHover: string;
  interactiveActive: string;
  muted: string;
  placeholder: string;
  disabled: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
  icon: string;
  iconMuted: string;
  glassPrimary: string;
  glassSecondary: string;
  glassTertiary: string;
  glassMuted: string;
  surfaceSubtle: string;
  surfaceHover: string;
  surfaceActive: string;
  borderSubtle: string;
  borderStrong: string;
  trackBg: string;
  scrimBg: string;
}

export interface ResolveGlassAppearanceInput {
  material?: string;
  surfaceStyle?: 'glass' | 'matte' | 'frosted';
  appAppearance?: 'light' | 'dark';
  explicitSurfaceMode?: 'light' | 'dark' | 'adaptive';
  backgroundLuminance?: number;
  backgroundColor?: string | null;
  backgroundSaturation?: number;
  surfaceColor?: string | null;
  surfaceAlpha?: number;
  veilColor?: string | null;
  veilAlpha?: number;
  highContrast?: boolean;
  hovered?: boolean;
  active?: boolean;
  /**
   * The scheme shown right now. With it the decision has hysteresis: the other ink must be
   * clearly better (SCHEME_HYSTERESIS) to switch, so a backdrop near the boundary (a mid-grey
   * title bar, a video behind the island) does not flip the labels back and forth.
   */
  previousScheme?: ForegroundScheme;
}

/** How much more contrast the other ink needs before the scheme switches. */
export const SCHEME_HYSTERESIS = 1.3;

export interface ResolvedGlassForegroundBundle {
  appearanceInfo: ResolvedGlassAppearance;
  tokens: SemanticForegroundTokens;
  cssVars: Record<string, string>;
  effectiveSurfaceHex: string;
}

const LIGHT_PRIMARY_RGB: RgbTuple = [248, 250, 252]; // #F8FAFC — crisp off-white, avoids harsh glow
const LIGHT_HIGH_RGB: RgbTuple = [255, 255, 255];
const DARK_PRIMARY_RGB: RgbTuple = [15, 23, 42]; // #0F172A — deep graphite ink, avoids stark black
const DARK_HIGH_RGB: RgbTuple = [9, 13, 22];

const CACHE = new Map<string, ResolvedGlassForegroundBundle>();
const MAX_CACHE = 160;

function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

export function parseColorRgb(color: string | null | undefined, fallback: RgbTuple = [15, 23, 42]): RgbTuple {
  if (!color || typeof color !== 'string') return fallback;
  const s = color.trim();
  const hex6 = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(s);
  if (hex6) {
    const h = hex6[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const hex3 = /^#([0-9a-fA-F]{3})$/.exec(s);
  if (hex3) {
    const h = hex3[1];
    return [
      parseInt(h[0] + h[0], 16),
      parseInt(h[1] + h[1], 16),
      parseInt(h[2] + h[2], 16),
    ];
  }
  const rgbMatch = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/i.exec(s);
  if (rgbMatch) {
    return [
      Math.round(Math.min(255, Math.max(0, Number(rgbMatch[1])))),
      Math.round(Math.min(255, Math.max(0, Number(rgbMatch[2])))),
      Math.round(Math.min(255, Math.max(0, Number(rgbMatch[3])))),
    ];
  }
  return fallback;
}

function srgbToLinear(c255: number): number {
  const c = Math.min(1, Math.max(0, c255 / 255));
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** WCAG 2.x relative luminance (0.0 black .. 1.0 white). */
export function relativeLuminance(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

/** WCAG 2.x contrast ratio (1 .. 21). */
export function contrastRatio(fg: RgbTuple, bg: RgbTuple): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function alphaBlendRgb(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = clamp01(alpha);
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

export function colorSaturation(rgb: RgbTuple): number {
  const r = rgb[0] / 255;
  const g = rgb[1] / 255;
  const b = rgb[2] / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return 0;
  const l = (max + min) / 2;
  return d / (1 - Math.abs(2 * l - 1) || 1);
}

export function rgbToHex(rgb: RgbTuple): string {
  return (
    '#' +
    rgb
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export function rgbaCss(rgb: RgbTuple, alpha: number): string {
  const a = Number(clamp01(alpha).toFixed(3));
  return `rgba(${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])}, ${a})`;
}

export function normalizeGlassMaterialCategory(
  material?: string,
  surfaceStyle?: 'glass' | 'matte' | 'frosted'
): GlassMaterialCategory {
  if (surfaceStyle === 'frosted') return 'frosted';
  switch ((material ?? 'regular').toLowerCase()) {
    case 'clear':
    case 'ultra-thin':
    case 'ultra_thin':
      return 'clear';
    case 'frosted':
    case 'thick':
    case 'frosted-slate':
      return 'frosted';
    case 'tinted':
      return 'tinted';
    default:
      return 'regular';
  }
}

/**
 * Calibrates alpha of an ink color over `surfaceRgb` so it retains visual hierarchy without
 * dropping below `minContrast`. Steps alpha upward cleanly if the surface is mid-tone or vibrant.
 */
function calibrateInkAlpha(
  ink: RgbTuple,
  surface: RgbTuple,
  baseAlpha: number,
  maxAlpha: number,
  minContrast: number
): number {
  let alpha = baseAlpha;
  for (let i = 0; i < 8; i++) {
    const blended = alphaBlendRgb(ink, alpha, surface);
    if (contrastRatio(blended, surface) >= minContrast || alpha >= maxAlpha) {
      return Number(Math.min(maxAlpha, alpha).toFixed(3));
    }
    alpha = Math.min(maxAlpha, alpha + (maxAlpha - baseAlpha) * 0.22 + 0.03);
  }
  return Number(Math.min(maxAlpha, alpha).toFixed(3));
}

function resolveStatusPalette(isDarkContent: boolean, effectiveSurface: RgbTuple) {
  const candidates = isDarkContent
    ? {
        success: '#047857', // emerald-700
        warning: '#B45309', // amber-700
        danger: '#BE123C', // rose-700
        info: '#0369A1', // sky-700
      }
    : {
        success: '#34D399', // emerald-400
        warning: '#FBBF24', // amber-400
        danger: '#FB7185', // rose-400
        info: '#38BDF8', // sky-400
      };

  const ensureReadable = (hex: string, fallbackLight: string, fallbackDark: string) => {
    const c = parseColorRgb(hex);
    if (contrastRatio(c, effectiveSurface) >= 4.2) return hex;
    return isDarkContent ? fallbackDark : fallbackLight;
  };

  return {
    success: ensureReadable(candidates.success, '#6EE7B7', '#065F46'),
    warning: ensureReadable(candidates.warning, '#FDE68A', '#92400E'),
    danger: ensureReadable(candidates.danger, '#FDA4AF', '#9F1239'),
    info: ensureReadable(candidates.info, '#7DD3FC', '#075985'),
  };
}

export function buildForegroundCssVars(tokens: SemanticForegroundTokens): Record<string, string> {
  return {
    '--foreground-primary': tokens.primary,
    '--foreground-secondary': tokens.secondary,
    '--foreground-tertiary': tokens.tertiary,
    '--foreground-interactive': tokens.interactive,
    '--foreground-interactive-hover': tokens.interactiveHover,
    '--foreground-interactive-active': tokens.interactiveActive,
    '--foreground-muted': tokens.muted,
    '--foreground-placeholder': tokens.placeholder,
    '--foreground-disabled': tokens.disabled,
    '--foreground-success': tokens.success,
    '--foreground-warning': tokens.warning,
    '--foreground-danger': tokens.danger,
    '--foreground-info': tokens.info,
    '--foreground-icon': tokens.icon,
    '--foreground-icon-muted': tokens.iconMuted,
    '--glass-foreground-primary': tokens.glassPrimary,
    '--glass-foreground-secondary': tokens.glassSecondary,
    '--glass-foreground-tertiary': tokens.glassTertiary,
    '--glass-foreground-muted': tokens.glassMuted,
    '--glass-surface-subtle': tokens.surfaceSubtle,
    '--glass-surface-hover': tokens.surfaceHover,
    '--glass-surface-active': tokens.surfaceActive,
    '--glass-border-subtle': tokens.borderSubtle,
    '--glass-border-strong': tokens.borderStrong,
    '--glass-track-bg': tokens.trackBg,
    '--glass-scrim-bg': tokens.scrimBg,
    // Keep legacy Studio text tokens synchronized within any glass/theme scope
    '--text-primary': tokens.primary,
    '--text-secondary': tokens.secondary,
    '--text-tertiary': tokens.tertiary,
    '--text-muted': tokens.muted,
  };
}

/**
 * Resolves effective glass appearance and contrast-safe semantic foreground tokens from
 * material properties, background estimate, veil adaptation, and interaction state.
 */
export function resolveGlassAppearance(
  input: ResolveGlassAppearanceInput = {}
): ResolvedGlassForegroundBundle {
  const material = normalizeGlassMaterialCategory(input.material, input.surfaceStyle);
  const appAppearance: 'light' | 'dark' = input.appAppearance === 'light' ? 'light' : 'dark';
  const explicitMode = input.explicitSurfaceMode ?? 'adaptive';
  const defaultLum = appAppearance === 'light' ? 0.82 : 0.14;
  const bgLumInput = clamp01(input.backgroundLuminance ?? defaultLum);

  const bgRgb: RgbTuple = input.backgroundColor
    ? parseColorRgb(input.backgroundColor, [
        Math.round(bgLumInput * 255),
        Math.round(bgLumInput * 255),
        Math.round(bgLumInput * 255),
      ])
    : [
        Math.round(bgLumInput * 255),
        Math.round(bgLumInput * 255),
        Math.round(bgLumInput * 255),
      ];

  const defaultSurfaceAlpha =
    input.surfaceStyle === 'matte'
      ? 1
      : material === 'clear'
      ? 0.08
      : material === 'frosted'
      ? 0.52
      : material === 'tinted'
      ? 0.28
      : 0.24;

  const surfaceAlpha = clamp01(input.surfaceAlpha ?? defaultSurfaceAlpha);
  const defaultSurfaceRgb: RgbTuple =
    explicitMode === 'light'
      ? [244, 247, 252]
      : explicitMode === 'dark'
      ? [14, 18, 28]
      : bgLumInput > 0.54
      ? [240, 245, 252]
      : [18, 24, 38];

  const surfaceRgb = input.surfaceColor
    ? parseColorRgb(input.surfaceColor, defaultSurfaceRgb)
    : defaultSurfaceRgb;

  const veilAlpha = clamp01(input.veilAlpha ?? 0);
  const veilRgb = input.veilColor
    ? parseColorRgb(input.veilColor, explicitMode === 'light' ? [250, 251, 253] : [10, 12, 16])
    : explicitMode === 'light'
    ? ([250, 251, 253] as RgbTuple)
    : ([10, 12, 16] as RgbTuple);

  const cacheKey = [
    material,
    input.surfaceStyle ?? 'glass',
    appAppearance,
    explicitMode,
    Math.round(bgLumInput * 100),
    bgRgb.join(','),
    Math.round((input.backgroundSaturation ?? colorSaturation(bgRgb)) * 100),
    surfaceRgb.join(','),
    Math.round(surfaceAlpha * 100),
    veilRgb.join(','),
    Math.round(veilAlpha * 100),
    input.highContrast ? 1 : 0,
    input.hovered ? 1 : 0,
    input.active ? 1 : 0,
    input.previousScheme ?? '-',
  ].join('|');

  const cached = CACHE.get(cacheKey);
  if (cached) return cached;

  // Composite: backdrop -> glass surface -> adaptive legibility veil
  const throughSurface = alphaBlendRgb(surfaceRgb, surfaceAlpha, bgRgb);
  const effectiveSurface = alphaBlendRgb(veilRgb, veilAlpha, throughSurface);
  const effectiveLuminance = Number(relativeLuminance(effectiveSurface).toFixed(4));
  const bgSat = clamp01(input.backgroundSaturation ?? colorSaturation(bgRgb));

  const lightContrast = contrastRatio(LIGHT_PRIMARY_RGB, effectiveSurface);
  const darkContrast = contrastRatio(DARK_PRIMARY_RGB, effectiveSurface);

  let isDarkContent: boolean;
  if (input.surfaceStyle === 'matte') {
    isDarkContent = darkContrast > lightContrast;
  } else if (explicitMode === 'light' && (surfaceAlpha >= 0.32 || effectiveLuminance >= 0.34)) {
    isDarkContent = true;
  } else if (explicitMode === 'dark' && (surfaceAlpha >= 0.42 || lightContrast >= 4.5)) {
    isDarkContent = false;
  } else if (material === 'clear' && veilAlpha >= 0.25 && veilRgb[0] < 40 && lightContrast >= 4.5) {
    // Clear glass with dark ~35% legibility scrim protects light text over bright media
    isDarkContent = false;
  } else {
    // General contrast-driven rule: prefer whichever ink yields higher WCAG readability
    isDarkContent = darkContrast > lightContrast * 1.06;
  }

  if (input.previousScheme && input.surfaceStyle !== 'matte') {
    const prevDark = input.previousScheme === 'dark-content';
    if (prevDark !== isDarkContent) {
      const next = isDarkContent ? darkContrast : lightContrast;
      const keep = prevDark ? darkContrast : lightContrast;
      // Stay unless the new ink is clearly better, and only while the current one stays readable.
      if (next < keep * SCHEME_HYSTERESIS && keep >= 3) isDarkContent = prevDark;
    }
  }

  const winningCandidate = isDarkContent ? DARK_PRIMARY_RGB : LIGHT_PRIMARY_RGB;
  const candidateContrast = contrastRatio(winningCandidate, effectiveSurface);
  const highContrast = Boolean(input.highContrast) || candidateContrast < 4.5 || bgSat > 0.72 && candidateContrast < 5.5;

  const baseInk = isDarkContent
    ? highContrast
      ? DARK_HIGH_RGB
      : DARK_PRIMARY_RGB
    : highContrast
    ? LIGHT_HIGH_RGB
    : LIGHT_PRIMARY_RGB;

  const primaryHex = rgbToHex(baseInk);
  const primaryContrast = Number(contrastRatio(baseInk, effectiveSurface).toFixed(2));

  const secAlpha = calibrateInkAlpha(
    baseInk,
    effectiveSurface,
    highContrast ? 0.84 : isDarkContent ? 0.78 : 0.74,
    0.96,
    4.5
  );
  const terAlpha = calibrateInkAlpha(
    baseInk,
    effectiveSurface,
    highContrast ? 0.7 : isDarkContent ? 0.62 : 0.56,
    0.9,
    3.2
  );
  const mutedAlpha = calibrateInkAlpha(
    baseInk,
    effectiveSurface,
    highContrast ? 0.68 : isDarkContent ? 0.6 : 0.54,
    0.88,
    3.0
  );
  const placeholderAlpha = calibrateInkAlpha(
    baseInk,
    effectiveSurface,
    highContrast ? 0.62 : isDarkContent ? 0.54 : 0.48,
    0.84,
    2.8
  );
  const disabledAlpha = isDarkContent ? 0.38 : 0.36;

  const secondaryRgb = alphaBlendRgb(baseInk, secAlpha, effectiveSurface);
  const secondaryContrast = Number(contrastRatio(secondaryRgb, effectiveSurface).toFixed(2));

  const secondary = rgbaCss(baseInk, secAlpha);
  const tertiary = rgbaCss(baseInk, terAlpha);
  const muted = rgbaCss(baseInk, mutedAlpha);
  const status = resolveStatusPalette(isDarkContent, effectiveSurface);

  // Contrast-safe subtle fills, borders, tracks, and hover chrome inside glass
  const hoverLift = input.hovered ? 0.03 : 0;
  const activeLift = input.active ? 0.05 : 0;
  const tokens: SemanticForegroundTokens = {
    primary: primaryHex,
    secondary,
    tertiary,
    interactive: rgbaCss(baseInk, Math.min(0.98, 0.88 + hoverLift)),
    interactiveHover: primaryHex,
    interactiveActive: primaryHex,
    muted,
    placeholder: rgbaCss(baseInk, placeholderAlpha),
    disabled: rgbaCss(baseInk, disabledAlpha),
    ...status,
    icon: rgbaCss(baseInk, Math.min(0.98, (highContrast ? 0.96 : 0.9) + hoverLift)),
    iconMuted: rgbaCss(baseInk, Math.max(mutedAlpha, 0.56)),
    glassPrimary: primaryHex,
    glassSecondary: secondary,
    glassTertiary: tertiary,
    glassMuted: muted,
    surfaceSubtle: isDarkContent
      ? `rgba(15, 23, 42, ${(0.065 + hoverLift).toFixed(3)})`
      : `rgba(255, 255, 255, ${(0.08 + hoverLift).toFixed(3)})`,
    surfaceHover: isDarkContent
      ? `rgba(15, 23, 42, ${(0.115 + activeLift).toFixed(3)})`
      : `rgba(255, 255, 255, ${(0.145 + activeLift).toFixed(3)})`,
    surfaceActive: isDarkContent
      ? 'rgba(15, 23, 42, 0.16)'
      : 'rgba(255, 255, 255, 0.22)',
    borderSubtle: isDarkContent
      ? 'rgba(15, 23, 42, 0.14)'
      : 'rgba(255, 255, 255, 0.16)',
    borderStrong: isDarkContent
      ? 'rgba(15, 23, 42, 0.26)'
      : 'rgba(255, 255, 255, 0.30)',
    trackBg: isDarkContent
      ? 'rgba(15, 23, 42, 0.14)'
      : 'rgba(255, 255, 255, 0.16)',
    scrimBg:
      candidateContrast < 4.5
        ? isDarkContent
          ? 'rgba(255, 255, 255, 0.26)'
          : 'rgba(9, 13, 22, 0.32)'
        : 'transparent',
  };

  const result: ResolvedGlassForegroundBundle = {
    appearanceInfo: {
      material,
      appearance: isDarkContent ? 'light' : 'dark',
      effectiveLuminance,
      foregroundScheme: isDarkContent ? 'dark-content' : 'light-content',
      contrastMode: highContrast ? 'high' : 'normal',
      primaryContrast,
      secondaryContrast,
    },
    tokens,
    cssVars: buildForegroundCssVars(tokens),
    effectiveSurfaceHex: rgbToHex(effectiveSurface),
  };

  if (CACHE.size >= MAX_CACHE) {
    const firstKey = CACHE.keys().next().value;
    if (firstKey !== undefined) CACHE.delete(firstKey);
  }
  CACHE.set(cacheKey, result);
  return result;
}
