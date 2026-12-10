import { useMemo, type CSSProperties, type ReactNode } from 'react';
import type { MotionStyle } from 'framer-motion';
import type { GlassMaterialInput } from '../../design-system/liquid-glass/LiquidGlassEngine';
import { useResolvedGlassMaterial } from '../../design-system/liquid-glass/LiquidGlassProvider';

/** Look of the fullscreen player. `classic` is the original dark look. */
export type FullscreenTheme = 'classic' | 'liquid_glass';
export const FULLSCREEN_THEMES: FullscreenTheme[] = ['classic', 'liquid_glass'];
export const FULLSCREEN_THEME_KEY = 'wintheme.fullscreenPlayer.theme.v1';

export const isFullscreenTheme = (v: unknown): v is FullscreenTheme =>
  FULLSCREEN_THEMES.includes(v as FullscreenTheme);

export function readFullscreenTheme(): FullscreenTheme {
  const saved = window.localStorage.getItem(FULLSCREEN_THEME_KEY);
  return isFullscreenTheme(saved) ? saved : 'classic';
}

/** Glass surfaces the player uses, from the app's Liquid Glass material engine. */
export type GlassKind = 'pill' | 'button' | 'dock' | 'panel' | 'card' | 'sheet';

// Module constants: the resolver memoises on the input object, so these must keep their identity.
const MATERIALS: Record<GlassKind, GlassMaterialInput> = {
  pill: { preset: 'thin', borderRadius: 9999, appearance: 'dark', shadowIntensity: 0.25 },
  button: { preset: 'thin', borderRadius: 9999, appearance: 'dark', shadowIntensity: 0.3 },
  dock: { preset: 'regular', borderRadius: 24, appearance: 'dark', shadowIntensity: 0.55 },
  panel: { preset: 'regular', borderRadius: 36, appearance: 'dark', shadowIntensity: 0.6, depth: 0.7 },
  card: {
    preset: 'regular',
    borderRadius: 44,
    appearance: 'dark',
    blur: 40,
    // Dark smoked glass, as in the reference: bright thumbnails stay readable behind the text.
    opacity: 0.42,
    brightness: 0.78,
    shadowIntensity: 0.75,
    highlightIntensity: 0.8,
    depth: 0.8,
  },
  // The settings sheet: darker than the card, it floats over everything and holds small text.
  sheet: {
    preset: 'thick',
    borderRadius: 30,
    appearance: 'dark',
    blur: 48,
    opacity: 0.55,
    brightness: 0.7,
    shadowIntensity: 0.85,
    highlightIntensity: 0.7,
    depth: 0.6,
  },
};

export interface GlassSkin {
  /** Spread onto the element (background, blur, border, radius, shadows). */
  style: MotionStyle & CSSProperties;
  /** Specular sheen + edge ring: render as the element's first children. */
  layers: ReactNode;
}

/**
 * The Liquid Glass look for one element, or `null` when `enabled` is false (classic theme), so a
 * component keeps one element and only swaps its skin. The decorative layers sit at z-index -1
 * inside the element's own stacking context: over its glass, under its content.
 */
export function useGlassSkin(kind: GlassKind, enabled: boolean): GlassSkin | null {
  const resolved = useResolvedGlassMaterial(MATERIALS[kind]);
  return useMemo(() => {
    if (!enabled) return null;
    return {
      style: { ...resolved.containerStyle, isolation: 'isolate', overflow: 'hidden' },
      layers: (
        <>
          {resolved.renderSpecularLayer && (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{ ...resolved.specularStyle, zIndex: -1 }}
            />
          )}
          {resolved.renderEdgeRing && (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-px"
              style={{ ...resolved.edgeRingStyle, zIndex: -1 }}
            />
          )}
        </>
      ),
    };
  }, [enabled, resolved]);
}
