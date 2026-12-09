import type { IslandSmartPositioning } from '../../../types/liquidGlass';

/** Compact (minimal) island size in DIPs; must match `COMPACT_SIZE_DIP` in `smart_island/runtime.rs`. */
export const SMART_COMPACT_SIZE = { width: 196, height: 32 } as const;

export const DEFAULT_SMART_POSITIONING: IslandSmartPositioning = {
  enabled: true,
  occlusion_awareness: true,
  use_ui_automation: true,
  fullscreen_behavior: 'auto_hide',
  reveal_on_top_edge: true,
  collision_fallback: 'reposition',
  prefer_center: true,
  allow_left: true,
  allow_right: true,
  safe_spacing_dip: 8,
  sensitivity: 'medium',
  debounce_ms: 280,
  restore_delay_ms: 650,
  debug_diagnostics: false,
  app_profiles: [],
  protected_regions: [],
};

/** Width the two music side HUDs add beside the island (matches the overlay layout bounds). */
export const MUSIC_SIDE_HUD_EXTRA = 166 * 2 + 48;

export interface SmartFootprintInput {
  /** Resting (non-hover, non-compact) island body size. */
  restingWidth: number;
  restingHeight: number;
  notch: boolean;
  /** The music side HUDs would flank the full (non-compact) island at rest. */
  sideHudsAtRest: boolean;
  /** Activity capsules exist and the current state allows them beside the island. */
  capsules: boolean;
  /** Measured width of the capsule rail, and its gap to the island. */
  capsuleRailWidth: number;
  capsuleGap: number;
}

/**
 * What Smart Island must keep clear, in DIPs, centred on the island: the full resting island
 * (`width`) and the compact form (`compactWidth`), each with what is drawn beside it. Both are
 * computed from the resting state alone — never from the placement Smart Island picked — so the
 * footprint cannot feed back into the decision that produced it.
 */
export function computeSmartFootprint(input: SmartFootprintInput): {
  width: number;
  height: number;
  compactWidth: number;
} {
  const ears = input.notch ? 36 : 0;
  const rail = input.capsules && input.capsuleRailWidth > 0 ? input.capsuleGap + input.capsuleRailWidth : 0;
  // The capsules sit on one side; the native side centres the footprint, so count both sides.
  const fullExtra = input.sideHudsAtRest ? MUSIC_SIDE_HUD_EXTRA : 2 * rail;
  return {
    width: input.restingWidth + ears + fullExtra,
    height: input.restingHeight,
    // Compact never shows the side HUDs, so the capsules come back beside it.
    compactWidth: SMART_COMPACT_SIZE.width + ears + 2 * rail,
  };
}

const clamp = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Fills defaults and clamps ranges (configs saved before Smart Island existed have no section). */
export function normalizeSmartPositioning(
  v?: Partial<IslandSmartPositioning> | null
): IslandSmartPositioning {
  const s = { ...DEFAULT_SMART_POSITIONING, ...(v ?? {}) };
  return {
    ...s,
    safe_spacing_dip: clamp(s.safe_spacing_dip, 0, 48, 8),
    debounce_ms: clamp(s.debounce_ms, 50, 2000, 280),
    restore_delay_ms: clamp(s.restore_delay_ms, 0, 10_000, 650),
    app_profiles: Array.isArray(s.app_profiles) ? s.app_profiles : [],
    protected_regions: Array.isArray(s.protected_regions) ? s.protected_regions : [],
  };
}

/** `"chrome.exe, Code"` -> `["chrome", "code"]` (same normalisation as the native matcher). */
export function parseProcessList(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[,;\n]/)) {
    const name =
      raw
        .trim()
        .split(/[\\/]/)
        .pop()
        ?.toLowerCase()
        .replace(/\.exe$/, '') ?? '';
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}
