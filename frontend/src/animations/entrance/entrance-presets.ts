/**
 * Entrance Animation presets & configuration for the Notch / Dynamic Island.
 * Pure data + resolution (no DOM) so it is unit-testable; the runtime lives in
 * EntranceAnimationController, which animates the shared LiquidGlassMaterial surface.
 */

export type EntrancePresetId =
  | 'materialize'
  | 'magnetic_snap'
  | 'liquid_bloom'
  | 'gravity_pull'
  | 'tumble_drop'
  | 'loading_dots'
  | 'top_edge_liquid_reveal'
  | 'liquid_drip'
  | 'liquid_drop'
  | 'liquid_ink'
  | 'elastic_spring'
  | 'morphing_blob'
  | 'liquid_wave'
  | 'glass_unfold'
  | 'light_sweep'
  | 'minimal_fade';

/** Canonical alias matching the feature specification name `TOP_EDGE_LIQUID_REVEAL`. */
export const TOP_EDGE_LIQUID_REVEAL: EntrancePresetId = 'top_edge_liquid_reveal';
/** Canonical alias matching the feature specification name `GRAVITY_PULL`. */
export const GRAVITY_PULL: EntrancePresetId = 'gravity_pull';

export type EntranceStage =
  | 'INITIALIZE'
  | 'SHAPE_FORMATION'
  | 'MATERIAL_REVEAL'
  | 'GEOMETRY_SETTLE'
  | 'CONTENT_REVEAL'
  | 'COMPLETE'
  /** Exit: the entrance timeline running backwards while the overlay hides. */
  | 'EXIT';

export type EntranceSurface = 'notch' | 'dynamic_island';

/** Cross-window event: replay the entrance on the live desktop overlay. */
export const ISLAND_REPLAY_ENTRANCE_EVENT = 'island:replay-entrance';
/** Backend -> overlay: play the exit (reverse entrance), then call `finish_island_exit`. */
export const ISLAND_EXIT_EVENT = 'island:exit';
/** Backend -> overlay: the pending exit was cancelled (re-enabled meanwhile): show again. */
export const ISLAND_EXIT_CANCEL_EVENT = 'island:exit-cancel';
/** Backend -> overlay: the parked (hidden, asleep) window is shown again: replay the entrance. */
export const ISLAND_UNPARK_EVENT = 'island:unpark';

export interface EntranceAnimationConfig {
  preset: EntrancePresetId;
  duration: number; // ms, whole timeline
  delay: number; // ms
  springStiffness: number;
  springDamping: number;
  initialScale: number;
  initialOpacity: number;
  initialOffsetY: number; // px (negative = above)
  overshoot: number; // 0..1
  deformationIntensity: number; // 0..1
  blurIntensity: number; // 0..1 (material reveal target multiplier)
  refractionIntensity: number; // 0..1
  enableSpecularReveal: boolean;
  enableContentReveal: boolean;
  reducedMotionFallback: EntrancePresetId;
}

/** Persisted (snake_case) settings stored in DynamicIslandConfig.entrance_animation. */
export interface EntranceAnimationSettings {
  enabled: boolean;
  notch_preset: EntrancePresetId;
  island_preset: EntrancePresetId;
  duration_ms: number;
  intensity: number; // 0..1
}

export const ENTRANCE_PRESET_IDS: EntrancePresetId[] = [
  'materialize',
  'magnetic_snap',
  'liquid_bloom',
  'gravity_pull',
  'tumble_drop',
  'loading_dots',
  'top_edge_liquid_reveal',
  'liquid_drip',
  'liquid_drop',
  'liquid_ink',
  'elastic_spring',
  'morphing_blob',
  'liquid_wave',
  'glass_unfold',
  'light_sweep',
  'minimal_fade',
];

export const DEFAULT_ENTRANCE_SETTINGS: EntranceAnimationSettings = {
  enabled: true,
  notch_preset: 'top_edge_liquid_reveal',
  island_preset: 'liquid_drop',
  duration_ms: 900,
  intensity: 0.6,
};

/** Base tuning per preset at intensity 1 and duration 900ms. */
const PRESET_BASE: Record<
  EntrancePresetId,
  Omit<EntranceAnimationConfig, 'preset' | 'duration' | 'delay' | 'reducedMotionFallback'>
> = {
  materialize: {
    springStiffness: 320,
    springDamping: 30,
    initialScale: 0.945,
    initialOpacity: 0,
    initialOffsetY: -4,
    overshoot: 0.02,
    deformationIntensity: 0,
    blurIntensity: 1,
    refractionIntensity: 1,
    enableSpecularReveal: true,
    enableContentReveal: true,
  },
  magnetic_snap: {
    springStiffness: 420,
    springDamping: 34,
    initialScale: 0.95,
    initialOpacity: 0.25,
    initialOffsetY: -18,
    overshoot: 0.08,
    deformationIntensity: 0.25,
    blurIntensity: 1,
    refractionIntensity: 1,
    enableSpecularReveal: true,
    enableContentReveal: true,
  },
  liquid_bloom: {
    springStiffness: 300,
    springDamping: 25,
    initialScale: 0.92,
    initialOpacity: 0.18,
    initialOffsetY: -4,
    overshoot: 0.12,
    deformationIntensity: 0.65,
    blurIntensity: 1,
    refractionIntensity: 1,
    enableSpecularReveal: true,
    enableContentReveal: true,
  },
  gravity_pull: {
    springStiffness: 300,
    springDamping: 26,
    initialScale: 1,
    // Material starts nearly formed: the liquid is pulled, it does not fade in.
    initialOpacity: 0.82,
    initialOffsetY: 0,
    // Centre stretch beyond the resting depth (fraction of height) at intensity 1.
    overshoot: 0.16,
    deformationIntensity: 1,
    blurIntensity: 1,
    refractionIntensity: 1,
    enableSpecularReveal: false,
    enableContentReveal: true,
  },
  tumble_drop: {
    springStiffness: 320,
    springDamping: 22,
    initialScale: 1,
    initialOpacity: 0.86,
    initialOffsetY: 0,
    overshoot: 0.3,
    deformationIntensity: 1,
    blurIntensity: 1,
    refractionIntensity: 1,
    enableSpecularReveal: false,
    enableContentReveal: true,
  },
  loading_dots: {
    springStiffness: 300,
    springDamping: 24,
    initialScale: 1,
    initialOpacity: 0.9,
    initialOffsetY: 0,
    overshoot: 0.2,
    deformationIntensity: 1,
    blurIntensity: 1,
    refractionIntensity: 1,
    enableSpecularReveal: false,
    enableContentReveal: true,
  },
  top_edge_liquid_reveal: {
    springStiffness: 290,
    springDamping: 24,
    initialScale: 1,
    initialOpacity: 0.48,
    initialOffsetY: 0,
    overshoot: 0.14,
    deformationIntensity: 0.72,
    blurIntensity: 1,
    refractionIntensity: 1,
    enableSpecularReveal: true,
    enableContentReveal: true,
  },
  liquid_drip: {
    springStiffness: 260,
    springDamping: 20,
    initialScale: 1,
    initialOpacity: 0.56,
    initialOffsetY: 0,
    overshoot: 0.25,
    deformationIntensity: 0.9,
    blurIntensity: 1,
    refractionIntensity: 1,
    enableSpecularReveal: true,
    enableContentReveal: true,
  },
  liquid_drop: {
    springStiffness: 320,
    springDamping: 17,
    initialScale: 1,
    initialOpacity: 0.55,
    initialOffsetY: -64,
    overshoot: 0.5,
    deformationIntensity: 1,
    blurIntensity: 1,
    refractionIntensity: 1,
    enableSpecularReveal: false,
    enableContentReveal: true,
  },
  liquid_ink: {
    springStiffness: 240,
    springDamping: 20,
    initialScale: 0.4,
    initialOpacity: 0.35,
    initialOffsetY: 0,
    overshoot: 0.35,
    deformationIntensity: 1,
    blurIntensity: 1,
    refractionIntensity: 1,
    enableSpecularReveal: false,
    enableContentReveal: true,
  },
  elastic_spring: {
    springStiffness: 380,
    springDamping: 16,
    initialScale: 0.75,
    initialOpacity: 0,
    initialOffsetY: 0,
    overshoot: 0.45,
    deformationIntensity: 0.3,
    blurIntensity: 1,
    refractionIntensity: 1,
    enableSpecularReveal: false,
    enableContentReveal: true,
  },
  morphing_blob: {
    springStiffness: 260,
    springDamping: 19,
    initialScale: 0.35,
    initialOpacity: 0.4,
    initialOffsetY: 0,
    overshoot: 0.35,
    deformationIntensity: 0.8,
    blurIntensity: 1,
    refractionIntensity: 1,
    enableSpecularReveal: false,
    enableContentReveal: true,
  },
  liquid_wave: {
    springStiffness: 280,
    springDamping: 20,
    initialScale: 0.3,
    initialOpacity: 0.4,
    initialOffsetY: 0,
    overshoot: 0.3,
    deformationIntensity: 0.8,
    blurIntensity: 1,
    refractionIntensity: 1,
    enableSpecularReveal: false,
    enableContentReveal: true,
  },
  glass_unfold: {
    springStiffness: 300,
    springDamping: 24,
    initialScale: 0.18,
    initialOpacity: 0.7,
    initialOffsetY: 0,
    overshoot: 0.2,
    deformationIntensity: 0.3,
    blurIntensity: 1,
    refractionIntensity: 1,
    enableSpecularReveal: true,
    enableContentReveal: true,
  },
  light_sweep: {
    springStiffness: 300,
    springDamping: 26,
    initialScale: 0.98,
    initialOpacity: 0,
    initialOffsetY: 0,
    overshoot: 0.1,
    deformationIntensity: 0,
    blurIntensity: 1,
    refractionIntensity: 1,
    enableSpecularReveal: true,
    enableContentReveal: true,
  },
  minimal_fade: {
    springStiffness: 340,
    springDamping: 30,
    initialScale: 0.96,
    initialOpacity: 0,
    initialOffsetY: 0,
    overshoot: 0.05,
    deformationIntensity: 0,
    blurIntensity: 1,
    refractionIntensity: 1,
    enableSpecularReveal: false,
    enableContentReveal: true,
  },
};

const clamp = (n: number, lo: number, hi: number, fb: number) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fb;

/** Normalizes string preset identifiers (supports `TOP_EDGE_LIQUID_REVEAL` alias). */
export function normalizeEntrancePresetId(v: unknown): EntrancePresetId | null {
  if (typeof v !== 'string') return null;
  const lower = v.trim().toLowerCase();
  return (ENTRANCE_PRESET_IDS as string[]).includes(lower) ? (lower as EntrancePresetId) : null;
}

export function isEntrancePreset(v: unknown): v is EntrancePresetId {
  return normalizeEntrancePresetId(v) !== null;
}

export function normalizeEntranceSettings(
  raw?: Partial<EntranceAnimationSettings> | null
): EntranceAnimationSettings {
  const d = DEFAULT_ENTRANCE_SETTINGS;
  const r = raw ?? {};
  return {
    enabled: r.enabled ?? d.enabled,
    notch_preset: normalizeEntrancePresetId(r.notch_preset) ?? d.notch_preset,
    island_preset: normalizeEntrancePresetId(r.island_preset) ?? d.island_preset,
    duration_ms: clamp(r.duration_ms ?? d.duration_ms, 300, 2000, d.duration_ms),
    intensity: clamp(r.intensity ?? d.intensity, 0, 1, d.intensity),
  };
}

/**
 * Resolves the full EntranceAnimationConfig for a surface. Intensity scales deformation,
 * overshoot and travel; reduced motion always resolves to a short minimal fade.
 */
export function resolveEntranceConfig(
  settings: Partial<EntranceAnimationSettings> | null | undefined,
  surface: EntranceSurface,
  opts: { reducedMotion?: boolean; presetOverride?: EntrancePresetId | string | null } = {}
): EntranceAnimationConfig {
  const s = normalizeEntranceSettings(settings);
  const override = normalizeEntrancePresetId(opts.presetOverride);
  let preset: EntrancePresetId =
    override ?? (surface === 'notch' ? s.notch_preset : s.island_preset);
  let duration = s.duration_ms;
  const intensity = opts.reducedMotion ? 0 : s.intensity;
  if (opts.reducedMotion) {
    preset = 'minimal_fade';
    duration = Math.min(duration, 260);
  }
  const base = PRESET_BASE[preset];
  const k = 0.35 + intensity * 0.65; // never fully flat: intensity 0 still reads as liquid
  return {
    preset,
    duration,
    delay: 0,
    springStiffness: base.springStiffness,
    // Less intensity -> more damping -> less bounce.
    springDamping: Math.round(base.springDamping * (1.6 - intensity * 0.6)),
    initialScale: base.initialScale,
    initialOpacity: base.initialOpacity,
    initialOffsetY: base.initialOffsetY * k,
    overshoot: base.overshoot * k,
    deformationIntensity: opts.reducedMotion ? 0 : base.deformationIntensity * k,
    blurIntensity: base.blurIntensity,
    refractionIntensity: base.refractionIntensity,
    enableSpecularReveal: base.enableSpecularReveal && !opts.reducedMotion,
    enableContentReveal: base.enableContentReveal,
    reducedMotionFallback: 'minimal_fade',
  };
}
